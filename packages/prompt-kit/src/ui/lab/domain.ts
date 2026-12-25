/**
 * The Schemas of the lab root: the page-header manifest, the save outcomes,
 * and the prompt-edit session as data. A host's callbacks do not cross here:
 * a boolean says which optional callback the host has, the fire-and-forget
 * ones come back as PromptLab's events, and the Promise ones are the
 * PromptLabHost service.
 */
import { Schema } from "effect";
import type { PromptEditProposal, PromptEditRequest } from "./session/prompt-edit-session";

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * EDIT is the default authoring mode; ANNOTATE points node selection at
 * annotation targets and turns the glass panel into the annotations
 * workspace (the session request rail, or the annotations pane).
 */
export const LabMode = Schema.Literals(["edit", "annotate"]);
export type LabMode = typeof LabMode.Type;

/** Manifest fields shown, and editable, on the page header. */
export const LabManifest = Schema.Struct({
	name: Schema.String,
	model: Schema.String,
	description: Schema.String,
	modelAliases: Schema.Array(Schema.String),
	/** When false the page-header description is read-only. */
	editable: Schema.Boolean,
});
export type LabManifest = typeof LabManifest.Type;

/** What a save of the draft answers: the saved revision's hash, or the reasons it failed. */
export const PromptSaveOutcome = Schema.Union([
	Schema.Struct({ hash: Schema.String }),
	Schema.Struct({ errors: Schema.Array(Schema.String) }),
]);
export type PromptSaveOutcome = typeof PromptSaveOutcome.Type;

/** What a save of the manifest answers. */
export const ManifestSaveOutcome = Schema.Union([
	Schema.Struct({ ok: Schema.Literal(true) }),
	Schema.Struct({ errors: Schema.Array(Schema.String) }),
]);
export type ManifestSaveOutcome = typeof ManifestSaveOutcome.Type;

/** `declaredVariables`: the declared names, or "unknown" when declarations are unavailable. */
export const DeclaredVariables = Schema.Union([Schema.Array(Schema.String), Schema.Literal("unknown")]);
export type DeclaredVariables = typeof DeclaredVariables.Type;

/** `renderVariables`: values by variable name, kept by identity. */
export const RenderVariables = Schema.declare(
	(value: unknown): value is Readonly<Record<string, unknown>> => isRecord(value),
	{ identifier: "RenderVariables" },
);

/** The session's requests, kept by identity: the queue is derived once per list. */
const PromptEditRequests = Schema.declare(
	(value: unknown): value is ReadonlyArray<PromptEditRequest> =>
		Array.isArray(value) && value.every((request) => isRecord(request) && typeof request["alias"] === "string"),
	{ identifier: "PromptEditRequests" },
);

/** The session's staged proposals, in staging order, kept by identity. */
const PromptEditProposals = Schema.declare(
	(value: unknown): value is ReadonlyArray<PromptEditProposal> =>
		Array.isArray(value) &&
		value.every((proposal) => isRecord(proposal) && typeof proposal["requestAlias"] === "string" && Array.isArray(proposal["changedIds"])),
	{ identifier: "PromptEditProposals" },
);

/**
 * The prompt-edit session as data (see `PromptEditSession` in
 * ./session/prompt-edit-session for the contract). Each `can*` flag is true
 * when the host has that callback: the lab then routes to it, or shows its
 * control.
 */
export const PromptLabSession = Schema.Struct({
	requests: PromptEditRequests,
	/** Staged proposals in staging order (accept front to back). */
	proposals: PromptEditProposals,
	/** Alias of the most recently applied request: the only undoable one. */
	undoableAlias: Schema.optionalKey(Schema.String),
	/** `onFileRequest`: composer submits and document notes go to RequestedFileRequest. */
	canFileRequest: Schema.optionalKey(Schema.Boolean),
	/** `onSendRequest`: without `onFileRequest`, they go to RequestedSendRequest. */
	canSendRequest: Schema.optionalKey(Schema.Boolean),
	/** `onDismissRequest`: queue cards show their dismiss button. */
	canDismissRequest: Schema.optionalKey(Schema.Boolean),
	/** `onReplyToRequest`: waiting cards show their reply input. */
	canReplyToRequest: Schema.optionalKey(Schema.Boolean),
	/** `onUndo`: applied records show Undo. */
	canUndo: Schema.optionalKey(Schema.Boolean),
	/**
	 * Changes when a session of the host ends, or fails to start: the lab then
	 * drops what belonged to it, a running queue and the typed replies. A host
	 * that keeps the lab mounted across sessions gives it, and never gives the
	 * same number twice.
	 */
	sessionEpoch: Schema.optionalKey(Schema.Number),
});
export type PromptLabSession = typeof PromptLabSession.Type;
