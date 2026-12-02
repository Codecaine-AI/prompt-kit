// generated from src/ui/style/PromptStyleRail.tsx@0e43f9fd67daca6448cb7d2233d47de87975f22ea195d6cb81892cb473d8673d
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"

// TODO(port:L-LUCIDE) PromptStyleRail: the icon size 15, which is not a size-N class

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

export const RangeField = <M>(h: Html.H<M>, {
  label,
  value,
  min,
  max,
  step,
  unit,
  percent = false,
  fractionDigits,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  percent?: boolean;
  fractionDigits?: number;
  onChange: (value: number) => M;
}) => {
  const displayedValue = percent
    ? `${Math.round(value * 100)}%`
    : `${value.toFixed(fractionDigits ?? (step < 1 ? 1 : 0))}${unit ?? ""}`;
  return (
    h.label.class("grid gap-1").children(h.span.class("flex items-baseline justify-between gap-3").children(h.span.class("text-[length:var(--ds-font-size-ui-xs)] text-foreground").children(viewChild(label)), h.span.class("text-[length:var(--ds-font-size-ui-xs)] tabular-nums text-muted-foreground").children(viewChild(displayedValue))), h.span.class("flex h-5 items-center").children(h.input.attr("type", "range").attr("aria-label", viewAria(label) as Html.Attributes["aria-label"]).value(viewAttr(value) ?? "").attr("min", viewAttr(min)).attr("max", viewAttr(max)).attr("step", viewAttr(step)).on("input", ({ value }) => onChange(Number(value))).class("h-5 w-full cursor-pointer appearance-none rounded-full bg-transparent accent-status-info focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-info-border [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-status-info [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-muted [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-muted [&::-webkit-slider-thumb]:-mt-[5px] [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-status-info")))
  );
}

export const ToggleField = <M>(h: Html.H<M>, {
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => M;
}) => {
  return (
    h.button.attr("type", "button").attr("role", "switch").attr("aria-checked", viewAria(checked) as Html.Attributes["aria-checked"]).on("click", () => onChange(!checked)).class("flex min-h-8 w-full items-center justify-between gap-3 rounded-[var(--ds-radius-base)] px-1 text-left text-[length:var(--ds-font-size-ui-xs)] transition-colors hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-status-info-border").children(h.span.children(viewChild(label)), h.span.attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).class(viewAttr([
          "relative w-8 shrink-0 rounded-full transition-colors",
          checked ? "bg-status-info" : "bg-muted-foreground/35",
        ].join(" "))).style(viewStyle({ height: 18 })).children(h.span.class(viewAttr([
            "absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full bg-background transition-transform",
            checked ? "translate-x-3.5" : "translate-x-0",
          ].join(" ")))))
  );
}
