// The prompt lab shell (2026-08-05 redesign): the DOCUMENT carries the
// agent's identity — a Notion-style page header at the top of the document
// column (name as title, collapsible click-to-edit description). The GLASS
// PANEL expands left from a persistent rail pinned top-right. Its compact
// tree holds the working zones, including FIXTURE (state), OUTLINE (its
// history icon swaps the body for the host's revisions zone), DETAILS (while
// a node is selected OR the caret sits in one — caret-first, the zone follows
// the caret silently). The AI tab IS annotate mode: the queue rail (or
// annotations pane), margin count bubbles, comment ticks, and the hover wash
// linking rows to their target blocks — none of which render in edit mode.
// Everything queues; one click-only Apply drains the batch in one session.
// See docs/20-implementation/20-editor/50-application-shell.md.
//
// STYLING CONTRACT — the host app supplies the presentation layer:
//
//   1. Tailwind utilities. These components use Tailwind class names. The
//      package ships no Tailwind config, no build step, and no CSS bundle:
//      the host's Tailwind (3.4 or 4) must have prompt-kit's source on its
//      content/source paths so the classes are generated.
//   2. Design-system tokens. Sizes, radii, type, shadows, motion and layers
//      read `--ds-*` from @codecaine-ai/design-system's tokens.css, and
//      colours resolve through its host-contract.css, so the editor follows
//      the surrounding app's theme. A host loads both sheets.
//   3. The `.prompt-editor-surface` rules — caret behaviour — which ship with
//      the host's stylesheet.
//
// Values a host may want to drive at runtime (font size, line height, gutter
// width, row shading) are read from `--prompt-editor-*` custom properties;
// `promptStyleVars` from `../style` produces a matching style object.
//
// API
// - Props: `PromptLabProps` (./lab-model). Data only. A `can*` or `has*`
//   boolean says which optional host capability exists.
// - Events: `PromptLabEvents`. What React hosts got as fire-and-forget
//   callbacks: the draft changed, a view or fixture was asked for, and every
//   session action (accept, reject, undo, file, send, dismiss, apply).
// - Services: `PromptLabHost` (./PromptLabHost) for what the lab waits on
//   (save, manifest save, annotation agent runs, the annotation store), and
//   `HostSlots` (../../mount/HostSlot) for a React host's revisions zone.
// - Slot `revisions`: an Effect UI host's revisions zone (prop `revisions:
//   "slot"`). A React host's zone rides the "revisions" host slot instead
//   (`revisions: "host"`). Either shows where the outline shows history.
// - `PromptLab` provides its Commands. `PromptLabStandalone` also provides
//   `PromptLabHost.layerMemory` and `HostSlots.none`, for a host with nothing
//   to wire.
import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import cn from "classnames";
import { Duration, Effect, Layer, Schema, Stream } from "effect";

import {
	PromptAnnotationTarget,
	targetForNode,
	withTargetFingerprint,
	type PromptAnnotationsDocument as PromptAnnotationsDocumentType,
} from "../../annotations/schema";
import { visitPrompt } from "../../document/transforms/visit";
import type { PromptDocument as PromptDocumentType } from "../../document/nodes/types";
import { HostSlot, HostSlots } from "../../mount/HostSlot";
import { PromptDocument } from "../domain/PromptDocument";
import { PromptFlowXml } from "../editor/buffer";
import { PromptSteps } from "../editor/domain";
import { PromptFlowInspector } from "../editor/inspector";
import { Icon } from "../icons";
import { PromptStyleSettingsSchema } from "../style/domain";
import { loadPromptStyleSettings } from "../style/prompt-style-settings";
import { EDITOR_COLORS } from "../surface/editor-surface";
import { AmbientWash, AttachStyleSheet } from "./annotate/AmbientWash";
import { PromptAnnotationsDocument } from "./annotate/domain";
import { InlineComposer } from "./annotate/InlineComposer";
import { InlineThreadBar, ProposalActionBar } from "./annotate/InlineReviewBars";
import { PanelQueue } from "./annotate/PanelQueue";
import { AnnotationAgent, AnnotationAgentError, PromptAnnotationsPane } from "./annotate/PromptAnnotationsPane";
import { PromptTargeting } from "./annotate/PromptTargeting";
import { RightMarginRail } from "./annotate/RightMarginRail";
import {
	AUTOSAVE_DELAY_MS,
	autosavePending,
	autosaveWaited,
	cancelAutosave,
	finishAutosave,
	flushAutosave,
	idleAutosave,
	scheduleAutosave,
	type AutosaveStep,
} from "./autosave";
import { AutosaveWhisper } from "./AutosaveWhisper";
import { FadeInView } from "./glass/FadeInView";
import { DOCK_DEFAULT_WIDTH, GlassPanel, LabPanelTab } from "./glass/GlassPanel";
import { RailButton } from "./glass/RailButton";
import { LabView, PanelFixtureList, PanelOutlineList, PanelZone } from "./glass/zones";
import { initialLabModel, labOf, promptFingerprint, PromptLabModel, PromptLabProps, sessionEpochOf, type Lab } from "./lab-model";
import { ConfigSurface } from "./page/ConfigSurface";
import { ContextSurface } from "./page/ContextSurface";
import { FixtureSelect } from "./page/FixtureSelect";
import { PromptPageHeader } from "./page/PageHeader";
import { StateSurface } from "./page/StateSurface";
import { ToolsSurface } from "./page/ToolsSurface";
import { PromptLabHost } from "./PromptLabHost";
import {
	commitDraftMeta,
	commitDraftSteps,
	isDraftDirty,
	isSavedBaseline,
	markDraftSaved,
	redoDraft,
	sameDraft,
	startDraftHistory,
	undoDraft,
} from "./session/draft-history";
import {
	acceptDisabledReason,
	nodeRowRange,
	rejectDisabledReason,
	requestRunId,
	type PromptEditRequest,
} from "./session/prompt-edit-session";
import { requestDisposition } from "./session/request-queue";
import { LabShortcut, TrackLab, type LabSignal } from "./TrackLab";

export { PromptLabProps } from "./lab-model";

// ---------------------------------------------------------------------------
// Messages and events
// ---------------------------------------------------------------------------

const RequestDisposition = Schema.Literals(["run-now", "batch", "global"]);

/** A note on its way to the host: everything of a filing but its id. */
const NoteFiling = Schema.Struct({
	disposition: RequestDisposition,
	/** The pinned target, fingerprinted at file time. Null for a document note. */
	target: Schema.NullOr(PromptAnnotationTarget),
	body: Schema.String,
});

export const PromptLabMessage = UiSchema.TaggedEnum({
	// The host changed something `update` must answer.
	ChangedPrompt: {},
	LeftSystemView: {},
	LostRevisions: {},
	DrainedQueue: {},
	EndedSession: {},
	ChangedAnnotations: { annotations: PromptAnnotationsDocument },
	ChangedMotionPreference: { reduced: Schema.Boolean },
	CompletedReadStyleSettings: { settings: PromptStyleSettingsSchema },
	// The lab root's Mount.
	ResizedLab: { wide: Schema.Boolean },
	SpiedOutline: { row: Schema.NullOr(Schema.Number) },
	PressedShortcut: { shortcut: LabShortcut },
	// The editor and the inspector.
	RequestedPromptChangeEditor: {
		prompt: PromptDocument,
		selectedNodeId: Schema.optional(Schema.String),
		steps: Schema.optional(PromptSteps),
		documentVersion: Schema.optional(Schema.Number),
	},
	RequestedSelectNodeEditor: { nodeId: Schema.optional(Schema.String) },
	ChangedEditTargetEditor: { nodeId: Schema.optional(Schema.String) },
	RequestedPromptChangeInspector: {
		prompt: PromptDocument,
		selectedNodeId: Schema.String,
		steps: PromptSteps,
		documentVersion: Schema.optional(Schema.Number),
	},
	// Autosave.
	CompletedWaitBeforeSave: { revision: Schema.Number, generation: Schema.Number },
	SucceededSaveDraft: { revision: Schema.Number, generation: Schema.Number },
	FailedSaveDraft: { revision: Schema.Number, generation: Schema.Number, errors: Schema.Array(Schema.String) },
	ClickedRetrySave: {},
	// The page header.
	RequestedSaveDescriptionHeader: { description: Schema.String },
	SucceededSaveManifest: {},
	FailedSaveManifest: { reason: Schema.String },
	// The glass panel and its zones.
	RequestedTabPanel: { tab: LabPanelTab },
	RequestedExpandedPanel: { expanded: Schema.Boolean },
	RequestedViewPanel: { view: LabView },
	ClickedOutlineSection: { row: Schema.Number },
	ToggledOutlineSection: { nodeId: Schema.String },
	PressedHistoryToggle: {},
	ClickedFixture: { id: Schema.String },
	PickedContextFixture: { id: Schema.String },
	PickedModel: { model: Schema.String },
	PickedThinking: { thinking: Schema.String },
	// Annotate mode on the surface.
	PickedNodeTargeting: { nodeId: Schema.String },
	PickedRangeTargeting: { target: PromptAnnotationTarget },
	RequestedClearPinTargeting: {},
	RequestedFileComposer: { body: Schema.String, disposition: RequestDisposition },
	RequestedCancelComposer: {},
	CompletedMintAnnotationId: {
		annotationId: Schema.String,
		filing: NoteFiling,
		/** The run id of the note this filing replaces. */
		dismiss: Schema.NullOr(Schema.String),
	},
	RequestedSelectMarginRail: { nodeId: Schema.String, threadKey: Schema.String },
	RequestedHighlightMarginRail: { nodeId: Schema.NullOr(Schema.String) },
	// The session: inline bars, the draft banner and the queue.
	RequestedReplyThreadBar: { alias: Schema.String, body: Schema.String },
	ClickedAccept: { alias: Schema.String },
	ClickedReject: { alias: Schema.String },
	ClickedAcceptAll: {},
	ClickedDiscardDraft: {},
	RequestedApplyQueue: {},
	RequestedFileGlobalQueue: { body: Schema.String },
	RequestedFocusTargetQueue: { nodeId: Schema.String },
	RequestedHighlightQueue: { nodeId: Schema.NullOr(Schema.String) },
	RequestedDismissQueue: { runId: Schema.String },
	RequestedReplyQueue: { alias: Schema.String, body: Schema.String },
	RequestedUndoQueue: { alias: Schema.String },
	// The annotations pane (no session).
	RequestedSelectNodePane: { nodeId: Schema.String },
	RequestedResolvePane: { annotationId: Schema.String },
	RequestedReplyPane: { annotationId: Schema.String, author: Schema.String, body: Schema.String },
});
export type PromptLabMessage = typeof PromptLabMessage.Type;

export const PromptLabEvents = UiSchema.TaggedEnum({
	/** The draft after an edit, an undo or a redo (`onDraftChange`). */
	ChangedDraft: { prompt: PromptDocument },
	/** Show this view (`onViewChange`). A host that controls `view` passes it back. */
	RequestedView: { view: LabView },
	/** A state fixture was picked (`stateZone.onFixtureSelect`). */
	RequestedFixture: { id: Schema.String },
	/** A context fixture was picked (`contextFixtures.onFixtureSelect`). */
	RequestedContextFixture: { id: Schema.String },
	/** A model was picked in the CONFIG zone (`configZone.onModelChange`). */
	RequestedModel: { model: Schema.String },
	/** A thinking level was picked (`configZone.onThinkingChange`). */
	RequestedThinking: { thinking: Schema.String },
	/** Session: accept this staged proposal (`onAccept`). */
	RequestedAccept: { alias: Schema.String },
	/** Session: reject this staged proposal (`onReject`). */
	RequestedReject: { alias: Schema.String },
	/** Session: undo this applied request (`onUndo`). */
	RequestedUndo: { alias: Schema.String },
	/** Session: accept every staged proposal (`onAcceptAll`). */
	RequestedAcceptAll: {},
	/** Session: discard the staged draft (`onDiscardDraft`). */
	RequestedDiscardDraft: {},
	/** Session: a reply to a waiting request (`onReplyToRequest`). */
	RequestedReplyToRequest: { alias: Schema.String, body: Schema.String },
	/** Session: a note for a host without filings (`onSendRequest`). A null target is the document. */
	RequestedSendRequest: { target: Schema.NullOr(PromptAnnotationTarget), body: Schema.String },
	/** Session: a filed note, with the id the lab minted for it (`onFileRequest`). */
	RequestedFileRequest: {
		annotationId: Schema.String,
		disposition: RequestDisposition,
		target: Schema.NullOr(PromptAnnotationTarget),
		body: Schema.String,
	},
	/** Session: dismiss a queued note, by run id (`onDismissRequest`). */
	RequestedDismissRequest: { annotationId: Schema.String },
	/** Session: run these queued notes as one batch, in this order (`onApplyQueue`). */
	RequestedApplyQueue: { annotationIds: Schema.Array(Schema.String) },
});
export type PromptLabEvents = typeof PromptLabEvents.Type;

const Message = PromptLabMessage;
const Events = PromptLabEvents;

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** Reads this browser's saved style settings, once, for a lab whose host controls none. */
export const ReadStyleSettings = Command.make("ReadStyleSettings", {}, () =>
	Effect.sync(() => Message.CompletedReadStyleSettings({ settings: loadPromptStyleSettings() })),
);

/** The autosave debounce. A newer wait replaces the one before it. */
export const WaitBeforeSave = Command.make(
	"WaitBeforeSave",
	{ args: { revision: Schema.Number, generation: Schema.Number }, mode: "switch" },
	({ revision, generation }) =>
		Effect.sleep(Duration.millis(AUTOSAVE_DELAY_MS)).pipe(Effect.as(Message.CompletedWaitBeforeSave({ revision, generation }))),
);

export class SaveDraft extends Command.Service<SaveDraft>()("lab/SaveDraft", {
	args: { prompt: PromptDocument, revision: Schema.Number, generation: Schema.Number },
	success: PromptLabMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const host = yield* PromptLabHost;
			return ({ prompt, revision, generation }) =>
				host.save(prompt).pipe(
					Effect.match({
						onSuccess: (outcome) =>
							"hash" in outcome
								? Message.SucceededSaveDraft({ revision, generation })
								: Message.FailedSaveDraft({ revision, generation, errors: outcome.errors }),
						onFailure: (error) => Message.FailedSaveDraft({ revision, generation, errors: [error.text("Save failed")] }),
					}),
				);
		}),
	);
}

export class SaveManifest extends Command.Service<SaveManifest>()("lab/SaveManifest", {
	args: { model: Schema.String, description: Schema.String },
	success: PromptLabMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const host = yield* PromptLabHost;
			return (patch) =>
				host.saveManifest(patch).pipe(
					Effect.match({
						onSuccess: (outcome) =>
							"ok" in outcome
								? Message.SucceededSaveManifest()
								: Message.FailedSaveManifest({ reason: outcome.errors.join("; ") }),
						onFailure: (error) => Message.FailedSaveManifest({ reason: error.text("Save failed") }),
					}),
				);
		}),
	);
}

let annotationIdCounter = 0;

/**
 * Mints the lab's handle for a filed note. It exists before the host has seen
 * anything, so the host's run and apply calls have something stable to name
 * (`crypto.randomUUID` matches the annotation store's own ids; the counter is
 * for runtimes without it).
 */
export const MintAnnotationId = Command.make(
	"MintAnnotationId",
	{ args: { filing: NoteFiling, dismiss: Schema.NullOr(Schema.String) } },
	({ filing, dismiss }) =>
		Effect.sync(() => {
			const uuid = (globalThis as { readonly crypto?: { readonly randomUUID?: () => string } }).crypto?.randomUUID;
			annotationIdCounter += 1;
			const annotationId =
				typeof uuid === "function" ? globalThis.crypto.randomUUID() : `annotation-${Date.now()}-${annotationIdCounter}`;
			return Message.CompletedMintAnnotationId({ annotationId, filing, dismiss });
		}),
);

export class AddAnnotation extends Command.Service<AddAnnotation>()("lab/AddAnnotation", {
	args: { target: PromptAnnotationTarget, body: Schema.String },
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const host = yield* PromptLabHost;
			return ({ target, body }) => host.annotations.add({ target, body, intent: "agent-request", author: "you" });
		}),
	);
}

export class ResolveAnnotation extends Command.Service<ResolveAnnotation>()("lab/ResolveAnnotation", {
	args: { annotationId: Schema.String },
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const host = yield* PromptLabHost;
			return ({ annotationId }) => host.annotations.resolve(annotationId);
		}),
	);
}

export class ReplyToAnnotation extends Command.Service<ReplyToAnnotation>()("lab/ReplyToAnnotation", {
	args: { annotationId: Schema.String, author: Schema.String, body: Schema.String },
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const host = yield* PromptLabHost;
			return ({ annotationId, author, body }) => host.annotations.reply(annotationId, { author, body });
		}),
	);
}

type LabCommand =
	| ReturnType<typeof ReadStyleSettings.make>
	| ReturnType<typeof WaitBeforeSave.make>
	| ReturnType<typeof SaveDraft.make>
	| ReturnType<typeof SaveManifest.make>
	| ReturnType<typeof MintAnnotationId.make>
	| ReturnType<typeof AddAnnotation.make>
	| ReturnType<typeof ResolveAnnotation.make>
	| ReturnType<typeof ReplyToAnnotation.make>;

/** The annotations pane's agent, served by the lab's host. */
const AnnotationAgentFromHost = Layer.effect(
	AnnotationAgent,
	Effect.gen(function* () {
		const host = yield* PromptLabHost;
		return {
			run: (annotationId: string) =>
				host.runAnnotationAgent(annotationId).pipe(Effect.mapError((error) => new AnnotationAgentError({ cause: error.cause }))),
			undo: (patchId: string, changedIds: ReadonlyArray<string> | undefined) =>
				host
					.undoAnnotationPatch(patchId, changedIds)
					.pipe(Effect.mapError((error) => new AnnotationAgentError({ cause: error.cause }))),
		};
	}),
);

/** The annotations pane, with its agent wired to the lab's host. */
export const LabAnnotationsPane = PromptAnnotationsPane.pipe(Component.provide(AnnotationAgentFromHost));

// ---------------------------------------------------------------------------
// update
// ---------------------------------------------------------------------------

/** One `update` call's result, built up by the transition helpers. */
class Turn {
	model: PromptLabModel;
	readonly commands: Array<LabCommand> = [];
	readonly events: Array<PromptLabEvents> = [];

	constructor(
		readonly before: PromptLabModel,
		readonly props: PromptLabProps,
	) {
		this.model = before;
	}

	/** The values derived from the Model as it is now in this turn. */
	get lab(): Lab {
		return labOf(this.model, this.props);
	}

	set(fields: Partial<PromptLabModel>): this {
		this.model = { ...this.model, ...fields };
		return this;
	}

	run(command: LabCommand): this {
		this.commands.push(command);
		return this;
	}

	emit(event: PromptLabEvents): this {
		this.events.push(event);
		return this;
	}

	autosave(step: AutosaveStep): this {
		this.set({ autosave: step.state });
		const { revision, generation } = step.state;
		if (step.work === "Wait") this.run(WaitBeforeSave.make({ revision, generation }));
		if (step.work === "Save") {
			const prompt = this.model.history.present;
			this.set({ sentDraft: prompt }).run(SaveDraft.make({ prompt, revision, generation }));
		}
		return this;
	}
}

const nodeSurvives = (prompt: PromptDocumentType, nodeId: string): boolean => {
	let found = false;
	visitPrompt(prompt, ({ node }) => {
		if (!found && "type" in node && node.id === nodeId) found = true;
	});
	return found;
};

/**
 * Pins a target for a new note, or for the queued note `editing`. Each new pin
 * goes through here, so an edited note's id never reaches another target.
 */
const pinTarget = (turn: Turn, target: PromptLabModel["annotationTarget"], editing: PromptEditRequest | null = null) =>
	turn.set({
		annotationTarget: target,
		editingRequestAlias: editing === null ? null : editing.alias,
		editingRunId: editing === null ? null : requestRunId(editing),
	});

/** In annotate mode a selection picks the annotation target; in edit mode it only mounts DETAILS. */
const selectNode = (turn: Turn, nodeId: string | undefined) => {
	turn.set({ selectedNodeId: nodeId ?? null });
	if (turn.model.mode === "annotate") {
		pinTarget(turn, nodeId === undefined ? null : targetForNode(turn.lab.editor.prompt, nodeId));
	}
};

const clearAnnotationSelection = (turn: Turn) =>
	// Cancelling an edit of a queued note leaves the note as it was.
	pinTarget(turn, null).set({ selectedNodeId: null });

const showView = (turn: Turn, view: LabView) => turn.set({ view }).emit(Events.RequestedView({ view }));

const enterMode = (turn: Turn, mode: PromptLabModel["mode"]) => {
	if (mode === turn.model.mode) return;
	const selected = turn.model.selectedNodeId;
	turn.set({
		mode,
		// Annotate owns the glass: a parked History view would resurface, stale, on the way back.
		...(mode === "annotate" ? { panelHistory: false } : {}),
		// Leaving ends the narration too: there is nothing to watch from outside the mode.
		...(mode === "edit" ? { applyingQueue: false } : {}),
	});
	// Entering adopts the selected node as the pending target; leaving drops the target.
	pinTarget(turn, mode === "annotate" && selected !== null ? targetForNode(turn.lab.editor.prompt, selected) : null);
};

/** AI annotates the system prompt. Leaving it restores the view that was active before AI opened. */
const showTab = (turn: Turn, tab: LabPanelTab) => {
	if (tab === "ai") {
		const lab = turn.lab;
		turn.set({ returnView: lab.activeView });
		if (!lab.inSystem) showView(turn, "system");
		enterMode(turn, "annotate");
		return;
	}
	enterMode(turn, "edit");
	showView(turn, turn.model.returnView);
};

/** A commit, an undo or a redo changed the draft: tell the host. */
const draftChanged = (turn: Turn) => turn.emit(Events.ChangedDraft({ prompt: turn.model.history.present }));

const commitChange = (
	turn: Turn,
	change: {
		readonly prompt: PromptDocumentType;
		readonly selectedNodeId?: string | undefined;
		readonly steps?: Steps | undefined;
		readonly documentVersion?: number | undefined;
	},
) => {
	// An edit carries its whole document. One made on a replaced version would bring that version back.
	if (change.documentVersion !== undefined && change.documentVersion !== turn.model.documentVersion) return;
	const before = turn.model.history;
	const history =
		change.steps === undefined
			? commitDraftMeta(before, { title: change.prompt.title, description: change.prompt.description })
			: commitDraftSteps(before, change.steps, change.prompt);
	turn.set({ history, selectedNodeId: change.selectedNodeId ?? null });
	if (history !== before) draftChanged(turn);
};
type Steps = typeof PromptSteps.Type;

/** One composer per edited note, and one for new notes. */
const composerKey = (model: PromptLabModel): string => model.editingRunId ?? "new";

/** Files one note. With a session it goes to the host; without one it lands in the annotation store. */
const fileNote = (turn: Turn, body: string, disposition: typeof RequestDisposition.Type) => {
	const session = turn.props.session;
	const editing = turn.model.editingRunId;
	const original = editing === null ? undefined : session?.requests.find((request) => requestRunId(request) === editing);
	// An edited note whose request is gone is filed below as a new note: its text is never dropped.
	if (editing !== null && (session === undefined || original !== undefined)) {
		// Editing a queued note: refile it with the original's target and
		// disposition, then dismiss the original. The host sees a replace.
		if (session !== undefined && original !== undefined) {
			const dismiss = requestRunId(original);
			if (session.canFileRequest === true) {
				turn.run(
					MintAnnotationId.make({
						filing: { disposition: requestDisposition(original), target: original.target, body },
						dismiss,
					}),
				);
			} else {
				if (session.canSendRequest === true) turn.emit(Events.RequestedSendRequest({ target: original.target, body }));
				turn.emit(Events.RequestedDismissRequest({ annotationId: dismiss }));
			}
		}
		clearAnnotationSelection(turn);
		return;
	}
	const pinned = turn.model.annotationTarget;
	if (pinned === null) return;
	// A node note keeps its target, stamped with its content fingerprint so
	// the queue can notice later that the node moved under it.
	const target = disposition === "global" ? null : withTargetFingerprint(turn.lab.editor.prompt, pinned);
	if (session?.canFileRequest === true) {
		turn.run(MintAnnotationId.make({ filing: { disposition, target, body }, dismiss: null }));
	} else if (session?.canSendRequest === true) {
		turn.emit(Events.RequestedSendRequest({ target, body }));
	} else {
		// The store has no document-level target kind: a global note keeps the
		// pinned target, which for a document composer is the document itself.
		turn.run(AddAnnotation.make({ target: target ?? pinned, body }));
	}
	clearAnnotationSelection(turn);
};

const scrollToRow = (turn: Turn, view: LabView, row: number, pin: boolean) =>
	turn.set({ scroll: { view, row, pin, click: (turn.model.scroll?.click ?? 0) + 1 } });

const transition = (turn: Turn, message: PromptLabMessage): void =>
	Message.match(message, {
		ChangedPrompt: () => {
			const prompt = turn.props.prompt;
			const before = turn.model;
			// Hosts refetch the document after saves and accepts and hand back a
			// new object with the same content: that is no change. The same goes
			// for the draft the lab saved, also while that save is in flight.
			if (
				promptFingerprint(before.source) === promptFingerprint(prompt) ||
				isSavedBaseline(before.history, prompt) ||
				(before.autosave.saving && before.sentDraft !== null && sameDraft(before.sentDraft, prompt))
			) {
				turn.set({ source: prompt });
				return;
			}
			const pin = before.annotationTarget;
			turn.set({
				source: prompt,
				// The draft itself coming back (a save's echo) leaves the open editor alone.
				documentVersion:
					promptFingerprint(before.history.present) === promptFingerprint(prompt)
						? before.documentVersion
						: before.documentVersion + 1,
				history: startDraftHistory(prompt),
				// Keep the selection and the open composer when their node survived the swap.
				selectedNodeId:
					before.selectedNodeId !== null && nodeSurvives(prompt, before.selectedNodeId) ? before.selectedNodeId : null,
				annotationTarget: pin !== null && pin.nodeId !== pin.docId && !nodeSurvives(prompt, pin.nodeId) ? null : pin,
				saveErrors: [],
				// A swap ends any queued or running save of the document before it.
				autosave: idleAutosave(before.autosave.generation + 1),
			});
		},
		// Host navigation can leave the system view without the rail: do not restore a stale AI mode later.
		LeftSystemView: () => {
			const { mode, annotationTarget, applyingQueue } = turn.model;
			if (mode !== "edit" || annotationTarget !== null || applyingQueue) {
				pinTarget(turn, null).set({ mode: "edit", applyingQueue: false });
			}
		},
		LostRevisions: () => {
			turn.set({ panelHistory: false });
		},
		// Every queued request has a staged proposal, or left the queue: the run is over.
		DrainedQueue: () => {
			turn.set({ applyingQueue: false });
		},
		// The session ended, or never started, with notes still open: nothing runs them now.
		EndedSession: () => {
			turn.set({ applyingQueue: false, sessionEpoch: sessionEpochOf(turn.props) });
		},
		ChangedAnnotations: ({ annotations }) => {
			turn.set({ annotations });
		},
		ChangedMotionPreference: ({ reduced }) => {
			turn.set({ reducedMotion: reduced });
		},
		CompletedReadStyleSettings: ({ settings }) => {
			turn.set({ savedStyle: settings });
		},
		ResizedLab: ({ wide }) => {
			if (wide !== turn.model.dockInMargin) turn.set({ dockInMargin: wide });
		},
		SpiedOutline: ({ row }) => {
			if (row !== turn.model.outlineActiveRow) turn.set({ outlineActiveRow: row });
		},
		PressedShortcut: ({ shortcut }) => {
			const lab = turn.lab;
			switch (shortcut) {
				case "Escape":
					// Esc finishes the mode; out of the mode it folds the outline.
					if (lab.annotateActive) showTab(turn, "edit");
					else if (turn.model.outlineExpanded) turn.set({ outlineExpanded: false });
					return;
				case "Save":
					if (lab.inSystem && lab.canSave) turn.autosave(flushAutosave(turn.model.autosave));
					return;
				case "Undo":
				case "Redo": {
					if (!lab.inSystem) return;
					const before = turn.model.history;
					const history = shortcut === "Undo" ? undoDraft(before) : redoDraft(before);
					if (history === before) return;
					turn.set({ history });
					draftChanged(turn);
				}
			}
		},
		RequestedPromptChangeEditor: (change) => commitChange(turn, change),
		RequestedPromptChangeInspector: (change) => commitChange(turn, change),
		RequestedSelectNodeEditor: ({ nodeId }) => selectNode(turn, nodeId),
		ChangedEditTargetEditor: ({ nodeId }) => {
			turn.set({ caretNodeId: nodeId ?? null });
		},
		CompletedWaitBeforeSave: ({ revision, generation }) => {
			if (generation === turn.model.autosave.generation) turn.autosave(autosaveWaited(turn.model.autosave, revision));
		},
		SucceededSaveDraft: ({ generation }) => {
			if (generation !== turn.model.autosave.generation) return;
			turn.set({ saveErrors: [] });
			// The host holds the draft that was sent, also when the lab's draft moved on since.
			turn.set({ history: markDraftSaved(turn.model.history, turn.model.sentDraft ?? undefined) });
			if (!isDraftDirty(turn.model.history)) turn.autosave(cancelAutosave(turn.model.autosave));
			turn.autosave(finishAutosave(turn.model.autosave));
		},
		FailedSaveDraft: ({ generation, errors }) => {
			if (generation !== turn.model.autosave.generation) return;
			turn.set({ saveErrors: errors });
			turn.autosave(finishAutosave(turn.model.autosave));
		},
		ClickedRetrySave: () => {
			if (turn.lab.canSave) turn.autosave(flushAutosave(turn.model.autosave));
		},
		// Each save carries both fields: the endpoint's contract is the whole patch.
		RequestedSaveDescriptionHeader: ({ description }) => {
			const lab = turn.lab;
			const manifest = turn.props.manifest;
			if (turn.props.canSaveManifest !== true || turn.model.manifestSaving) return;
			const model = lab.manifestModel;
			const saved = lab.manifestEdit?.saved ?? null;
			const edit = { manifestKey: lab.manifestKey ?? "", model, description, error: lab.manifestEdit?.error ?? null, saved };
			// The host's manifest prop stays old until the host refreshes it.
			const held = saved ?? manifest;
			if (held !== undefined && model === held.model && description === held.description) {
				turn.set({ manifestEdit: edit });
				return;
			}
			turn.set({ manifestEdit: { ...edit, error: null }, manifestSaving: true }).run(SaveManifest.make({ model, description }));
		},
		SucceededSaveManifest: () => {
			const edit = turn.model.manifestEdit;
			turn.set({
				manifestSaving: false,
				manifestEdit: edit === null ? null : { ...edit, saved: { model: edit.model, description: edit.description } },
			});
		},
		FailedSaveManifest: ({ reason }) => {
			const edit = turn.model.manifestEdit;
			turn.set({ manifestSaving: false, manifestEdit: edit === null ? null : { ...edit, error: reason } });
		},
		RequestedTabPanel: ({ tab }) => showTab(turn, tab),
		RequestedExpandedPanel: ({ expanded }) => {
			turn.set({ outlineExpanded: expanded });
		},
		RequestedViewPanel: ({ view }) => {
			enterMode(turn, "edit");
			showView(turn, view);
		},
		// Clicking is the selection here: mark it at once, not when the smooth scroll settles.
		ClickedOutlineSection: ({ row }) => {
			turn.set({ outlineActiveRow: row });
			scrollToRow(turn, turn.lab.activeView, row, true);
		},
		ToggledOutlineSection: ({ nodeId }) => {
			const view = turn.lab.activeView;
			const ids = turn.model.collapsedOutline[view] ?? [];
			turn.set({
				collapsedOutline: {
					...turn.model.collapsedOutline,
					[view]: ids.includes(nodeId) ? ids.filter((id) => id !== nodeId) : [...ids, nodeId],
				},
			});
		},
		PressedHistoryToggle: () => {
			turn.set({ panelHistory: !turn.lab.panelHistory });
		},
		ClickedFixture: ({ id }) => {
			turn.emit(Events.RequestedFixture({ id }));
		},
		PickedContextFixture: ({ id }) => {
			turn.emit(Events.RequestedContextFixture({ id }));
		},
		PickedModel: ({ model }) => {
			turn.emit(Events.RequestedModel({ model }));
		},
		PickedThinking: ({ thinking }) => {
			turn.emit(Events.RequestedThinking({ thinking }));
		},
		PickedNodeTargeting: ({ nodeId }) => selectNode(turn, nodeId),
		PickedRangeTargeting: ({ target }) => {
			// The open edit of a queued note stays on its block: only Cancel or a save closes it.
			if (turn.model.editingRunId !== null && turn.model.annotationTarget !== null) return;
			// The node stays selected for the ring flows while the range feeds
			// the composer. A range anchored on the document selects no node.
			pinTarget(turn, target).set({ selectedNodeId: target.nodeId === target.docId ? null : target.nodeId });
		},
		RequestedClearPinTargeting: () => {
			clearAnnotationSelection(turn);
		},
		RequestedFileComposer: ({ body, disposition }) => fileNote(turn, body, disposition),
		RequestedCancelComposer: () => {
			clearAnnotationSelection(turn);
		},
		CompletedMintAnnotationId: ({ annotationId, filing, dismiss }) => {
			turn.emit(Events.RequestedFileRequest({ annotationId, ...filing }));
			if (dismiss !== null) turn.emit(Events.RequestedDismissRequest({ annotationId: dismiss }));
		},
		// A bubble click selects its block and reopens the composer on the
		// note, prefilled: a save refiles the note and dismisses the original.
		RequestedSelectMarginRail: ({ nodeId, threadKey }) => {
			turn.set({ selectedNodeId: nodeId });
			const request = turn.lab.requests.find((candidate) => requestRunId(candidate) === threadKey);
			if (request !== undefined && request.target !== null) {
				pinTarget(turn, request.target, request);
			}
		},
		RequestedHighlightMarginRail: ({ nodeId }) => {
			turn.set({ litCommentNodeId: nodeId });
		},
		RequestedReplyThreadBar: ({ alias, body }) => {
			turn.emit(Events.RequestedReplyToRequest({ alias, body }));
		},
		ClickedAccept: ({ alias }) => {
			turn.emit(Events.RequestedAccept({ alias }));
		},
		ClickedReject: ({ alias }) => {
			turn.emit(Events.RequestedReject({ alias }));
		},
		ClickedAcceptAll: () => {
			turn.emit(Events.RequestedAcceptAll());
		},
		ClickedDiscardDraft: () => {
			turn.emit(Events.RequestedDiscardDraft());
		},
		RequestedApplyQueue: () => {
			const annotationIds = turn.lab.applyIds;
			if (annotationIds.length === 0) return;
			turn.set({ applyingQueue: true }).emit(Events.RequestedApplyQueue({ annotationIds }));
		},
		// The rail's document input files a `global` note.
		RequestedFileGlobalQueue: ({ body }) => {
			const session = turn.props.session;
			if (session?.canFileRequest === true) {
				turn.run(MintAnnotationId.make({ filing: { disposition: "global", target: null, body }, dismiss: null }));
			} else if (session?.canSendRequest === true) {
				turn.emit(Events.RequestedSendRequest({ target: null, body }));
			}
		},
		// A queue card's click: select its node and bring its first row near the top.
		RequestedFocusTargetQueue: ({ nodeId }) => {
			turn.set({ selectedNodeId: nodeId });
			const range = nodeRowRange(turn.lab.lines, nodeId);
			if (range !== null) scrollToRow(turn, "system", range.start, false);
		},
		RequestedHighlightQueue: ({ nodeId }) => {
			turn.set({ litCommentNodeId: nodeId });
		},
		RequestedDismissQueue: ({ runId }) => {
			turn.emit(Events.RequestedDismissRequest({ annotationId: runId }));
		},
		RequestedReplyQueue: ({ alias, body }) => {
			turn.emit(Events.RequestedReplyToRequest({ alias, body }));
		},
		RequestedUndoQueue: ({ alias }) => {
			turn.emit(Events.RequestedUndo({ alias }));
		},
		RequestedSelectNodePane: ({ nodeId }) => selectNode(turn, nodeId),
		RequestedResolvePane: ({ annotationId }) => {
			turn.run(ResolveAnnotation.make({ annotationId }));
		},
		RequestedReplyPane: ({ annotationId, author, body }) => {
			turn.run(ReplyToAnnotation.make({ annotationId, author, body }));
		},
	});

/**
 * Autosave follows the draft: a dirty, valid draft saves shortly after the
 * last edit, and an invalid or clean draft cancels queued work (validation
 * gates every save). A clean draft has no save to report an error of.
 */
const followDraft = (turn: Turn) => {
	const before = turn.before.history;
	const after = turn.model.history;
	if (turn.model.saveErrors.length > 0 && !isDraftDirty(after)) turn.set({ saveErrors: [] });
	if (turn.props.canSave !== true) return;
	const { autosave } = turn.model;
	const edited = after.present !== before.present;
	if (!edited && after.savedCanonical === before.savedCanonical) return;
	if (!isDraftDirty(after) || turn.lab.errorCount > 0) turn.autosave(cancelAutosave(autosave));
	// A save that ended moved only the baseline: the work queued for this draft goes on.
	else if (edited || !(autosave.saving || autosavePending(autosave))) turn.autosave(scheduleAutosave(autosave));
};

// ---------------------------------------------------------------------------
// view
// ---------------------------------------------------------------------------

/**
 * Annotate-mode cursor affordance: rows read as pick targets, not text. The
 * `.cursor-text` / `.cursor-pointer` descendants (row text, markers,
 * brackets) are overridden explicitly; buttons keep their own cursor.
 *
 * The `user-select: text` rule is the Cmd+drag guarantee: whatever selection
 * behavior the editor chrome carries (the gutter and list markers are
 * `select-none`), the row TEXT region must stay natively selectable or the
 * range-annotation drag has nothing to read on release.
 *
 * The zeroed row-wash vars keep annotate mode BORDER-ONLY. `XmlRow` paints
 * its own full-bleed hover/selection washes from these custom properties, and
 * the hover wash spans the whole hovered node's row range — under the
 * targeting ring that compounded into a wide tinted band, exactly the thing
 * the dotted ring is supposed to replace. Redefining the vars here beats the
 * root section's inline `promptStyleVars` for this subtree only, so EDIT mode
 * (where the sheet is not attached) keeps every wash untouched.
 *
 * The `[data-prompt-affordance]` rule makes annotate mode annotation-ONLY:
 * every editor affordance the surface renders (the block grip/menu cluster,
 * the slash menu) carries that stamp, and hiding them here — rather than
 * conditionally rendering — keeps edit mode byte-identical.
 */
export const ANNOTATE_CURSOR_CSS = `
  [data-annotation-targeting="true"] {
    --prompt-editor-hover-bg: transparent;
    --prompt-editor-selection-bg: transparent;
    --prompt-editor-active-line-bg: transparent;
  }
  [data-annotation-targeting="true"] [data-prompt-node-id],
  [data-annotation-targeting="true"] [data-prompt-node-id] .cursor-text,
  [data-annotation-targeting="true"] [data-prompt-node-id] .cursor-pointer {
    cursor: crosshair;
  }
  [data-annotation-targeting="true"] [data-prompt-row-text] {
    -webkit-user-select: text;
    user-select: text;
  }
  [data-annotation-targeting="true"] [data-prompt-affordance] {
    display: none;
  }
`;

const PromptLabDef = Html.component({
	name: "PromptLab",
	props: PromptLabProps,
	model: PromptLabModel,
	message: PromptLabMessage,
	events: PromptLabEvents,
	slots: ["revisions"],
	// The draft's history, the autosave in flight and what the DOM reported do not survive navigation.
	restore: false,
});

const toMessage = (signal: LabSignal): PromptLabMessage => {
	switch (signal._tag) {
		case "Resized":
			return Message.ResizedLab({ wide: signal.wide });
		case "Spied":
			return Message.SpiedOutline({ row: signal.row });
		case "Pressed":
			return Message.PressedShortcut({ shortcut: signal.shortcut });
	}
};

/** The save state, as the glass panel whispers it. Silent while the draft is saved. */
const SaveWhisper = PromptLabDef.fragment((h, lab: Lab) =>
	AutosaveWhisper(h, {
		dirty: lab.dirty,
		errorCount: lab.errorCount,
		pending: autosavePending(lab.model.autosave),
		saving: lab.model.autosave.saving,
		saveErrors: lab.model.saveErrors,
		onRetry: Message.ClickedRetrySave(),
	}),
);

/** The system view: the editor inside the targeting container, with everything that rides in its slots. */
const SystemSurface = PromptLabDef.fragment((h, lab: Lab) => {
	const { props, model } = lab;
	const editor = lab.editor;
	const session = props.session;
	const annotateActive = lab.annotateActive;
	const staged = lab.staged;
	const inline = lab.inline;
	const manifest = props.manifest;
	const tickCss = annotateActive ? lab.commentTickCss : "";
	const manifestError = lab.manifestEdit?.error ?? null;
	const editorSlots: Record<string, unknown> = {};
	for (const insert of inline.content) {
		editorSlots[insert.slot] =
			insert.kind === "thread"
				? InlineThreadBar(h, {
						key: `${model.sessionEpoch}:${insert.request.alias}`,
						props: { alias: insert.request.alias, author: insert.request.author, message: insert.message },
						onEmit: {
							RequestedReply: ({ body }) => Message.RequestedReplyThreadBar({ alias: insert.request.alias, body }),
						},
					})
				: // Kept while its note is open: a waiting row above it moves the composer to another slot.
					h.keepAlive(
						({ key, model: lab }) => lab.annotationTarget !== null && key === composerKey(lab),
						(s) =>
							InlineComposer(s, {
								// A new composer per edited note, so its prefill lands.
								key: composerKey(model),
								props: {
									documentTarget: insert.documentTarget,
									...(insert.initialValue === undefined ? {} : { initialValue: insert.initialValue }),
								},
								onEmit: {
									RequestedFile: ({ body, disposition }) => Message.RequestedFileComposer({ body, disposition }),
									RequestedCancel: () => Message.RequestedCancelComposer(),
								},
							}),
					);
	}
	for (const { slot, proposal, author } of staged.bars) {
		editorSlots[slot] = ProposalActionBar(h, {
			alias: proposal.requestAlias,
			author,
			summary: proposal.summary,
			acceptDisabledReason: acceptDisabledReason(lab.proposals, proposal.requestAlias),
			rejectDisabledReason: rejectDisabledReason(lab.proposals, proposal.requestAlias),
			onAccept: Message.ClickedAccept({ alias: proposal.requestAlias }),
			onReject: Message.ClickedReject({ alias: proposal.requestAlias }),
		});
	}
	// The inline composer and thread bars travel INTO the surface as in-flow
	// inserts above their target rows; staged proposals replace their rows
	// with the inline diff. Composing is annotate-only; diffs and thread bars
	// show in both modes.
	return PromptTargeting(h, {
		props: {
			active: annotateActive,
			prompt: editor.prompt,
			pinned: annotateActive ? model.annotationTarget : null,
			className: "relative flex min-h-0 min-w-0 flex-1 overflow-hidden",
		},
		onEmit: {
			PickedNode: ({ nodeId }) => Message.PickedNodeTargeting({ nodeId }),
			PickedRange: ({ target }) => Message.PickedRangeTargeting({ target }),
			RequestedClearPin: () => Message.RequestedClearPinTargeting(),
		},
		slots: {
			content: [
				PromptFlowXml(h, {
					props: {
						prompt: editor.prompt,
						documentVersion: model.documentVersion,
						...(model.selectedNodeId === null ? {} : { selectedNodeId: model.selectedNodeId }),
						...(session !== undefined && staged.regions.length > 0 ? { stagedRegions: staged.regions } : {}),
						...(inline.inserts.length > 0 ? { inlineInserts: inline.inserts } : {}),
						targeting: annotateActive,
						hasLead: manifest !== undefined,
					},
					onEmit: {
						RequestedPromptChange: (change) => Message.RequestedPromptChangeEditor({ ...change, documentVersion: model.documentVersion }),
						RequestedSelectNode: ({ nodeId }) => Message.RequestedSelectNodeEditor({ nodeId }),
						ChangedEditTarget: ({ nodeId }) => Message.ChangedEditTargetEditor({ nodeId }),
					},
					slots: {
						...editorSlots,
						// Notion-page header: part of the scrolling document, on the
						// same content column as the rows.
						...(manifest === undefined
							? {}
							: {
									lead: PromptPageHeader(h, {
										props: {
											name: manifest.name,
											description: lab.manifestDescription,
											editable: lab.canSaveManifest,
											...(manifestError === null ? {} : { error: manifestError }),
										},
										onEmit: {
											RequestedSaveDescription: ({ description }) => Message.RequestedSaveDescriptionHeader({ description }),
										},
									}),
								}),
						// Annotation signals live in the AI state only: edit mode stays
						// clean of the layer. Open comments ride the rows as margin
						// bubbles, inside the rows container so they scroll with it.
						...(annotateActive
							? {
									rail: RightMarginRail(h, {
										props: { groups: lab.commentGroups },
										onEmit: {
											RequestedSelect: ({ nodeId, threadKey }) => Message.RequestedSelectMarginRail({ nodeId, threadKey }),
											RequestedHighlight: ({ nodeId }) => Message.RequestedHighlightMarginRail({ nodeId }),
										},
									}),
								}
							: {}),
					} as never,
				}),
				tickCss !== "" &&
					h.span
						.key("comment-ticks")
						.attr("hidden", "")
						.attr("data-lab-comment-ticks", "")
						.onMount(AttachStyleSheet({ name: "comment-ticks", css: tickCss })),
				annotateActive &&
					h.span
						.key("annotate-cursor")
						.attr("hidden", "")
						.attr("data-lab-annotate-cursor", "")
						.onMount(AttachStyleSheet({ name: "annotate-cursor", css: ANNOTATE_CURSOR_CSS })),
			],
		},
	});
});

/** The glass panel's body in the AI state: the save whisper over the queue, or the annotations pane. */
const AnnotateWorkspace = PromptLabDef.fragment((h, lab: Lab) => {
	const { props, model } = lab;
	const session = props.session;
	return h.div.class("flex h-full min-h-0 flex-col gap-3").children(
		// Save trouble stays visible while working the AI state.
		lab.canSave && SaveWhisper(h, lab),
		session !== undefined
			? PanelQueue(h, {
					props: {
						queue: lab.requestQueue,
						applying: model.applyingQueue,
						sessionEpoch: sessionEpochOf(props),
						...(session.undoableAlias === undefined ? {} : { undoableAlias: session.undoableAlias }),
						canFileGlobal: true,
						canDismiss: session.canDismissRequest === true,
						canReply: session.canReplyToRequest === true,
						canUndo: session.canUndo === true,
						targetLabels: lab.targetLabels,
					},
					onEmit: {
						RequestedApply: () => Message.RequestedApplyQueue(),
						RequestedFileGlobal: ({ body }) => Message.RequestedFileGlobalQueue({ body }),
						RequestedFocusTarget: ({ nodeId }) => Message.RequestedFocusTargetQueue({ nodeId }),
						RequestedHighlight: ({ nodeId }) => Message.RequestedHighlightQueue({ nodeId }),
						RequestedDismiss: ({ runId }) => Message.RequestedDismissQueue({ runId }),
						RequestedReply: ({ alias, body }) => Message.RequestedReplyQueue({ alias, body }),
						RequestedUndo: ({ alias }) => Message.RequestedUndoQueue({ alias }),
					},
				})
			: LabAnnotationsPane(h, {
					props: {
						prompt: lab.editor.prompt,
						annotations: model.annotations as PromptAnnotationsDocumentType,
						canRunAgent: props.canRunAnnotationAgent === true,
						canUndoPatch: props.canUndoAnnotationPatch === true,
					},
					onEmit: {
						RequestedSelectNode: ({ nodeId }) => Message.RequestedSelectNodePane({ nodeId }),
						RequestedResolve: ({ annotationId }) => Message.RequestedResolvePane({ annotationId }),
						RequestedReply: ({ annotationId, author, body }) => Message.RequestedReplyPane({ annotationId, author, body }),
					},
				}),
	);
});

/** The glass panel's body in the Edit state: the wayfinding zones. */
const NavigationZones = PromptLabDef.fragment((h, lab: Lab) => {
	const { props } = lab;
	const { contextFixtures, configZone, stateZone } = props;
	const sections = lab.outlineSections;
	const showHistory = lab.inSystem && lab.hasRevisions;
	const panelHistory = lab.panelHistory;
	const details = lab.inSystem ? lab.detailsEntry : undefined;
	return [
		lab.canSave && h.div.key("subline").attr("data-lab-view-subline", "system").children(SaveWhisper(h, lab)),
		contextFixtures !== undefined &&
			contextFixtures.fixtures.length > 0 &&
			PanelZone(h, {
				id: "context-fixture",
				label: "Preview",
				children: [
					FixtureSelect(h, { ...contextFixtures, onFixtureSelect: (id) => Message.PickedContextFixture({ id }) }),
				],
			}).key("context-fixture"),
		configZone !== undefined &&
			PanelZone(h, {
				id: "config",
				label: "Config",
				children: [
					ConfigSurface(h, {
						configZone,
						onModelChange: props.canChangeModel === true ? (model) => Message.PickedModel({ model }) : undefined,
						onThinkingChange: props.canChangeThinking === true ? (thinking) => Message.PickedThinking({ thinking }) : undefined,
					}),
				],
			}).key("config"),
		// FIXTURE — state view only: pick the snapshot the surface shows.
		lab.activeView === "state" &&
			stateZone !== undefined &&
			PanelZone(h, {
				id: "fixture",
				label: "Fixture",
				children: [
					PanelFixtureList(h, {
						fixtures: stateZone.fixtures,
						activeFixtureId: stateZone.activeFixtureId,
						onSelect: (id) => Message.ClickedFixture({ id }),
					}),
				],
			}).key("fixture"),
		// OUTLINE — every view; hidden only when the document has no sections to map.
		(sections.length > 0 || showHistory) &&
			h.section
				.key("outline")
				.attr("data-lab-zone", "outline")
				.attr("aria-label", panelHistory ? "Revision history" : "Outline")
				.class("relative pb-3 pt-2")
				.children(
					// History floats above the outline without reserving a row.
					showHistory &&
						RailButton(h, {
							props: {
								tip: panelHistory ? "Back to outline" : "History",
								label: "History",
								pressed: panelHistory,
								data: { "data-lab-history-toggle": "" },
								className: cn(
									"absolute right-0 top-2 z-10 rounded-[var(--ds-radius-base)] p-1.5 transition-colors",
									panelHistory ? "text-foreground" : "text-muted-foreground/50 hover:text-foreground",
								),
							},
							onEmit: { Pressed: () => Message.PressedHistoryToggle() },
							slots: { content: Icon(h, "History", { size: 12 }) },
						}),
					panelHistory
						? // The host's revisions zone: an Effect UI host's slot, or a React host's content through the host slot.
							h.div
								.key("history")
								.attr("data-lab-panel-history", "")
								.onMount(HostSlot({ name: "revisions" }))
								.children(lab.props.revisions === "slot" ? [h.slots.revisions] : [])
						: PanelOutlineList(h, {
								sections,
								activeRow: lab.model.outlineActiveRow,
								onSelect: (section) => Message.ClickedOutlineSection({ row: section.row }),
								collapsedIds: lab.collapsedOutline,
								onToggle: (section) => Message.ToggledOutlineSection({ nodeId: section.nodeId }),
								reducedMotion: lab.model.reducedMotion,
							}).key("outline-list"),
				),
		// DETAILS — mounts while a block is selected OR the caret sits in one
		// (the inspector follows the caret silently); demoted under the outline.
		details !== undefined &&
			PanelZone(h, {
				id: "details",
				label: "Details",
				children: [
					PromptFlowInspector(h, {
						props: { prompt: lab.editor.prompt, model: lab.editor, selectedEntry: details, documentVersion: lab.model.documentVersion },
						onEmit: {
							RequestedPromptChange: (change) =>
								Message.RequestedPromptChangeInspector({ ...change, documentVersion: lab.model.documentVersion }),
						},
					}),
				],
			}).key("details"),
	];
});

const promptLabView = PromptLabDef.view((h, model) => {
	const props = h.props;
	const lab = labOf(model, props);
	const session = props.session;
	const activeView = lab.activeView;
	const annotateActive = lab.annotateActive;
	const settings = lab.styleSettings;
	const proposalCount = session?.proposals.length ?? 0;

	return h.section
		.attr("data-lab-mode", annotateActive ? "annotate" : "edit")
		// `relative` anchors the mode's ambient signals to the lab, not the
		// viewport, so an embedded lab never paints over the page around it.
		.class(cn("@container relative flex h-full min-h-0 flex-1 flex-col bg-card", props.className))
		.style({ ...lab.styleVars, fontFamily: "var(--prompt-editor-font-family)" } as Html.Style)
		.onMount(
			TrackLab({
				view: activeView,
				rows: lab.outlineSections.map((section) => section.row),
				scroll: model.scroll,
				system: lab.inSystem,
				// An open composer owns Escape first: the targeting container clears its pin.
				escape:
					annotateActive && model.annotationTarget !== null
						? "None"
						: annotateActive
							? "Mode"
							: model.outlineExpanded
								? "Outline"
								: "None",
			}).pipe(Mount.map(toMessage)),
		)
		.children(
			// THE MODE AS A TEMPERATURE: the dock tint, and the working shimmer
			// on whatever rows are being worked right now.
			AmbientWash(h, { active: annotateActive, shimmerRows: lab.shimmerRows }),
			h.div.class("flex min-h-0 flex-1 overflow-hidden").children(
				// THE DOCUMENT AREA: no chrome above it. The surfaces span the full
				// region (their scrollbars land at its far right edge); the whole
				// field shares the editor background so the column floats in it.
				h.div
					.class("relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden")
					.style({
						background: EDITOR_COLORS.bg,
						// Expanding navigation overlays the document. Reserve only the
						// persistent rail, so switching tree/AI never reflows text.
						"--prompt-editor-reserved-right": `${DOCK_DEFAULT_WIDTH + settings.panelInset + 12}px`,
					} as Html.Style)
					.children(
						// The three siblings are keyed: unkeyed same-tag siblings match by
						// position, so a banner that comes or goes would rebuild the document.
						model.saveErrors.length > 0 &&
							h.div.key("save-errors").class("shrink-0 border-b border-destructive/30 bg-destructive/5 px-3 py-1.5").children(
								model.saveErrors.map((text, index) =>
									h.p
										.key(`save:${index}`)
										.class(
											"break-words text-[length:var(--ds-font-size-ui-2xs)] leading-[var(--ds-line-height-ui)] text-destructive",
										)
										.children(text),
								),
							),
						// Draft banner: staged agent changes exist and nothing is saved.
						// Accept all / Discard act on the whole draft (session-owned).
						lab.inSystem &&
							proposalCount > 0 &&
							h.div
								.key("draft-banner")
								.attr("data-prompt-draft-banner", "")
								.class("flex shrink-0 items-center gap-3 border-b border-status-info-border bg-status-info-fill px-3 py-1.5")
								.children(
									h.span
										.class("flex-1 text-[length:var(--ds-font-size-ui-xs)] text-status-info")
										.children(`${proposalCount} ${proposalCount === 1 ? "change" : "changes"} staged, nothing saved`),
									h.button
										.attr("type", "button")
										.attr("aria-label", "Accept all")
										.class(
											"rounded-[var(--ds-radius-base)] bg-[color:var(--ds-color-status-success-solid)] px-3 py-0.5 text-[length:var(--ds-font-size-ui-xs)] font-semibold text-[color:var(--ds-color-status-success-on-solid)]",
										)
										.on("click", Message.ClickedAcceptAll())
										.children("Accept all"),
									h.button
										.attr("type", "button")
										.attr("aria-label", "Discard draft")
										.class(
											"rounded-[var(--ds-radius-base)] border border-border px-2.5 py-0.5 text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground",
										)
										.on("click", Message.ClickedDiscardDraft())
										.children("Discard"),
								),
						h.div.key("document").class("flex min-h-0 min-w-0 flex-1 overflow-hidden").children(
							// The document region: the surfaces (and their scrollers) span
							// its full width, so the vertical scrollbar sits at the far
							// right, clear of the text. While the dock is in the margin the
							// content column caps at the document width.
							h.div
								.attr("data-lab-document-view", activeView)
								.class("flex h-full min-h-0 min-w-0 flex-1")
								.style((model.dockInMargin ? { "--prompt-editor-content-width": lab.contentWidth } : {}) as Html.Style)
								.onMount(FadeInView({ view: activeView }))
								.children(
									activeView === "context"
										? ContextSurface(h, {
												props: { ...(props.context === undefined ? {} : { context: props.context }), showOutline: false },
											})
										: activeView === "state" && props.stateZone !== undefined
											? StateSurface(h, { stateZone: props.stateZone }).key("state")
											: activeView === "tools" && props.toolsZone !== undefined
												? ToolsSurface(h, { toolsZone: props.toolsZone }).key("tools")
												: SystemSurface(h, lab),
								),
						),
					),
				// The persistent rail stays fixed while its content expands left.
				GlassPanel(h, {
					props: {
						tab: annotateActive ? "ai" : "edit",
						busy: lab.requestQueue.activeAlias !== null,
						topInset: settings.panelTopInset,
						expanded: model.outlineExpanded,
						views: lab.dockViews,
						activeView,
						...(lab.promptStatus === undefined ? {} : { promptStatus: lab.promptStatus }),
					},
					onEmit: {
						RequestedTab: ({ tab }) => Message.RequestedTabPanel({ tab }),
						RequestedExpanded: ({ expanded }) => Message.RequestedExpandedPanel({ expanded }),
						RequestedView: ({ view }) => Message.RequestedViewPanel({ view }),
					},
					slots: { content: annotateActive ? AnnotateWorkspace(h, lab) : NavigationZones(h, lab) },
				}),
			),
		);
});

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

const annotationChanges = Stream.unwrap(
	Effect.gen(function* () {
		const host = yield* PromptLabHost;
		return host.annotations.changes.pipe(Stream.map((annotations) => Message.ChangedAnnotations({ annotations })));
	}),
);

/** The lab with nothing provided: a test gives it its own Commands and services. */
export const PromptLabNoDeps = PromptLabDef.make({
	init: ($) => {
		const model = initialLabModel($.props);
		return $.props.styleSettings === undefined ? $.set(model).run(ReadStyleSettings.make({})) : $.set(model);
	},
	update: ($, message) => {
		const play = (...messages: ReadonlyArray<PromptLabMessage>) => {
			const turn = new Turn($.model, $.props);
			for (const each of messages) transition(turn, each);
			followDraft(turn);
			return turn;
		};
		let turn = play(message);
		// The host's hash can already be the new version's while the lab still holds
		// the old text. What changes or saves the draft takes the new version first.
		if ($.props.prompt !== $.model.source && (turn.model.history !== $.model.history || turn.model.autosave !== $.model.autosave)) {
			turn = play(Message.ChangedPrompt(), message);
		}
		return (turn.model === $.model ? $ : $.set(turn.model)).run(...turn.commands).emit(...turn.events);
	},
	subscriptions: ({ model, props }) => {
		const lab = labOf(model, props);
		return [
			// A props change never reaches `update`: each of these says what the host changed.
			props.prompt !== model.source && Subscription.make("prompt", Stream.succeed(Message.ChangedPrompt())),
			// Fires when the view leaves the system view, not while it stays away:
			// the AI tab may be opened from another view before the host follows.
			Subscription.make("system-view", lab.inSystem, (inSystem) =>
				inSystem ? Stream.empty : Stream.succeed(Message.LeftSystemView()),
			),
			// The History view exists only where its icon does.
			model.panelHistory &&
				!(lab.inSystem && lab.hasRevisions) &&
				Subscription.make("lost-revisions", Stream.succeed(Message.LostRevisions())),
			model.applyingQueue &&
				lab.requestQueue.activeAlias === null &&
				Subscription.make("drained-queue", Stream.succeed(Message.DrainedQueue())),
			sessionEpochOf(props) !== model.sessionEpoch && Subscription.make("ended-session", Stream.succeed(Message.EndedSession())),
			Subscription.make("annotations", props.annotationsEpoch ?? 0, () => annotationChanges),
			HtmlSubscription.onMediaQuery("(prefers-reduced-motion: reduce)", (reduced) =>
				Message.ChangedMotionPreference({ reduced }),
			),
		];
	},
	view: promptLabView,
});

/**
 * The lab for a host that provides `PromptLabHost` (what it saves and runs)
 * and `HostSlots` (`HostSlots.none` for an Effect UI host).
 */
export const PromptLab = PromptLabNoDeps.pipe(
	Component.provide(
		Layer.mergeAll(
			SaveDraft.layer,
			SaveManifest.layer,
			AddAnnotation.layer,
			ResolveAnnotation.layer,
			ReplyToAnnotation.layer,
		),
	),
);

/** The lab for a host with nothing to wire: nothing saves, and annotations live in memory. */
export const PromptLabStandalone = PromptLab.pipe(
	Component.provide(Layer.merge(PromptLabHost.layerMemory, HostSlots.none)),
);
