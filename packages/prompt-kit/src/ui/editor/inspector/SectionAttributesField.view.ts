// generated from src/ui/editor/inspector/SectionAttributesField.tsx@9cbb451706f1f92aef1afec023d4f68b527f717b4c7fc5f4939986525a7b1763
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import cn from "classnames"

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

export const RowInput = <M>(h: Html.H<M>, {
	value,
	placeholder,
	className,
	style,
	invalid,
	onChange,
}: {
	value: string;
	placeholder: string;
	className?: string;
	style?: Readonly<Record<string, string | number | null | undefined>>;
	invalid?: boolean;
	onChange: (value: string) => M;
}) => {
  return (
		h.input.value(viewAttr(value) ?? "").attr("placeholder", viewAttr(placeholder)).attr("spellcheck", viewAria(false)).attr("aria-invalid", viewAria(invalid || undefined) as Html.Attributes["aria-invalid"]).on("input", ({ value }) => onChange(value)).style(viewStyle(style)).class(viewAttr(cn(
				"h-7 rounded-[var(--ds-radius-base)] border bg-background px-2 text-[length:var(--ds-font-size-ui-xs)] text-foreground outline-none placeholder:text-muted-foreground/40",
				// The warning outranks the focus ring: a duplicate is flagged while
				// it is being typed, which is exactly when the flag is useful.
				invalid
					? "border-status-warning focus:border-status-warning"
					: "border-border focus:border-status-success",
				className,
			)))
	);
}
