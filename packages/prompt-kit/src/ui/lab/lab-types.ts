/**
 * The host contract types of the prompt lab, as plain TypeScript: the save
 * outcomes, the mode and view names, and the zone shapes a host passes in.
 * Hosts import them from `./ui/lab`. The Effect UI lab has a Schema for each
 * (`LabManifestSchema` and the rest).
 */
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
