// Slice: a section's open-tag row. The angle brackets are trim; the name
// between them is the editable value.
import type { Html } from "@effect/ui/html";

import type { XmlLine } from "../../../document/render/line-model";
import { EDITOR_COLORS, EDITOR_METRICS } from "../../surface/editor-surface";
import type { EditCaret } from "../domain";
import type { PromptEditorTreeEntry } from "../model";
import { sectionTagText } from "../steps/node-mutations";
import { InlineEditor, RowText } from "./InlineEditor";
import type { XmlRowHandlers } from "./XmlRow";

const TAG_WEIGHT = "var(--prompt-editor-tag-weight, 500)";

/**
 * Width of an `n`-character name in the surface's runtime metrics. `1ch` is one
 * monospace advance; the letter-spacing term keeps the bracket aligned when the
 * host tracks the type out.
 */
const tagWidth = (length: number): string => {
	const count = Math.max(1, length);
	return `calc(${count}ch + ${count} * ${EDITOR_METRICS.letterSpacing} + 2px)`;
};

/**
 * One angle bracket. Clicking it is a click at the very start / end of the
 * name, so it opens the editor there instead of selecting a glyph that cannot
 * be edited. While the row edits, the click is swallowed.
 */
const Bracket = <M>(h: Html.H<M>, text: string, onClick: ((shift: boolean) => M) | undefined) =>
	h.span
		.class("shrink-0 cursor-text select-none")
		.style({ lineHeight: EDITOR_METRICS.lineHeight, color: EDITOR_COLORS.syntaxPunctuation })
		.on("click", ({ shift }) => onClick?.(shift))
		.children(text);

/**
 * One section open tag, `<name>`. Built exactly like a list-item row: the
 * brackets are fixed, non-editable trim and only the name between them toggles
 * between display and inline editing, so the brackets never vanish mid-edit and
 * the row never shifts.
 *
 * The editor is sized to the name in `ch` so the closing bracket sits directly
 * after the last character and slides right as the name grows.
 */
export const SectionTagRow = <M>(
	h: Html.H<M>,
	options: {
		readonly line: XmlLine;
		readonly entry: PromptEditorTreeEntry;
		readonly editing: boolean;
		readonly editCaret: EditCaret | undefined;
		/** Keys the editor element: a new value remounts it and re-seats the caret. */
		readonly editKey: string;
		/** 0-based row index, passed back to every handler. */
		readonly row: number;
		readonly on: XmlRowHandlers<M>;
	},
) => {
	const { line, editing, row, on } = options;
	const tag = sectionTagText(line.node);
	const edge = (side: "start" | "end") => (editing ? undefined : (shift: boolean) => on.clickedEdge(row, side, shift));
	return (
		h.div
			.class("flex min-w-0 items-start")
			.style({ textIndent: "0" })
			// The row is wider than `<name>`: everything past the closing bracket
			// is "after the end of the line", so clicking it puts the caret at the
			// end of the name rather than falling through and clearing selection.
			.on("click", ({ shift }) => edge("end")?.(shift))
			.children(
				Bracket(h, "<", edge("start")),
				editing
					? // An explicit content width keeps the closing bracket glued to the
						// name. The two extra pixels absorb sub-pixel rounding so the
						// textarea never wraps its own text and grows the row. Same weight
						// as the resting name, so the glyphs keep their weight.
						h.div.class("min-w-0").style({ width: tagWidth(tag.length), fontWeight: TAG_WEIGHT }).children(
							InlineEditor(h, {
								line,
								entry: options.entry,
								caret: options.editCaret,
								color: EDITOR_COLORS.syntaxTag,
								on: on.editor,
							}).key(options.editKey),
						)
					: h.div.style({ color: EDITOR_COLORS.syntaxTag, fontWeight: TAG_WEIGHT }).children(
							RowText(h, {
								line,
								editable: true,
								text: tag,
								highlight: false,
								onClick: (point) => on.clickedText(row, point),
							}),
						),
				Bracket(h, ">", edge("end")),
			)
	);
};
