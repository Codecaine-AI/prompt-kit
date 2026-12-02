// generated from src/ui/editor/buffer/InsertionSlot.tsx@38c6778f858c7398b2b8e055b2021ee5b1f478c672b4cc654f92f146f2625c2b
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { EDITOR_METRICS } from "../../surface/editor-surface"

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

export const InsertionSlot = <M>(h: Html.H<M>, {
	label,
	onInsert,
	height = EDITOR_METRICS.lineHeight,
}: {
	label: string;
	onInsert: () => M;
	height?: string;
}) => {
  return (
		h.div.class("relative").style(viewStyle({ height })).children(h.button.attr("type", "button").attr("aria-label", viewAria(label) as Html.Attributes["aria-label"]).attr("title", "Click to write here. Type / to choose a block.").attr("data-prompt-affordance", "insert").class("absolute block cursor-text border-0 bg-transparent p-0 text-left outline-none focus-visible:bg-foreground/5 focus-visible:[outline:var(--ds-border-width-focus)_solid_var(--ds-color-focus-ring)] focus-visible:[outline-offset:calc(-1*var(--ds-border-width-focus))]").style(viewStyle({ insetInline: 0, top: "50%", transform: "translateY(-50%)", height: "100%", minHeight: "var(--ds-control-height-lg)" })).on("pointerdown", () => undefined).on("click", () => onInsert()))
	);
}
