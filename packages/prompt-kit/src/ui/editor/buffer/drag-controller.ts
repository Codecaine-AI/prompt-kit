// Slice: pointer-drag physics + overlays — ghost, insertion line, drop facts.
//
// Native HTML5 drag-and-drop cannot render a scaled, semi-transparent ghost
// that we control frame by frame, and it gives no reliable pointer
// coordinates on all platforms. So the drag layer is built on pointer events:
// the stream Mount `TrackDrag` owns the pointer loop and reports facts, and
// the surface draws the ghost and the insertion line from its Model with
// `DragGhost` and `DropIndicator`. Block drops resolve to a sibling boundary
// (moveNear) or a run slot (moveBlocks); ITEM drops target every list in the
// buffer (cross-list, depth via the ghost's x) through the pure helpers in
// ./drop-targeting, measured once at lift into a scroll-stable slot cache.

import { Mount, UiSchema } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

import { samePath } from "../../../document/path";
import type { XmlLine as XmlLineType } from "../../../document/render/line-model";
import { PromptDocument } from "../../domain/PromptDocument";
import {
	EDITOR_COLORS,
	EDITOR_METRICS,
	LINE_HEIGHT_PX,
	PROMPT_EDITOR_ROOT_CLASS,
	editorTypeStyle,
} from "../../surface/editor-surface";
import { XmlLine } from "../../surface/xml-highlight";
import { derivePrompt, type PromptDerived } from "./derive";
import {
	dropCommandForSlot,
	enumerateItemSlotCandidates,
	ghostAnchorY,
	ghostDepth,
	selectItemDropSlot,
	type ItemDropCommand,
	type MeasuredItemSlot,
} from "./drop-targeting";
import { promptFlowIndentForDepth } from "./node-geometry";

/** Pointer travel (px) that turns an armed handle press into a live drag:
 * below it the release stays a click (the block menu's opener). */
const DRAG_LIFT_THRESHOLD_PX = 4;
/** Height (px) of the scroller's top and bottom bands that autoscroll. */
const AUTOSCROLL_EDGE_PX = 28;
/** Scroll distance (px) per animation frame while the pointer parks in a band. */
const AUTOSCROLL_STEP_PX = 8;

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const RowRange = Schema.Struct({ start: Schema.Number, end: Schema.Number });

/** A structural block run: contiguous siblings under one parent (null = top level). */
const BlockRun = Schema.Struct({
	parentId: Schema.NullOr(Schema.String),
	fromIndex: Schema.Number,
	count: Schema.Number,
	blockIds: Schema.Array(Schema.String),
});

/** What a live drag carries and where its ghost is. */
export const DragState = Schema.Struct({
	/** A whole BLOCK (gutter grip) or one LIST ITEM run (the inline handle). */
	kind: Schema.Literals(["block", "item"]),
	/** The block's id, or the GRABBED item's own id. */
	nodeId: Schema.String,
	/** Item drags only: the containing list and the dragged run's START index. */
	listId: Schema.optional(Schema.String),
	itemIndex: Schema.optional(Schema.Number),
	/** Item drags only: how many contiguous items the drag carries. */
	itemCount: Schema.optional(Schema.Number),
	/** Item drags only: the ids of every carried item, in list order. */
	groupItemIds: Schema.optional(Schema.Array(Schema.String)),
	/** Block drags only: set when the drag carries a structural block run. */
	blockRun: Schema.optional(BlockRun),
	/** Rows the dragged unit spans at lift-off: drives dimming. */
	rowRange: RowRange,
	/** The rendered text of every carried row. */
	ghostLines: Schema.Array(Schema.String),
	/** Row count of the carried unit, for the "+N more" badge. */
	lineCount: Schema.Number,
	/** Pixel width of the grabbed row. */
	width: Schema.Number,
	/** Computed line height of the grabbed row. */
	lineHeight: Schema.Number,
	/** Pointer position (viewport coordinates). */
	x: Schema.Number,
	y: Schema.Number,
	/** Pointer offset within the grabbed row, so the ghost tracks naturally. */
	offsetX: Schema.Number,
	offsetY: Schema.Number,
});
export type DragState = typeof DragState.Type;

/** What an item drop commits: an insertion slot of any list, or a nest under an item. */
const ItemDropTarget = Schema.Union([
	Schema.Struct({ type: Schema.Literal("slot"), listId: Schema.String, slot: Schema.Number }),
	Schema.Struct({ type: Schema.Literal("nest"), listId: Schema.String, parentItemIndex: Schema.Number }),
]);

/** The boundary a live drag points at. */
export const DropTargetState = Schema.Struct({
	/** Row index the insertion line snaps above. */
	rowIndex: Schema.Number,
	/** y (viewport) of the insertion line. */
	y: Schema.Number,
	/** Indent depth of the target. */
	depth: Schema.Number,
	/** Horizontal bounds of the target row. */
	x: Schema.Number,
	width: Schema.Number,
	/** Item drags only: what release commits. */
	itemTarget: Schema.optional(ItemDropTarget),
	/** Block drags: the slot in the sibling indexing of the dragged block's parent. */
	blockSlot: Schema.optional(Schema.Number),
});
export type DropTargetState = typeof DropTargetState.Type;

/** What the surface arms on a handle press or a body move. `id` grows with each request. */
export const DragRequest = Schema.Struct({
	id: Schema.Number,
	/** The press point (viewport coordinates). */
	x: Schema.Number,
	y: Schema.Number,
	/** The caller already crossed its own threshold (body move): lift at once. */
	immediate: Schema.Boolean,
	spec: Schema.Union([
		Schema.Struct({ kind: Schema.Literal("block"), nodeId: Schema.String }),
		Schema.Struct({
			kind: Schema.Literal("blockRun"),
			parentId: Schema.NullOr(Schema.String),
			fromIndex: Schema.Number,
			count: Schema.Number,
			blockIds: Schema.Array(Schema.String),
			/** The block whose handle was grabbed (the pointer's anchor row). */
			grabbedId: Schema.String,
		}),
		Schema.Struct({
			kind: Schema.Literal("item"),
			listId: Schema.String,
			/** The item whose handle was grabbed (the pointer's anchor row). */
			itemId: Schema.String,
			/** Start index of the dragged run. */
			itemIndex: Schema.Number,
			/** Contiguous run length; omitted = 1. */
			count: Schema.optional(Schema.Number),
			/** Ids of every carried item, in list order; omitted = `[itemId]`. */
			itemIds: Schema.optional(Schema.Array(Schema.String)),
		}),
	]),
});
export type DragRequest = typeof DragRequest.Type;
type DragSpec = DragRequest["spec"];

/** What a release commits. The surface turns it into steps. */
export const DropCommit = Schema.Union([
	/** moveNearChange(prompt, tree, sourceId, targetId, side). */
	Schema.Struct({
		kind: Schema.Literal("block"),
		sourceId: Schema.String,
		targetId: Schema.String,
		side: Schema.Literals(["before", "after"]),
	}),
	/** moveBlocksStep(prompt, parentId, fromIndex, count, toSlot). */
	Schema.Struct({
		kind: Schema.Literal("blockRun"),
		parentId: Schema.NullOr(Schema.String),
		fromIndex: Schema.Number,
		count: Schema.Number,
		toSlot: Schema.Number,
	}),
	/** React's moveItems(fromListId, fromIndex, count, target). */
	Schema.Struct({
		kind: Schema.Literal("items"),
		fromListId: Schema.String,
		fromIndex: Schema.Number,
		count: Schema.Number,
		target: ItemDropTarget,
	}),
]);
export type DropCommit = typeof DropCommit.Type;

/** The facts `TrackDrag` reports. */
export const DragFact = UiSchema.TaggedEnum({
	/** Travel passed the threshold, or the request was immediate. */
	Lifted: { drag: DragState },
	/** The pointer or the target moved: at most once per animation frame. */
	Moved: { x: Schema.Number, y: Schema.Number, dropTarget: Schema.NullOr(DropTargetState) },
	/** Release after a lift. `commit` null: nothing moves. `flashIds`: what to flash. */
	Dropped: { commit: Schema.NullOr(DropCommit), flashIds: Schema.Array(Schema.String) },
	/** Escape, pointercancel, a release before the lift, or a request for no rendered unit. */
	Cancelled: {},
});
export type DragFact = typeof DragFact.Type;

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

type DragBase = Pick<
	DragState,
	"kind" | "nodeId" | "listId" | "itemIndex" | "itemCount" | "groupItemIds" | "blockRun"
>;

interface DragUnit {
	readonly base: DragBase;
	/** The carried rows: the union of every carried unit's extent. */
	readonly range: { readonly start: number; readonly end: number };
	/** The row the pointer grabbed, which seats the ghost. */
	readonly anchorRow: number;
}

/** The unit a request carries, or undefined when it names no rendered unit. */
const unitOf = (spec: DragSpec, derived: PromptDerived): DragUnit | undefined => {
	const union = (ids: ReadonlyArray<string>, ranges: ReadonlyMap<string, { start: number; end: number }>) => {
		let start = Number.POSITIVE_INFINITY;
		let end = Number.NEGATIVE_INFINITY;
		for (const id of ids) {
			const range = ranges.get(id);
			if (!range) return undefined;
			start = Math.min(start, range.start);
			end = Math.max(end, range.end);
		}
		return { start, end };
	};
	switch (spec.kind) {
		case "block": {
			const range = derived.nodeRanges.get(spec.nodeId);
			if (!range) return undefined;
			return { base: { kind: "block", nodeId: spec.nodeId }, range, anchorRow: range.start };
		}
		case "blockRun": {
			const range = union(spec.blockIds, derived.nodeRanges);
			const grabbed = derived.nodeRanges.get(spec.grabbedId);
			if (!range || !grabbed) return undefined;
			return {
				base: {
					kind: "block",
					nodeId: spec.grabbedId,
					blockRun: { parentId: spec.parentId, fromIndex: spec.fromIndex, count: spec.count, blockIds: [...spec.blockIds] },
				},
				range,
				anchorRow: grabbed.start,
			};
		}
		case "item": {
			const itemIds = spec.itemIds ?? [spec.itemId];
			const range = union(itemIds, derived.itemRanges);
			const grabbed = derived.itemRanges.get(spec.itemId);
			if (!range || !grabbed) return undefined;
			return {
				base: {
					kind: "item",
					nodeId: spec.itemId,
					listId: spec.listId,
					itemIndex: spec.itemIndex,
					itemCount: spec.count ?? 1,
					groupItemIds: [...itemIds],
				},
				range,
				anchorRow: grabbed.start,
			};
		}
	}
};

/**
 * The blocks a block drag moves among: the siblings of the dragged block or
 * run, in order. The tree holds only real siblings: `entriesById` also gives
 * each nested list its outer list's place.
 */
const siblingsOf = (derived: PromptDerived, drag: DragState) => {
	// A run can be grabbed by a row deep inside it.
	const source = derived.entriesById.get(drag.blockRun?.blockIds[0] ?? drag.nodeId);
	if (!source) return undefined;
	return derived.tree.filter((entry) => samePath(entry.parentPath, source.parentPath));
};

/**
 * What a release on `target` commits, or null when nothing moves: no entry
 * for the source, or a block put back on its own edge (React's moveNear and
 * moveBlocks made no step there).
 */
const dropCommitOf = (target: DropTargetState, source: DragState, derived: PromptDerived): DropCommit | null => {
	if (source.kind === "item") {
		if (source.listId === undefined || source.itemIndex === undefined || target.itemTarget === undefined) return null;
		return {
			kind: "items",
			fromListId: source.listId,
			fromIndex: source.itemIndex,
			count: source.itemCount ?? 1,
			target: target.itemTarget,
		};
	}
	const run = source.blockRun;
	if (run) {
		if (target.blockSlot === undefined) return null;
		if (target.blockSlot >= run.fromIndex && target.blockSlot <= run.fromIndex + run.count) return null;
		return { kind: "blockRun", parentId: run.parentId, fromIndex: run.fromIndex, count: run.count, toSlot: target.blockSlot };
	}
	const siblings = siblingsOf(derived, source);
	const sourceEntry = derived.entriesById.get(source.nodeId);
	if (!siblings || !sourceEntry) return null;
	// Which sibling starts at this row? Else the boundary after the last one.
	const before = siblings.find((sibling) => derived.nodeRanges.get(sibling.id)?.start === target.rowIndex);
	const last = siblings[siblings.length - 1];
	const commit: DropCommit | null = before
		? { kind: "block", sourceId: source.nodeId, targetId: before.id, side: "before" }
		: last
			? { kind: "block", sourceId: source.nodeId, targetId: last.id, side: "after" }
			: null;
	if (commit === null) return null;
	// The block's own edges put it back.
	const slot = commit.side === "before" ? (before?.index ?? 0) : (last?.index ?? 0) + 1;
	return slot === sourceEntry.index || slot === sourceEntry.index + 1 ? null : commit;
};

/** The ids React flashed after a drop: every carried unit. */
const flashIdsOf = (drag: DragState): ReadonlyArray<string> =>
	drag.groupItemIds ?? drag.blockRun?.blockIds ?? [drag.nodeId];

/** Whether two documents render the same units in the same rows; their texts can differ. */
const sameRows = (a: PromptDocument, b: PromptDocument): boolean => {
	if (a === b) return true;
	const before = derivePrompt(a).lines;
	const after = derivePrompt(b).lines;
	return (
		before.length === after.length &&
		before.every((line, row) => {
			const other = after[row];
			return other !== undefined && line.nodeId === other.nodeId && line.itemId === other.itemId && line.role === other.role;
		})
	);
};

const sameItemTarget = (a: ItemDropCommand | undefined, b: ItemDropCommand | undefined): boolean => {
	if (a === undefined || b === undefined) return a === b;
	if (a.type === "slot") return b.type === "slot" && a.listId === b.listId && a.slot === b.slot;
	return b.type === "nest" && a.listId === b.listId && a.parentItemIndex === b.parentItemIndex;
};

const sameDropTarget = (a: DropTargetState | null, b: DropTargetState | null): boolean =>
	a === null || b === null
		? a === b
		: a.rowIndex === b.rowIndex &&
			a.y === b.y &&
			a.depth === b.depth &&
			a.x === b.x &&
			a.width === b.width &&
			a.blockSlot === b.blockSlot &&
			sameItemTarget(a.itemTarget, b.itemTarget);

// ---------------------------------------------------------------------------
// The pointer loop (DOM: every window and document access goes through `node`)
// ---------------------------------------------------------------------------

/**
 * Item-drag targeting cache, built ONCE at lift-off. Slot y is stored relative
 * to the SCROLLER's content (viewport y is re-derived from the live scrollTop),
 * so autoscroll never invalidates a measurement and no rect is read per move.
 */
interface ItemTargeting {
	readonly slots: ReadonlyArray<MeasuredItemSlot>;
	/** Scroller's viewport top at lift (0 without a scroller). */
	readonly scrollerTop: number;
	/** Ghost left edge at lift: the x depth travel is measured from. */
	readonly liftLeft: number;
	/** Depth of the grabbed item's marker row at lift. */
	readonly sourceDepth: number;
	/** Pixel width of ONE nesting depth's indent, probed at lift. */
	readonly depthIndentPx: number;
}

type Gesture =
	| { readonly phase: "armed"; readonly release: () => void }
	| {
			readonly phase: "lifted";
			readonly drag: DragState;
			readonly targeting: ItemTargeting | null;
			readonly release: () => void;
			pointer: { x: number; y: number };
			target: DropTargetState | null;
			/** What the last fact told the surface. */
			told: { x: number; y: number; target: DropTargetState | null };
			frame: number | null;
	  };

interface DragLoop {
	readonly receive: (args: { readonly request: DragRequest | null; readonly prompt: PromptDocument }) => void;
	readonly dispose: () => void;
}

const rowElement = (rows: HTMLElement | null, row: number): HTMLElement | null =>
	rows?.querySelector<HTMLElement>(`[data-row-index="${row}"]`) ?? null;

/** Pixel width of one depth level's text indent, probed so the ch-based variables resolve as the rows render them. */
const measureDepthIndentPx = (rows: HTMLElement): number => {
	const probe = rows.ownerDocument.createElement("div");
	probe.style.position = "absolute";
	probe.style.visibility = "hidden";
	probe.style.width = promptFlowIndentForDepth(1);
	rows.appendChild(probe);
	const width = probe.getBoundingClientRect().width;
	probe.remove();
	return Number.isFinite(width) ? width : 0;
};

/**
 * React's `useXmlDrag` pointer loop on the surface's root `node`. `receive`
 * takes each new args value of the Mount; `emit` sends a fact.
 */
const followDrag = (node: HTMLElement, emit: (fact: DragFact) => void): DragLoop => {
	const view = node.ownerDocument.defaultView;
	let prompt: PromptDocument | undefined;
	let requestId: number | null | undefined;
	let gesture: Gesture | null = null;

	const rowsOf = () => node.querySelector<HTMLElement>("[data-prompt-flow-rows]");
	const scrollerOf = () => node.querySelector<HTMLElement>("[data-prompt-flow-scroll]");
	const derived = () => (prompt === undefined ? undefined : derivePrompt(prompt));

	/** Adds window listeners and returns their removal. */
	const listen = (
		target: Window,
		handlers: { readonly [K in keyof WindowEventMap]?: (event: WindowEventMap[K]) => void },
	) => {
		const entries = Object.entries(handlers) as ReadonlyArray<[string, EventListener]>;
		for (const [type, handler] of entries) target.addEventListener(type, handler);
		return () => {
			for (const [type, handler] of entries) target.removeEventListener(type, handler);
		};
	};

	const end = () => {
		const current = gesture;
		gesture = null;
		if (current === null) return;
		current.release();
		if (current.phase === "lifted" && current.frame !== null) view?.cancelAnimationFrame(current.frame);
	};

	/** Snapshot the carried rows into a drag seated at the press point. */
	const snapshot = (unit: DragUnit, lines: ReadonlyArray<XmlLineType>, x: number, y: number): DragState => {
		const rows = rowsOf();
		const rowEl = rowElement(rows, unit.anchorRow);
		const rect = rowEl?.getBoundingClientRect();
		const lineHeight = rowEl && view ? Number.parseFloat(view.getComputedStyle(rowEl).lineHeight) : LINE_HEIGHT_PX;
		// What the user SEES: each row's rendered text region (content entities
		// decoded), falling back to the model text for rows without one.
		const ghostLines: Array<string> = [];
		for (let index = unit.range.start; index <= unit.range.end; index += 1) {
			const region = rows?.querySelector<HTMLElement>(`[data-row-index="${index}"] [data-prompt-row-text]`);
			const text = region?.textContent ?? lines[index]?.text ?? "";
			ghostLines.push(text.length === 0 ? " " : text);
		}
		return {
			...unit.base,
			rowRange: { start: unit.range.start, end: unit.range.end },
			ghostLines,
			lineCount: unit.range.end - unit.range.start + 1,
			width: rect ? rect.width : 320,
			lineHeight: Number.isFinite(lineHeight) ? lineHeight : LINE_HEIGHT_PX,
			x,
			y,
			offsetX: rect ? x - rect.left : 12,
			offsetY: rect ? y - rect.top : 8,
		};
	};

	/** Measure every item boundary once, at lift. `pressed` is the drag seated at the press point. */
	const measureItemTargeting = (drag: DragState, pressed: DragState, anchorRow: number, data: PromptDerived): ItemTargeting | null => {
		const rows = rowsOf();
		if (drag.kind !== "item" || drag.listId === undefined || !rows) return null;
		const scroller = scrollerOf();
		const scrollerTop = scroller ? scroller.getBoundingClientRect().top : 0;
		const scrollTop = scroller ? scroller.scrollTop : 0;
		const candidates = enumerateItemSlotCandidates(data.lines, data.itemRanges, {
			listId: drag.listId,
			fromIndex: drag.itemIndex ?? 0,
			count: drag.itemCount ?? 1,
			rowRange: drag.rowRange,
		});
		const slots: Array<MeasuredItemSlot> = [];
		for (const candidate of candidates) {
			const rect = rowElement(rows, candidate.rowIndex)?.getBoundingClientRect();
			if (!rect) continue;
			slots.push({
				...candidate,
				y: (candidate.edge === "top" ? rect.top : rect.bottom) - scrollerTop + scrollTop,
				x: rect.left,
				width: rect.width,
			});
		}
		return {
			slots,
			scrollerTop,
			// The ghost's left at lift: the anchor row's left at the press (offsetX seats it there).
			liftLeft: pressed.x - pressed.offsetX,
			sourceDepth: data.lines[anchorRow]?.depth ?? 0,
			depthIndentPx: measureDepthIndentPx(rows),
		};
	};

	/** The boundary the pointer at (x, y) points at. */
	const dropAt = (drag: DragState, targeting: ItemTargeting | null, x: number, y: number): DropTargetState | null => {
		const rows = rowsOf();
		const data = derived();
		if (!rows || !data) return null;
		if (drag.kind === "item") {
			if (!targeting || targeting.slots.length === 0) return null;
			const scroller = scrollerOf();
			const scrollTop = scroller ? scroller.scrollTop : 0;
			// The cache speaks scroller-content y: carry the ghost's anchor into it.
			const anchorY = ghostAnchorY(y, drag.offsetY, drag.lineHeight) - targeting.scrollerTop + scrollTop;
			const depth = ghostDepth(x, drag.offsetX, targeting.liftLeft, targeting.sourceDepth, targeting.depthIndentPx);
			const winner = selectItemDropSlot(targeting.slots, anchorY, depth);
			if (!winner) return null;
			return {
				rowIndex: winner.edge === "top" ? winner.rowIndex : winner.rowIndex + 1,
				y: winner.y + targeting.scrollerTop - scrollTop,
				depth: winner.depth,
				x: winner.x,
				width: winner.width,
				itemTarget: dropCommandForSlot(winner),
			};
		}
		// Blocks: the row gap between two siblings of the dragged block's parent,
		// rects read live so wrapped rows and scrolling never desync the line.
		const siblings = siblingsOf(data, drag);
		if (!siblings || siblings.length === 0) return null;
		const candidates: Array<{ rowIndex: number; y: number; depth: number; x: number; width: number; slot: number }> = [];
		for (const sibling of siblings) {
			const range = data.nodeRanges.get(sibling.id);
			const rect = range ? rowElement(rows, range.start)?.getBoundingClientRect() : undefined;
			if (!range || !rect) continue;
			candidates.push({ rowIndex: range.start, y: rect.top, depth: sibling.depth, x: rect.left, width: rect.width, slot: sibling.index });
		}
		const last = siblings[siblings.length - 1];
		const lastRange = last ? data.nodeRanges.get(last.id) : undefined;
		const lastRect = lastRange ? rowElement(rows, lastRange.end)?.getBoundingClientRect() : undefined;
		if (last && lastRange && lastRect) {
			candidates.push({
				rowIndex: lastRange.end + 1,
				y: lastRect.bottom,
				depth: last.depth,
				x: lastRect.left,
				width: lastRect.width,
				slot: last.index + 1,
			});
		}
		// A run cannot drop into itself: only its interior boundaries go; its own
		// edges stay as the put-it-back drops.
		const run = drag.blockRun;
		let best: DropTargetState | null = null;
		let bestDistance = Number.POSITIVE_INFINITY;
		for (const candidate of candidates) {
			if (run && candidate.slot > run.fromIndex && candidate.slot < run.fromIndex + run.count) continue;
			const distance = Math.abs(candidate.y - y);
			if (distance < bestDistance) {
				bestDistance = distance;
				best = {
					rowIndex: candidate.rowIndex,
					y: candidate.y,
					depth: candidate.depth,
					x: candidate.x,
					width: candidate.width,
					blockSlot: candidate.slot,
				};
			}
		}
		return best;
	};

	/** Re-aim the lifted drag at its pointer, and tell the surface when anything changed. */
	const aim = (lifted: Extract<Gesture, { phase: "lifted" }>) => {
		const { x, y } = lifted.pointer;
		lifted.target = dropAt(lifted.drag, lifted.targeting, x, y);
		const told = lifted.told;
		if (told.x === x && told.y === y && sameDropTarget(told.target, lifted.target)) return;
		lifted.told = { x, y, target: lifted.target };
		emit(DragFact.Moved({ x, y, dropTarget: lifted.target }));
	};

	/** One animation frame: re-aim, then autoscroll while the pointer parks in an edge band. */
	const frame = () => {
		const lifted = gesture;
		if (lifted === null || lifted.phase !== "lifted") return;
		lifted.frame = null;
		aim(lifted);
		const scroller = scrollerOf();
		if (!scroller || !view) return;
		const rect = scroller.getBoundingClientRect();
		const { y } = lifted.pointer;
		const delta = y < rect.top + AUTOSCROLL_EDGE_PX ? -AUTOSCROLL_STEP_PX : y > rect.bottom - AUTOSCROLL_EDGE_PX ? AUTOSCROLL_STEP_PX : 0;
		if (delta === 0) return;
		const before = scroller.scrollTop;
		scroller.scrollTop = before + delta;
		// Pinned at a scroll limit: stop until the next pointer move.
		if (scroller.scrollTop === before) return;
		// The content moved under the parked pointer: re-aim, and keep scrolling.
		aim(lifted);
		lifted.frame = view.requestAnimationFrame(frame);
	};

	const lift = (pressed: DragState, anchorRow: number, x: number, y: number) => {
		const data = derived();
		if (!view || !data) return;
		const drag: DragState = { ...pressed, x, y };
		const targeting = measureItemTargeting(drag, pressed, anchorRow, data);
		const onMove = (event: PointerEvent) => {
			const lifted = gesture;
			if (lifted === null || lifted.phase !== "lifted") return;
			lifted.pointer = { x: event.clientX, y: event.clientY };
			if (lifted.frame === null) lifted.frame = view.requestAnimationFrame(frame);
		};
		const onUp = () => {
			const lifted = gesture;
			if (lifted === null || lifted.phase !== "lifted") return;
			// A move the frame has not aimed yet still decides the drop.
			if (lifted.frame !== null) lifted.target = dropAt(lifted.drag, lifted.targeting, lifted.pointer.x, lifted.pointer.y);
			const target = lifted.target;
			const latest = derived();
			end();
			emit(
				target === null || latest === undefined
					? DragFact.Dropped({ commit: null, flashIds: [] })
					: DragFact.Dropped({ commit: dropCommitOf(target, lifted.drag, latest), flashIds: flashIdsOf(lifted.drag) }),
			);
		};
		const onCancel = () => {
			end();
			emit(DragFact.Cancelled());
		};
		// Escape is the ONLY key that cancels: targeting clamps instead of voiding.
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") onCancel();
		};
		gesture = {
			phase: "lifted",
			drag,
			targeting,
			pointer: { x, y },
			target: null,
			told: { x, y, target: null },
			frame: null,
			release: listen(view, { pointermove: onMove, pointerup: onUp, pointercancel: onCancel, keydown: onKey }),
		};
		emit(DragFact.Lifted({ drag }));
		// The lifting move also SEATS the drop target: a one-move drag lands where it pointed.
		aim(gesture);
	};

	const arm = (request: DragRequest) => {
		const data = derived();
		if (!view || !data) return;
		const unit = unitOf(request.spec, data);
		if (!unit) {
			emit(DragFact.Cancelled());
			return;
		}
		const pressed = snapshot(unit, data.lines, request.x, request.y);
		if (request.immediate) {
			lift(pressed, unit.anchorRow, request.x, request.y);
			return;
		}
		const cancel = () => {
			end();
			emit(DragFact.Cancelled());
		};
		const onMove = (event: PointerEvent) => {
			// No button down: the release came before the listeners did.
			if ((event.buttons & 1) === 0) return cancel();
			if (Math.hypot(event.clientX - request.x, event.clientY - request.y) < DRAG_LIFT_THRESHOLD_PX) return;
			end();
			lift(pressed, unit.anchorRow, event.clientX, event.clientY);
		};
		const armedAt = view.performance.now();
		// A newer press means this one ended unseen.
		const onDown = (event: PointerEvent) => {
			if (event.timeStamp > armedAt) cancel();
		};
		gesture = {
			phase: "armed",
			release: listen(view, { pointermove: onMove, pointerup: cancel, pointercancel: cancel, pointerdown: onDown }),
		};
	};

	return {
		receive: (args) => {
			const before = prompt;
			prompt = args.prompt;
			// A lifted run is addressed by the indexes of its lift. Once other rows
			// stand in the document, they name other units: nothing may move.
			if (
				gesture?.phase === "lifted" &&
				(gesture.drag.kind === "item" || gesture.drag.blockRun !== undefined) &&
				before !== undefined &&
				!sameRows(before, prompt)
			) {
				end();
				emit(DragFact.Cancelled());
			}
			const id = args.request?.id ?? null;
			// The first args only record the request: a press that came before the
			// Mount started is not a live press.
			if (requestId === undefined) {
				requestId = id;
				return;
			}
			if (args.request === null || id === requestId) return;
			requestId = id;
			// A new request replaces any gesture in flight without a fact.
			end();
			arm(args.request);
		},
		dispose: end,
	};
};

/**
 * The drag loop on the surface's root `<section>`. It arms when `request`
 * changes to one with a new `id` (a null request or the same id does
 * nothing), lifts past the 4px threshold (at once for `immediate`), tracks
 * the pointer with window listeners that exist only while a request is armed
 * or lifted, autoscrolls the `[data-prompt-flow-scroll]` element near its
 * edges, and reports facts. Lines and ranges come from the latest `prompt`.
 */
export const TrackDrag = Mount.makeStream(
	"TrackDrag",
	{ args: { request: Schema.NullOr(DragRequest), prompt: PromptDocument } },
	(node: HTMLElement, _args, changes) =>
		Stream.callback<DragFact>((queue) =>
			Effect.gen(function* () {
				const loop = yield* Effect.acquireRelease(
					Effect.sync(() =>
						followDrag(node, (fact) => {
							Queue.offerUnsafe(queue, fact);
						}),
					),
					(loop) => Effect.sync(loop.dispose),
				);
				yield* Stream.runForEach(changes, (args) => Effect.sync(() => loop.receive(args))).pipe(Effect.forkScoped);
			}),
		),
);

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

/**
 * Floating ghost of the dragged unit: a COMPACT token, the unit's first
 * visible line (ellipsized) plus a muted "+N more" for multi-line units,
 * following the cursor at slight scale and transparency.
 */
export const DragGhost = <M>(h: Html.H<M>, drag: DragState | null) => {
	if (drag === null) return null;
	const firstLine = drag.ghostLines.find((text) => text.trim().length > 0) ?? drag.ghostLines[0] ?? "";
	const moreCount = drag.lineCount - 1;
	return h.div
		.class(`${PROMPT_EDITOR_ROOT_CLASS} pointer-events-none fixed z-50 origin-top-left font-mono`)
		.style({
			...editorTypeStyle,
			lineHeight: `${drag.lineHeight}px`,
			left: `${drag.x - drag.offsetX}px`,
			top: `${drag.y - drag.offsetY}px`,
			maxWidth: `${Math.min(drag.width, 480)}px`,
			transform: "scale(0.9)",
			opacity: "var(--prompt-editor-drag-ghost-opacity, 0.8)",
		})
		.children(
			h.div
				.class(
					"flex items-baseline gap-2 overflow-hidden rounded-[var(--ds-radius-base)] border py-1 pl-3 pr-3 shadow-[shadow:var(--ds-shadow-glass)]",
				)
				.style({ background: EDITOR_COLORS.bg, color: EDITOR_COLORS.fg, borderColor: EDITOR_COLORS.guide })
				.children(
					h.div.class("min-w-0 overflow-hidden text-ellipsis whitespace-pre").children(XmlLine(h, firstLine.trim())),
					moreCount > 0 &&
						h.span
							.class("shrink-0 whitespace-nowrap text-[length:var(--ds-font-size-micro)]")
							.style({ color: EDITOR_COLORS.lineNumber, opacity: "0.7" })
							.children(`+${moreCount} more`),
				),
		);
};

/**
 * Full-width 2px accent insertion line on the target boundary, indented to
 * the target depth's text column.
 */
export const DropIndicator = <M>(
	h: Html.H<M>,
	options: { readonly drag: DragState | null; readonly dropTarget: DropTargetState | null; readonly gutterWidth: string },
) => {
	const target = options.dropTarget;
	if (options.drag === null || target === null) return null;
	return h.div
		.attr("data-prompt-drop-indicator", "")
		.class("pointer-events-none fixed z-[var(--ds-z-overlay)] flex items-center")
		.style({
			left: `${target.x}px`,
			width: `${target.width}px`,
			top: `calc(${target.y}px - (${EDITOR_METRICS.dropLineWidth} / 2))`,
		})
		.children(
			h.div.class("flex-1").style({
				height: EDITOR_METRICS.dropLineWidth,
				// The indent guides' column math: gutter + body padding + the
				// target depth's text indent.
				marginLeft: `calc(${options.gutterWidth} + var(--ds-space-3) + ${promptFlowIndentForDepth(target.depth)})`,
				background: EDITOR_COLORS.dropLine,
				opacity: "var(--prompt-editor-drop-line-opacity, 0.95)",
			}),
		);
};
