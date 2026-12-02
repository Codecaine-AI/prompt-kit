// Slice: non-item row text — display (RowText) + in-place block editor.
import type { Html } from "@effect/ui/html";
import cn from "classnames";

import { decodeXmlEntities, type XmlLine } from "../../../document/render/line-model";
import { EDITOR_METRICS } from "../../surface/editor-surface";
import { XmlLine as HighlightedXmlLine } from "../../surface/xml-highlight";
import type { EditCaret } from "../domain";
import type { PromptEditorTreeEntry } from "../model";
import { editorValueForLine } from "../steps/node-mutations";
import { GrowTextArea, type EditorAriaAttributes, type EditorHandlers } from "./GrowTextArea";

/**
 * Rendered text for a non-editing row, and the ONE click surface that turns a
 * point into a caret. Every editable row renders through this — paragraphs,
 * fields, raw / code lines and list-item content alike — so "click lands the
 * caret where I clicked" has a single implementation rather than one per row
 * kind. The click reports only the point: the surface maps it to a caret
 * (or selects a non-editable row's block) and skips a click that ends a
 * native text selection.
 */
export const RowText = <M>(
	h: Html.H<M>,
	options: {
		readonly line: XmlLine;
		readonly editable: boolean;
		/**
		 * Rendered text, when the row shows only PART of its line. List items render
		 * their content without the marker, which is drawn as separate trim.
		 * Defaults to the whole line.
		 */
		readonly text?: string | undefined;
		/** XML/inline-token coloring (tags, {{vars}}, `code` chips). Default true. */
		readonly highlight?: boolean | undefined;
		/**
		 * Decode XML entities for DISPLAY (prose rows whose model text the renderer
		 * escaped): the read view then shows `<state>` exactly like edit mode does,
		 * and inline `<tag>` tokens pick up the tag highlight.
		 */
		readonly decodeEntities?: boolean | undefined;
		readonly onClick: (point: { x: number; y: number; shift: boolean }) => M;
	},
) => {
	const raw = options.text ?? options.line.text;
	const shown = options.decodeEntities === true ? decodeXmlEntities(raw) : raw;
	return (
		h.div
			// The renderable text region a within-unit drag maps back to the
			// node's editable value: the surface's drag-release walks text nodes
			// inside this container only (see textOffsetOfSelectionPoint).
			.attr("data-prompt-row-content", "")
			.class(cn("whitespace-pre-wrap break-words", options.editable ? "cursor-text" : "cursor-pointer"))
			.style({ lineHeight: EDITOR_METRICS.lineHeight })
			.on("click", ({ x, y, shift }) => options.onClick({ x, y, shift }))
			// An empty row still needs a clickable, full-height text box.
			.children(
				shown.length === 0 ? " " : options.highlight === false ? shown : HighlightedXmlLine(h, shown),
			)
	);
};

/**
 * In-place text editor. Uses identical mono metrics and the same left
 * indentation as the rendered line so opening it does not shift layout. The
 * surface hears every keystroke and key through `on` and commits the text
 * itself.
 */
export const InlineEditor = <M>(
	h: Html.H<M>,
	options: {
		readonly line: XmlLine;
		readonly entry: PromptEditorTreeEntry;
		readonly caret: EditCaret | undefined;
		/** Combobox wiring while the surface has a menu open over this caret. */
		readonly aria?: EditorAriaAttributes | undefined;
		/** Ink for the edited text, when the row's resting text is syntax-colored. */
		readonly color?: string | undefined;
		readonly on: EditorHandlers<M>;
	},
) =>
	h.div.class("flex min-w-0").style({ textIndent: "0" }).children(
		GrowTextArea(h, {
			value: editorValueForLine(options.entry.node, options.line),
			caret: options.caret,
			aria: options.aria,
			color: options.color,
			on: options.on,
		}),
	);
