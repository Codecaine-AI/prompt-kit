// Slice: everything the editing surface derives from its Model and props, in
// one place that `update` and `view` both read. React memoized these per
// render; here the costly parts are cached by the identity of their inputs
// (the document through `derivePrompt`, the props arrays in WeakMaps), and the
// cheap parts are lazy getters on one `Surface` object per call.
import type { PromptDocument } from "../../../document/nodes/types";
import type { XmlLine } from "../../../document/render/line-model";
import { LINE_HEIGHT_PX } from "../../surface/editor-surface";
import type { PromptFlowInlineInsert, PromptFlowStagedRegion, RowMetric } from "../domain";
import type { PromptEditorTreeEntry } from "../model";
import { followSelection, structuralSelectionRun, type StructuralSelection } from "../structural-selection";
import { editorValueForLine } from "../steps/node-mutations";
import type { PromptInsertStep } from "../transactions";
import { derivePrompt, type PromptDerived } from "./derive";
import { blockHandleUnit, itemHandleUnit, resolveDragHandleUnit, type DragHandleUnit } from "./drag-handle";
import { trimPaintedNodeRange, type NodeRange } from "./node-geometry";
import { advanceSlashSession, type SlashSession } from "./slash-session";
import type { PromptFlowXmlModel, PromptFlowXmlProps } from "./index";

/** The insertion a click on a writing position stages: local until its first edit. */
export interface PendingInsertion {
	readonly base: PromptDocument;
	readonly prompt: PromptDocument;
	readonly step: PromptInsertStep;
}

/** The selected list-item run, normalized for painting and dragging. */
export interface ItemGroup {
	readonly listId: string;
	readonly fromIndex: number;
	readonly count: number;
	readonly itemIds: ReadonlyArray<string>;
	readonly rowRange: NodeRange;
}

/** The selected block run, normalized the same way. */
export interface BlockGroup {
	readonly parentId: string | null;
	readonly fromIndex: number;
	readonly count: number;
	readonly blockIds: ReadonlyArray<string>;
	readonly rowRange: NodeRange;
}

/** The staged regions by their start row, and every row they replace. */
interface RegionGeometry {
	readonly regionsByStart: ReadonlyMap<number, ReadonlyArray<PromptFlowStagedRegion>>;
	readonly replacedRows: ReadonlySet<number>;
}

const NO_REGIONS: RegionGeometry = { regionsByStart: new Map(), replacedRows: new Set() };
const regionCache = new WeakMap<ReadonlyArray<PromptFlowStagedRegion>, RegionGeometry>();

/**
 * Inline-review geometry: regions render at their start row and swallow every
 * row in their range. First region to claim a row wins — overlapping regions
 * indicate a host bug and the later one is dropped rather than double-rendering
 * rows.
 */
function regionGeometry(regions: ReadonlyArray<PromptFlowStagedRegion> | undefined): RegionGeometry {
	if (regions === undefined) return NO_REGIONS;
	const cached = regionCache.get(regions);
	if (cached !== undefined) return cached;
	const byStart = new Map<number, Array<PromptFlowStagedRegion>>();
	const replaced = new Set<number>();
	for (const region of regions) {
		if (region.rowStart > region.rowEnd) continue;
		let overlaps = false;
		for (let row = region.rowStart; row <= region.rowEnd; row += 1) {
			if (replaced.has(row)) {
				overlaps = true;
				break;
			}
		}
		if (overlaps) continue;
		const bucket = byStart.get(region.rowStart) ?? [];
		bucket.push(region);
		byStart.set(region.rowStart, bucket);
		for (let row = region.rowStart; row <= region.rowEnd; row += 1) replaced.add(row);
	}
	const geometry = { regionsByStart: byStart, replacedRows: replaced };
	regionCache.set(regions, geometry);
	return geometry;
}

const NO_INSERTS: ReadonlyMap<number, ReadonlyArray<PromptFlowInlineInsert>> = new Map();
const insertCache = new WeakMap<
	ReadonlyArray<PromptFlowInlineInsert>,
	{ readonly savedLineCount: number; readonly byRow: ReadonlyMap<number, ReadonlyArray<PromptFlowInlineInsert>> }
>();

/** Inline inserts by the saved row they render above, clamped into the document. */
function insertsByRow(
	inserts: ReadonlyArray<PromptFlowInlineInsert> | undefined,
	savedLineCount: number,
): ReadonlyMap<number, ReadonlyArray<PromptFlowInlineInsert>> {
	if (inserts === undefined) return NO_INSERTS;
	const cached = insertCache.get(inserts);
	if (cached !== undefined && cached.savedLineCount === savedLineCount) return cached.byRow;
	const byRow = new Map<number, Array<PromptFlowInlineInsert>>();
	for (const insert of inserts) {
		const row = Math.max(0, Math.min(insert.row, savedLineCount - 1));
		const bucket = byRow.get(row) ?? [];
		bucket.push(insert);
		byRow.set(row, bucket);
	}
	insertCache.set(inserts, { savedLineCount, byRow });
	return byRow;
}

const savedIndexCache = new WeakMap<PromptDocument, ReadonlyArray<number>>();

/**
 * Each row's index in the host's (saved) line model while an insertion is
 * pending, -1 for the rows the insertion adds. The temporary paragraph adds
 * rows without changing the order of the host's rows: match those in order,
 * skipping the new content and gap.
 */
function savedRowIndices(pending: PendingInsertion): ReadonlyArray<number> {
	const cached = savedIndexCache.get(pending.prompt);
	if (cached !== undefined) return cached;
	const savedLines = derivePrompt(pending.base).lines;
	let savedIndex = 0;
	const indices = derivePrompt(pending.prompt).lines.map((line) => {
		const saved = savedLines[savedIndex];
		if (saved?.nodeId === line.nodeId && saved.role === line.role) return savedIndex++;
		return -1;
	});
	savedIndexCache.set(pending.prompt, indices);
	return indices;
}

/**
 * Which ONE of a node's rows owns the caret. A node can render several rows —
 * a code block draws two fences around its body, a section draws two tags, a
 * list draws a row per item — and exactly one of them may mount the editor.
 */
export function isEditingLine(target: { readonly itemIndex?: number | undefined }, line: XmlLine): boolean {
	// Structural rows (fences, close tags, gaps) never hold the caret.
	if (!line.editable) return false;
	if (line.role === "item") return target.itemIndex === line.itemIndex;
	// Multi-line leaf nodes (raw/code) edit as a single textarea anchored on
	// their first content line.
	if (line.contentLineIndex !== undefined) return line.contentLineIndex === 0;
	return true;
}

/** The unit key a press or a drag crosses: the list item, else the block; none for a gap. */
export function unitKeyOf(line: XmlLine | undefined): string | null {
	return line !== undefined && line.role !== "gap" ? (line.itemId ?? line.nodeId) : null;
}

/**
 * The surface as `update` and `view` see it for one Model and one set of
 * props. Fields are computed on first read.
 */
export class Surface {
	readonly model: PromptFlowXmlModel;
	readonly props: PromptFlowXmlProps;
	/** The pending insertion, only while it was staged on the host's current document. */
	readonly pending: PendingInsertion | null;
	/** The document the surface shows: the pending insertion's, else the host's. */
	readonly prompt: PromptDocument;
	readonly derived: PromptDerived;
	#structuralSelection: StructuralSelection | null | undefined;
	#itemGroup: ItemGroup | null | undefined;
	#blockGroup: BlockGroup | null | undefined;
	#handleUnit: DragHandleUnit | null | undefined;

	constructor(model: PromptFlowXmlModel, props: PromptFlowXmlProps) {
		this.model = model;
		this.props = props;
		const stored = model.pendingInsertion;
		this.pending =
			stored !== null && stored.base === props.prompt && stored.step.op === "insert"
				? { base: stored.base, prompt: stored.prompt, step: stored.step }
				: null;
		this.prompt = this.pending?.prompt ?? props.prompt;
		this.derived = derivePrompt(this.prompt);
	}

	get lines(): ReadonlyArray<XmlLine> {
		return this.derived.lines;
	}

	get entriesById(): ReadonlyMap<string, PromptEditorTreeEntry> {
		return this.derived.entriesById;
	}

	/** The host's rows: inline inserts and staged regions address these. */
	get savedLines(): ReadonlyArray<XmlLine> {
		return derivePrompt(this.props.prompt).lines;
	}

	/** Each shown row's saved row index; undefined when no insertion is pending (they match). */
	get savedRowIndices(): ReadonlyArray<number> | undefined {
		return this.pending === null ? undefined : savedRowIndices(this.pending);
	}

	/** The saved row of a shown row; for a row that a pending insertion adds, the next saved one. */
	savedRowAt(row: number): number {
		const indices = this.savedRowIndices;
		if (indices === undefined) return row;
		return indices.slice(row).find((index) => index >= 0) ?? this.savedLines.length - 1;
	}

	get regions(): RegionGeometry {
		return regionGeometry(this.props.stagedRegions);
	}

	/** Whether a staged proposal is drawn in place of this row: it takes no caret and no edit. */
	isReplacedRow(row: number): boolean {
		return this.regions.replacedRows.has(this.savedRowIndices?.[row] ?? row);
	}

	get insertsByRow(): ReadonlyMap<number, ReadonlyArray<PromptFlowInlineInsert>> {
		return insertsByRow(this.props.inlineInserts, this.savedLines.length);
	}

	/**
	 * The structural selection while the document still materializes its run.
	 * Hosts rebuild the document every render, so the surface validates rather
	 * than clears. A document that changed under the selection moves it with its
	 * units; it retires only when they no longer form one run.
	 */
	get structuralSelection(): StructuralSelection | null {
		if (this.#structuralSelection === undefined) {
			const selection = this.model.structuralSelection;
			this.#structuralSelection =
				selection === null ? null : followSelection(this.prompt, selection, this.model.structuralUnitIds);
		}
		return this.#structuralSelection;
	}

	/**
	 * The selected item group: the list, the contiguous [fromIndex, count) run,
	 * every carried item id in order, and the union of the items' row extents.
	 * Null when the selection cannot name a draggable run.
	 */
	get itemGroup(): ItemGroup | null {
		if (this.#itemGroup === undefined) this.#itemGroup = this.#computeItemGroup();
		return this.#itemGroup;
	}

	#computeItemGroup(): ItemGroup | null {
		const selection = this.structuralSelection;
		if (selection === null || selection.kind !== "items") return null;
		const listId = selection.parentId;
		if (listId === null) return null;
		const lo = selection.start;
		const hi = selection.end;
		const itemRanges = this.derived.itemRanges;
		const itemIds: Array<string> = [];
		let start = Number.POSITIVE_INFINITY;
		let end = Number.NEGATIVE_INFINITY;
		for (const line of this.lines) {
			if (line.role !== "item" || line.nodeId !== listId) continue;
			if (line.itemIndex === undefined || line.itemId === undefined) continue;
			if (line.itemIndex < lo || line.itemIndex > hi) continue;
			itemIds.push(line.itemId);
			const range = itemRanges.get(line.itemId);
			if (!range) return null;
			start = Math.min(start, range.start);
			end = Math.max(end, range.end);
		}
		// Every index of the run must resolve to a real item.
		if (itemIds.length !== hi - lo + 1 || end < start) return null;
		return { listId, fromIndex: lo, count: hi - lo + 1, itemIds, rowRange: { start, end } };
	}

	/** The selected block run: the parent, the run, its ids and the union of its row extents. */
	get blockGroup(): BlockGroup | null {
		if (this.#blockGroup === undefined) this.#blockGroup = this.#computeBlockGroup();
		return this.#blockGroup;
	}

	#computeBlockGroup(): BlockGroup | null {
		const selection = this.structuralSelection;
		if (selection === null || selection.kind !== "blocks") return null;
		const run = structuralSelectionRun(this.prompt, selection);
		if (!run) return null;
		const nodeRanges = this.derived.nodeRanges;
		let start = Number.POSITIVE_INFINITY;
		let end = Number.NEGATIVE_INFINITY;
		for (const id of run.unitIds) {
			const range = nodeRanges.get(id);
			if (!range) return null;
			start = Math.min(start, range.start);
			end = Math.max(end, range.end);
		}
		if (end < start) return null;
		return {
			parentId: run.parentId,
			fromIndex: run.fromIndex,
			count: run.count,
			blockIds: run.unitIds,
			rowRange: { start, end },
		};
	}

	/** The structural selection's raw row extent: positional membership for grabs and the body move. */
	get groupRowRange(): NodeRange | undefined {
		return this.itemGroup?.rowRange ?? this.blockGroup?.rowRange;
	}

	/** The same extent, trimmed of blank edge rows, for the ring and the row stamps. */
	get paintedGroupRange(): NodeRange | undefined {
		const range = this.groupRowRange;
		return range ? trimPaintedNodeRange(this.lines, range) : undefined;
	}

	/**
	 * THE drag handle: at most one unit shows one at any moment. An open block
	 * menu pins the handle to its block, an open item menu to its item, then the
	 * pointer's row resolves the deepest draggable unit, and a selected block
	 * keeps its handle as the no-pointer fallback. No handle while a drag is live.
	 */
	get handleUnit(): DragHandleUnit | null {
		if (this.#handleUnit === undefined) this.#handleUnit = this.#computeHandleUnit();
		return this.#handleUnit;
	}

	#computeHandleUnit(): DragHandleUnit | null {
		const { model, lines, derived } = this;
		if (model.drag !== null) return null;
		const canDragBlock = (nodeId: string) => this.entriesById.has(nodeId);
		if (model.menuNodeId !== null && canDragBlock(model.menuNodeId)) {
			const pinned = blockHandleUnit(lines, derived.nodeRanges, model.menuNodeId);
			if (pinned) return pinned;
		}
		if (model.itemMenu !== null) {
			const pinned = itemHandleUnit(lines, derived.itemRanges, model.itemMenu.itemId);
			if (pinned) return pinned;
		}
		const hovered = resolveDragHandleUnit({
			lines,
			hoverRow: model.hoverRow,
			rowItemIds: derived.rowItemIds,
			itemRanges: derived.itemRanges,
			nodeRanges: derived.nodeRanges,
			canDragBlock,
		});
		if (hovered) return hovered;
		const activeId = this.props.selectedNodeId;
		if (activeId !== undefined && canDragBlock(activeId)) return blockHandleUnit(lines, derived.nodeRanges, activeId);
		return null;
	}

	/**
	 * The open slash menu, as the text of its row has it. An undo can change
	 * that text with no keystroke: the menu then follows the `/query` that is
	 * left, and is gone when the text holds none.
	 */
	get slash(): SlashSession | null {
		const slash = this.model.slash;
		if (slash === null) return null;
		const line = this.lines.find((candidate) => candidate.editable && candidate.nodeId === slash.nodeId);
		return line === undefined ? null : advanceSlashSession(slash, editorValueForLine(line.node, line));
	}

	/** The row and line that hold the caret, when an editor is open on a row that renders. */
	get editingRow(): { readonly row: number; readonly line: XmlLine } | null {
		const target = this.model.editTarget;
		if (target === null) return null;
		const row = this.lines.findIndex((line) => line.nodeId === target.nodeId && isEditingLine(target, line));
		const line = this.lines[row];
		return line === undefined ? null : { row, line };
	}

	/**
	 * The outline's active section: the last one whose open row sits at or above
	 * the top of the viewport (plus two lines), snapping to the final section once
	 * the scroller reaches the bottom. Null until the rows are measured.
	 */
	get activeSectionRow(): number | null {
		const sections = this.derived.sections;
		const metrics = this.model.rowMetrics;
		const first = sections[0];
		if (first === undefined || metrics.length === 0) return null;
		const lineHeight = metrics[0]?.lineHeight ?? LINE_HEIGHT_PX;
		const { scrollTop, viewport } = this.model;
		const threshold = scrollTop + lineHeight * 2;
		let active = first.row;
		for (const section of sections) {
			const metric = metrics[section.row];
			if (metric && metric.top <= threshold) active = section.row;
		}
		const last = sections[sections.length - 1];
		if (last !== undefined && scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2) active = last.row;
		return active;
	}

	/** The measured box of `row`, when the rows were measured. */
	metric(row: number): RowMetric | undefined {
		return this.model.rowMetrics[row] ?? undefined;
	}
}

/** The surface for one Model and one set of props. */
export const surfaceOf = (model: PromptFlowXmlModel, props: PromptFlowXmlProps): Surface => new Surface(model, props);
