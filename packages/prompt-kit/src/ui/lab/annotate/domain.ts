/**
 * Schemas for the annotate components' rich values. The annotations document
 * is validated at its boundary (`validatePromptAnnotationsDocument`), so the
 * component Schema checks its kind only: props pass on every render.
 */
import { Schema } from "effect";
import type { PromptAnnotationsDocument as PromptAnnotationsDocumentType } from "../../../annotations/schema";
import type { RequestQueueModel as RequestQueueModelType } from "../session/request-queue";

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The annotation store's document, as a component prop. */
export const PromptAnnotationsDocument = Schema.declare(
	(value: unknown): value is PromptAnnotationsDocumentType =>
		isRecord(value) && value["schemaVersion"] === 1 && Array.isArray(value["annotations"]),
	{ identifier: "PromptAnnotationsDocument" },
);
export type PromptAnnotationsDocument = PromptAnnotationsDocumentType;

/** Result of a host agent run kicked off from an agent-request annotation. */
export const PromptAnnotationRunAgentResult = Schema.Union([
	Schema.Struct({ ok: Schema.Literal(true), summary: Schema.String, patchId: Schema.String, changedIds: Schema.Array(Schema.String) }),
	Schema.Struct({ ok: Schema.Literal(false), detail: Schema.String }),
]);
export type PromptAnnotationRunAgentResult = typeof PromptAnnotationRunAgentResult.Type;

/** Result of a host undo of a previously-applied agent patch. */
export const PromptAnnotationUndoPatchResult = Schema.Union([
	Schema.Struct({ ok: Schema.Literal(true) }),
	Schema.Struct({ ok: Schema.Literal(false), detail: Schema.String }),
]);
export type PromptAnnotationUndoPatchResult = typeof PromptAnnotationUndoPatchResult.Type;

/** The derived queue/records split (`buildRequestQueue`), as a PanelQueue prop. */
export const RequestQueueModel = Schema.declare(
	(value: unknown): value is RequestQueueModelType =>
		isRecord(value) && Array.isArray(value["queue"]) && Array.isArray(value["records"]) && typeof value["canApply"] === "boolean",
	{ identifier: "RequestQueueModel" },
);
export type RequestQueueModel = RequestQueueModelType;
