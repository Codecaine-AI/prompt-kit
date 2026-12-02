// generated from src/ui/lab/glass/zones.tsx@982f50bcd830e8bb77ac32fa1327cea28a7d0fcb595bf077c8396c872c189b1a
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { EDITOR_COLORS } from "../../surface/editor-surface"
import type { LabFixture } from "../page/StateSurface"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

// React's style rule: a number gets px, except on a unitless property, and an empty value is left out.
const unitless = new Set(["animationIterationCount","aspectRatio","borderImageOutset","borderImageSlice","borderImageWidth","boxFlex","boxFlexGroup","boxOrdinalGroup","columnCount","columns","flex","flexGrow","flexPositive","flexShrink","flexNegative","flexOrder","gridArea","gridRow","gridRowEnd","gridRowSpan","gridRowStart","gridColumn","gridColumnEnd","gridColumnSpan","gridColumnStart","fontWeight","lineClamp","lineHeight","opacity","order","orphans","scale","tabSize","widows","zIndex","zoom","fillOpacity","floodOpacity","stopOpacity","strokeDasharray","strokeDashoffset","strokeMiterlimit","strokeOpacity","strokeWidth"])
const viewStyle = (style: object | null | undefined): Html.Style => {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(style ?? {})) {
    if (value === null || value === undefined || typeof value === "boolean" || value === "") continue
    out[name] = typeof value === "number" && value !== 0 && !unitless.has(name) && !name.startsWith("--")
      ? `${value}px`
      : String(value).trim()
  }
  return out as Html.Style
}

export type LabView = "system" | "context" | "state" | "tools";

export interface PanelViewEntry {
	id: LabView;
	tokens: number;
}

export const PanelZone = <M>(h: Html.H<M>, {
	id,
	label,
	action,
	children,
}: {
	id: string;
	label: string;
	action?: View.Input<M>;
	children: View.Input<M>;
}) => {
  return (
		h.section.attr("data-lab-zone", viewAria(id)).class("border-b border-border/60 last:border-b-0").children(h.div.attr("data-lab-zone-header", "").class("flex items-center gap-2 pb-1.5 pt-2 text-[length:var(--ds-font-size-micro)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro)] text-muted-foreground transition-colors").children(h.span.children(viewChild(label)), viewChild(action && (
					h.span.class("ml-auto flex items-center gap-2 normal-case tracking-[var(--ds-letter-spacing-normal)]").children(viewChild(action))
				))), h.div.class("pb-3").children(viewChild(children)))
	);
}

export const PanelViewSwitcher = <M>(h: Html.H<M>, {
	views,
	active,
	onSelect,
	rowSublines,
}: {
	views: PanelViewEntry[];
	active: LabView;
	onSelect: (view: LabView) => M;
	/** Per-row status sublines (the system row's exceptional save states). */
	rowSublines?: Partial<Record<LabView, View.Input<M>>>;
}) => {
  return (
		h.div.class("flex flex-col").children(viewChild(views.map((entry) => {
				const current = entry.id === active;
				const subline = rowSublines?.[entry.id];
				return (
					h.div.key(String(entry.id)).class("flex flex-col").children(h.button.attr("type", "button").attr("data-lab-view", viewAria(entry.id)).attr("aria-pressed", viewAria(current) as Html.Attributes["aria-pressed"]).on("click", () => onSelect(entry.id)).class("flex w-full items-baseline gap-2 border-l py-1 pl-3 pr-1 text-left text-[length:var(--ds-font-size-ui-sm)] tracking-[var(--ds-letter-spacing-normal)] transition-colors", current
								? "text-foreground"
								: "border-transparent text-muted-foreground hover:text-foreground").style(viewStyle(current
								? { borderLeftColor: EDITOR_COLORS.selectionAccent }
								: undefined)).children(h.span.children(viewChild(entry.id)), h.span.class("ml-auto text-[length:var(--ds-font-size-micro)] tabular-nums text-muted-foreground/50").attr("title", viewAttr(`Estimated tokens in the ${entry.id} view`)).children(viewChild(entry.tokens.toLocaleString()))), viewChild(subline && (
						h.div.attr("data-lab-view-subline", viewAria(entry.id)).class("border-l border-transparent pb-1 pl-3 text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-normal)]").children(viewChild(subline))
					)))
				);
			})))
	);
}

export const PanelFixtureList = <M>(h: Html.H<M>, {
	fixtures,
	activeFixtureId,
	onSelect,
}: {
	fixtures: LabFixture[];
	activeFixtureId: string | null;
	onSelect: (id: string) => M;
}) => {
  if (fixtures.length === 0) {
		return (
			h.p.class("pl-3 text-[length:var(--ds-font-size-ui-2xs)] leading-[var(--ds-line-height-reading)] text-muted-foreground/60").children("No fixtures.")
		);
	}
  return (
		h.div.class("flex flex-col").children(viewChild(fixtures.map((fixture) => {
				const current = fixture.id === activeFixtureId;
				return (
					h.button.key(String(fixture.id)).attr("type", "button").attr("data-lab-fixture", viewAria(fixture.id)).attr("aria-pressed", viewAria(current) as Html.Attributes["aria-pressed"]).on("click", () => onSelect(fixture.id)).class("border-l py-0.5 pl-3 pr-2 text-left text-[length:var(--ds-font-size-ui-xs)] transition-colors", current
								? "text-foreground"
								: "border-transparent text-muted-foreground hover:text-foreground").style(viewStyle(current
								? { borderLeftColor: EDITOR_COLORS.selectionAccent }
								: undefined)).children(h.span.class("block truncate").children(viewChild(fixture.label)))
				);
			})))
	);
}
