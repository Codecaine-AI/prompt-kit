/**
 * A controlled, viewer-only style rail. The host owns its visibility,
 * persistence, and application to prompt surfaces: the rail asks for each
 * change through its events. It keeps one thing of its own, which sections
 * are folded, and keeps that in this browser's storage.
 */
import { Command, Component, Mount, UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";

import { Icon } from "../icons";
import { PromptStyleSettingsSchema } from "./domain";
import { PROMPT_STYLE_COLOR_TOKENS, SHOW_COLOR_CONTROLS, type PromptStyleSettings } from "./prompt-style-settings";

type NumberKey = { [K in keyof PromptStyleSettings]: PromptStyleSettings[K] extends number ? K : never }[keyof PromptStyleSettings];
type ColorKey = keyof typeof PROMPT_STYLE_COLOR_TOKENS;

export const PromptStyleRailProps = Schema.Struct({
	settings: PromptStyleSettingsSchema,
	className: Schema.optionalKey(Schema.String),
});
export type PromptStyleRailProps = typeof PromptStyleRailProps.Type;

export const PromptStyleRailModel = Schema.Struct({
	/** Fold state by section title, as stored. A section with no entry takes its default. */
	openSections: Schema.Record(Schema.String, Schema.Boolean),
	/** The hex each theme-following color swatch resolved to, by setting. */
	resolvedColors: Schema.Record(Schema.String, Schema.String),
});
export type PromptStyleRailModel = typeof PromptStyleRailModel.Type;

const SettingValue = Schema.Union([Schema.String, Schema.Number, Schema.Boolean]);

export const PromptStyleRailMessage = UiSchema.TaggedEnum({
	UpdatedSetting: { key: Schema.String, value: SettingValue },
	ClickedReset: {},
	ClickedClose: {},
	ClickedSectionHeader: { title: Schema.String },
	CompletedReadOpenSections: { sections: Schema.Record(Schema.String, Schema.Boolean) },
	ResolvedSwatchColor: { key: Schema.String, hex: Schema.String },
});
export type PromptStyleRailMessage = typeof PromptStyleRailMessage.Type;

export const PromptStyleRailEvents = UiSchema.TaggedEnum({
	RequestedSettings: { settings: PromptStyleSettingsSchema },
	RequestedReset: {},
	RequestedClose: {},
});
export type PromptStyleRailEvents = typeof PromptStyleRailEvents.Type;

const SECTIONS_STORAGE_KEY = "promptLab.styleRail.sections.v1";

interface SectionStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

function readStoredSections(storage: SectionStorage | undefined): Record<string, boolean> {
	try {
		const raw = storage?.getItem(SECTIONS_STORAGE_KEY);
		const parsed: unknown = raw ? JSON.parse(raw) : null;
		if (typeof parsed !== "object" || parsed === null) return {};
		return Object.fromEntries(
			Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"),
		);
	} catch {
		return {};
	}
}

/** Reads the stored fold state of the rail's sections. */
export const ReadOpenSections = Command.make("ReadOpenSections", {}, () =>
	Effect.sync(() => {
		let storage: SectionStorage | undefined;
		try {
			storage = globalThis.localStorage;
		} catch {
			// Storage blocked (privacy settings, sandboxed iframe): every section takes its default.
		}
		return PromptStyleRailMessage.CompletedReadOpenSections({ sections: readStoredSections(storage) });
	}),
);

/** Stores one section's fold state beside the others. */
export const StoreOpenSection = Command.make(
	"StoreOpenSection",
	{ args: { title: Schema.String, open: Schema.Boolean } },
	({ title, open }) =>
		Effect.sync(() => {
			try {
				const storage = globalThis.localStorage;
				storage.setItem(SECTIONS_STORAGE_KEY, JSON.stringify({ ...readStoredSections(storage), [title]: open }));
			} catch {
				// Storage unavailable — session state still folds/unfolds.
			}
		}),
);

/**
 * A computed color (`rgb(r, g, b)`, `rgba(…)`, or `color(srgb r g b / a)` for
 * a color-mix() token) to #RRGGBB ("" when unreadable).
 */
function cssColorToHex(color: string): string {
	const scale = color.trim().startsWith("color(srgb") ? 255 : 1;
	const channels =
		color
			.replace(/^color\(srgb/, "")
			.match(/[\d.]+/g)
			?.slice(0, 3)
			.map((channel) => Number(channel) * scale) ?? [];
	if (channels.length < 3 || channels.some((channel) => !Number.isFinite(channel))) {
		return "";
	}
	return `#${channels
		.map((channel) => Math.round(channel).toString(16).padStart(2, "0"))
		.join("")
		.toUpperCase()}`;
}

/**
 * A color input needs a hex value: while the setting follows the theme, the
 * swatch reports the theme color it resolves to, each time its value or theme
 * color changes.
 */
const ReadSwatchColor = Mount.makeStream(
	"ReadSwatchColor",
	{ args: { value: Schema.String, themeColor: Schema.String } },
	(node: HTMLElement, _args, changes) =>
		changes.pipe(
			Stream.filter(({ value }) => value === ""),
			Stream.map(() => cssColorToHex(node.ownerDocument.defaultView?.getComputedStyle(node).backgroundColor ?? "")),
		),
);

const FONT_OPTIONS: ReadonlyArray<{ readonly value: PromptStyleSettings["fontFamily"]; readonly label: string }> = [
	{ value: "sans", label: "Sans (Docs)" },
	{ value: "ibm-plex-mono", label: "Mono" },
	{ value: "system", label: "System mono" },
];

interface RangeSpec {
	readonly kind: "range";
	readonly key: NumberKey;
	readonly label: string;
	readonly min: number;
	readonly max: number;
	readonly step: number;
	readonly unit?: string;
	readonly percent?: boolean;
	readonly fractionDigits?: number;
}
interface ToggleSpec {
	readonly kind: "toggle";
	readonly key: "showGuides";
	readonly label: string;
}
interface ColorsSpec {
	readonly kind: "colors";
	readonly id: string;
	readonly fields: ReadonlyArray<readonly [ColorKey, string]>;
}
interface FontSpec {
	readonly kind: "font";
}
type FieldSpec = RangeSpec | ToggleSpec | ColorsSpec | FontSpec;

interface SectionSpec {
	readonly title: string;
	readonly defaultOpen?: boolean;
	/** Shown only while SHOW_COLOR_CONTROLS is on. */
	readonly colorOnly?: boolean;
	readonly fields: ReadonlyArray<FieldSpec>;
}

const range = (
	key: NumberKey,
	label: string,
	min: number,
	max: number,
	step: number,
	options: Partial<Pick<RangeSpec, "unit" | "percent" | "fractionDigits">> = {},
): RangeSpec => ({ kind: "range", key, label, min, max, step, ...options });
const colors = (id: string, ...fields: ReadonlyArray<readonly [ColorKey, string]>): ColorsSpec => ({ kind: "colors", id, fields });
const percent = { percent: true } as const;

// ONE global theme (2026-08-04 audit): presets retired — these controls
// adjust the shared baseline directly.
const SECTIONS: ReadonlyArray<SectionSpec> = [
	{
		title: "Type",
		defaultOpen: true,
		fields: [
			{ kind: "font" },
			range("fontSize", "Font size", 10, 24, 0.5, { unit: "px" }),
			range("lineHeight", "Line height", 14, 40, 1, { unit: "px" }),
			range("letterSpacing", "Letter spacing", -0.05, 0.15, 0.01, { unit: "em", fractionDigits: 2 }),
		],
	},
	{
		title: "Layout",
		fields: [
			range("indentWidth", "Indent", 12, 48, 2, { unit: "px" }),
			range("contentWidth", "Content width", 60, 180, 2, { unit: "ch" }),
			range("marginLeft", "Left margin", 0, 240, 4, { unit: "px" }),
			range("marginTop", "Top margin", 0, 160, 4, { unit: "px" }),
			range("panelInset", "Panel inset", 8, 96, 2, { unit: "px" }),
			range("panelTopInset", "Panel top inset", 0, 120, 2, { unit: "px" }),
			range("composerWidth", "Composer width", 320, 1600, 20, { unit: "px" }),
			range("landmarkFontScale", "Landmark scale", 1, 1.2, 0.01, { unit: "×", fractionDigits: 2 }),
			range("gapRamp", "Section gap ramp", 0, 1, 0.05, percent),
			{ kind: "toggle", key: "showGuides", label: "Indent guides" },
		],
	},
	{
		title: "Syntax colors",
		colorOnly: true,
		fields: [
			colors(
				"syntax",
				["surfaceColor", "Surface"],
				["foregroundColor", "Text"],
				["tagPunctuationColor", "Tag marks"],
				["tagNameColor", "Tag name"],
				["tagLandmarkColor", "Landmark tag"],
				["tagSublandmarkColor", "Sub-landmark tag"],
				["attributeNameColor", "Attribute"],
				["attributeValueColor", "Attr value"],
				["variableColor", "Variable"],
				["referenceColor", "Reference"],
				["inlineCodeColor", "Inline code"],
				["listMarkerColor", "List marker"],
			),
		],
	},
	{
		title: "Marks",
		fields: [
			colors("guide", ["guideColor", "Guide"]),
			range("guideOpacity", "Guide opacity", 0, 1, 0.01, percent),
			range("inlineChipOpacity", "Inline chip opacity", 0, 0.3, 0.01, percent),
			colors("landmark", ["landmarkColor", "Landmark"]),
			range("landmarkOpacity", "Landmark opacity", 0, 1, 0.01, percent),
			colors("gutter", ["gutterColor", "Gutter"], ["lineNumberColor", "Line number"], ["activeLineNumberColor", "Active number"]),
		],
	},
	{
		title: "Interaction",
		fields: [
			colors("selection", ["selectionColor", "Selection"]),
			range("selectionOpacity", "Selection opacity", 0, 1, 0.01, percent),
			colors("active", ["selectionAccentColor", "Selection accent"], ["activeLineColor", "Active line"]),
			range("activeLineOpacity", "Active line opacity", 0, 1, 0.01, percent),
			colors("hover", ["hoverColor", "Hover"]),
			range("hoverOpacity", "Hover opacity", 0, 1, 0.01, percent),
			colors("grip", ["gripColor", "Grip"]),
			range("gripSize", "Grip size", 8, 32, 1, { unit: "px" }),
			range("gripOpacity", "Grip opacity", 0, 1, 0.01, percent),
			colors("drop", ["dropIndicatorColor", "Drop line"]),
			range("dropIndicatorWidth", "Drop line width", 1, 6, 1, { unit: "px" }),
			range("dropIndicatorOpacity", "Drop line opacity", 0, 1, 0.01, percent),
		],
	},
];

const isOpen = (model: PromptStyleRailModel, section: SectionSpec) =>
	model.openSections[section.title] ?? section.defaultOpen ?? false;

const selectClassName =
	"h-9 w-full rounded-[var(--ds-radius-base)] border border-border bg-background/60 px-2 text-[length:var(--ds-font-size-ui-xs)] text-foreground outline-none transition-colors hover:border-muted-foreground/60 focus-visible:border-status-info-border focus-visible:ring-2 focus-visible:ring-status-info-border";

const rangeClassName =
	"h-5 w-full cursor-pointer appearance-none rounded-full bg-transparent accent-status-info focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-info-border [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-status-info [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-muted [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-muted [&::-webkit-slider-thumb]:-mt-[5px] [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-status-info";

const Updated = (key: string, value: string | number | boolean) => PromptStyleRailMessage.UpdatedSetting({ key, value });

/**
 * Unity-inspector foldout (2026-08-04 audit): every section header is a
 * disclosure — caret + title, click to fold. Open state persists per section;
 * only Type starts open so the rail reads as a tidy index at rest.
 */
const RailSection = <M, C extends View.Children<M>>(
	h: Html.H<M>,
	options: { readonly title: string; readonly open: boolean; readonly onToggle: M; readonly children: C },
) =>
	h.section.class(options.open && "space-y-3").children(
		h.button
			.attr("type", "button")
			.attr("aria-expanded", options.open ? "true" : "false")
			.on("click", options.onToggle)
			.class("flex w-full items-center gap-1.5 text-left")
			.children(
				Icon(h, "ChevronRight", {
					size: 11,
					className:
						"shrink-0 text-muted-foreground transition-transform duration-[var(--ds-motion-duration-base)]",
				}).style({ transform: options.open && "rotate(90deg)" }),
				h.h3
					.class(
						"shrink-0 text-[length:var(--ds-font-size-micro)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-muted-foreground",
					)
					.children(options.title),
				h.span.attr("aria-hidden", "true").class("h-px flex-1 bg-border"),
			),
		options.open && options.children,
	);

const RangeField = <M>(h: Html.H<M>, spec: RangeSpec, value: number, onChange: (value: number) => M) => {
	const displayedValue = spec.percent
		? `${Math.round(value * 100)}%`
		: `${value.toFixed(spec.fractionDigits ?? (spec.step < 1 ? 1 : 0))}${spec.unit ?? ""}`;
	return h.label.class("grid gap-1").children(
		h.span.class("flex items-baseline justify-between gap-3").children(
			h.span.class("text-[length:var(--ds-font-size-ui-xs)] text-foreground").children(spec.label),
			h.span.class("text-[length:var(--ds-font-size-ui-xs)] tabular-nums text-muted-foreground").children(displayedValue),
		),
		h.span.class("flex h-5 items-center").children(
			h.input
				.attr("type", "range")
				.attr("aria-label", spec.label)
				.value(String(value))
				.attr("min", String(spec.min))
				.attr("max", String(spec.max))
				.attr("step", String(spec.step))
				.on("input", ({ value }) => onChange(Number(value)))
				.class(rangeClassName),
		),
	);
};

const ToggleField = <M>(h: Html.H<M>, label: string, checked: boolean, onChange: (checked: boolean) => M) =>
	h.button
		.attr("type", "button")
		.attr("role", "switch")
		.attr("aria-checked", checked ? "true" : "false")
		.on("click", onChange(!checked))
		.class(
			"flex min-h-8 w-full items-center justify-between gap-3 rounded-[var(--ds-radius-base)] px-1 text-left text-[length:var(--ds-font-size-ui-xs)] transition-colors hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-status-info-border",
		)
		.children(
			h.span.children(label),
			h.span
				.attr("aria-hidden", "true")
				.class("relative w-8 shrink-0 rounded-full transition-colors", checked ? "bg-status-info" : "bg-muted-foreground/35")
				// 18px track: kept geometry (no equal token).
				.style({ height: "18px" })
				.children(
					h.span.class(
						"absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full bg-background transition-transform",
						checked ? "translate-x-3.5" : "translate-x-0",
					),
				),
		);

const ColorField = <M>(
	h: Html.H<M>,
	options: {
		readonly label: string;
		/** "" follows the theme; "#RRGGBB" is a saved pick. */
		readonly value: string;
		/** The theme value this setting falls back to (PROMPT_STYLE_COLOR_TOKENS). */
		readonly themeColor: string;
		/** The hex the swatch resolved to while it follows the theme ("" until it resolves). */
		readonly resolved: string;
		readonly onChange: (value: string) => M;
		readonly onResolve: (hex: string) => M;
	},
) =>
	h.label
		.class(
			"flex min-h-8 cursor-pointer items-center gap-2 rounded-[var(--ds-radius-base)] px-1 transition-colors hover:bg-muted/35 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-status-info-border",
		)
		.children(
			h.span
				.class("relative shrink-0 overflow-hidden rounded-[var(--ds-radius-base)] border border-border")
				// 22px swatch: kept geometry (no equal token).
				.style({ width: "22px", height: "22px", backgroundColor: options.value || options.themeColor })
				.onMount(
					ReadSwatchColor({ value: options.value, themeColor: options.themeColor }).pipe(Mount.map(options.onResolve)),
				)
				.children(
					h.input
						.attr("type", "color")
						.attr("aria-label", options.label)
						.attr("title", `Choose ${options.label.toLowerCase()} color`)
						.value(options.value || options.resolved)
						.on("input", ({ value }) => options.onChange(value))
						.class("absolute inset-0 h-full w-full cursor-pointer opacity-0 focus-visible:outline-none"),
				),
			h.span
				.class("min-w-0 flex-1 truncate text-[length:var(--ds-font-size-ui-xs)] text-foreground")
				.children(options.label),
			h.span
				.class("shrink-0 text-right text-[length:var(--ds-font-size-ui-2xs)] tabular-nums text-muted-foreground")
				.children(options.value ? options.value.toUpperCase() : "Theme"),
		);

const headerButtonClassName =
	"text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-info-border";

const PromptStyleRailDef = Html.component({
	name: "PromptStyleRail",
	props: PromptStyleRailProps,
	model: PromptStyleRailModel,
	message: PromptStyleRailMessage,
	events: PromptStyleRailEvents,
});

const Field = PromptStyleRailDef.fragment((h, model: PromptStyleRailModel, field: FieldSpec) => {
	const settings = h.props.settings;
	switch (field.kind) {
		case "font":
			return h.label.class("grid gap-1.5").children(
				h.span.class("text-[length:var(--ds-font-size-ui-xs)] text-foreground").children("Font family"),
				h.select
					.value(settings.fontFamily)
					.on("change", ({ value }) => Updated("fontFamily", value))
					.class(selectClassName)
					.children(
						FONT_OPTIONS.map((option) => h.option.key(option.value).attr("value", option.value).children(option.label)),
					),
			);
		case "range":
			return RangeField(h, field, settings[field.key], (value) => Updated(field.key, value));
		case "toggle":
			return ToggleField(h, field.label, settings[field.key], (checked) => Updated(field.key, checked));
		case "colors":
			return h.div
					.class("space-y-1")
					.children(
						field.fields.map(([key, label]) =>
							ColorField(h, {
								label,
								value: settings[key],
								themeColor: PROMPT_STYLE_COLOR_TOKENS[key],
								resolved: model.resolvedColors[key] ?? "",
								onChange: (value) => Updated(key, value),
								onResolve: (hex) => PromptStyleRailMessage.ResolvedSwatchColor({ key, hex }),
							}).key(key),
						),
					);
	}
});

const fieldKey = (field: FieldSpec) =>
	field.kind === "font" ? "fontFamily" : field.kind === "colors" ? field.id : field.key;

export const PromptStyleRail = PromptStyleRailDef.make({
	init: ($) => $.set({ openSections: {}, resolvedColors: {} }).run(ReadOpenSections.make()),
	update: {
		UpdatedSetting: ($, { key, value }) =>
			$.emit(PromptStyleRailEvents.RequestedSettings({ settings: { ...$.props.settings, [key]: value } })),
		ClickedReset: ($) => $.emit(PromptStyleRailEvents.RequestedReset()),
		ClickedClose: ($) => $.emit(PromptStyleRailEvents.RequestedClose()),
		ClickedSectionHeader: ($, { title }) => {
			const section = SECTIONS.find((candidate) => candidate.title === title);
			const open = !(section ? isOpen($.model, section) : ($.model.openSections[title] ?? false));
			return $.evolve({ openSections: (sections) => ({ ...sections, [title]: open }) }).run(
				StoreOpenSection.make({ title, open }).pipe(Command.asNoop),
			);
		},
		CompletedReadOpenSections: ($, { sections }) =>
			// A section folded before the read finished keeps the user's choice.
			$.evolve({ openSections: (current) => ({ ...sections, ...current }) }),
		ResolvedSwatchColor: ($, { key, hex }) => $.evolve({ resolvedColors: (resolved) => ({ ...resolved, [key]: hex }) }),
	},
	view: (h, model) =>
		h.aside
			.attr("aria-label", "Prompt style")
			.class("flex h-full min-w-0 flex-col bg-card text-foreground", h.props.className)
			.children(
				h.header.class("flex h-11 shrink-0 items-center gap-2 border-b border-border px-3").children(
					Icon(h, "SlidersHorizontal", { size: 15, className: "text-muted-foreground" }),
					h.h2
						.class(
							"text-[length:var(--ds-font-size-ui-2xs)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro-wide)]",
						)
						.children("Style"),
					h.span.class("flex-1"),
					h.button
						.attr("type", "button")
						.on("click", PromptStyleRailMessage.ClickedReset())
						.class(
							"inline-flex h-7 items-center gap-1.5 rounded-[var(--ds-radius-base)] px-2 text-[length:var(--ds-font-size-ui-2xs)]",
							headerButtonClassName,
						)
						.attr("title", "Reset to defaults")
						.attr("aria-label", "Reset to defaults")
						.children(Icon(h, "RotateCcw", { size: 13 }), h.span.children("Reset")),
					h.button
						.attr("type", "button")
						.on("click", PromptStyleRailMessage.ClickedClose())
						.class("grid h-7 w-7 place-items-center rounded-[var(--ds-radius-base)]", headerButtonClassName)
						.attr("title", "Close style sidebar")
						.attr("aria-label", "Close style sidebar")
						.children(Icon(h, "X", { size: 15 })),
				),
				h.div.class("min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-3").children(
					h.p
						.class("text-[length:var(--ds-font-size-ui-2xs)] leading-[var(--ds-space-4)] text-muted-foreground")
						.children("Appearance only — prompt content, hashes, and revisions never change."),
					SECTIONS.filter((section) => !section.colorOnly || SHOW_COLOR_CONTROLS).map((section) =>
						RailSection(h, {
							title: section.title,
							open: isOpen(model, section),
							onToggle: PromptStyleRailMessage.ClickedSectionHeader({ title: section.title }),
							children: section.fields
								.filter((field) => field.kind !== "colors" || SHOW_COLOR_CONTROLS)
								.map((field) => Field(h, model, field).key(fieldKey(field))),
						}).key(section.title),
					),
				),
			),
});
