/**
 * The React `PromptInlineLab`, as hosts imported it before the flip: the same
 * props, over the Effect UI `PromptLab` through the one mount entry.
 *
 * - Data props cross Schema-encoded. The document is checked with
 *   PromptDocumentFromHost, once per document object.
 * - Fire-and-forget callbacks (`onDraftChange`, `onViewChange`, the fixture
 *   and config picks, every session callback) are the view's events.
 * - Promise callbacks (`onSave`, `onManifestSave`, `onAnnotationAgentRun`,
 *   `onAnnotationUndoPatch`) and the annotation store are the PromptLabHost
 *   service. The Layer is built once per mount and reads the latest props.
 * - A boolean prop says which optional callback exists, so a control shows
 *   only when React had its callback.
 * - `revisionsZone` goes through the "revisions" host slot.
 *
 * Wave 5 deletes this file when the last React host flips.
 */
import { Layer, Schema } from "effect";
import { useCallback, useMemo, useRef, type ReactNode } from "react";
import { createAnnotationStore, type PromptAnnotationStore } from "../annotations/store";
import type { PromptDocument } from "../document/nodes/types";
import { PromptDocumentFromHost } from "../ui/domain/PromptDocument";
import type { PromptAnnotationRunAgentResult, PromptAnnotationUndoPatchResult } from "../ui/lab/annotate/domain";
import { PromptLab, PromptLabProps, type PromptLabEvents } from "../ui/lab/PromptLab";
import { PromptLabHost, promptLabHostOf } from "../ui/lab/PromptLabHost";
import type { PromptEditSession } from "../ui/lab/session/prompt-edit-session";
import type { PromptStyleSettings } from "../ui/style/prompt-style-settings";
import { PromptKitMount } from "./PromptKitMount";

export type PromptSaveOutcome = { hash: string } | { errors: string[] };
export type ManifestSaveOutcome = { ok: true } | { errors: string[] };

/**
 * EDIT is the default authoring mode; ANNOTATE points node selection at
 * annotation targets and morphs the glass panel into the annotations
 * workspace (the session request rail, or the annotations pane).
 */
export type LabMode = "edit" | "annotate";

/** The dock's view switcher vocabulary. */
export type LabView = "system" | "context" | "state" | "tools";

/** Manifest fields surfaced + editable on the page header. */
export interface LabManifest {
	name: string;
	model: string;
	description: string;
	modelAliases: string[];
	/** When false the page-header model/description are read-only. */
	editable: boolean;
}

export interface LabContextPreview {
	renderedContext?: string | null;
	inputs?: Array<{ loaderKind: string; inputRef: string; status: string; bytes: number }>;
	modulePath?: string | null;
}

/** One selectable state fixture in the dock's FIXTURE zone. */
export interface LabFixture {
	id: string;
	label: string;
}

/**
 * The STATE view's host contract. When present the dock's view switcher gains
 * a `state` entry; the surface renders `renderedState` read-only for the
 * active fixture (null = loading/none).
 */
export interface LabStateZone {
	fixtures: LabFixture[];
	activeFixtureId: string | null;
	onFixtureSelect: (id: string) => void;
	/** Rendered state document for the active fixture; null = loading/none. */
	renderedState: string | null;
}

/** The TOOLS view's host contract: the agent's tool surface as a rendered document. */
export interface LabToolsZone {
	renderedTools: string | null;
}

/** The host changes context and tool previews together when a fixture is selected. */
export interface LabContextFixtures {
	fixtures: Array<{ id: string; label: string }>;
	activeFixtureId: string | null;
	onFixtureSelect: (id: string) => void;
}

/** Host-owned agent configuration shown inside the CONFIG zone. */
export interface LabConfigZone {
	model: string | null;
	modelOptions?: string[];
	onModelChange?: (model: string) => void;
	thinking?: string | null;
	thinkingOptions?: string[];
	onThinkingChange?: (thinking: string) => void;
	/** Disable edits while a save is pending or the host is read-only. */
	disabled?: boolean;
	status?: string;
	error?: string;
}

export interface PromptInlineLabProps {
	prompt: PromptDocument;
	/** Defaults to an empty set. Pass "unknown" when declarations are unavailable. */
	declaredVariables?: string[] | "unknown";
	renderVariables?: Record<string, unknown>;
	className?: string;
	onDraftChange?: (prompt: PromptDocument) => void;
	/**
	 * Persists the current prompt draft. Autosave debounces this call after
	 * edits; on `{ hash }` the draft becomes the new saved baseline (undo
	 * history survives), on `{ errors }` the messages render above the
	 * surface. The lab never fetches.
	 */
	onSave?: (doc: PromptDocument) => Promise<PromptSaveOutcome>;
	/**
	 * Content hash of the currently saved prompt revision. Not surfaced by the
	 * lab shell itself, but kept in the contract for hosts that pass it.
	 */
	savedHash?: string;
	/** Page-header manifest data (name/model/description + alias suggestions). */
	manifest?: LabManifest;
	/** Persists page-header edits (model/description). */
	onManifestSave?: (patch: { model: string; description: string }) => Promise<ManifestSaveOutcome>;
	/** Read-only context preview shown when the dock selects CONTEXT. */
	context?: LabContextPreview;
	/** Optional host-controlled view, for URL navigation and reload restoration. */
	view?: LabView;
	onViewChange?: (view: LabView) => void;
	/** Named context fixtures controlled by the host. */
	contextFixtures?: LabContextFixtures;
	/**
	 * Viewer-only style settings controlled by the host. When omitted, the lab
	 * reads the persisted settings once while mounting.
	 */
	styleSettings?: PromptStyleSettings;
	/** Use host theme colors instead of saved palette overrides. */
	followTheme?: boolean;
	/**
	 * History content (stats + history + diff). Host-composed. Reached through
	 * the outline's history icon, which swaps the outline for it.
	 */
	revisionsZone?: ReactNode;
	/** The STATE view: fixtures + the rendered state document for the active one. */
	stateZone?: LabStateZone;
	/** The TOOLS view: the agent's runtime tool surface as a rendered document. */
	toolsZone?: LabToolsZone;
	/** Agent configuration shown in the optional CONFIG panel zone. */
	configZone?: LabConfigZone;
	/**
	 * Store backing annotate mode. When omitted the lab owns an in-memory
	 * store, so annotate mode works out of the box (annotations then live only
	 * as long as the lab instance).
	 */
	annotationStore?: PromptAnnotationStore;
	/**
	 * Sends an agent-request annotation off to be fixed. Threaded to the
	 * annotations pane's Run-agent button — omitted, the button never renders.
	 */
	onAnnotationAgentRun?: (annotationId: string) => Promise<PromptAnnotationRunAgentResult>;
	/**
	 * Undoes a previously-applied annotation agent patch. Threaded to the
	 * annotations pane's Undo button — omitted, the button never renders.
	 */
	onAnnotationUndoPatch?: (patchId: string, changedIds?: string[]) => Promise<PromptAnnotationUndoPatchResult>;
	/**
	 * The prompt-edit session (requests + staged proposals + callbacks) — see
	 * `PromptEditSession` for the full contract.
	 */
	promptEditSession?: PromptEditSession;
}

const checked = new WeakSet<object>();
const isHostDocument = Schema.is(PromptDocumentFromHost);

/** The host's document: the full shape check, once per document object. */
const PromptFromHost = Schema.declare(
	(value: unknown): value is PromptDocument => {
		if (typeof value !== "object" || value === null) return false;
		if (checked.has(value)) return true;
		if (!isHostDocument(value)) return false;
		checked.add(value);
		return true;
	},
	{ identifier: "PromptDocumentFromHost" },
);

const PromptLabHostProps = Schema.Struct({ ...PromptLabProps.fields, prompt: PromptFromHost });
type PromptLabHostProps = typeof PromptLabHostProps.Encoded;

const promptLabView = { component: PromptLab, props: PromptLabHostProps };

/** `value` without the keys whose value is undefined: an absent prop, as the Schemas want it. */
const compact = <T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } =>
	Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as {
		[K in keyof T]: Exclude<T[K], undefined>;
	};

/**
 * What `PromptInlineLab` gives the mount entry: the view, its encoded props,
 * the host Layer, the event handler and the slot content. A host that needs
 * more services in the Layer (a test's fiber counter) merges them in.
 */
export function usePromptInlineLabMount(props: PromptInlineLabProps) {
	const latest = useRef(props);
	latest.current = props;

	// Lab-owned fallback store so annotate mode works without host wiring.
	const fallbackStore = useMemo(() => createAnnotationStore(), []);
	const store = props.annotationStore ?? fallbackStore;
	const heard = useRef({ store, epoch: 0 });
	if (heard.current.store !== store) heard.current = { store, epoch: heard.current.epoch + 1 };
	const annotationsEpoch = heard.current.epoch;

	const layer = useMemo(
		() =>
			Layer.succeed(
				PromptLabHost,
				promptLabHostOf(() => ({
					onSave: latest.current.onSave,
					onManifestSave: latest.current.onManifestSave,
					onAnnotationAgentRun: latest.current.onAnnotationAgentRun,
					onAnnotationUndoPatch: latest.current.onAnnotationUndoPatch,
					annotationStore: latest.current.annotationStore ?? fallbackStore,
				})),
			),
		[fallbackStore],
	);

	const {
		prompt,
		declaredVariables,
		renderVariables,
		className,
		savedHash,
		manifest,
		context,
		view,
		contextFixtures,
		styleSettings,
		followTheme,
		stateZone,
		toolsZone,
		configZone,
		promptEditSession: session,
	} = props;
	const canSave = props.onSave !== undefined;
	const canSaveManifest = props.onManifestSave !== undefined;
	// The lab is this mount's root: the revisions zone rides the host slot.
	const revisions = props.revisionsZone ? ("host" as const) : undefined;
	const canRunAnnotationAgent = props.onAnnotationAgentRun !== undefined;
	const canUndoAnnotationPatch = props.onAnnotationUndoPatch !== undefined;
	const requests = session?.requests;
	const proposals = session?.proposals;
	const undoableAlias = session?.undoableAlias;
	const canFileRequest = session?.onFileRequest !== undefined;
	const canSendRequest = session?.onSendRequest !== undefined;
	const canDismissRequest = session?.onDismissRequest !== undefined;
	const canReplyToRequest = session?.onReplyToRequest !== undefined;
	const canUndo = session?.onUndo !== undefined;
	const canChangeModel = configZone?.onModelChange !== undefined;
	const canChangeThinking = configZone?.onThinkingChange !== undefined;

	const encoded = useMemo(
		() =>
			compact({
				prompt,
				declaredVariables,
				renderVariables,
				className,
				savedHash,
				manifest: manifest && compact({ ...manifest }),
				context: context && compact({ ...context }),
				view,
				contextFixtures: contextFixtures && {
					fixtures: contextFixtures.fixtures,
					activeFixtureId: contextFixtures.activeFixtureId,
				},
				styleSettings,
				followTheme,
				stateZone: stateZone && {
					fixtures: stateZone.fixtures,
					activeFixtureId: stateZone.activeFixtureId,
					renderedState: stateZone.renderedState,
				},
				toolsZone: toolsZone && { renderedTools: toolsZone.renderedTools },
				configZone:
					configZone &&
					compact({
						model: configZone.model,
						modelOptions: configZone.modelOptions,
						thinking: configZone.thinking,
						thinkingOptions: configZone.thinkingOptions,
						disabled: configZone.disabled,
						status: configZone.status,
						error: configZone.error,
					}),
				session:
					requests === undefined || proposals === undefined
						? undefined
						: compact({
								requests,
								proposals,
								undoableAlias,
								canFileRequest,
								canSendRequest,
								canDismissRequest,
								canReplyToRequest,
								canUndo,
							}),
				canSave,
				canSaveManifest,
				revisions,
				canRunAnnotationAgent,
				canUndoAnnotationPatch,
				canChangeModel,
				canChangeThinking,
				annotationsEpoch,
			}) as PromptLabHostProps,
		[
			prompt,
			declaredVariables,
			renderVariables,
			className,
			savedHash,
			manifest,
			context,
			view,
			contextFixtures,
			styleSettings,
			followTheme,
			stateZone,
			toolsZone,
			configZone,
			requests,
			proposals,
			undoableAlias,
			canFileRequest,
			canSendRequest,
			canDismissRequest,
			canReplyToRequest,
			canUndo,
			canSave,
			canSaveManifest,
			revisions,
			canRunAnnotationAgent,
			canUndoAnnotationPatch,
			canChangeModel,
			canChangeThinking,
			annotationsEpoch,
		],
	);

	const onEvent = useCallback((event: PromptLabEvents) => {
		const host = latest.current;
		const edits = host.promptEditSession;
		switch (event._tag) {
			case "ChangedDraft":
				return host.onDraftChange?.(event.prompt);
			case "RequestedView":
				return host.onViewChange?.(event.view);
			case "RequestedFixture":
				return host.stateZone?.onFixtureSelect(event.id);
			case "RequestedContextFixture":
				return host.contextFixtures?.onFixtureSelect(event.id);
			case "RequestedModel":
				return host.configZone?.onModelChange?.(event.model);
			case "RequestedThinking":
				return host.configZone?.onThinkingChange?.(event.thinking);
			case "RequestedAccept":
				return void edits?.onAccept?.(event.alias);
			case "RequestedReject":
				return void edits?.onReject?.(event.alias);
			case "RequestedUndo":
				return void edits?.onUndo?.(event.alias);
			case "RequestedAcceptAll":
				return void edits?.onAcceptAll?.();
			case "RequestedDiscardDraft":
				return void edits?.onDiscardDraft?.();
			case "RequestedReplyToRequest":
				return void edits?.onReplyToRequest?.(event.alias, event.body);
			case "RequestedSendRequest":
				return void edits?.onSendRequest?.(event.target, event.body);
			case "RequestedFileRequest":
				return void edits?.onFileRequest?.({
					annotationId: event.annotationId,
					disposition: event.disposition,
					target: event.target,
					body: event.body,
				});
			case "RequestedDismissRequest":
				return void edits?.onDismissRequest?.(event.annotationId);
			case "RequestedApplyQueue":
				return void edits?.onApplyQueue?.([...event.annotationIds]);
		}
	}, []);

	const slots = useMemo(() => ({ revisions: props.revisionsZone }), [props.revisionsZone]);

	return { view: promptLabView, props: encoded, layer, onEvent, slots };
}

export function PromptInlineLab(props: PromptInlineLabProps) {
	return <PromptKitMount {...usePromptInlineLabMount(props)} />;
}
