// The Effect UI entry, with no React: the components an Effect UI host
// renders, the Schemas of their props and events, and the services they
// need from it. React hosts keep the old subpaths (./ui/lab, ./ui/style,
// ./ui/surface), whose components are wrappers over the mount entry.
export {
	PromptLab,
	PromptLabEvents,
	PromptLabNoDeps,
	PromptLabProps,
	PromptLabStandalone,
} from "../ui/lab/PromptLab";
export {
	PromptLabHost,
	PromptLabHostError,
	promptLabHostOf,
	type PromptLabHostCallbacks,
	type PromptLabHostShape,
} from "../ui/lab/PromptLabHost";
export { HostSlot, HostSlots } from "../mount/HostSlot";
export {
	PromptStyleRail,
	PromptStyleRailEvents,
	PromptStyleRailProps,
} from "../ui/style/PromptStyleRail";
export {
	PromptStyleSidebar,
	PromptStyleSidebarEvents,
	PromptStyleSidebarProps,
} from "../ui/style/PromptStyleSidebar";
export { PromptView } from "../ui/view/PromptView";
export { XmlLine, tokenizeXmlLine } from "../ui/surface/xml-highlight";
export { JsonLine, tokenizeJsonLine } from "../ui/surface/json-highlight";
export { PromptDocument, PromptDocumentFromHost } from "../ui/domain/PromptDocument";
