// Slice: list-item row rendering. The marker is fixed trim; the content area
// hosts the same RowText (click → caret) and the same InlineEditor (and keymap)
// every other editable row uses, so list items and paragraphs behave
// identically under both the pointer and the keyboard.
import type { Html } from "@effect/ui/html";

import type { XmlLine } from "../../../document/render/line-model";
import { EDITOR_COLORS, EDITOR_METRICS } from "../../surface/editor-surface";
import type { EditCaret } from "../domain";
import type { PromptEditorTreeEntry } from "../model";
import { itemContentText, listMarker } from "../steps/node-mutations";
import { InlineEditor, RowText } from "./InlineEditor";
import type { XmlRowHandlers } from "./XmlRow";

/**
 * One list-item row. The marker ("1." / "-") is always rendered as a fixed,
 * non-editable prefix; the content area to its right either displays the item
 * text or hosts the inline editor. This guarantees the marker persists during
 * editing and the layout never shifts.
 *
 * There is no "add item" affordance: Enter at the end of an item is how a list
 * grows.
 */
export const ItemRow = <M>(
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
	const node = line.node;
	const itemIndex = line.itemIndex ?? 0;
	return h.div.class("flex min-w-0 items-start").style({ textIndent: "0" }).children(
		// The marker is trim, not content: clicking it is a click at the very
		// start of the item, so it opens the editor at offset 0 rather than
		// selecting a glyph that cannot be edited.
		h.span
			.class("shrink-0 cursor-text select-none pr-1 tabular-nums")
			.style({ lineHeight: EDITOR_METRICS.lineHeight, color: EDITOR_COLORS.syntaxListMarker })
			.on("click", ({ shift }) => (editing ? undefined : on.clickedEdge(row, "start", shift)))
			.children(listMarker(node, itemIndex, line.listDepth)),
		h.div.class("relative min-w-0 flex-1").children(
			editing
				? InlineEditor(h, { line, entry: options.entry, caret: options.editCaret, on: on.editor }).key(options.editKey)
				: // Item text renders without the row's indent or its marker, so a
					// click offset maps straight onto the editable value. Item content
					// is built from the model's inline content (never escaped), so no
					// entity decode, but it does get the inline treatments.
					RowText(h, {
						line,
						editable: true,
						text: itemContentText(node, itemIndex),
						onClick: (point) => on.clickedText(row, point),
					}),
		),
	);
};
