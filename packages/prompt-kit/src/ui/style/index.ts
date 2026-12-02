// Persisted, user-tunable presentation of a prompt surface — density presets,
// mono font, row shading. Settings are projected onto the DOM as
// `--prompt-editor-*` custom properties by `promptStyleVars`. The settings
// store keeps a host in sync with this browser's saved settings: Effect UI
// reads it with promptStyleSettingsStream. The controls are
// PromptStyleRailView and PromptStyleSidebarView, with their props Schemas and
// events.
export * from "./domain";
export * from "./prompt-style-settings";
export * from "./prompt-style-store";
export {
	PromptStyleRail as PromptStyleRailView,
	PromptStyleRailEvents,
	PromptStyleRailProps as PromptStyleRailViewProps,
} from "./PromptStyleRail";
export {
	clampPromptStyleSidebarWidth,
	PROMPT_STYLE_SIDEBAR_DEFAULT_WIDTH,
	PROMPT_STYLE_SIDEBAR_MAX_WIDTH,
	PROMPT_STYLE_SIDEBAR_MIN_WIDTH,
	PromptStyleSidebar as PromptStyleSidebarView,
	PromptStyleSidebarEvents,
	PromptStyleSidebarProps as PromptStyleSidebarViewProps,
} from "./PromptStyleSidebar";
