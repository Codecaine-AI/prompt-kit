// Persisted, user-tunable presentation of a prompt surface — density presets,
// mono font, row shading. Settings are projected onto the DOM as
// `--prompt-editor-*` custom properties by `promptStyleVars`. The settings
// store keeps a host in sync with this browser's saved settings: React hosts
// read it with usePromptStyleSettings, Effect UI reads
// promptStyleSettingsStream.
//
// React hosts keep the names they imported before the flip: PromptStyleRail,
// PromptStyleSidebar and usePromptStyleSettings are the React wrappers in
// src/react. The Effect UI controls are PromptStyleRailView and
// PromptStyleSidebarView, with their props Schemas and events.
export * from "./domain";
export * from "./prompt-style-settings";
export * from "./prompt-style-store";
export { PromptStyleRail, type PromptStyleRailProps } from "../../react/PromptStyleRail";
export { PromptStyleSidebar, type PromptStyleSidebarProps } from "../../react/PromptStyleSidebar";
export { usePromptStyleSettings, type UsePromptStyleSettingsResult } from "../../react/usePromptStyleSettings";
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
