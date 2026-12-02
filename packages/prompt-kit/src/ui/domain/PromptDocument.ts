/**
 * The Schemas the Effect UI components use for the prompt document and the
 * values derived from it. A document is plain JSON, so it encodes as itself.
 * The component Schemas check its kind only, because props pass on every
 * render. The mount entry decodes host data with the full shape check.
 */
import { Schema } from "effect";
import type { PromptDocument as PromptDocumentType } from "../../document/nodes/types";
import { validatePromptDocumentShape } from "../../document/schema/validate-shape";

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** A prompt document as a component prop: an object of kind "prompt". */
export const PromptDocument = Schema.declare(
	(value: unknown): value is PromptDocumentType =>
		isRecord(value) && value["kind"] === "prompt" && Array.isArray(value["nodes"]),
	{ identifier: "PromptDocument" },
);
export type PromptDocument = PromptDocumentType;

/** A prompt document from a host: the full shape check of promptDocumentJsonSchema. */
export const PromptDocumentFromHost = Schema.declare(
	(value: unknown): value is PromptDocumentType => validatePromptDocumentShape(value).valid,
	{ identifier: "PromptDocumentFromHost" },
);
