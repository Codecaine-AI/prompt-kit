// Directory entry point of the prompt lab.
//
// React hosts keep their imports: `PromptInlineLab`, the style controls and
// `highlightXmlLine` are the React wrappers in src/react (thin mounts of the Effect UI
// components), with the old props and types. Effect UI hosts render
// `PromptLab` and provide `PromptLabHost`. Wave 5 removes the React names.
export {
	PromptInlineLab,
	type LabConfigZone,
	type LabContextFixtures,
	type LabContextPreview,
	type LabFixture,
	type LabManifest,
	type LabMode,
	type LabStateZone,
	type LabToolsZone,
	type LabView,
	type ManifestSaveOutcome,
	type PromptInlineLabProps,
	type PromptSaveOutcome,
} from "../../react/PromptInlineLab";
export { PromptStyleRail, type PromptStyleRailProps } from "../../react/PromptStyleRail";
export { PromptStyleSidebar, type PromptStyleSidebarProps } from "../../react/PromptStyleSidebar";
export { highlightXmlLine } from "../../react/highlightXmlLine";
export {
	clampPromptStyleSidebarWidth,
	PROMPT_STYLE_SIDEBAR_DEFAULT_WIDTH,
	PROMPT_STYLE_SIDEBAR_MAX_WIDTH,
	PROMPT_STYLE_SIDEBAR_MIN_WIDTH,
} from "../style/PromptStyleSidebar";

// The Effect UI lab: the component, its Schemas and the service its host provides.
export {
	PromptLab,
	PromptLabEvents,
	PromptLabNoDeps,
	PromptLabProps,
	PromptLabStandalone,
} from "./PromptLab";
export {
	PromptLabHost,
	PromptLabHostError,
	promptLabHostOf,
	type PromptLabHostCallbacks,
	type PromptLabHostShape,
} from "./PromptLabHost";
export {
	LabManifest as LabManifestSchema,
	LabMode as LabModeSchema,
	ManifestSaveOutcome as ManifestSaveOutcomeSchema,
	PromptLabSession,
	PromptSaveOutcome as PromptSaveOutcomeSchema,
} from "./domain";
export { LabView as LabViewSchema } from "./glass/zones";
export { LabConfigZone as LabConfigZoneSchema } from "./page/ConfigSurface";
export { LabContextPreview as LabContextPreviewSchema } from "./page/ContextSurface";
export { LabContextFixtures as LabContextFixturesSchema } from "./page/FixtureSelect";
export { LabFixture as LabFixtureSchema, LabStateZone as LabStateZoneSchema } from "./page/StateSurface";
export { LabToolsZone as LabToolsZoneSchema } from "./page/ToolsSurface";

// The pieces a host composes around the lab: the undo history, the autosave
// controller, and the session contract with its pure helpers.
export {
	createPromptLabHistory,
	type PromptLabHistory,
	type PromptLabMetaPatch,
} from "./session/prompt-lab-history";
export {
	createAutosaveController,
	type AutosaveController,
	type AutosaveControllerOptions,
	type AutosaveControllerState,
	type AutosaveScheduler,
} from "./session/autosave-controller";
export {
	acceptDisabledReason,
	rejectDisabledReason,
	undoDisabledReason,
	requestRunId,
	stagedRowPlan,
	targetAnchorRow,
	type PromptEditProposal,
	type PromptEditRequest,
	type PromptEditRequestStatus,
	type PromptEditSession,
	type PromptEditThreadMessage,
	type PromptRequestDisposition,
	type PromptRequestFiling,
} from "./session/prompt-edit-session";
export {
	buildRequestQueue,
	isDisposedStatus,
	pipelineSummary,
	queuePositionLabel,
	requestDisposition,
	requestNodeId,
	type QueueEntry,
	type RecordEntry,
	type RequestQueueInput,
	type RequestQueueModel,
} from "./session/request-queue";
export { ANNOTATE_COLORS } from "./annotate/AmbientWash";
