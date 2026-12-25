// Slice: line-grid geometry — per-node row ranges, bracket indent guides,
// top-level landmark rows, and measured per-row offsets for overlays.
import { Mount } from "@effect/ui";
import { Effect, Queue, Schema, Stream } from "effect";

import { DEFAULT_INDENT, type PromptBlockNode } from "../../../index";
import { promptEditorIndentForSpaces } from "../../surface/editor-surface";
import type { XmlLine } from "../../../document/render/line-model";
import { RowMetric } from "../domain";

/**
 * Visual x-offset of a nesting depth's text column. The renderer indents with
 * DEFAULT_INDENT (four spaces) per level while the indent-width variable is
 * the visual width of TWO spaces, so one depth level advances by two indent
 * widths. Guides and the drop line MUST position through this — depth-based
 * math on the raw indent-width variable lands at half the text indent.
 */
export function promptFlowIndentForDepth(depth: number): string {
	return promptEditorIndentForSpaces(depth * DEFAULT_INDENT.length);
}

export interface NodeRange {
	start: number;
	end: number;
}

/**
 * First and last row index (in `lines`) of each node id: its own rows and the
 * rows of the blocks inside it.
 */
export function computeNodeRanges(lines: readonly XmlLine[]): Map<string, NodeRange> {
	const ranges = new Map<string, NodeRange>();
	lines.forEach((line, index) => {
		if (line.role === "gap") return;
		const existing = ranges.get(line.nodeId);
		if (!existing) ranges.set(line.nodeId, { start: index, end: index });
		else existing.end = index;
	});
	// A container's close row ends its range. A list and a field have none, so
	// blocks inside their last row come after their own rows.
	const extended = new Set<string>();
	const extend = (node: PromptBlockNode): number => {
		const id = node.id ?? "";
		const range = ranges.get(id);
		if (!range) return -1;
		if (!extended.has(id)) {
			extended.add(id);
			for (const child of blocksInside(node)) range.end = Math.max(range.end, extend(child));
		}
		return range.end;
	};
	for (const line of lines) extend(line.node);
	return ranges;
}

function blocksInside(node: PromptBlockNode): readonly PromptBlockNode[] {
	if (node.type === "field") return node.children ?? [];
	if (node.type === "bulletList" || node.type === "orderedList") return node.items.flatMap((item) => item.children ?? []);
	return [];
}

/**
 * First and last row index owned by each LIST ITEM id — the item's marker row
 * plus every row of its subtree (blocks nested in the item, nested lists and
 * their items, recursively). `computeNodeRanges` cannot provide this: item
 * rows carry the LIST's id as `nodeId`, so a list's range spans all its items
 * while the per-item extent lives only in `itemId` + the `parentNodeId`
 * chain. Item drags read these ranges for the ghost's line slice and for
 * dimming/flashing the dragged item's whole extent, which is what makes a
 * multi-line item move as one unit.
 */
export function computeItemRanges(
	lines: readonly XmlLine[],
): Map<string, NodeRange> {
	const ranges = new Map<string, NodeRange>();
	// Line-derived child → parent links (first write wins), mirroring
	// nodeRenderedLines: a nested block chains block → item → list → item …
	const parents = new Map<string, string>();
	for (const line of lines) {
		if (line.role === "gap") continue;
		const target = line.itemId ?? line.nodeId;
		if (line.parentNodeId && !parents.has(target)) {
			parents.set(target, line.parentNodeId);
		}
	}
	// The line model never records a LIST's own parent (emitList carries no
	// parentNodeId), so a list nested in an item breaks the chain right where
	// a multi-line item needs it. Recover those links structurally: every item
	// row's `node` IS its list node, whose items name their child blocks.
	for (const line of lines) {
		if (line.role !== "item") continue;
		const list = line.node;
		if (list.type !== "bulletList" && list.type !== "orderedList") continue;
		for (const item of list.items) {
			if (!item.id) continue;
			for (const child of item.children ?? []) {
				if (child.id && !parents.has(child.id)) {
					parents.set(child.id, item.id);
				}
			}
		}
	}
	lines.forEach((line, index) => {
		if (line.role === "gap") return;
		// An item's marker row opens its range …
		if (line.itemId !== undefined && !ranges.has(line.itemId)) {
			ranges.set(line.itemId, { start: index, end: index });
		}
		// … and every row extends the range of EVERY ancestor item (an already-
		// opened range in the chain is an item this row is nested under).
		const seen = new Set<string>();
		let current: string | undefined = line.itemId ?? line.nodeId;
		while (current !== undefined && !seen.has(current)) {
			const range = ranges.get(current);
			if (range && range.end < index) range.end = index;
			seen.add(current);
			current = parents.get(current);
		}
	});
	return ranges;
}

/**
 * Trims blank rows from the outside of a range used for selection paint (the
 * single-node accent range and the structural-selection ring). Blank rows
 * between visible rows remain inside the returned range so a multi-row block
 * reads as one continuous region. The HOVER wash no longer uses ranges at all
 * — it is ownership-scoped per row (see the buffer's inHighlight).
 */
export function trimPaintedNodeRange(
	lines: readonly XmlLine[],
	range: NodeRange | undefined,
): NodeRange | undefined {
	if (!range || lines.length === 0) return undefined;

	let start = Math.max(0, range.start);
	let end = Math.min(lines.length - 1, range.end);
	while (start <= end && isBlankRow(lines[start])) start += 1;
	while (end >= start && isBlankRow(lines[end])) end -= 1;

	return start <= end ? { start, end } : undefined;
}

function isBlankRow(line: XmlLine | undefined): boolean {
	return line === undefined || line.text.trim().length === 0;
}

export interface Guide {
	nodeId: string;
	start: number;
	end: number;
	depth: number;
}

/**
 * One bracket-style indent guide per container node (section / example /
 * contextUsage): a hairline from its open-tag row to its close-tag row at the
 * container's own indent level (VS Code bracket-guide idiom). Nested containers
 * are included — they are cheap and reinforce structure.
 */
export function computeGuides(
	lines: readonly XmlLine[],
	ranges: Map<string, NodeRange>,
): Guide[] {
	const guides: Guide[] = [];
	const seen = new Set<string>();
	lines.forEach((line) => {
		if (line.role !== "open") return;
		if (seen.has(line.nodeId)) return;
		seen.add(line.nodeId);
		const range = ranges.get(line.nodeId);
		if (!range || range.end <= range.start) return;
		guides.push({
			nodeId: line.nodeId,
			start: range.start,
			end: range.end,
			depth: line.depth,
		});
	});
	return guides;
}

/**
 * Row indices that open a TOP-LEVEL section-like container. These get the
 * faint landmark tint so section starts scan at a glance.
 */
export function computeLandmarks(lines: readonly XmlLine[]): Set<number> {
	const rows = new Set<number>();
	lines.forEach((line, index) => {
		if (line.role === "open" && line.depth === 0) rows.add(index);
	});
	return rows;
}

/**
 * One measure of the rows: each row's box by its `data-row-index` (null for an
 * index no row holds), and the scroller's client and scroll heights.
 */
export const RowsMeasure = Schema.Struct({
	rows: Schema.Array(Schema.NullOr(RowMetric)),
	clientHeight: Schema.Number,
	scrollHeight: Schema.Number,
});
export type RowsMeasure = typeof RowsMeasure.Type;

/**
 * Measures each row's top/height relative to the rows container, on the rows
 * container. Rows sit on a strict line grid at rest but grow when their
 * content wraps, so overlays that span multiple rows (indent guides, drop
 * insertion line) must read real offsets rather than multiplying an index by
 * a fixed pitch. Also reads the scroller (`[data-prompt-flow-scroll]` around
 * the container; zeros without one). Measures at mount, on each `lineCount`
 * change, and whenever the container or the scroller resizes, and reports a
 * measure only when it differs from the last one it reported.
 */
export const MeasureRows = Mount.makeStream(
	"MeasureRows",
	{ args: { lineCount: Schema.Number } },
	(node: HTMLElement, _args, changes) =>
		Stream.callback<RowsMeasure>(
			Effect.fnUntraced(function* (queue) {
				let last: RowsMeasure | undefined;
				const measure = () => {
					const rows: Array<RowMetric | null> = [];
					for (const row of node.querySelectorAll<HTMLElement>("[data-row-index]")) {
						const index = Number(row.dataset["rowIndex"]);
						if (!Number.isInteger(index) || index < 0) continue;
						const computedLineHeight = Number.parseFloat(getComputedStyle(row).lineHeight);
						while (rows.length < index) rows.push(null);
						rows[index] = {
							top: row.offsetTop,
							height: row.offsetHeight,
							lineHeight: Number.isFinite(computedLineHeight) ? computedLineHeight : row.offsetHeight,
						};
					}
					const scroller = node.closest<HTMLElement>("[data-prompt-flow-scroll]");
					const next: RowsMeasure = {
						rows,
						clientHeight: scroller?.clientHeight ?? 0,
						scrollHeight: scroller?.scrollHeight ?? 0,
					};
					if (last !== undefined && sameMeasure(last, next)) return;
					last = next;
					Queue.offerUnsafe(queue, next);
				};
				yield* Effect.acquireRelease(
					Effect.sync(() => {
						const observer = new ResizeObserver(measure);
						observer.observe(node);
						const scroller = node.closest("[data-prompt-flow-scroll]");
						if (scroller !== null) observer.observe(scroller);
						return observer;
					}),
					(observer) => Effect.sync(() => observer.disconnect()),
				);
				// `changes` starts with the current args: the first measure.
				yield* Stream.runForEach(changes, () => Effect.sync(measure));
			}),
		),
);

function sameMeasure(a: RowsMeasure, b: RowsMeasure): boolean {
	if (a.clientHeight !== b.clientHeight || a.scrollHeight !== b.scrollHeight) return false;
	if (a.rows.length !== b.rows.length) return false;
	for (let i = 0; i < a.rows.length; i++) {
		const x = a.rows[i];
		const y = b.rows[i];
		if (!x || !y) {
			if (x !== y) return false;
			continue;
		}
		if (x.top !== y.top || x.height !== y.height || x.lineHeight !== y.lineHeight) return false;
	}
	return true;
}
