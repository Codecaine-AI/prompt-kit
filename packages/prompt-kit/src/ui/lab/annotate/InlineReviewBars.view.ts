// generated from src/ui/lab/annotate/InlineReviewBars.tsx@12d550dabfeaf782e3a63f24fef947618815b9db1c6968b64d89c03ddb62db6a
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

const PANEL_BORDER = "var(--prompt-editor-panel-border, #2B2B2B)";

const PANEL_RAISE = "var(--prompt-editor-panel-raise, #232323)";

export interface ProposalActionBarProps<M> {
	alias: string;
	author?: "you" | "agent";
	summary: string;
	/** Non-null disables Accept and becomes its tooltip. */
	acceptDisabledReason: string | null;
	/** Non-null disables Reject and becomes its tooltip. */
	rejectDisabledReason: string | null;
	onAccept: () => M;
	onReject: () => M;
}

export const AliasChip = <M>(h: Html.H<M>, {
	alias,
	author,
}: {
	alias: string;
	author?: "you" | "agent";
}) => {
  const agent = author === "agent";
  return (
		h.span.attr("data-prompt-alias", viewAria(alias)).class("rounded-[var(--ds-radius-base)] border px-1 text-[length:var(--ds-font-size-micro)] font-bold").style(viewStyle({
				// Text takes the link role, never the accent (the light accent is
				// under 4.5:1); the border keeps the selection accent.
				color: agent ? EDITOR_COLORS.threadAccent : "var(--ds-color-link)",
				borderColor: agent
					? `color-mix(in srgb, ${EDITOR_COLORS.threadAccent} 45%, transparent)`
					: `color-mix(in srgb, ${EDITOR_COLORS.selectionAccent} 40%, transparent)`,
			})).children(viewChild(alias))
	);
}

export const ProposalActionBar = <M>(h: Html.H<M>, {
	alias,
	author,
	summary,
	acceptDisabledReason,
	rejectDisabledReason,
	onAccept,
	onReject,
}: ProposalActionBarProps<M>) => {
  return (
		h.div.attr("data-prompt-proposal-bar", viewAria(alias)).class("flex items-center gap-2.5 rounded-[var(--ds-radius-base)] border px-2.5 py-1").style(viewStyle({
				maxWidth: 560,
				background: PANEL_RAISE,
				borderColor: PANEL_BORDER,
				fontFamily: EDITOR_METRICS.fontFamily,
			})).children(AliasChip(h, { alias: alias, author: author }), h.span.class("min-w-0 flex-1 truncate text-[length:var(--ds-font-size-ui-2xs)]").style(viewStyle({ color: EDITOR_COLORS.lineNumberActive })).children(viewChild(summary)), h.button.attr("type", "button").attr("aria-label", viewAria(`Reject ${alias}`) as Html.Attributes["aria-label"]).disabled(Boolean(rejectDisabledReason !== null)).attr("title", viewAttr(rejectDisabledReason ?? `Reject ${alias}`)).class("rounded-[var(--ds-radius-base)] border px-2 py-0.5 text-[length:var(--ds-font-size-ui-xs)] disabled:cursor-not-allowed disabled:opacity-40").style(viewStyle({
					borderColor: PANEL_BORDER,
					color: EDITOR_COLORS.lineNumberActive,
					background: "transparent",
				})).on("click", onReject).children("Reject"), h.button.attr("type", "button").attr("aria-label", viewAria(`Accept ${alias}`) as Html.Attributes["aria-label"]).disabled(Boolean(acceptDisabledReason !== null)).attr("title", viewAttr(acceptDisabledReason ?? `Accept ${alias}`)).class("rounded-[var(--ds-radius-base)] px-3 py-0.5 text-[length:var(--ds-font-size-ui-xs)] font-semibold disabled:cursor-not-allowed disabled:opacity-40").style(viewStyle({ background: "var(--ds-color-status-success-solid)", color: "var(--ds-color-status-success-on-solid)" })).on("click", onAccept).children("Accept"))
	);
}
