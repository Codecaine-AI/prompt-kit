// generated from src/ui/lab/page/ToolsSurface.tsx@0e2a4ace11659cfd7df20d6bdd860586396fac41d3ae70b3013dd21e24f22d99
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

export interface LabToolsZone {
	renderedTools: string | null;
}

const TOOL_LINE = /^(\s*)<tool\b([\s\S]*?)\/>(\s*)$/;

const ATTRIBUTE_NAME = /[A-Za-z_:]/;

const ATTRIBUTE_NAME_REST = /[\w:.-]/;

function toolAttributes(source: string): string[] | null {
	const attributes: string[] = [];
	let index = 0;
	while (index < source.length) {
		const separatorStart = index;
		while (/\s/.test(source[index] ?? "")) index++;
		if (index === source.length) return attributes;
		if (index === separatorStart) return null;
		const start = index;
		if (!ATTRIBUTE_NAME.test(source[index] ?? "")) return null;
		index++;
		while (ATTRIBUTE_NAME_REST.test(source[index] ?? "")) index++;
		while (/\s/.test(source[index] ?? "")) index++;
		if (source[index] !== "=") return null;
		index++;
		while (/\s/.test(source[index] ?? "")) index++;
		const quote = source[index];
		if (quote !== '"' && quote !== "'") return null;
		index++;
		let escaped = false;
		for (; index < source.length; index++) {
			const character = source[index];
			if (character === quote && !escaped) {
				index++;
				attributes.push(source.slice(start, index).trim());
				break;
			}
			escaped = character === "\\" && !escaped;
			if (character !== "\\") escaped = false;
		}
		if (attributes.length === 0 || index > source.length) return null;
		if (source[index - 1] !== quote) return null;
	}
	return attributes;
}

export function formatToolsForDisplay(renderedTools: string): string {
	return renderedTools
		.split("\n")
		.flatMap((line) => {
			const matched = line.match(TOOL_LINE);
			if (!matched) return [line];
			const [, indent = "", body = ""] = matched;
			const attributes = toolAttributes(body);
			if (!attributes || attributes.length < 2) return [line];
			return [
				`${indent}<tool`,
				...attributes.map((attribute) => `${indent}    ${attribute}`),
				`${indent}/>`,
			];
		})
		.join("\n");
}

export const ToolsSurface = <M>(h: Html.H<M>, {
	toolsZone,
	centerContent = false,
}: {
	toolsZone: LabToolsZone;
	/**
	 * Center the content column inside the full-width scroller (the lab's
	 * wide layout) at the same `--prompt-editor-content-width` measure the
	 * SYSTEM and CONTEXT views use, so all views align.
	 */
	centerContent?: boolean;
}) => {
  const rendered = formatToolsForDisplay(toolsZone.renderedTools ?? "");
  const hasContent = rendered.trim().length > 0;
  return (
		h.div.class("flex h-full min-h-0 min-w-0 flex-1 flex-col font-mono").style(viewStyle({ background: EDITOR_COLORS.bg })).children(viewChild(hasContent ? (
				h.div.attr("data-context-scroll", "tools").class("min-h-0 min-w-0 flex-1 overflow-auto").style(viewStyle({
						paddingRight: "var(--prompt-editor-reserved-right, 0px)",
						transition:
							"padding-right var(--ds-motion-duration-slow) var(--ds-motion-easing-emphasized)",
					})).children(h.div.style(viewStyle({
							paddingBlock: EDITOR_METRICS.lineHeight,
							fontFamily: EDITOR_METRICS.fontFamily,
							fontSize: EDITOR_METRICS.fontSize,
							maxWidth: EDITOR_METRICS.contentWidth,
							marginInline: "var(--prompt-editor-margin-left, 0px) auto",
							marginTop: "var(--prompt-editor-margin-top, 0px)",
						})).children(PromptView(h, { content: rendered, title: "Tools", bare: true, inheritStyle: true })))
			) : (
				h.div.class("flex min-h-0 flex-1 items-center justify-center p-6").children(h.p.class("max-w-64 text-center text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-reading)] text-muted-foreground/70").children("No tool preview for this agent."))
			)))
	);
}
