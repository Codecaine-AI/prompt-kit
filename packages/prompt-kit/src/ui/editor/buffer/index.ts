// Slice: composition root for the Agent XML editing surface — layout + wiring
// only; row rendering, affordances, drag, and mutations live in siblings. The
// pure transitions are in ./editing, the derived surface in ./surface.
import { Command, Component, Mount, Renderer, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Duration, Effect, Layer, Option, Queue, Scheduler, Schema, Stream } from "effect";

import { PromptDocument } from "../../domain/PromptDocument";
import type { XmlLine } from "../../../document/render/line-model";
import {
	EDITOR_COLORS,
	EDITOR_METRICS,
	PROMPT_EDITOR_COLLAPSED_GUTTER_WIDTH,
	PROMPT_EDITOR_ROOT_CLASS,
	editorTypeStyle,
	promptEditorGutterWidth,
} from "../../surface/editor-surface";
import {
	EditCaret,
	INLINE_INSERT_SLOTS,
	PromptFlowInlineInsert,
	PromptFlowStagedRegion,
	PromptStep,
	PromptSteps,
	RowMetric,
	STAGED_BAR_SLOTS,
	StructuralSelection,
} from "../domain";
import type { PromptBlockNodeType as PromptBlockNodeTypeType } from "../model";
import { EmptyFlow, canHaveChildren } from "../shared";
import { caretForLineClick, caretOffsetFromPoint, lineIndentLength, textOffsetOfSelectionPoint } from "./click-caret";
import { derivePrompt } from "./derive";
import {
	DragGhost,
	DragRequest,
	DragState,
	DropCommit,
	DropIndicator,
	DropTargetState,
	TrackDrag,
	type DragFact,
} from "./drag-controller";
import {
	blockMenuConverted,
	blockMenuDuplicated,
	blockMenuRemoved,
	blockMenuRetagged,
	blurredEditor,
	cancelledPress,
	canItemIndent,
	canItemOutdent,
	claimsDocumentKey,
	claimsPaste,
	clearSurface,
	clickedGap,
	clickedRowBody,
	clickedItemRow,
	clickedRowEdge,
	clickedRowText,
	droppedDrag,
	insertAndEdit,
	itemMenuAction,
	listensForDocumentKeys,
	locatedRowCaret,
	lostEditTarget,
	movedPress,
	pasteIntoEditor,
	pickedSlashCommand,
	pressEditorKey,
	pressedBlockHandle,
	pressedDocumentKey,
	pressedItemHandle,
	pressedSurface,
	recoverEditTarget,
	replacedDocument,
	releasedPress,
	swallowedClick,
	Transition,
	updatedEditorText,
	type CommandRequest,
} from "./editing";
import type { EditorHandlers } from "./GrowTextArea";
import { InsertionSlot } from "./InsertionSlot";
import { MeasureRows, promptFlowIndentForDepth, RowsMeasure, trimPaintedNodeRange } from "./node-geometry";
import { SectionOutline } from "./SectionOutline";
import { selectedSlashCommand } from "./slash-session";
import { SLASH_MENU_LISTBOX_ID, SlashMenu, slashMenuOptionId } from "./SlashMenu";
import { InlineInsertSlot, StagedRegionView } from "./StagedRows";
import { isEditingLine, Surface, surfaceOf } from "./surface";
import { XmlRow, type XmlRowHandlers, type XmlRowState } from "./XmlRow";


/**
 * Agent XML editing surface. At rest it renders continuous, dense,
 * syntax-colored XML on a STRICT single-line grid that visually matches the
 * read-only Raw view (same mono metrics, shared highlighter). The editorial
 * layer speaks the code editor's structural vocabulary — bracket-style indent
 * guides, faint section landmarks, git-diff change-bars on hover — and never
 * card/box chrome. Drag handles, insert affordances, and inline editing only
 * appear on hover / interaction, so toggling Raw ↔ editor feels like toggling
 * editability rather than opening a different document.
 *
 * Line numbers are OFF by default: the flow renders a structured document,
 * not source code. The gutter collapses to the width the block affordances
 * need; a host that enables numbers widens it through the style variable.
 *
 * API
 * - Props: `PromptFlowXmlProps`. The parent owns `prompt` and
 *   `selectedNodeId` and writes back what the events request.
 * - Events: `RequestedPromptChange` (an edit: the next document, the node to
 *   select, the steps of ONE transaction), `RequestedSelectNode`, and
 *   `ChangedEditTarget` (the node holding the caret, for quiet panels that
 *   follow it; never selection state).
 * - Slots: `lead` (drawn above the rows inside the scroller when `hasLead`),
 *   `rail` (the last child of the positioned rows container
 *   `[data-prompt-flow-rows]`, after the rows and the indent guides: where
 *   React portaled the margin rail), `insert0`..`insert31` (inline inserts
 *   name theirs) and `bar0`..`bar31` (staged regions name their action bar's).
 *   Slot content is the parent's: its handlers send the parent's messages. A
 *   click that no element of the content handles reaches the surface as a
 *   click on its rows, so give the content's root a `click` handler (it may
 *   return `undefined`) when that must not clear the selection.
 */

// Pointer chrome that never starts a surface gesture: an OPEN inline editor's
// textarea keeps native text selection, handles and menus keep their own
// drags and clicks.
const SURFACE_GESTURE_EXCLUDE =
	'textarea, input, select, button, [contenteditable="true"], [data-prompt-affordance], [role="menu"], [role="listbox"], [data-prompt-inline-insert], [data-prompt-staged-region]';

/**
 * The controls that keep their own press: the two drag grips and an insertion
 * slot. React stopped their pointerdown on the control, so the surface never
 * heard it. Such a press arms no gesture and disarms no click swallow.
 */
const SURFACE_PRESS_KEPT =
	'[data-prompt-affordance="block-cluster"] > button, [data-prompt-affordance="item-handle"] > button, button[data-prompt-affordance="insert"]';

const ROW_TEXT = "font-mono";

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

export const PromptFlowXmlProps = Schema.Struct({
	/** The document, normalized by the editor model (`promptEditorModelFor(doc).prompt`): every node has an id. */
	prompt: PromptDocument,
	selectedNodeId: Schema.optional(Schema.String),
	/** Render the top-level section outline beside the buffer. Hosts pass false when the pane is too narrow. */
	showOutline: Schema.optional(Schema.Boolean),
	/** Staged proposals: each replaces its saved rows with red del rows and green add rows. */
	stagedRegions: Schema.optional(Schema.Array(PromptFlowStagedRegion)),
	/** Widgets in the document flow above a saved row. */
	inlineInserts: Schema.optional(Schema.Array(PromptFlowInlineInsert)),
	/**
	 * True while the host's annotate mode owns the pointer (its targeting
	 * container is active). The surface then ignores every click on its rows,
	 * gaps, scroller and handles and arms no press gesture: the host picks the
	 * target. Replaces React's DOM check for `[data-annotation-targeting="true"]`.
	 */
	targeting: Schema.optional(Schema.Boolean),
	/** True when the parent fills the `lead` slot: the surface then draws the lead wrapper. */
	hasLead: Schema.optional(Schema.Boolean),
	/**
	 * Changes when the parent replaces the document with another version of it.
	 * That ends the edit session: its row may be gone, or be another item's now.
	 * An undo is no replacement: it keeps the number, and the caret recovers.
	 */
	documentVersion: Schema.optional(Schema.Number),
});
export type PromptFlowXmlProps = typeof PromptFlowXmlProps.Type;

/** Where the caret is: a node, the item for a list, the caret to seat on mount, and its placement's id. */
const EditTargetState = Schema.Struct({
	nodeId: Schema.String,
	itemIndex: Schema.optional(Schema.Number),
	caret: Schema.optional(EditCaret),
	/** Grows with every placement: it keys the editor, so each move re-seats the caret once. */
	seq: Schema.Number,
});

/** The line a press hit. Its row number can be out of date when the press is handled: the blur that came with it can drop rows. */
export const PressedLine = Schema.Struct({
	nodeId: Schema.String,
	itemId: Schema.optional(Schema.String),
	role: Schema.String,
});
export type PressedLine = typeof PressedLine.Type;

/** The plain press on the rows: an object-selection drag, or a move of the structural selection. */
const PressGesture = Schema.Union([
	Schema.TaggedStruct("Select", {
		anchorRow: Schema.Number,
		/** The pressed unit (the item, else the block); null on a gap. */
		anchorUnitKey: Schema.NullOr(Schema.String),
		/** True once the pointer crossed a unit boundary (structural mode). */
		active: Schema.Boolean,
	}),
	Schema.TaggedStruct("Move", { startX: Schema.Number, startY: Schema.Number, row: Schema.Number }),
]);

export const PromptFlowXmlModel = Schema.Struct({
	/** The parent's document version (`documentVersion`) that the edit session belongs to. */
	documentVersion: Schema.optional(Schema.Number),
	editTarget: Schema.NullOr(EditTargetState),
	editSeq: Schema.Number,
	/** The live caret as the last `input` or claimed key reported it: what caret recovery remembers. */
	lastCaret: Schema.NullOr(Schema.Number),
	caretRecovery: Schema.Array(
		Schema.Struct({ nodeId: Schema.String, itemIndex: Schema.optional(Schema.Number), caret: Schema.optional(EditCaret) }),
	),
	hoverNodeId: Schema.NullOr(Schema.String),
	/** The hovered LIST ITEM: item rows carry the list's id, so the node id alone cannot name one bullet. */
	hoverItemId: Schema.NullOr(Schema.String),
	/** The row under the pointer: the input to the drag-handle resolution. */
	hoverRow: Schema.NullOr(Schema.Number),
	/**
	 * The pointer entered a row and has not left one since. A row that then
	 * reports an enter did not get the pointer by a move: a render replaced the
	 * row under a still pointer, and the browser hit-tested again.
	 */
	pointerInRow: Schema.Boolean,
	menuNodeId: Schema.NullOr(Schema.String),
	itemMenu: Schema.NullOr(Schema.Struct({ listId: Schema.String, itemId: Schema.String, itemIndex: Schema.Number })),
	slash: Schema.NullOr(
		Schema.Struct({
			nodeId: Schema.String,
			itemIndex: Schema.optional(Schema.Number),
			query: Schema.String,
			selectedIndex: Schema.Number,
		}),
	),
	structuralSelection: Schema.NullOr(StructuralSelection),
	/** The ids of the units that `structuralSelection` holds: they find the run again when the document changes. */
	structuralUnitIds: Schema.Array(Schema.String),
	/** The item a future shift-click extends from. */
	itemAnchor: Schema.NullOr(Schema.Struct({ listId: Schema.String, index: Schema.Number })),
	/** A clicked writing position: local until its first edit. */
	pendingInsertion: Schema.NullOr(Schema.Struct({ base: PromptDocument, prompt: PromptDocument, step: PromptStep })),
	/** The marker a conversion swallowed, and the placement it produced: Backspace there gives it back. */
	undoMarker: Schema.NullOr(Schema.Struct({ nodeId: Schema.String, literal: Schema.String, seq: Schema.Number })),
	press: Schema.NullOr(PressGesture),
	/** Swallow the next click: the release click of a gesture that just made a selection. */
	suppressClick: Schema.Boolean,
	dragRequest: Schema.NullOr(DragRequest),
	dragSeq: Schema.Number,
	drag: Schema.NullOr(DragState),
	dropTarget: Schema.NullOr(DropTargetState),
	flashIds: Schema.NullOr(Schema.Array(Schema.String)),
	rowMetrics: Schema.Array(Schema.NullOr(RowMetric)),
	viewport: Schema.Struct({ clientHeight: Schema.Number, scrollHeight: Schema.Number }),
	scrollTop: Schema.Number,
});
export type PromptFlowXmlModel = typeof PromptFlowXmlModel.Type;

const Point = { x: Schema.Number, y: Schema.Number };

/** A block type the insert palette and the block menu offer. */
const PromptBlockNodeType = Schema.Literals([
	"section",
	"paragraph",
	"bulletList",
	"orderedList",
	"field",
	"codeBlock",
	"example",
	"raw",
	"contextUsage",
]) satisfies Schema.Schema<PromptBlockNodeTypeType>;

export const PromptFlowXmlMessage = UiSchema.TaggedEnum({
	// The surface, the scroller and the rows container.
	ClickedSurface: {},
	ClickedScroller: Point,
	CompletedResolveScrollerClick: { below: Schema.Boolean },
	ScrolledBuffer: { top: Schema.Number },
	MeasuredRows: { measure: RowsMeasure },
	LeftRows: {},
	ClickedInsertAtStart: {},
	ClickedInsertAtEnd: {},
	ClickedEmptyInsert: { type: PromptBlockNodeType },
	ClickedOutlineSection: { row: Schema.Number },
	PressedStagedBar: {},
	// Rows.
	EnteredRow: { row: Schema.Number },
	LeftRow: {},
	ClickedGap: { row: Schema.Number },
	ClickedRowBody: { row: Schema.Number, shift: Schema.Boolean },
	ClickedRowText: { row: Schema.Number, ...Point, shift: Schema.Boolean },
	CompletedLocateRowCaret: { row: Schema.Number, offset: Schema.NullOr(Schema.Number), selecting: Schema.Boolean },
	ClickedRowEdge: { row: Schema.Number, edge: Schema.Literals(["start", "end"]), shift: Schema.Boolean },
	/** A click on an item row that no child of the row handles: its gutter and bare areas. */
	ClickedItemRow: { row: Schema.Number, shift: Schema.Boolean },
	// The editor.
	UpdatedEditorText: {
		value: Schema.String,
		selectionStart: Schema.NullOr(Schema.Number),
		selectionEnd: Schema.NullOr(Schema.Number),
	},
	PressedEditorKey: {
		key: Schema.String,
		shift: Schema.Boolean,
		ctrl: Schema.Boolean,
		alt: Schema.Boolean,
		meta: Schema.Boolean,
		selectionStart: Schema.NullOr(Schema.Number),
		selectionEnd: Schema.NullOr(Schema.Number),
	},
	BlurredEditor: { seq: Schema.Number },
	PastedIntoEditor: { text: Schema.String },
	CompletedReadEditorSelection: {
		text: Schema.String,
		editor: Schema.NullOr(Schema.Struct({ value: Schema.String, start: Schema.Number, end: Schema.Number })),
	},
	LostEditTarget: {},
	ReplacedDocument: {},
	// The slash menu.
	PickedSlashCommand: { commandId: Schema.Literals(["text", "section", "bullets", "steps", "code"]) },
	RequestedSlashIndex: { index: Schema.Number },
	RequestedDismissSlash: {},
	// Handles and menus.
	PressedBlockHandle: { row: Schema.Number, ...Point, button: Schema.Number },
	ToggledBlockMenu: { row: Schema.Number },
	RequestedCloseBlockMenu: { row: Schema.Number },
	RequestedDuplicateBlockMenu: { row: Schema.Number },
	RequestedRemoveBlockMenu: { row: Schema.Number },
	RequestedRetagBlockMenu: { row: Schema.Number, tag: Schema.String },
	RequestedInsertChildBlockMenu: { row: Schema.Number, type: PromptBlockNodeType },
	RequestedConvertBlockMenu: { row: Schema.Number, type: Schema.Literals(["bulletList", "orderedList"]) },
	PressedItemHandle: { row: Schema.Number, ...Point, button: Schema.Number },
	ToggledItemMenu: { row: Schema.Number },
	DismissedItemMenu: { row: Schema.Number },
	ClickedDuplicateItem: { row: Schema.Number },
	ClickedIndentItem: { row: Schema.Number },
	ClickedOutdentItem: { row: Schema.Number },
	ClickedRemoveItem: { row: Schema.Number },
	// The document's keys.
	PressedDocumentKey: {
		key: Schema.String,
		shift: Schema.Boolean,
		ctrl: Schema.Boolean,
		alt: Schema.Boolean,
		meta: Schema.Boolean,
		editable: Schema.Boolean,
	},
	// TrackPress.
	PressedSurface: { row: Schema.NullOr(Schema.Number), line: Schema.optional(PressedLine), ...Point },
	MovedPress: { row: Schema.Number, clampedRow: Schema.Number, ...Point },
	ReleasedPress: {
		selection: Schema.NullOr(Schema.Struct({ row: Schema.Number, from: Schema.Number, to: Schema.Number })),
	},
	CancelledPress: {},
	// TrackDrag.
	LiftedDrag: { drag: DragState },
	MovedDrag: { ...Point, dropTarget: Schema.NullOr(DropTargetState) },
	DroppedDrag: { commit: Schema.NullOr(DropCommit), flashIds: Schema.Array(Schema.String) },
	CancelledDrag: {},
	CompletedWaitBeforeFlashEnd: {},
});
export type PromptFlowXmlMessage = typeof PromptFlowXmlMessage.Type;

export const PromptFlowXmlEvents = UiSchema.TaggedEnum({
	/** An edit. `selectedNodeId` is undefined for a commit made while a caret session is live (caret-first). */
	RequestedPromptChange: {
		prompt: PromptDocument,
		selectedNodeId: Schema.optional(Schema.String),
		steps: Schema.optional(PromptSteps),
	},
	/** Select a node; `nodeId` undefined clears the selection. */
	RequestedSelectNode: { nodeId: Schema.optional(Schema.String) },
	/** The node that holds the caret changed; undefined when no editor is open. */
	ChangedEditTarget: { nodeId: Schema.optional(Schema.String) },
});
export type PromptFlowXmlEvents = typeof PromptFlowXmlEvents.Type;

const Message = PromptFlowXmlMessage;

// ---------------------------------------------------------------------------
// Refs and Commands
// ---------------------------------------------------------------------------

const RootRef = Html.ref("PromptFlowXml.root", "section");
const ScrollerRef = Html.ref("PromptFlowXml.scroller", "div");

const lookupRoot = Renderer.Refs.use((refs) => refs.lookup(RootRef));

/**
 * Measures a click on a row's text: the caret offset under the point (null
 * when the point holds no text, which means "end"), and whether a native
 * selection is live (a drag-release, not a caret click).
 */
export const LocateRowCaret = Command.make(
	"LocateRowCaret",
	{ args: { row: Schema.Number, x: Schema.Number, y: Schema.Number } },
	({ row, x, y }) =>
		Effect.map(lookupRoot, (root) => {
			if (Option.isNone(root)) return Message.CompletedLocateRowCaret({ row, offset: null, selecting: false });
			const content = root.value.querySelector(`[data-row-index="${row}"] [data-prompt-row-content]`);
			const selection = root.value.ownerDocument.getSelection();
			const selecting = selection !== null && !selection.isCollapsed;
			const offset = content instanceof HTMLElement ? (caretOffsetFromPoint(content, x, y) ?? null) : null;
			return Message.CompletedLocateRowCaret({ row, offset, selecting });
		}),
);

/** Whether a click on the scroller's own padding landed below the last row, with no native selection live. */
export const ResolveScrollerClick = Command.make(
	"ResolveScrollerClick",
	{ args: { y: Schema.Number } },
	({ y }) =>
		Effect.map(lookupRoot, (root) => {
			if (Option.isNone(root)) return Message.CompletedResolveScrollerClick({ below: false });
			if (root.value.ownerDocument.getSelection()?.isCollapsed === false) {
				return Message.CompletedResolveScrollerClick({ below: false });
			}
			const rows = root.value.querySelector("[data-prompt-flow-rows]");
			const below = rows === null || y >= rows.getBoundingClientRect().bottom;
			return Message.CompletedResolveScrollerClick({ below });
		}),
);

/** Reads the open editor's value and selection, for a paste the surface took over. */
export const ReadEditorSelection = Command.make(
	"ReadEditorSelection",
	{ args: { text: Schema.String } },
	({ text }) =>
		Effect.map(lookupRoot, (root) => {
			const textarea = Option.isSome(root) ? root.value.querySelector("textarea") : null;
			return Message.CompletedReadEditorSelection({
				text,
				editor:
					textarea === null
						? null
						: { value: textarea.value, start: textarea.selectionStart, end: textarea.selectionEnd },
			});
		}),
);

/** Smooth-scrolls the buffer to `top` (the outline's jump). */
export const ScrollBufferTo = Command.make("ScrollBufferTo", { args: { top: Schema.Number } }, ({ top }) =>
	Effect.map(Renderer.Refs.use((refs) => refs.lookup(ScrollerRef)), (scroller) => {
		if (Option.isSome(scroller)) scroller.value.scrollTo({ top, behavior: "smooth" });
		return Component.noop;
	}),
);

/** Waits out the drop flash. A new drop restarts the wait. */
export const WaitBeforeFlashEnd = Command.make(
	"WaitBeforeFlashEnd",
	{ args: { millis: Schema.Number }, mode: "switch" },
	({ millis }) => Effect.sleep(Duration.millis(millis)).pipe(Effect.as(Message.CompletedWaitBeforeFlashEnd())),
);

const toCommand = (request: CommandRequest) => {
	switch (request._tag) {
		case "LocateRowCaret":
			return LocateRowCaret.make({ row: request.row, x: request.x, y: request.y });
		case "ResolveScrollerClick":
			return ResolveScrollerClick.make({ y: request.y });
		case "ReadEditorSelection":
			return ReadEditorSelection.make({ text: request.text });
		case "WaitBeforeFlashEnd":
			return WaitBeforeFlashEnd.make({ millis: request.millis });
	}
};

// ---------------------------------------------------------------------------
// TrackPress
// ---------------------------------------------------------------------------

/** What `TrackPress` reports. */
export const PressFact = UiSchema.TaggedEnum({
	/** A press inside the rows. `row` null: it arms nothing (a modifier, chrome, host targeting, no row). */
	Pressed: { row: Schema.NullOr(Schema.Number), line: Schema.optional(PressedLine), x: Schema.Number, y: Schema.Number },
	/** The pointer moved while the press is down: the row under it, and the row clamped into the document. */
	Moved: { row: Schema.Number, clampedRow: Schema.Number, x: Schema.Number, y: Schema.Number },
	/**
	 * The release, with the native selection when it lay inside ONE editable
	 * row. Its ranges are then gone and the release click is swallowed.
	 */
	Released: {
		selection: Schema.NullOr(Schema.Struct({ row: Schema.Number, from: Schema.Number, to: Schema.Number })),
	},
	/** Escape while the press is down. */
	Cancelled: {},
});
export type PressFact = typeof PressFact.Type;

/**
 * The row whose vertical band contains `y` (rows-container coordinates). With
 * `clamp`, a point above every row resolves to the first row and one below
 * every row to the last; without it, misses return -1.
 */
function hitTestRow(rows: HTMLElement, y: number, clamp: boolean): number {
	let hit = -1;
	let firstRow = -1;
	let firstTop = Number.POSITIVE_INFINITY;
	let lastRow = -1;
	let lastBottom = Number.NEGATIVE_INFINITY;
	for (const row of rows.querySelectorAll<HTMLElement>("[data-row-index]")) {
		const index = Number(row.dataset["rowIndex"]);
		if (Number.isNaN(index)) continue;
		const top = row.offsetTop;
		const bottom = top + row.offsetHeight;
		if (top < firstTop) {
			firstTop = top;
			firstRow = index;
		}
		if (bottom > lastBottom) {
			lastBottom = bottom;
			lastRow = index;
		}
		if (y >= top && y < bottom) hit = index;
	}
	if (hit >= 0 || !clamp) return hit;
	if (y < firstTop) return firstRow;
	if (y >= lastBottom) return lastRow;
	return hit;
}

/**
 * WITHIN-UNIT drag release: a native highlight confined to ONE editable row,
 * as carets in the row's editable value. Null when it cannot be mapped:
 * endpoints in different rows, element-boundary endpoints, a row that is not
 * editable, or an empty range.
 */
function selectionInOneRow(
	rows: HTMLElement,
	selection: Selection,
	lines: ReadonlyArray<XmlLine>,
): { readonly row: number; readonly from: number; readonly to: number } | null {
	if (selection.isCollapsed || selection.rangeCount === 0) return null;
	const range = selection.getRangeAt(0);
	const contentOf = (node: Node): HTMLElement | null => {
		const element = node instanceof HTMLElement ? node : node.parentElement;
		return element?.closest<HTMLElement>("[data-prompt-row-content]") ?? null;
	};
	const content = contentOf(range.startContainer);
	if (!content || content !== contentOf(range.endContainer) || !rows.contains(content)) return null;
	const row = Number(content.closest<HTMLElement>("[data-row-index]")?.dataset["rowIndex"]);
	if (Number.isNaN(row)) return null;
	const line = lines[row];
	if (!line?.editable) return null;
	const startText = textOffsetOfSelectionPoint(content, range.startContainer, range.startOffset);
	const endText = textOffsetOfSelectionPoint(content, range.endContainer, range.endOffset);
	if (startText === undefined || endText === undefined) return null;
	// Item rows and tag rows render content-only text; every other row
	// renders its full line, whose leading indent is not part of the value.
	const sectionTag = line.role === "open" && line.node.type === "section";
	const prefix = line.role === "item" || sectionTag ? 0 : lineIndentLength(line);
	const from = caretForLineClick(line, Math.min(startText, endText), prefix);
	const to = caretForLineClick(line, Math.max(startText, endText), prefix);
	return from === to ? null : { row, from, to };
}

/**
 * The plain press on the rows, from the surface's flex wrapper: React's
 * surface pointerdown and the two window-listener effects. It applies the
 * press guards from the DOM (button 0, no shift or alt, inside the rows, not
 * on interactive chrome, not while the host is targeting), resolves the row, and while
 * the press is down reports each move, the release (mapping a native
 * highlight in one row) and Escape. While `structural` is true it clears the
 * native selection on each move: the run replaces it.
 */
export const TrackPress = Mount.makeStream(
	"TrackPress",
	{ args: { prompt: PromptDocument, structural: Schema.Boolean, targeting: Schema.Boolean } },
	(node: HTMLElement, first, changes) =>
		Stream.callback<PressFact>((queue) =>
			Effect.gen(function* () {
				let args = first;
				yield* Stream.runForEach(changes, (next) =>
					Effect.sync(() => {
						args = next;
					}),
				).pipe(Effect.forkScoped);
				const view = node.ownerDocument.defaultView;
				const send = (fact: PressFact) => {
					Queue.offerUnsafe(queue, fact);
				};
				const rowsOf = () => node.querySelector<HTMLElement>("[data-prompt-flow-rows]");
				// React's suppressClickRef, for the release that opens the editor on a
				// highlight. React armed it at that release. No release click came to
				// use it up (React had replaced the row under the pointer by then), so
				// it stayed armed. The next click on the surface was swallowed, unless
				// a press the surface heard came first. Here the release click does
				// come: it is swallowed below, and this arms after it.
				let swallowNextClick = false;
				const surface = node.closest(`.${PROMPT_EDITOR_ROOT_CLASS}`) ?? node;
				const onClick = (click: MouseEvent) => {
					if (!swallowNextClick || !(click.target instanceof Node) || !surface.contains(click.target)) return;
					swallowNextClick = false;
					click.stopPropagation();
					click.preventDefault();
				};
				let stopTracking = () => {};
				const track = () => {
					const onMove = (event: PointerEvent) => {
						const rows = rowsOf();
						if (rows === null) return;
						const y = event.clientY - rows.getBoundingClientRect().top;
						const clampedRow = hitTestRow(rows, y, true);
						// The structural band replaces the native selection while it is live.
						if (args.structural && clampedRow >= 0) view?.getSelection()?.removeAllRanges();
						send(PressFact.Moved({ row: hitTestRow(rows, y, false), clampedRow, x: event.clientX, y: event.clientY }));
					};
					const onUp = () => {
						stopTracking();
						const rows = rowsOf();
						const selection = view?.getSelection() ?? null;
						const mapped =
							rows !== null && selection !== null
								? selectionInOneRow(rows, selection, derivePrompt(args.prompt).lines)
								: null;
						if (mapped !== null && view !== null) {
							// The textarea owns the range now: the dead DOM highlight retires,
							// and the release click must not reach the row's own click (React
							// swallowed it in the section's capture phase). The host hears
							// clicks on the document, so a window capture listener runs first;
							// the click follows this pointerup in the same task.
							selection?.removeAllRanges();
							const swallow = (click: MouseEvent) => {
								click.stopPropagation();
								click.preventDefault();
							};
							view.addEventListener("click", swallow, { capture: true, once: true });
							view.setTimeout(() => {
								view.removeEventListener("click", swallow, { capture: true });
								swallowNextClick = true;
							}, 0);
						}
						send(PressFact.Released({ selection: mapped }));
					};
					const onKey = (event: KeyboardEvent) => {
						if (event.key === "Escape") send(PressFact.Cancelled());
					};
					view?.addEventListener("pointermove", onMove);
					view?.addEventListener("pointerup", onUp);
					view?.addEventListener("keydown", onKey);
					stopTracking = () => {
						view?.removeEventListener("pointermove", onMove);
						view?.removeEventListener("pointerup", onUp);
						view?.removeEventListener("keydown", onKey);
						stopTracking = () => {};
					};
				};
				const onDown = (event: PointerEvent) => {
					const rows = rowsOf();
					const target = event.target instanceof HTMLElement ? event.target : null;
					if (rows === null || target === null || !rows.contains(target)) return;
					if (target.closest(SURFACE_PRESS_KEPT) !== null) return;
					// A fresh press disarms a stale release-click swallow.
					swallowNextClick = false;
					stopTracking();
					const ignored =
						event.button !== 0 ||
						event.shiftKey ||
						event.altKey ||
						args.targeting ||
						target.closest(SURFACE_GESTURE_EXCLUDE) !== null;
					let row = ignored ? -1 : Number(target.closest<HTMLElement>("[data-row-index]")?.dataset["rowIndex"]);
					// Presses on the container's own padding still anchor, by vertical
					// position. A press in the parent's content there (the rail slot)
					// is the parent's: React's portal never sent it to the surface.
					if (!ignored && Number.isNaN(row)) {
						row = target === rows ? hitTestRow(rows, event.clientY - rows.getBoundingClientRect().top, false) : -1;
					}
					if (row < 0) {
						send(PressFact.Pressed({ row: null, x: event.clientX, y: event.clientY }));
						return;
					}
					const line = derivePrompt(args.prompt).lines[row];
					send(
						PressFact.Pressed({
							row,
							line: line && { nodeId: line.nodeId, itemId: line.itemId, role: line.role },
							x: event.clientX,
							y: event.clientY,
						}),
					);
					track();
				};
				yield* Effect.acquireRelease(
					Effect.sync(() => {
						node.addEventListener("pointerdown", onDown);
						// On the window, in the capture phase: before the row hears the click.
						view?.addEventListener("click", onClick, { capture: true });
					}),
					() =>
						Effect.sync(() => {
							node.removeEventListener("pointerdown", onDown);
							view?.removeEventListener("click", onClick, { capture: true });
							stopTracking();
						}),
				);
			}),
		),
);

const pressMessage = (fact: PressFact): PromptFlowXmlMessage => {
	switch (fact._tag) {
		case "Pressed":
			return Message.PressedSurface({ row: fact.row, line: fact.line, x: fact.x, y: fact.y });
		case "Moved":
			return Message.MovedPress({ row: fact.row, clampedRow: fact.clampedRow, x: fact.x, y: fact.y });
		case "Released":
			return Message.ReleasedPress({ selection: fact.selection });
		case "Cancelled":
			return Message.CancelledPress();
	}
};

const dragMessage = (fact: DragFact): PromptFlowXmlMessage => {
	switch (fact._tag) {
		case "Lifted":
			return Message.LiftedDrag({ drag: fact.drag });
		case "Moved":
			return Message.MovedDrag({ x: fact.x, y: fact.y, dropTarget: fact.dropTarget });
		case "Dropped":
			return Message.DroppedDrag({ commit: fact.commit, flashIds: fact.flashIds });
		case "Cancelled":
			return Message.CancelledDrag();
	}
};

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

const PromptFlowXmlDef = Html.component({
	name: "PromptFlowXml",
	props: PromptFlowXmlProps,
	model: PromptFlowXmlModel,
	message: PromptFlowXmlMessage,
	events: PromptFlowXmlEvents,
	slots: ["lead", "rail", ...INLINE_INSERT_SLOTS, ...STAGED_BAR_SLOTS],
	// Hover, focus, gestures and measures never survive history.
	restore: false,
});

const init = ({ props }: { readonly props: PromptFlowXmlProps }): PromptFlowXmlModel => ({
	documentVersion: props.documentVersion,
	editTarget: null,
	editSeq: 0,
	lastCaret: null,
	caretRecovery: [],
	hoverNodeId: null,
	hoverItemId: null,
	hoverRow: null,
	pointerInRow: false,
	menuNodeId: null,
	itemMenu: null,
	slash: null,
	structuralSelection: null,
	structuralUnitIds: [],
	itemAnchor: null,
	pendingInsertion: null,
	undoMarker: null,
	press: null,
	suppressClick: false,
	dragRequest: null,
	dragSeq: 0,
	drag: null,
	dropTarget: null,
	flashIds: null,
	rowMetrics: [],
	viewport: { clientHeight: 0, scrollHeight: 0 },
	scrollTop: 0,
});

const sameFields = (a: PromptFlowXmlModel, b: PromptFlowXmlModel): boolean => {
	for (const key of Object.keys(a) as Array<keyof PromptFlowXmlModel>) {
		if (a[key] !== b[key]) return false;
	}
	return true;
};

type Dollar = Component.Update<PromptFlowXmlModel, PromptFlowXmlMessage, PromptFlowXmlEvents, PromptFlowXmlProps>;

/** Runs `f` on a transition of this call and turns what it did into a step. */
const transition = ($: Dollar, f: (t: Transition) => void) => {
	const t = new Transition($.model, $.props);
	f(t);
	const { model, events, commands } = t.finish();
	if (events.length === 0 && commands.length === 0 && sameFields(model, $.model)) return $.model;
	const step = $.set(model).emit(...events);
	return commands.length === 0 ? step : step.run(...commands.map(toCommand));
};

/** Input of the open editor. Once the parent replaced the document it belongs to the old text: the edit session ends instead. */
const typed = ($: Dollar, f: (t: Transition) => void) =>
	transition($, $.props.documentVersion === $.model.documentVersion ? f : replacedDocument);

/** A click that a live gesture's release swallows, and that the host owns while it is targeting. */
const click = ($: Dollar, f: (t: Transition) => void) =>
	transition($, (t) => {
		if (t.props.targeting === true) return;
		if (swallowedClick(t)) return;
		f(t);
	});

/** The row the message names, when it renders. */
const lineAt = ($: Dollar, row: number): XmlLine | undefined => surfaceOf($.model, $.props).lines[row];


// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------

type H = Html.H<PromptFlowXmlMessage>;

/** Whether `index` lies in `range`. */
const within = (range: { readonly start: number; readonly end: number } | undefined, index: number): boolean =>
	range !== undefined && index >= range.start && index <= range.end;

/** The ONE handlers object every row shares: each function takes the row index. */
const rowHandlers = (model: PromptFlowXmlModel, props: PromptFlowXmlProps, surface: Surface): XmlRowHandlers<PromptFlowXmlMessage> => {
	const editor: EditorHandlers<PromptFlowXmlMessage> = {
		updatedText: ({ value, selectionStart, selectionEnd }) =>
			Message.UpdatedEditorText({ value, selectionStart, selectionEnd }),
		pressedKey: (payload) => {
			const facts = {
				key: payload.key,
				shift: payload.shift,
				ctrl: payload.ctrl,
				alt: payload.alt,
				meta: payload.meta,
				selectionStart: payload.selectionStart,
				selectionEnd: payload.selectionEnd,
			};
			// The handler decides at once whether the surface claims the key (its
			// default is then cancelled); `update` runs the same chain again.
			return pressEditorKey(new Transition(model, props), { ...facts, composing: payload.composing })
				? Message.PressedEditorKey(facts)
				: undefined;
		},
		blurred: Message.BlurredEditor({ seq: model.editTarget?.seq ?? -1 }),
		pasted: (text) => (claimsPaste(surface, text) ? Message.PastedIntoEditor({ text }) : undefined),
	};
	const handlers = {
		// React's item-row capture handler: a shift-click anywhere on an item row
		// extends the item range (XmlRow binds it on item rows' own `click`).
		clickedItemRow: (row: number, shift: boolean) => Message.ClickedItemRow({ row, shift }),
		enteredRow: (row: number) => Message.EnteredRow({ row }),
		leftRow: Message.LeftRow(),
		clickedGap: (row) => Message.ClickedGap({ row }),
		clickedBody: (row, shift) => Message.ClickedRowBody({ row, shift }),
		clickedText: (row, { x, y, shift }) => Message.ClickedRowText({ row, x, y, shift }),
		clickedEdge: (row, edge, shift) => Message.ClickedRowEdge({ row, edge, shift }),
		editor,
		pressedBlockHandle: (row, { x, y, button }) => Message.PressedBlockHandle({ row, x, y, button }),
		toggledBlockMenu: (row) => Message.ToggledBlockMenu({ row }),
		blockMenu: {
			closed: (row) => Message.RequestedCloseBlockMenu({ row }),
			duplicated: (row) => Message.RequestedDuplicateBlockMenu({ row }),
			removed: (row) => Message.RequestedRemoveBlockMenu({ row }),
			retagged: (row, tag) => Message.RequestedRetagBlockMenu({ row, tag }),
			insertedChild: (row, type) => Message.RequestedInsertChildBlockMenu({ row, type }),
			converted: (row, type) => Message.RequestedConvertBlockMenu({ row, type }),
		},
		pressedItemHandle: (row, { x, y, button }) => Message.PressedItemHandle({ row, x, y, button }),
		toggledItemMenu: (row) => Message.ToggledItemMenu({ row }),
		itemMenu: {
			closed: (row) => Message.DismissedItemMenu({ row }),
			duplicated: (row) => Message.ClickedDuplicateItem({ row }),
			indented: (row) => Message.ClickedIndentItem({ row }),
			outdented: (row) => Message.ClickedOutdentItem({ row }),
			removed: (row) => Message.ClickedRemoveItem({ row }),
		},
	} satisfies XmlRowHandlers<PromptFlowXmlMessage>;
	return handlers;
};

/** The highlighted unit: the edit target, else the dragged unit, else the hovered one, each scoped to its own kind. */
const highlightUnitOf = (surface: Surface): { readonly kind: "item" | "node"; readonly id: string } | null => {
	const { model } = surface;
	const target = model.editTarget;
	if (target !== null) {
		if (target.itemIndex !== undefined) {
			const marker = surface.lines.find(
				(line) => line.role === "item" && line.nodeId === target.nodeId && line.itemIndex === target.itemIndex,
			);
			if (marker?.itemId) return { kind: "item", id: marker.itemId };
		}
		return { kind: "node", id: target.nodeId };
	}
	if (model.drag !== null) return { kind: model.drag.kind === "item" ? "item" : "node", id: model.drag.nodeId };
	if (model.hoverItemId !== null) return { kind: "item", id: model.hoverItemId };
	if (model.hoverNodeId !== null) return { kind: "node", id: model.hoverNodeId };
	return null;
};

/** The flash's row band: the union of the landed ids' extents. */
const flashRangeOf = (surface: Surface): { readonly start: number; readonly end: number } | undefined => {
	const ids = surface.model.flashIds;
	if (ids === null) return undefined;
	const { nodeRanges, itemRanges } = surface.derived;
	let start = Number.POSITIVE_INFINITY;
	let end = Number.NEGATIVE_INFINITY;
	for (const id of ids) {
		const range = nodeRanges.get(id) ?? itemRanges.get(id);
		if (!range) continue;
		start = Math.min(start, range.start);
		end = Math.max(end, range.end);
	}
	return end >= start ? { start, end } : undefined;
};

/** The rows, with the inline inserts above them and the staged regions in place of the rows they replace. */
const Rows = PromptFlowXmlDef.fragment((h, model: PromptFlowXmlModel, surface: Surface, gutterWidth: string) => {
	const props = surface.props;
	const { lines, derived } = surface;
	const on = rowHandlers(model, props, surface);
	const usedSlots = new Set<string>();
	// A slot is placed once per render: the first use wins.
	const slotOnce = <K extends (typeof INLINE_INSERT_SLOTS)[number] | (typeof STAGED_BAR_SLOTS)[number]>(name: K) => {
		if (usedSlots.has(name)) return undefined;
		usedSlots.add(name);
		return h.slots[name];
	};
	const activeId = props.selectedNodeId;
	const savedLines = surface.savedLines;
	const savedRowIndices = surface.savedRowIndices;
	const insertsByRow = surface.insertsByRow;
	const { regionsByStart, replacedRows } = surface.regions;
	const paintedGroupRange = surface.paintedGroupRange;
	const handleUnit = surface.handleUnit;
	const highlightUnit = highlightUnitOf(surface);
	const highlightItemRange = highlightUnit?.kind === "item" ? derived.itemRanges.get(highlightUnit.id) : undefined;
	// Selection paints in TWO scopes: the rail spans the selected node's whole
	// interval, the fill only the rows the node itself owns. A selected list
	// paints no per-row fill (containers never stripe).
	const selectedItemRange =
		activeId !== undefined && !derived.nodeRanges.has(activeId) ? derived.itemRanges.get(activeId) : undefined;
	const selectedNodeIsList =
		activeId !== undefined && lines.some((line) => line.nodeId === activeId && line.role === "item");
	const selectedRange = activeId !== undefined ? (derived.nodeRanges.get(activeId) ?? selectedItemRange) : undefined;
	const paintedSelectionRange = trimPaintedNodeRange(lines, selectedRange);
	const dragRange = model.drag?.rowRange;
	const flashRange = flashRangeOf(surface);
	const editTarget = model.editTarget;
	const slash = surface.slash;
	const slashCommand = slash === null ? undefined : selectedSlashCommand(slash);
	const pressBar = surface.pending !== null ? Message.PressedStagedBar() : undefined;
	return lines.flatMap((line, index) => {
		const savedIndex = savedRowIndices?.[index] ?? index;
		// With no saved rows, bucket 0 anchors document widgets above the first
		// visible row as the first paragraph is drafted.
		const rowInserts = insertsByRow.get(savedLines.length === 0 ? index : savedIndex);
		const rowRegions = regionsByStart.get(savedIndex);
		const rowReplaced = replacedRows.has(savedIndex);
		if (!rowInserts && !rowRegions && rowReplaced) return [];
		const nodeSelected = within(paintedSelectionRange, index);
		const groupSelected = within(paintedGroupRange, index);
		const rowHandle =
			handleUnit && handleUnit.row === index ? { kind: handleUnit.kind, indentCh: handleUnit.indentCh } : undefined;
		const itemMenuOpen =
			rowHandle?.kind === "item" &&
			line.role === "item" &&
			line.itemIndex !== undefined &&
			model.itemMenu !== null &&
			model.itemMenu.itemId === line.itemId;
		const state: XmlRowState = {
			line,
			row: index,
			gutterWidth,
			entry: derived.entriesById.get(line.nodeId),
			selected: nodeSelected || groupSelected,
			selectionFill:
				activeId !== undefined &&
				line.role !== "gap" &&
				(selectedItemRange !== undefined ? within(selectedItemRange, index) : !selectedNodeIsList && line.nodeId === activeId),
			inStructuralSelection: groupSelected,
			inHighlight:
				highlightUnit !== null &&
				line.role !== "gap" &&
				(highlightUnit.kind === "item" ? within(highlightItemRange, index) : line.nodeId === highlightUnit.id),
			isSelectionStart:
				(nodeSelected && paintedSelectionRange?.start === index) || (groupSelected && paintedGroupRange?.start === index),
			isSelectionEnd:
				(nodeSelected && paintedSelectionRange?.end === index) || (groupSelected && paintedGroupRange?.end === index),
			isLandmark: derived.landmarkRows.has(index),
			dragging: within(dragRange, index),
			flashing: within(flashRange, index) && line.role !== "gap",
			editing: editTarget !== null && editTarget.nodeId === line.nodeId && isEditingLine(editTarget, line),
			editCaret: editTarget?.caret,
			editKey: `edit:${editTarget?.seq ?? 0}`,
			editorAria:
				slash !== null && slash.nodeId === line.nodeId
					? {
							role: "combobox",
							"aria-expanded": true,
							"aria-autocomplete": "list",
							"aria-controls": SLASH_MENU_LISTBOX_ID,
							...(slashCommand ? { "aria-activedescendant": slashMenuOptionId(slashCommand.id) } : {}),
						}
					: undefined,
			// The block menu can only be open on the row that mounts the block-kind handle.
			menuOpen: rowHandle?.kind === "block" && model.menuNodeId === line.nodeId,
			handle: rowHandle,
			canInsertChild: canHaveChildren(line.node),
			itemMenuOpen,
			canItemIndent: itemMenuOpen && canItemIndent(line),
			canItemOutdent: itemMenuOpen && canItemOutdent(surface.prompt, line),
		};
		return [
			// An inline widget can outlive the proposal on its row.
			...(rowInserts ?? []).map((insert) =>
				InlineInsertSlot(h, { insert, gutterWidth, children: [slotOnce(insert.slot)] }).key(`insert:${insert.key}`),
			),
			// Clicking a proposal action blurs the editor before the click: the
			// region keeps its key when that blur drops the pending rows.
			...(rowRegions ?? []).map((region) => {
				const bar = region.bar === undefined ? undefined : slotOnce(region.bar);
				return StagedRegionView(h, {
					region,
					gutterWidth,
					bar: bar === undefined ? undefined : [bar],
					onPressBar: pressBar,
				}).key(`staged:${region.key}`);
			}),
			!rowReplaced && XmlRow(h, state, on).key(`row:${line.nodeId}:${index}:${line.role}`),
		];
	});
});

/**
 * THE structural-selection paint: one rounded rect spanning the run's full
 * row extent, drawn before the rows so the positioned rows paint above it.
 * Hidden while a drag is live.
 */
const SelectionRing = (h: H, model: PromptFlowXmlModel, surface: Surface) => {
	const range = surface.paintedGroupRange;
	if (range === undefined || model.drag !== null) return false;
	const first = model.rowMetrics[range.start];
	const last = model.rowMetrics[range.end];
	const top = first?.top ?? 0;
	const bottom = last ? last.top + last.height : top;
	return h.div
		.key("selection-ring")
		.attr("data-prompt-selection-ring", `${range.start}-${range.end}`)
		.class("pointer-events-none absolute inset-x-0 z-0 rounded-[var(--ds-radius-base)]")
		.style({
			top: `${top}px`,
			height: `${Math.max(bottom - top, 0)}px`,
			background: EDITOR_COLORS.selectionBg,
			border: `var(--ds-border-width-hairline) solid ${EDITOR_COLORS.selectionAccent}`,
		});
};

/** Bracket-style indent guides, positioned from measured row offsets. */
const Guides = (h: H, model: PromptFlowXmlModel, surface: Surface, gutterWidth: string) =>
	surface.derived.guides.flatMap((guide) => {
		const openRow = model.rowMetrics[guide.start];
		const closeRow = model.rowMetrics[guide.end];
		if (!openRow || !closeRow) return [];
		// Start just under the open tag's first line (under the whole band for a
		// top-level open); stop at the top of the close tag's line.
		const top = guide.depth === 0 ? openRow.top + openRow.height : openRow.top + openRow.lineHeight;
		const bottom = closeRow.top;
		if (bottom <= top) return [];
		return [
			h.div
				.key(`guide:${guide.nodeId}:${guide.start}`)
				.class("pointer-events-none absolute z-0 w-px")
				.style({
					top: `${top}px`,
					height: `${bottom - top}px`,
					left: `calc(${gutterWidth} + var(--ds-space-3) + ${promptFlowIndentForDepth(guide.depth)})`,
					background: EDITOR_COLORS.guide,
					display: "var(--prompt-editor-guides-display, block)",
				}),
		];
	});

const MARGIN_INLINE = "var(--prompt-editor-margin-left, 0px) auto";

const SCROLLER_CLASS =
	"min-h-0 min-w-0 flex-1 overflow-auto [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:border-[3px] [&::-webkit-scrollbar-thumb]:border-solid [&::-webkit-scrollbar-thumb]:border-transparent [&::-webkit-scrollbar-thumb]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-clip-content [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar]:w-2.5 hover:[&::-webkit-scrollbar-thumb]:bg-foreground/15";

const promptFlowXmlView = PromptFlowXmlDef.view((h, model) => {
	const props = h.props;
	const surface = surfaceOf(model, props);
	const { derived, lines } = surface;
	const gutterWidth = promptEditorGutterWidth(PROMPT_EDITOR_COLLAPSED_GUTTER_WIDTH);
	const outlineShown = props.showOutline === true && derived.sections.length > 0;
	const structural = model.press?._tag === "Select" && model.press.active;
	const slash = surface.slash;

	const rows = h.div
		.key("rows")
		.attr("data-prompt-flow-rows", "")
		.class("relative", ROW_TEXT)
		.style({
			...editorTypeStyle,
			// Width leaves room for the left margin: `w-full` plus the margin
			// would overflow the scroller by exactly the margin.
			width: "calc(100% - var(--prompt-editor-margin-left, 0px))",
			maxWidth: EDITOR_METRICS.contentWidth,
			marginInline: MARGIN_INLINE,
			marginTop: "var(--prompt-editor-margin-top, 0px)",
			paddingBlock: "0px",
			// ONLY while the plain drag's structural phase is live is the surface a
			// selection canvas rather than text.
			userSelect: structural ? "none" : undefined,
		})
		.onMount(MeasureRows({ lineCount: lines.length }).pipe(Mount.map((measure) => Message.MeasuredRows({ measure }))))
		.on("click", Message.ClickedSurface())
		.on("pointerleave", Message.LeftRows())
		.children(
			InsertionSlot(h, { label: "Insert text at start", onInsert: Message.ClickedInsertAtStart() }).key("insert-start"),
			SelectionRing(h, model, surface),
			...Rows(h, model, surface, gutterWidth),
			InsertionSlot(h, { label: "Insert text at end", onInsert: Message.ClickedInsertAtEnd() }).key("insert-end"),
			...Guides(h, model, surface, gutterWidth),
			// The parent's margin rail: absolute children position against this
			// container and ride the scroll with the rows.
			h.slots.rail,
		);

	const scroller = h.div
		.key("scroller")
		.ref(ScrollerRef)
		.attr("data-prompt-flow-scroll", "xml")
		// A permanent scrollbar track beside the outline's hairline reads as a
		// second divider: the scrollbar is an overlay pill, visible on hover.
		.class(SCROLLER_CLASS)
		.style({
			background: EDITOR_COLORS.bg,
			// The lab's floating glass reserves space INSIDE the scroller.
			paddingRight: "var(--prompt-editor-reserved-right, 0px)",
			transition: "padding-right var(--ds-motion-duration-slow) var(--ds-motion-easing-emphasized)",
			// The scroller repeats the font so the `ch`-based max width resolves in editor characters.
			fontFamily: EDITOR_METRICS.fontFamily,
			fontSize: EDITOR_METRICS.fontSize,
			// Alongside the outline the buffer stops at the content width.
			maxWidth: outlineShown ? EDITOR_METRICS.contentWidth : undefined,
		})
		.on("click", ({ x, y }) => Message.ClickedScroller({ x, y }))
		.on("scroll", ({ top }) => Message.ScrolledBuffer({ top }))
		.children(
			// The page header: inside the scroller on the rows' content column, so
			// it scrolls away with the document.
			props.hasLead === true &&
				h.div
					.key("lead")
					.attr("data-prompt-flow-lead", "")
					.style({
						...editorTypeStyle,
						maxWidth: EDITOR_METRICS.contentWidth,
						marginInline: MARGIN_INLINE,
						paddingTop: "var(--prompt-editor-margin-top, 0px)",
						// Flush with the TEXT: the gutter cell plus the text region's padding.
						paddingLeft: `calc(${EDITOR_METRICS.gutterWidth} + var(--ds-space-3))`,
					})
					.on("click", Message.ClickedSurface())
					.children(h.slots.lead),
			derived.tree.length === 0
				? h.div
						.key("empty")
						.class("p-4")
						.style({ maxWidth: EDITOR_METRICS.contentWidth, marginInline: MARGIN_INLINE })
						// A click on the empty state is its own: it never clears the surface.
						.on("click", () => undefined)
						.children(EmptyFlow(h, { onInsert: (type) => Message.ClickedEmptyInsert({ type }) }))
				: rows,
		);

	return h.section
		.ref(RootRef)
		.class(PROMPT_EDITOR_ROOT_CLASS, "flex h-full min-h-0 flex-1 flex-col")
		.style({ background: EDITOR_COLORS.bg, color: EDITOR_COLORS.fg })
		.onMount(TrackDrag({ request: model.dragRequest, prompt: surface.prompt }).pipe(Mount.map(dragMessage)))
		.on("click", Message.ClickedSurface())
		.children(
			h.div
				.key("body")
				.class("flex min-h-0 min-w-0 flex-1")
				.onMount(
					TrackPress({ prompt: surface.prompt, structural, targeting: props.targeting === true }).pipe(
						Mount.map(pressMessage),
					),
				)
				.children(
					scroller,
					outlineShown &&
						SectionOutline(h, {
							sections: derived.sections,
							activeRow: surface.activeSectionRow,
							onSelect: (section) => Message.ClickedOutlineSection({ row: section.row }),
						}).key("outline"),
				),
			slash !== null &&
				SlashMenu(h, {
					key: slash.nodeId,
					props: { query: slash.query, selectedIndex: slash.selectedIndex, column: slash.query.length + 1 },
					onEmit: {
						Picked: ({ commandId }) => Message.PickedSlashCommand({ commandId }),
						RequestedSelectIndex: ({ index }) => Message.RequestedSlashIndex({ index }),
						RequestedDismiss: () => Message.RequestedDismissSlash(),
					},
				}),
			DragGhost(h, model.drag)?.key("ghost"),
			DropIndicator(h, { drag: model.drag, dropTarget: model.dropTarget, gutterWidth })?.key("drop-indicator"),
		);
});

export const PromptFlowXml = PromptFlowXmlDef.make({
	init,
	update: {
		ClickedSurface: ($) => click($, clearSurface),
		ClickedScroller: ($, { y }) =>
			click($, (t) => t.run({ _tag: "ResolveScrollerClick", y })),
		CompletedResolveScrollerClick: ($, { below }) =>
			transition($, (t) => {
				if (below) insertAndEdit(t, "paragraph", t.prompt.nodes.at(-1)?.id ?? null);
				else clearSurface(t);
			}),
		ScrolledBuffer: ($, { top }) =>
			// Content sliding under a still pointer must not carry a stale hover wash.
			// The hovered ROW stays: it anchors the drag handle.
			$.model.hoverNodeId === null && $.model.hoverItemId === null && $.model.scrollTop === top
				? $.model
				: $.evolve({ hoverNodeId: null, hoverItemId: null, scrollTop: top }),
		MeasuredRows: ($, { measure }) =>
			$.evolve({
				rowMetrics: measure.rows,
				viewport: { clientHeight: measure.clientHeight, scrollHeight: measure.scrollHeight },
			}),
		LeftRows: ($) =>
			$.model.hoverNodeId === null && $.model.hoverItemId === null && $.model.hoverRow === null && !$.model.pointerInRow
				? $.model
				: $.evolve({ hoverNodeId: null, hoverItemId: null, hoverRow: null, pointerInRow: false }),
		ClickedInsertAtStart: ($) =>
			click($, (t) => insertAndEdit(t, "paragraph", t.prompt.nodes[0]?.id ?? null, "before")),
		ClickedInsertAtEnd: ($) =>
			click($, (t) => insertAndEdit(t, "paragraph", t.prompt.nodes.at(-1)?.id ?? null, "after")),
		ClickedEmptyInsert: ($, { type }) =>
			click($, (t) => insertAndEdit(t, type, null)),
		ClickedOutlineSection: ($, { row }) => {
			const metric = $.model.rowMetrics[row];
			// Land the section's open tag one line below the top edge.
			return metric ? $.run(ScrollBufferTo.make({ top: Math.max(0, metric.top - metric.lineHeight) })) : $.model;
		},
		PressedStagedBar: ($) => $.model,
		EnteredRow: ($, { row }) => {
			// An enter with no leave before it is not a move. A render replaced the
			// row under a still pointer (a paragraph turned into a list), and the
			// browser reports the row that slid under it. React's mouseenter never
			// fired there (its node under the pointer was gone, so no mouseout
			// came): the hover stays on the row the pointer last moved onto.
			if ($.model.pointerInRow) return $.model;
			if ($.model.drag !== null) return $.evolve({ pointerInRow: true });
			const line = lineAt($, row);
			if (line === undefined) return $.model;
			// A gap belongs to no block: hovering one is hovering nothing.
			const next =
				line.role === "gap"
					? { hoverNodeId: null, hoverItemId: null, hoverRow: null }
					: { hoverNodeId: line.nodeId, hoverItemId: line.itemId ?? null, hoverRow: row };
			return $.evolve({ ...next, pointerInRow: true });
		},
		LeftRow: ($) => ($.model.pointerInRow ? $.evolve({ pointerInRow: false }) : $.model),
		ClickedGap: ($, { row }) => click($, (t) => clickedGap(t, row)),
		ClickedRowBody: ($, { row, shift }) =>
			click($, (t) => clickedRowBody(t, row, shift)),
		ClickedRowText: ($, { row, x, y, shift }) =>
			click($, (t) => clickedRowText(t, row, x, y, shift)),
		CompletedLocateRowCaret: ($, { row, offset, selecting }) =>
			transition($, (t) => locatedRowCaret(t, row, offset, selecting)),
		ClickedRowEdge: ($, { row, edge, shift }) =>
			click($, (t) => clickedRowEdge(t, row, edge, shift)),
		ClickedItemRow: ($, { row, shift }) => click($, (t) => clickedItemRow(t, row, shift)),
		UpdatedEditorText: ($, { value, selectionStart }) =>
			typed($, (t) => updatedEditorText(t, value, selectionStart)),
		PressedEditorKey: ($, facts) =>
			typed($, (t) => {
				pressEditorKey(t, { ...facts, composing: false });
			}),
		BlurredEditor: ($, { seq }) => transition($, (t) => blurredEditor(t, seq)),
		PastedIntoEditor: ($, { text }) =>
			transition($, (t) => t.run({ _tag: "ReadEditorSelection", text })),
		CompletedReadEditorSelection: ($, { text, editor }) =>
			typed($, (t) => {
				if (editor !== null) pasteIntoEditor(t, editor.value, editor.start, editor.end, text);
			}),
		LostEditTarget: ($) => transition($, recoverEditTarget),
		ReplacedDocument: ($) => transition($, replacedDocument),
		PickedSlashCommand: ($, { commandId }) =>
			typed($, (t) => pickedSlashCommand(t, commandId)),
		RequestedSlashIndex: ($, { index }) => {
			const slash = surfaceOf($.model, $.props).slash;
			return slash === null || slash.selectedIndex === index ? $.model : $.evolve({ slash: { ...slash, selectedIndex: index } });
		},
		RequestedDismissSlash: ($) => ($.model.slash === null ? $.model : $.evolve({ slash: null })),
		PressedBlockHandle: ($, { row, x, y, button }) =>
			transition($, (t) => pressedBlockHandle(t, row, x, y, button)),
		ToggledBlockMenu: ($, { row }) =>
			click($, (t) => {
				const line = t.lines[row];
				if (line) t.model.menuNodeId = t.model.menuNodeId === line.nodeId ? null : line.nodeId;
			}),
		RequestedCloseBlockMenu: ($) => ($.model.menuNodeId === null ? $.model : $.evolve({ menuNodeId: null })),
		RequestedDuplicateBlockMenu: ($, { row }) =>
			transition($, (t) => blockMenuDuplicated(t, row)),
		RequestedRemoveBlockMenu: ($, { row }) => transition($, (t) => blockMenuRemoved(t, row)),
		RequestedRetagBlockMenu: ($, { row, tag }) =>
			transition($, (t) => blockMenuRetagged(t, row, tag)),
		RequestedInsertChildBlockMenu: ($, { row, type }) =>
			transition($, (t) => {
				const line = t.lines[row];
				if (line) insertAndEdit(t, type, line.nodeId, "child");
			}),
		RequestedConvertBlockMenu: ($, { row, type }) =>
			transition($, (t) => blockMenuConverted(t, row, type)),
		PressedItemHandle: ($, { row, x, y, button }) =>
			transition($, (t) => pressedItemHandle(t, row, x, y, button)),
		ToggledItemMenu: ($, { row }) =>
			click($, (t) => {
				const line = t.lines[row];
				if (!line || line.itemId === undefined || line.itemIndex === undefined) return;
				t.model.itemMenu =
					t.model.itemMenu?.itemId === line.itemId
						? null
						: { listId: line.nodeId, itemId: line.itemId, itemIndex: line.itemIndex };
			}),
		DismissedItemMenu: ($) => ($.model.itemMenu === null ? $.model : $.evolve({ itemMenu: null })),
		ClickedDuplicateItem: ($, { row }) => click($, (t) => itemMenuAction(t, row, "duplicate")),
		ClickedIndentItem: ($, { row }) => click($, (t) => itemMenuAction(t, row, "indent")),
		ClickedOutdentItem: ($, { row }) => click($, (t) => itemMenuAction(t, row, "outdent")),
		ClickedRemoveItem: ($, { row }) => click($, (t) => itemMenuAction(t, row, "remove")),
		PressedDocumentKey: ($, facts) =>
			transition($, (t) => pressedDocumentKey(t, facts)),
		PressedSurface: ($, { row, line, x, y }) =>
			transition($, (t) => pressedSurface(t, row, x, y, line)),
		MovedPress: ($, { row, clampedRow, x, y }) =>
			$.model.press === null ? $.model : transition($, (t) => movedPress(t, row, clampedRow, x, y)),
		ReleasedPress: ($, { selection }) =>
			transition($, (t) => releasedPress(t, selection)),
		CancelledPress: ($) => transition($, cancelledPress),
		LiftedDrag: ($, { drag }) => $.evolve({ drag }),
		MovedDrag: ($, { x, y, dropTarget }) => {
			const drag = $.model.drag;
			return $.evolve({ drag: drag === null ? null : { ...drag, x, y }, dropTarget });
		},
		DroppedDrag: ($, { commit, flashIds }) =>
			transition($, (t) => droppedDrag(t, commit, flashIds)),
		CancelledDrag: ($) => $.evolve({ drag: null, dropTarget: null }),
		CompletedWaitBeforeFlashEnd: ($) => ($.model.flashIds === null ? $.model : $.evolve({ flashIds: null })),
	},
	subscriptions: ({ model, props }) => {
		const surface = surfaceOf(model, props);
		return [
			// ONE document keydown listener serves the three keyboard uses that no
			// element hears: typing on a selected block, the structural
			// selection's Escape / Backspace / Delete, and the item menu's Escape.
			listensForDocumentKeys(surface) &&
				HtmlSubscription.onDocument(
					"keydown",
					({ key, shift, ctrl, alt, meta, editable }) => {
						const facts = { key, shift, ctrl, alt, meta, editable };
						return claimsDocumentKey(surface, facts) ? Message.PressedDocumentKey(facts) : undefined;
					},
					{ preventDefault: true },
				),
			props.documentVersion !== model.documentVersion &&
				Subscription.make("replaced-document", Stream.succeed(Message.ReplacedDocument())),
			// Undo removed the row holding the caret.
			props.documentVersion === model.documentVersion &&
				lostEditTarget(surface) &&
				Subscription.make("recover-edit", model.editSeq, () => Stream.succeed(Message.LostEditTarget())),
		];
	},
	view: promptFlowXmlView,
}).pipe(
	// The surface's fibers answer one event each, and they must finish in that
	// event's task. A Command that reads a ref (`LocateRowCaret` for a click on
	// row text) resumes in the render's commit. Left to the scheduler there, it
	// joins the queue that `TrackPress` filled at pointerdown. That queue runs
	// in a later task, after the user's next key: the editor then opens behind
	// an Escape that was meant for it. React measured inside the click handler.
	Component.provide(Layer.succeed(Scheduler.PreventSchedulerYield, true)),
);
