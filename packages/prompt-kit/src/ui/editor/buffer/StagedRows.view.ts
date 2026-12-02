// generated from src/ui/editor/buffer/StagedRows.tsx@c700de0b18295e05360dcd63372952b98ac00894c0a28ab73424afd7b92ae104
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { EDITOR_COLORS, EDITOR_METRICS } from "../../surface/editor-surface"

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

export interface PromptFlowStagedRegion<M> {
	key: string;
	/** Inclusive row range in the saved line model this region replaces. */
	rowStart: number;
	rowEnd: number;
	delLines: string[];
	addLines: string[];
	bar?: View.Input<M>;
}

export interface PromptFlowInlineInsert<M> {
	key: string;
	/** Saved line-model row index the element renders immediately above. */
	row: number;
	element: View.Input<M>;
	/**
	 * Horizontal alignment. `text` (default) starts at the content glyphs —
	 * past the gutter. `ring` matches the annotation targeting ring's box:
	 * the ring hugs each row's `[data-prompt-row-text]` region (the row minus
	 * its gutter cell) with a 3px outset, so a widget (the composer) lines up
	 * edge-to-edge with the dotted ring below it.
	 */
	align?: "text" | "ring";
}

export const InlineInsertSlot = <M>(h: Html.H<M>, {
	insert,
	gutterWidth,
}: {
	insert: PromptFlowInlineInsert<M>;
	gutterWidth: string;
}) => {
  return (
		h.div.attr("data-annotation-ui", "inline-insert").attr("data-prompt-inline-insert", viewAria(insert.key)).class("relative z-10").style(viewStyle(insert.align === "ring"
					? {
							marginLeft: `calc(${gutterWidth} - 3px)`,
							marginRight: "-3px",
							marginBlock: "var(--ds-space-1)",
						}
					: {
							paddingLeft: `calc(${gutterWidth} + var(--ds-space-3))`,
							paddingRight: "var(--ds-space-4)",
							marginBlock: "var(--ds-space-1)",
						})).children(viewChild(insert.element))
	);
}

export const StagedRegionView = <M>(h: Html.H<M>, {
	region,
	gutterWidth,
}: {
	region: PromptFlowStagedRegion<M>;
	gutterWidth: string;
}) => {
  return (
		h.div.attr("data-prompt-staged-region", viewAria(region.key)).children(viewChild(region.bar !== undefined && (
				h.div.attr("data-annotation-ui", "inline-insert").attr("data-prompt-staged-bar", viewAria(region.key)).style(viewStyle({
						paddingLeft: `calc(${gutterWidth} + var(--ds-space-3))`,
						paddingRight: "var(--ds-space-4)",
						marginBlock: "var(--ds-space-1)",
					})).children(viewChild(region.bar))
			)), viewChild(region.delLines.map((text, index) => (
				DiffRow(h, { kind: "del", text: text, gutterWidth: gutterWidth })
			))), viewChild(region.addLines.map((text, index) => (
				DiffRow(h, { kind: "add", text: text, gutterWidth: gutterWidth })
			))))
	);
}

export const DiffRow = <M>(h: Html.H<M>, {
	kind,
	text,
	gutterWidth,
}: {
	kind: "del" | "add";
	text: string;
	gutterWidth: string;
}) => {
  const del = kind === "del";
  return (
		h.div.attr("data-prompt-diff-row", viewAria(kind)).class("flex items-stretch").style(viewStyle({
				minHeight: EDITOR_METRICS.lineHeight,
				background: del ? EDITOR_COLORS.diffDelBg : EDITOR_COLORS.diffAddBg,
			})).children(h.div.class("sticky left-0 flex shrink-0 select-none items-start justify-end pr-3 text-right").style(viewStyle({
					minWidth: gutterWidth,
					color: del ? EDITOR_COLORS.diffDelFg : EDITOR_COLORS.diffAddFg,
				})).children(viewChild(del ? "−" : "+")), h.div.class("min-w-0 flex-1 whitespace-pre-wrap pl-3 pr-4").style(viewStyle({
					color: del ? EDITOR_COLORS.lineNumberActive : EDITOR_COLORS.fg,
				})).children(viewChild(text.length > 0 ? text : " ")))
	);
}
