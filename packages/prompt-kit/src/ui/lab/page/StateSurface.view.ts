// generated from src/ui/lab/page/StateSurface.tsx@cb75debce7175237f0f3d51fdca82649acd72d0481d4323e6a873dbf1883c302
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { EDITOR_COLORS, EDITOR_METRICS } from "../../surface/editor-surface"
import { PromptView } from "../../view/PromptView.view.ts"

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

export interface LabFixture {
	id: string;
	label: string;
}

export interface LabStateZone<M> {
	fixtures: LabFixture[];
	activeFixtureId: string | null;
	onFixtureSelect: (id: string) => M;
	/** Rendered state document for the active fixture; null = loading/none. */
	renderedState: string | null;
}

export const StateSurface = <M>(h: Html.H<M>, {
	stateZone,
	centerContent = false,
}: {
	stateZone: LabStateZone<M>;
	/**
	 * Center the content column inside the full-width scroller (the lab's
	 * wide layout) at the same `--prompt-editor-content-width` measure the
	 * SYSTEM and CONTEXT views use, so all three views align.
	 */
	centerContent?: boolean;
}) => {
  const rendered = stateZone.renderedState ?? "";
  const hasContent = rendered.trim().length > 0;
  return (
		h.div.class("flex h-full min-h-0 min-w-0 flex-1 flex-col font-mono").style(viewStyle({ background: EDITOR_COLORS.bg })).children(viewChild(hasContent ? (
				h.div.attr("data-context-scroll", "state").class("min-h-0 min-w-0 flex-1 overflow-auto").style(viewStyle({
						// The lab's floating glass reserves space inside the scroller
						// (scrollbar stays at the region's far right).
						paddingRight: "var(--prompt-editor-reserved-right, 0px)",
						transition:
							"padding-right var(--ds-motion-duration-slow) var(--ds-motion-easing-emphasized)",
					})).children(h.div.style(viewStyle({
							paddingBlock: EDITOR_METRICS.lineHeight,
							// The editor's own type on the column so the `ch`-based cap
							// resolves in editor characters (PromptView re-applies its
							// type inside), keeping this column the exact width of the
							// SYSTEM one — left-justified at the shared margins.
							fontFamily: EDITOR_METRICS.fontFamily,
							fontSize: EDITOR_METRICS.fontSize,
							maxWidth: EDITOR_METRICS.contentWidth,
							marginInline: "var(--prompt-editor-margin-left, 0px) auto",
							marginTop: "var(--prompt-editor-margin-top, 0px)",
						})).children(PromptView(h, { content: rendered, title: "State", bare: true, inheritStyle: true })))
			) : (
				h.div.class("flex min-h-0 flex-1 items-center justify-center p-6").children(h.p.class("max-w-64 text-center text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-reading)] text-muted-foreground/70").children(viewChild(stateZone.fixtures.length === 0
							? "No state fixtures for this agent."
							: stateZone.renderedState === null
								? "No rendered state for this fixture yet."
								: "The rendered state for this fixture is empty.")))
			)))
	);
}
