/**
 * The Schemas the inspector components use for the editor's rich values. The
 * editor model, a tree entry and a step list are plain data derived from the
 * document, so each Schema checks the kind only: props pass on every render.
 */
import { Schema } from "effect";
import { PromptDocument } from "../../domain/PromptDocument";
import type {
	PromptEditorModel as PromptEditorModelType,
	PromptEditorTreeEntry as PromptEditorTreeEntryType,
} from "../model";
import type { PromptStep } from "../transactions";

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The editor model: the document's tree, rendering and validation. */
export const PromptEditorModel = Schema.declare(
	(value: unknown): value is PromptEditorModelType =>
		isRecord(value) && Array.isArray(value["tree"]) && isRecord(value["validation"]),
	{ identifier: "PromptEditorModel" },
);
export type PromptEditorModel = PromptEditorModelType;

/** One block of the editor tree: its id, node and path. */
export const PromptEditorTreeEntry = Schema.declare(
	(value: unknown): value is PromptEditorTreeEntryType =>
		isRecord(value) &&
		typeof value["id"] === "string" &&
		isRecord(value["node"]) &&
		Array.isArray(value["path"]),
	{ identifier: "PromptEditorTreeEntry" },
);
export type PromptEditorTreeEntry = PromptEditorTreeEntryType;

/** The steps of one edit, in order. */
const PromptSteps = Schema.declare(
	(value: unknown): value is ReadonlyArray<PromptStep> =>
		Array.isArray(value) && value.every((step) => isRecord(step) && typeof step["op"] === "string"),
	{ identifier: "PromptSteps" },
);

/** A value of a section attribute, as the document stores it. */
const PromptAttrValue = Schema.Union([
	Schema.String,
	Schema.Number,
	Schema.Boolean,
	Schema.Null,
	Schema.Undefined,
]);

/** A section's attributes: each becomes `name="value"` in the open tag. */
export const PromptAttrs = Schema.Record(Schema.String, PromptAttrValue);

/**
 * The fields of an edit the inspector asks its parent to commit: the next
 * document, the node to keep selected, and the steps that undo and redo it.
 * They are the arguments of `PromptFlowChangeHandler`.
 */
export const PromptChangeFields = {
	prompt: PromptDocument,
	selectedNodeId: Schema.String,
	steps: PromptSteps,
};
