// generated from src/ui/editor/shared.tsx@63e4dda3cc5f16438fed34945dbcea4006ba815e1c28c8777108f42d7fc16f71
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import cn from "classnames"

// TODO(port:V-CHILD) InsertPalette: the child <PaletteButton> is not an E1 view of this file
// TODO(port:V-CHILD) EmptyFlow: the child <InsertPalette> is not an E1 view of this file
// TODO(port:V-CHILD) PaletteButton: the child <Icon> is not a component declared or imported at the top of the file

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

function estimateWrappedRows(value: string): number {
	if (value.length === 0) return 1;
	return Math.max(
		1,
		value
			.split("\n")
			.reduce((rows, line) => rows + Math.max(1, Math.ceil(line.length / 88)), 0),
	);
}

export const DropLines = <M>(h: Html.H<M>, {
	dropBefore,
	dropAfter,
	leftClassName,
}: {
	dropBefore: boolean;
	dropAfter: boolean;
	leftClassName?: string;
}) => {
  const leftStyle = leftClassName ? undefined : { left: "4.5rem" };
  return (
		[h.div.class(viewAttr(cn(
					"pointer-events-none absolute right-0 top-0 h-px bg-status-success opacity-0",
					leftClassName,
					dropBefore && "opacity-100",
				))).style(viewStyle(leftStyle)), h.div.class(viewAttr(cn(
					"pointer-events-none absolute bottom-0 right-0 h-px bg-status-success opacity-0",
					leftClassName,
					dropAfter && "opacity-100",
				))).style(viewStyle(leftStyle))]
	);
}

export const PlainTextArea = <M>(h: Html.H<M>, {
	value,
	onChange,
	placeholder,
	className,
	spellCheck,
}: {
	value: string;
	onChange: (value: string) => M;
	placeholder: string;
	className?: string;
	spellCheck?: boolean;
}) => {
  return (
		h.textarea.value(viewAttr(value) ?? "").on("input", ({ value }) => onChange(value)).attr("placeholder", viewAttr(placeholder)).attr("rows", viewAttr(estimateWrappedRows(value))).class(viewAttr(cn(
				"min-h-8 w-full resize-none border-0 bg-transparent p-0 text-[length:var(--ds-font-size-ui-sm)] leading-[var(--ds-line-height-reading)] text-foreground outline-none placeholder:text-muted-foreground/35",
				className,
			))).attr("spellcheck", viewAria(spellCheck))
	);
}
