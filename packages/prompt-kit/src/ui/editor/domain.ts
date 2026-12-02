/**
 * The Schemas the editor components share for the rich values of the editing
 * surface. Each value is plain in-process data derived from the document, so a
 * Schema checks the kind only: props and Models pass on every render, and the
 * surface compares some of them by identity.
 */
import { Schema } from "effect";
import type { XmlLine as XmlLineType } from "../../document/render/line-model";
import type {
	PromptEditorModel as PromptEditorModelType,
	PromptEditorTreeEntry as PromptEditorTreeEntryType,
} from "./model";
import type { StructuralSelection as StructuralSelectionType } from "./structural-selection";
import type { PromptStep as PromptStepType } from "./transactions";

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The editor model: the document's tree, rendering and validation. */
const PromptEditorModel = Schema.declare(
	(value: unknown): value is PromptEditorModelType =>
		isRecord(value) && Array.isArray(value["tree"]) && isRecord(value["validation"]),
	{ identifier: "PromptEditorModel" },
);
type PromptEditorModel = PromptEditorModelType;

/** One block of the editor tree: its id, node and path. */
const PromptEditorTreeEntry = Schema.declare(
	(value: unknown): value is PromptEditorTreeEntryType =>
		isRecord(value) && typeof value["id"] === "string" && isRecord(value["node"]) && Array.isArray(value["path"]),
	{ identifier: "PromptEditorTreeEntry" },
);
type PromptEditorTreeEntry = PromptEditorTreeEntryType;

/** One row of the XML line model. */
const XmlLine = Schema.declare(
	(value: unknown): value is XmlLineType =>
		isRecord(value) && typeof value["nodeId"] === "string" && typeof value["role"] === "string" && typeof value["text"] === "string",
	{ identifier: "XmlLine" },
);
type XmlLine = XmlLineType;

/** One step of an edit: insert, remove, move or update. */
export const PromptStep = Schema.declare(
	(value: unknown): value is PromptStepType => isRecord(value) && typeof value["op"] === "string",
	{ identifier: "PromptStep" },
);
export type PromptStep = PromptStepType;

/** The steps of one edit, in order. */
export const PromptSteps = Schema.Array(PromptStep);

/**
 * Where the caret goes when an editor mounts: an offset, the end of the text,
 * or a `[start, end]` range to select.
 */
export const EditCaret = Schema.Union([
	Schema.Number,
	Schema.Literal("end"),
	Schema.Tuple([Schema.Number, Schema.Number]),
]);
export type EditCaret = typeof EditCaret.Type;

/** The row that holds the caret: a node, and the item index for a list item. */
export const EditTarget = Schema.Struct({
	nodeId: Schema.String,
	itemIndex: Schema.optional(Schema.Number),
	caret: Schema.optional(EditCaret),
});
export type EditTarget = typeof EditTarget.Type;

/** One contiguous sibling run: items of one list, or blocks under one parent. */
export const StructuralSelection = Schema.Struct({
	parentId: Schema.NullOr(Schema.String),
	kind: Schema.Literals(["items", "blocks"]),
	start: Schema.Number,
	end: Schema.Number,
});
export type StructuralSelection = StructuralSelectionType;

/**
 * The pool of slots a parent can fill with inline widgets, one widget each.
 * Effect UI declares a component's slots by name, so a fixed pool stands in
 * for React's list of nodes: an insert names the slot that holds its widget.
 * The pool caps how many widgets one render can draw (32).
 */
export const INLINE_INSERT_SLOTS = [
	"insert0", "insert1", "insert2", "insert3", "insert4", "insert5", "insert6", "insert7",
	"insert8", "insert9", "insert10", "insert11", "insert12", "insert13", "insert14", "insert15",
	"insert16", "insert17", "insert18", "insert19", "insert20", "insert21", "insert22", "insert23",
	"insert24", "insert25", "insert26", "insert27", "insert28", "insert29", "insert30", "insert31",
] as const;
export type InlineInsertSlot = (typeof INLINE_INSERT_SLOTS)[number];

/** The pool of slots a parent can fill with staged-region action bars (32), one bar each. */
export const STAGED_BAR_SLOTS = [
	"bar0", "bar1", "bar2", "bar3", "bar4", "bar5", "bar6", "bar7",
	"bar8", "bar9", "bar10", "bar11", "bar12", "bar13", "bar14", "bar15",
	"bar16", "bar17", "bar18", "bar19", "bar20", "bar21", "bar22", "bar23",
	"bar24", "bar25", "bar26", "bar27", "bar28", "bar29", "bar30", "bar31",
] as const;
export type StagedBarSlot = (typeof STAGED_BAR_SLOTS)[number];

/**
 * A staged change shown in place: the rows `[rowStart, rowEnd]` of the saved
 * line model are replaced by `delLines` (red) then `addLines` (green). `bar`
 * names the slot that holds the region's action bar, drawn above the rows.
 */
export const PromptFlowStagedRegion = Schema.Struct({
	key: Schema.String,
	rowStart: Schema.Number,
	rowEnd: Schema.Number,
	delLines: Schema.Array(Schema.String),
	addLines: Schema.Array(Schema.String),
	bar: Schema.optional(Schema.Literals(STAGED_BAR_SLOTS)),
});
export type PromptFlowStagedRegion = typeof PromptFlowStagedRegion.Type;

/**
 * A widget in the document flow above a row. `slot` names the slot that holds
 * the widget. `align` is "text" (default: starts at the content glyphs) or
 * "ring" (matches the annotation targeting ring's box).
 */
export const PromptFlowInlineInsert = Schema.Struct({
	key: Schema.String,
	row: Schema.Number,
	slot: Schema.Literals(INLINE_INSERT_SLOTS),
	align: Schema.optional(Schema.Literals(["text", "ring"])),
});
export type PromptFlowInlineInsert = typeof PromptFlowInlineInsert.Type;

/** A caret box in viewport coordinates, for the slash menu. */
export const SlashMenuAnchor = Schema.Struct({
	top: Schema.Number,
	left: Schema.Number,
	bottom: Schema.optional(Schema.Number),
	height: Schema.optional(Schema.Number),
});
export type SlashMenuAnchor = typeof SlashMenuAnchor.Type;

/** The measured box of one row, relative to the rows container. */
export const RowMetric = Schema.Struct({
	top: Schema.Number,
	height: Schema.Number,
	lineHeight: Schema.Number,
});
export type RowMetric = typeof RowMetric.Type;
