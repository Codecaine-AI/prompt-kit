// generated from src/ui/editor/buffer/InlineEditor.tsx@c23fa775628a4a12c83962c4f042080c36fe8aafd9fd61213cef56a6e96fb43b
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { PromptDocument } from "../../../index"
import type { PromptEditorTreeEntry } from "../model"
import type { PromptFlowViewProps } from "../types"
import { type XmlLine } from "../../../document/render/line-model"
import { type EditorAriaAttributes } from "./GrowTextArea"
import { commitEdit, editorValueForLine } from "../steps/node-mutations"
import { GrowTextArea } from "./GrowTextArea.view.ts"

// TODO(port:V-EVENT) RowText: a handler with more than one statement needs an update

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

export const InlineEditor = <M>(h: Html.H<M>, {
	line,
	entry,
	prompt,
	initialCaret,
	onPromptChange,
	onEndEdit,
	onEditorKeyDown,
	onEditorChange,
	editorAria,
	color,
}: {
	line: XmlLine;
	entry: PromptEditorTreeEntry;
	prompt: PromptDocument;
	initialCaret?: number | "end" | readonly [number, number];
	onPromptChange: PromptFlowViewProps["onPromptChange"];
	onEndEdit: () => M;
	onEditorKeyDown?: (
		event: unknown,
	) => M;
	/**
	 * Surface-level text handler. Typing is not always a plain text commit —
	 * `/` opens the slash menu, `- ` turns the block into a list — so the
	 * surface takes every value and decides. Without it the editor commits the
	 * text directly.
	 */
	onEditorChange?: (next: string, element: HTMLTextAreaElement) => M;
	/** Combobox wiring while the surface has a menu open over this caret. */
	editorAria?: EditorAriaAttributes;
	/** Ink for the edited text, when the row's resting text is syntax-colored. */
	color?: string;
}) => {
  const node = entry.node;
  const multiline = node.type === "raw" || node.type === "codeBlock";
  const value = editorValueForLine(node, line);
  const commit = (next: string) =>
		commitEdit(prompt, entry, line, next, onPromptChange);
  return (
		h.div.class("flex min-w-0").style(viewStyle({ textIndent: 0 })).children(GrowTextArea(h, { value: value, autoFocus: true, initialCaret: initialCaret, onChange: onEditorChange ?? commit, onBlur: onEndEdit, onKeyDown: onEditorKeyDown, allowEnter: multiline, aria: editorAria, color: color }))
	);
}
