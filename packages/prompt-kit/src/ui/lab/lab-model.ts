/**
 * The lab root's props and Model as Schemas, and the values the lab derives
 * from them (`labOf`). `update`, `view` and `subscriptions` all read the same
 * derivation. What React memoized by input identity is cached here by
 * identity: the editor model per draft, the request queue per session lists,
 * the outlines per rendered string.
 */
import { Schema } from "effect";
import { estimateTokenCount } from "tokenx";

import {
	PromptAnnotationTarget,
	targetFingerprintChanged,
	type PromptAnnotationsDocument as PromptAnnotationsDocumentType,
} from "../../annotations/schema";
import type { PromptDocument as PromptDocumentType } from "../../document/nodes/types";
import type { XmlLine } from "../../document/render/line-model";
import { PromptDocument } from "../domain/PromptDocument";
import { derivePrompt } from "../editor/buffer/derive";
import type { OutlineSection } from "../editor/buffer/SectionOutline";
import {
	INLINE_INSERT_SLOTS,
	STAGED_BAR_SLOTS,
	type InlineInsertSlot,
	type PromptFlowInlineInsert,
	type PromptFlowStagedRegion,
	type StagedBarSlot,
} from "../editor/domain";
import { createPromptEditorModel, type PromptEditorModel, type PromptEditorTreeEntry } from "../editor/model";
import { PromptStyleSettingsSchema } from "../style/domain";
import {
	normalizePromptStyleSettings,
	PROMPT_STYLE_DEFAULTS,
	promptStyleVars,
	type PromptStyleSettings,
	type PromptStyleVars,
} from "../style/prompt-style-settings";
import { ANNOTATE_COLORS } from "./annotate/AmbientWash";
import { buildAnnotationParentMap } from "./annotate/annotation-targeting";
import { PromptAnnotationsDocument } from "./annotate/domain";
import type { CommentIndicatorGroup, CommentIndicatorThread } from "./annotate/RightMarginRail";
import { autosavePending, AutosaveState, idleAutosave } from "./autosave";
import { DeclaredVariables, LabManifest, LabMode, PromptLabSession, RenderVariables } from "./domain";
import { LabView, type PanelViewEntry } from "./glass/zones";
import { LabConfigZone } from "./page/ConfigSurface";
import { contextOutlineSections } from "./page/context-outline";
import { LabContextPreview } from "./page/ContextSurface";
import { LabContextFixtures } from "./page/FixtureSelect";
import { LabStateZone } from "./page/StateSurface";
import { formatToolsForDisplay, LabToolsZone } from "./page/ToolsSurface";
import { DraftHistory, isDraftDirty, startDraftHistory } from "./session/draft-history";
import {
	nodeRowRange,
	requestRunId,
	stagedRowPlan,
	targetAnchorRow,
	type PromptEditProposal,
	type PromptEditRequest,
} from "./session/prompt-edit-session";
import { buildRequestQueue, requestNodeId, type RequestQueueModel } from "./session/request-queue";
import { LabScrollRequest } from "./TrackLab";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export const PromptLabProps = Schema.Struct({
	prompt: PromptDocument,
	/** Defaults to an empty set. "unknown" when declarations are unavailable. */
	declaredVariables: Schema.optionalKey(DeclaredVariables),
	renderVariables: Schema.optionalKey(RenderVariables),
	className: Schema.optionalKey(Schema.String),
	/** The saved revision's hash. The lab does not show it; the contract keeps it for hosts that pass it. */
	savedHash: Schema.optionalKey(Schema.String),
	/** Page-header manifest data: name, model, description. */
	manifest: Schema.optionalKey(LabManifest),
	/** Read-only context preview, shown in the CONTEXT view. */
	context: Schema.optionalKey(LabContextPreview),
	/** The host-controlled view, for URL navigation. Without it the lab keeps its own. */
	view: Schema.optionalKey(LabView),
	/** Named context fixtures. A pick is the event RequestedContextFixture. */
	contextFixtures: Schema.optionalKey(LabContextFixtures),
	/** Viewer-only style settings. Without them the lab reads the saved settings once as it mounts. */
	styleSettings: Schema.optionalKey(PromptStyleSettingsSchema),
	/** Use host theme colors instead of saved palette overrides. */
	followTheme: Schema.optionalKey(Schema.Boolean),
	/** The STATE view: fixtures and the rendered state document. A pick is the event RequestedFixture. */
	stateZone: Schema.optionalKey(LabStateZone),
	/** The TOOLS view: the agent's tool surface as a rendered document. */
	toolsZone: Schema.optionalKey(LabToolsZone),
	/** Agent configuration, shown in the CONFIG zone. */
	configZone: Schema.optionalKey(LabConfigZone),
	/** The prompt-edit session: requests, staged proposals, and what the host can do. */
	session: Schema.optionalKey(PromptLabSession),
	/** The host saves drafts (PromptLabHost.save): the lab autosaves and shows the save state. */
	canSave: Schema.optionalKey(Schema.Boolean),
	/** The host saves the manifest (PromptLabHost.saveManifest): an editable description saves. */
	canSaveManifest: Schema.optionalKey(Schema.Boolean),
	/**
	 * The host has a revisions zone: the outline gains its history toggle.
	 * "slot": an Effect UI parent fills the lab's `revisions` slot. "host": a
	 * React host's content rides the "revisions" host slot (HostSlots); the lab
	 * is then that mount's root, and a root places no slot.
	 */
	revisions: Schema.optionalKey(Schema.Literals(["slot", "host"])),
	/** The host runs annotation agents (PromptLabHost.runAnnotationAgent). */
	canRunAnnotationAgent: Schema.optionalKey(Schema.Boolean),
	/** The host undoes annotation agent patches (PromptLabHost.undoAnnotationPatch). */
	canUndoAnnotationPatch: Schema.optionalKey(Schema.Boolean),
	/** The host changes the model: the CONFIG zone's model row is a select. The pick is RequestedModel. */
	canChangeModel: Schema.optionalKey(Schema.Boolean),
	/** The host changes the thinking level. The pick is RequestedThinking. */
	canChangeThinking: Schema.optionalKey(Schema.Boolean),
	/** Changes when the host swaps its annotation store: the lab then listens to the new one. */
	annotationsEpoch: Schema.optionalKey(Schema.Number),
});
export type PromptLabProps = typeof PromptLabProps.Type;

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

/** A page-header edit: what the user set, for the manifest it was made on. */
const ManifestEdit = Schema.Struct({
	/** The manifest the edit was made on. A different manifest from the host drops the edit. */
	manifestKey: Schema.String,
	model: Schema.String,
	description: Schema.String,
	error: Schema.NullOr(Schema.String),
	/** What the host saved since it passed that manifest. Null while it saved nothing. */
	saved: Schema.NullOr(Schema.Struct({ model: Schema.String, description: Schema.String })),
});

export const PromptLabModel = Schema.Struct({
	/** The host's document the draft started from. */
	source: PromptDocument,
	/** Grows when the host's new document replaces the draft with other content. */
	documentVersion: Schema.Number,
	history: DraftHistory,
	selectedNodeId: Schema.NullOr(Schema.String),
	/**
	 * The block that holds the editor's caret. The DETAILS zone follows it
	 * quietly. It is never the selection and paints no selection chrome.
	 */
	caretNodeId: Schema.NullOr(Schema.String),
	autosave: AutosaveState,
	/** The draft of the last save sent. It is in flight while `autosave.saving`. */
	sentDraft: Schema.NullOr(PromptDocument),
	saveErrors: Schema.Array(Schema.String),
	/** The lab's own view, used while the host controls none. */
	view: LabView,
	mode: LabMode,
	/** The pinned annotation target: the node clicked, or the range dragged. */
	annotationTarget: Schema.NullOr(PromptAnnotationTarget),
	/** The outline zone shows the host's revisions instead. */
	panelHistory: Schema.Boolean,
	outlineExpanded: Schema.Boolean,
	/** The view to return to when the AI tab closes. */
	returnView: LabView,
	/** Folded outline branches, by view. */
	collapsedOutline: Schema.Record(Schema.String, Schema.Array(Schema.String)),
	/** Apply was pressed and the batch has not drained. */
	applyingQueue: Schema.Boolean,
	/** The lab is wide enough to keep its dock in the document's margin. */
	dockInMargin: Schema.Boolean,
	/** The saved style settings, read once when the host controls none. */
	savedStyle: Schema.NullOr(PromptStyleSettingsSchema),
	manifestEdit: Schema.NullOr(ManifestEdit),
	manifestSaving: Schema.Boolean,
	outlineActiveRow: Schema.NullOr(Schema.Number),
	scroll: Schema.NullOr(LabScrollRequest),
	/** The commented block whose rows are lit: its queue card or margin bubble is hovered. */
	litCommentNodeId: Schema.NullOr(Schema.String),
	/** The queued note being edited in the composer, by alias. */
	editingRequestAlias: Schema.NullOr(Schema.String),
	/** The same note by its run id: a session that starts or ends renumbers the aliases. */
	editingRunId: Schema.NullOr(Schema.String),
	/** The host's session epoch the queue ran in (PromptLabSession.sessionEpoch). */
	sessionEpoch: Schema.Number,
	/** The host store's annotations, as last heard. */
	annotations: PromptAnnotationsDocument,
	reducedMotion: Schema.Boolean,
});
export type PromptLabModel = typeof PromptLabModel.Type;

/** The host's session epoch: 0 for a host that gives none. */
export const sessionEpochOf = (props: PromptLabProps): number => props.session?.sessionEpoch ?? 0;

export const initialLabModel = (props: PromptLabProps): PromptLabModel => ({
	source: props.prompt,
	documentVersion: 0,
	history: startDraftHistory(props.prompt),
	selectedNodeId: null,
	caretNodeId: null,
	autosave: idleAutosave(0),
	sentDraft: null,
	saveErrors: [],
	view: "system",
	mode: "edit",
	annotationTarget: null,
	panelHistory: false,
	outlineExpanded: false,
	returnView: "system",
	collapsedOutline: {},
	applyingQueue: false,
	dockInMargin: true,
	savedStyle: null,
	manifestEdit: null,
	manifestSaving: false,
	outlineActiveRow: null,
	scroll: null,
	litCommentNodeId: null,
	editingRequestAlias: null,
	editingRunId: null,
	sessionEpoch: sessionEpochOf(props),
	annotations: { schemaVersion: 1, annotations: [] },
	reducedMotion: false,
});

// ---------------------------------------------------------------------------
// Caches
// ---------------------------------------------------------------------------

const fingerprints = new WeakMap<PromptDocumentType, string>();

/** The content of a document as text, computed once per document object. */
export const promptFingerprint = (prompt: PromptDocumentType): string => {
	let text = fingerprints.get(prompt);
	if (text === undefined) {
		text = JSON.stringify(prompt);
		fingerprints.set(prompt, text);
	}
	return text;
};

interface EditorModelEntry {
	readonly declared: string | undefined;
	readonly variables: Readonly<Record<string, unknown>> | undefined;
	readonly model: PromptEditorModel;
}
const editorModels = new WeakMap<PromptDocumentType, EditorModelEntry>();

const declaredKey = (declared: DeclaredVariables | undefined): string | undefined =>
	declared === "unknown" ? undefined : (declared ?? []).join("\u0001");

/** The editor model of a draft whose nodes all have ids, built once per draft and variable set. */
const editorModelOf = (
	draft: PromptDocumentType,
	declared: DeclaredVariables | undefined,
	variables: Readonly<Record<string, unknown>> | undefined,
): PromptEditorModel => {
	const key = declaredKey(declared);
	const cached = editorModels.get(draft);
	if (cached !== undefined && cached.declared === key && cached.variables === variables) return cached.model;
	const model = createPromptEditorModel(draft, {
		ensureIds: false,
		declaredVariables: declared === "unknown" ? undefined : [...(declared ?? [])],
		renderVariables: variables === undefined ? undefined : { ...variables },
	});
	editorModels.set(draft, { declared: key, variables, model });
	return model;
};

const promptTokens = new WeakMap<PromptEditorModel, number>();
const parentMaps = new WeakMap<PromptDocumentType, ReadonlyMap<string, string>>();

/** Remembers the last result of `compute` for one string input. */
const lastOf = <A>(compute: (text: string) => A) => {
	let last: { readonly text: string; readonly value: A } | undefined;
	return (text: string): A => {
		if (last === undefined || last.text !== text) last = { text, value: compute(text) };
		return last.value;
	};
};
const contextTokens = lastOf(estimateTokenCount);
const stateTokens = lastOf(estimateTokenCount);
const toolsTokens = lastOf(estimateTokenCount);
const contextSections = lastOf(contextOutlineSections);
const stateSections = lastOf(contextOutlineSections);
const toolsSections = lastOf((text: string) => contextOutlineSections(formatToolsForDisplay(text)));

interface StyleEntry {
	readonly followTheme: boolean;
	readonly vars: PromptStyleVars;
	readonly contentWidth: string;
}
const styles = new WeakMap<PromptStyleSettings, StyleEntry>();

const EMPTY_REQUESTS: ReadonlyArray<PromptEditRequest> = [];
const EMPTY_PROPOSALS: ReadonlyArray<PromptEditProposal> = [];
const NO_SECTIONS: ReadonlyArray<OutlineSection> = [];

// ---------------------------------------------------------------------------
// Derived values
// ---------------------------------------------------------------------------

/** One open comment or request: the margin bubbles' rows. */
interface LabCommentThread extends CommentIndicatorThread {
	/** Anchored node, or null for document-level notes. */
	readonly nodeId: string | null;
}

/** What goes in one of the editor's slots: a thread bar, the composer, or a proposal's action bar. */
type LabInsert =
	| { readonly kind: "thread"; readonly slot: InlineInsertSlot; readonly request: PromptEditRequest; readonly message: string }
	| { readonly kind: "composer"; readonly slot: InlineInsertSlot; readonly documentTarget: boolean; readonly initialValue: string | undefined };

interface LabStagedBar {
	readonly slot: StagedBarSlot;
	readonly proposal: PromptEditProposal;
	readonly author: "you" | "agent" | undefined;
}

/**
 * Everything the lab derives from its Model and props. Each value is computed
 * on first read, so a caller pays only for what it reads.
 */
export class Lab {
	readonly model: PromptLabModel;
	readonly props: PromptLabProps;
	#dirty: boolean | undefined;
	#errorCount: number | undefined;
	#queue: RequestQueueModel | undefined;
	#threads: ReadonlyArray<LabCommentThread> | undefined;
	#groups: ReadonlyArray<CommentIndicatorGroup> | undefined;

	constructor(model: PromptLabModel, props: PromptLabProps) {
		this.model = model;
		this.props = props;
	}

	/** The current draft: what saves and what `ChangedDraft` reports. */
	get draft(): PromptDocumentType {
		return this.model.history.present;
	}

	/** The editor model of the draft: tree, rendering and validation. */
	get editor(): PromptEditorModel {
		return editorModelOf(this.draft, this.props.declaredVariables, this.props.renderVariables);
	}

	/** The rows the editor renders: the lab maps targets, proposals and comments onto them. */
	get lines(): readonly XmlLine[] {
		return derivePrompt(this.editor.prompt).lines;
	}

	get dirty(): boolean {
		return (this.#dirty ??= isDraftDirty(this.model.history));
	}

	get errorCount(): number {
		return (this.#errorCount ??= this.editor.validation.diagnostics.filter((diagnostic) => diagnostic.severity === "error").length);
	}

	get canSave(): boolean {
		return this.props.canSave === true;
	}

	get view(): LabView {
		return this.props.view ?? this.model.view;
	}

	/**
	 * A host may retract the state or tools zone while its view is showing:
	 * the lab then shows the system view instead of a dead surface.
	 */
	get activeView(): LabView {
		const view = this.view;
		if (view === "state" && this.props.stateZone === undefined) return "system";
		if (view === "tools" && this.props.toolsZone === undefined) return "system";
		return view;
	}

	get inSystem(): boolean {
		return this.activeView === "system";
	}

	get annotateActive(): boolean {
		return this.model.mode === "annotate" && this.inSystem;
	}

	get hasRevisions(): boolean {
		return this.props.revisions !== undefined;
	}

	/** The outline zone shows the revisions: only in the system view, with a revisions zone. */
	get panelHistory(): boolean {
		return this.model.panelHistory && this.inSystem && this.hasRevisions;
	}

	get selectedEntry(): PromptEditorTreeEntry | undefined {
		const id = this.model.selectedNodeId;
		return id === null ? undefined : this.editor.tree.find((entry) => entry.id === id);
	}

	/** DETAILS shows the selected block, else the block that holds the caret. */
	get detailsEntry(): PromptEditorTreeEntry | undefined {
		const caret = this.model.caretNodeId;
		return this.selectedEntry ?? (caret === null ? undefined : this.editor.tree.find((entry) => entry.id === caret));
	}

	get styleSettings(): PromptStyleSettings {
		return this.props.styleSettings ?? this.model.savedStyle ?? PROMPT_STYLE_DEFAULTS;
	}

	#style(): StyleEntry {
		const settings = this.styleSettings;
		const followTheme = this.props.followTheme === true;
		let entry = styles.get(settings);
		if (entry === undefined || entry.followTheme !== followTheme) {
			entry = {
				followTheme,
				vars: promptStyleVars(settings, { followTheme }),
				contentWidth: `${normalizePromptStyleSettings(settings).contentWidth}ch`,
			};
			styles.set(settings, entry);
		}
		return entry;
	}

	get styleVars(): PromptStyleVars {
		return this.#style().vars;
	}

	/** The document column's measure: the style rail's Content width setting. */
	get contentWidth(): string {
		return this.#style().contentWidth;
	}

	// ---- manifest --------------------------------------------------------

	get manifestKey(): string | undefined {
		const manifest = this.props.manifest;
		return manifest === undefined ? undefined : `${manifest.name}\u0000${manifest.model}\u0000${manifest.description}`;
	}

	/** The page-header edit, while the host's manifest is still the one it was made on. */
	get manifestEdit(): PromptLabModel["manifestEdit"] {
		const edit = this.model.manifestEdit;
		return edit !== null && edit.manifestKey === this.manifestKey ? edit : null;
	}

	get manifestModel(): string {
		return this.manifestEdit?.model ?? this.props.manifest?.model ?? "";
	}

	get manifestDescription(): string {
		return this.manifestEdit?.description ?? this.props.manifest?.description ?? "";
	}

	get canSaveManifest(): boolean {
		return this.props.manifest?.editable === true && this.props.canSaveManifest === true;
	}

	// ---- outline ---------------------------------------------------------

	get outlineSections(): ReadonlyArray<OutlineSection> {
		switch (this.activeView) {
			case "system":
				return derivePrompt(this.editor.prompt).sections;
			case "context":
				return contextSections(this.props.context?.renderedContext ?? "");
			case "state":
				return stateSections(this.props.stateZone?.renderedState ?? "");
			case "tools":
				return toolsSections(this.props.toolsZone?.renderedTools ?? "");
		}
	}

	get collapsedOutline(): ReadonlySet<string> {
		return new Set(this.model.collapsedOutline[this.activeView] ?? []);
	}

	/** The view switcher's rows, each with its token estimate. */
	get dockViews(): ReadonlyArray<PanelViewEntry> {
		const editor = this.editor;
		let system = promptTokens.get(editor);
		if (system === undefined) {
			system = estimateTokenCount(editor.rendered);
			promptTokens.set(editor, system);
		}
		const { context, stateZone, toolsZone } = this.props;
		return [
			{ id: "system", tokens: system },
			{ id: "context", tokens: contextTokens(context?.renderedContext ?? "") },
			...(stateZone === undefined ? [] : [{ id: "state" as const, tokens: stateTokens(stateZone.renderedState ?? "") }]),
			...(toolsZone === undefined ? [] : [{ id: "tools" as const, tokens: toolsTokens(toolsZone.renderedTools ?? "") }]),
		];
	}

	/** The save state the collapsed rail shows on the system view's button. */
	get promptStatus(): string | undefined {
		if (!this.canSave) return undefined;
		const autosave = this.model.autosave;
		if (this.model.saveErrors.length > 0) return "Save failed";
		if (this.errorCount > 0) return "Validation errors";
		if (autosave.saving) return "Saving";
		if (this.dirty || autosavePending(autosave)) return "Unsaved changes";
		return undefined;
	}

	// ---- the session queue -------------------------------------------------

	get requests(): ReadonlyArray<PromptEditRequest> {
		return this.props.session?.requests ?? EMPTY_REQUESTS;
	}

	get proposals(): ReadonlyArray<PromptEditProposal> {
		return this.props.session?.proposals ?? EMPTY_PROPOSALS;
	}

	/**
	 * Full ancestor links (child id to parent id) of the draft. They widen a
	 * queue card's label to its nearest outlined ancestor.
	 */
	get parents(): ReadonlyMap<string, string> {
		const prompt = this.editor.prompt;
		let map = parentMaps.get(prompt);
		if (map === undefined) {
			map = buildAnnotationParentMap(prompt);
			parentMaps.set(prompt, map);
		}
		return map;
	}

	/**
	 * "target changed since filed": an accepted change moved a node that a
	 * queued note was filed against. The evidence is the fingerprint stamped
	 * on the target at file time, compared with the draft.
	 */
	get conflictedAliases(): ReadonlySet<string> {
		const aliases = new Set<string>();
		for (const request of this.requests) {
			if (request.target !== null && targetFingerprintChanged(this.editor.prompt, request.target)) aliases.add(request.alias);
		}
		return aliases;
	}

	get requestQueue(): RequestQueueModel {
		return (this.#queue ??= buildRequestQueue({
			requests: this.requests,
			proposals: this.proposals,
			applying: this.model.applyingQueue,
			conflictedAliases: this.conflictedAliases,
		}));
	}

	/** The run ids Apply would launch: every queued request without a staged proposal, in order. */
	get applyIds(): ReadonlyArray<string> {
		return buildRequestQueue({ requests: this.requests, proposals: this.proposals, applying: false })
			.queue.filter((entry) => !entry.staged)
			.map((entry) => requestRunId(entry.request));
	}

	/**
	 * A queue row's label for a node: its own outline label, else its nearest
	 * outlined ancestor's, else the raw id.
	 */
	get targetLabels(): Readonly<Record<string, string>> {
		const labels = new Map(derivePrompt(this.editor.prompt).sections.map((section) => [section.nodeId, section.label]));
		const parents = this.parents;
		const result: Record<string, string> = {};
		for (const request of this.requests) {
			const nodeId = requestNodeId(request);
			if (nodeId === null || nodeId in result) continue;
			let current: string | undefined = nodeId;
			let label: string | undefined;
			while (current !== undefined && label === undefined) {
				label = labels.get(current);
				current = parents.get(current);
			}
			result[nodeId] = label ?? nodeId;
		}
		return result;
	}

	/** The rows the working shimmer washes: the extent of the card the agent is processing. */
	get shimmerRows(): ReadonlyArray<number> {
		if (!this.annotateActive) return [];
		const queue = this.requestQueue;
		if (queue.activeAlias === null) return [];
		const active = queue.queue.find((entry) => entry.request.alias === queue.activeAlias);
		const nodeId = active === undefined ? null : requestNodeId(active.request);
		const range = nodeId === null ? null : nodeRowRange(this.lines, nodeId);
		if (range === null) return [];
		const rows: Array<number> = [];
		for (let row = range.start; row <= range.end; row += 1) rows.push(row);
		return rows;
	}

	// ---- comments ----------------------------------------------------------

	/** Open session requests when a session drives the queue, open annotations otherwise. */
	get commentThreads(): ReadonlyArray<LabCommentThread> {
		if (this.#threads !== undefined) return this.#threads;
		const annotations: PromptAnnotationsDocumentType = this.model.annotations;
		this.#threads =
			this.props.session !== undefined
				? this.requests
						.filter((request) => request.status === "open" || request.status === "working" || request.status === "waiting" || request.status === "ready")
						.map((request) => ({
							key: requestRunId(request),
							label: request.alias,
							body: request.body,
							agent: request.author === "agent",
							nodeId: requestNodeId(request),
						}))
				: annotations.annotations
						.filter((annotation) => annotation.status === "open")
						.map((annotation) => ({
							key: annotation.id,
							label: annotation.author,
							body: annotation.body,
							agent: annotation.author === "agent",
							nodeId: annotation.target.nodeId === annotation.target.docId ? null : annotation.target.nodeId,
						}));
		return this.#threads;
	}

	/** Margin bubbles: open node comments grouped per block, anchored at the block's first row. */
	get commentGroups(): ReadonlyArray<CommentIndicatorGroup> {
		if (this.#groups !== undefined) return this.#groups;
		const byNode = new Map<string, Array<CommentIndicatorThread>>();
		for (const { nodeId, key, label, body, agent } of this.commentThreads) {
			if (nodeId === null) continue;
			const list = byNode.get(nodeId) ?? [];
			list.push({ key, label, body, agent });
			byNode.set(nodeId, list);
		}
		const groups: Array<CommentIndicatorGroup> = [];
		for (const [nodeId, threads] of byNode) {
			const range = nodeRowRange(this.lines, nodeId);
			if (range !== null) groups.push({ nodeId, row: range.start, threads });
		}
		this.#groups = groups;
		return groups;
	}

	/**
	 * Comment ticks and the hover wash: every block with open comments carries
	 * a thin tick down its rows, and the lit block is washed whole. Empty when
	 * no block has comments.
	 */
	get commentTickCss(): string {
		const tick: Array<string> = [];
		const lit: Array<string> = [];
		for (const group of this.commentGroups) {
			const range = nodeRowRange(this.lines, group.nodeId);
			if (range === null) continue;
			for (let row = range.start; row <= range.end; row += 1) {
				const selector = `[data-prompt-flow-rows] [data-row-index="${row}"]`;
				tick.push(selector);
				if (group.nodeId === this.model.litCommentNodeId) lit.push(selector);
			}
		}
		if (tick.length === 0) return "";
		// !important on background: XmlRow paints its zebra tint through the
		// inline background shorthand, which would otherwise win.
		return [
			`${tick.join(",\n")} { box-shadow: inset 2px 0 0 color-mix(in srgb, ${ANNOTATE_COLORS.accent} 55%, transparent); }`,
			lit.length > 0
				? `${lit.join(",\n")} { background: color-mix(in srgb, ${ANNOTATE_COLORS.accent} 14%, transparent) !important; box-shadow: inset 2px 0 0 var(--prompt-annotate-accent-lit, #AD9DD0); }`
				: "",
		].join("\n");
	}

	// ---- what rides in the editor's slots ------------------------------------

	/**
	 * Staged proposals as inline diff regions. Each replaces its changed
	 * nodes' rows with del and add rows under an action bar. Replacing the rows
	 * is also the edit guard: a block with a pending proposal has no editable
	 * rows until it is accepted or rejected.
	 */
	get staged(): LabStaged {
		return stagedOf(this.lines, this.proposals, this.requests);
	}

	/**
	 * Widgets in the document flow above their target rows: the amber
	 * waiting-on-human thread bars (both modes) and, in annotate mode, the
	 * composer above the pinned target.
	 */
	get inline(): LabInline {
		return inlineOf(
			this.lines,
			this.props.session === undefined ? null : this.requests,
			this.annotateActive ? this.model.annotationTarget : null,
			this.model.editingRunId,
		);
	}
}

export interface LabStaged {
	readonly regions: ReadonlyArray<PromptFlowStagedRegion>;
	readonly bars: ReadonlyArray<LabStagedBar>;
}

export interface LabInline {
	readonly inserts: ReadonlyArray<PromptFlowInlineInsert>;
	readonly content: ReadonlyArray<LabInsert>;
}

/** Remembers the last result of `compute` for one list of inputs, compared by identity. */
const lastBy = <D extends ReadonlyArray<unknown>, A>(compute: (...deps: D) => A) => {
	let last: { readonly deps: D; readonly value: A } | undefined;
	return (...deps: D): A => {
		const previous = last;
		if (previous !== undefined && deps.every((dep, index) => dep === previous.deps[index])) return previous.value;
		const value = compute(...deps);
		last = { deps, value };
		return value;
	};
};

const stagedOf = lastBy(
	(lines: readonly XmlLine[], proposals: ReadonlyArray<PromptEditProposal>, requests: ReadonlyArray<PromptEditRequest>): LabStaged => {
		const regions: Array<PromptFlowStagedRegion> = [];
		const bars: Array<LabStagedBar> = [];
		const authors = new Map(requests.map((request) => [request.alias, request.author]));
		for (const proposal of proposals) {
			const plan = stagedRowPlan(lines, proposal);
			if (plan === null) continue;
			const slot = STAGED_BAR_SLOTS[bars.length];
			regions.push({
				key: `proposal:${proposal.transactionId}`,
				rowStart: plan.rowStart,
				rowEnd: plan.rowEnd,
				delLines: plan.delLines,
				addLines: plan.addLines,
				...(slot === undefined ? {} : { bar: slot }),
			});
			if (slot !== undefined) bars.push({ slot, proposal, author: authors.get(proposal.requestAlias) });
		}
		return { regions, bars };
	},
);

const inlineOf = lastBy(
	(
		lines: readonly XmlLine[],
		/** The session's requests, or null when no session drives the lab. */
		requests: ReadonlyArray<PromptEditRequest> | null,
		/** The pinned target while annotate mode is on. */
		target: PromptAnnotationTarget | null,
		editingRunId: string | null,
	): LabInline => {
		const inserts: Array<PromptFlowInlineInsert> = [];
		const content: Array<LabInsert> = [];
		// The composer always gets a slot: thread bars take the rest of the pool.
		const threadSlots = INLINE_INSERT_SLOTS.length - (target === null ? 0 : 1);
		for (const request of requests ?? []) {
			if (request.status !== "waiting" || content.length >= threadSlots) continue;
			const row = targetAnchorRow(lines, request.target);
			const slot = INLINE_INSERT_SLOTS[content.length];
			if (row === null || slot === undefined) continue;
			const lastAgent = [...(request.thread ?? [])].reverse().find((message) => message.author === "agent");
			inserts.push({ key: `thread:${request.alias}`, row, slot });
			content.push({ kind: "thread", slot, request, message: lastAgent?.body ?? request.body });
		}
		const slot = INLINE_INSERT_SLOTS[content.length];
		if (target !== null && slot !== undefined) {
			const edited = editingRunId === null ? undefined : (requests ?? []).find((request) => requestRunId(request) === editingRunId);
			// Ring-aligned: the box's edges match the dotted targeting ring under it.
			inserts.push({ key: "composer", row: targetAnchorRow(lines, target) ?? 0, slot, align: "ring" });
			content.push({ kind: "composer", slot, documentTarget: target.nodeId === target.docId, initialValue: edited?.body });
		}
		return { inserts, content };
	},
);

export const labOf = (model: PromptLabModel, props: PromptLabProps): Lab => new Lab(model, props);
