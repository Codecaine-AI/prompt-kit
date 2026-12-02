// Slice: one buffer row — gutter, hover/selection washes, affordance mounts,
// and the body column that dispatches to gap / item / inline-editor / text.
import type { Html } from "@effect/ui/html";
import cn from "classnames";

import type { PromptBlockNode } from "../../../index";
import { lineRendersDecodedEntities, type XmlLine } from "../../../document/render/line-model";
import {
	EDITOR_COLORS,
	EDITOR_METRICS,
	PROMPT_CODE_FONT_FAMILY,
	promptEditorIndentForSpaces,
} from "../../surface/editor-surface";
import { Icon } from "../../icons";
import type { EditCaret } from "../domain";
import type { PromptBlockNodeType, PromptEditorTreeEntry } from "../model";
import { BlockCluster } from "./BlockCluster";
import { dragHandleRailWidth } from "./drag-handle";
import type { EditorAriaAttributes, EditorHandlers } from "./GrowTextArea";
import { InlineEditor, RowText } from "./InlineEditor";
import { InsertionSlot } from "./InsertionSlot";
import { ItemMenu } from "./ItemMenu";
import { ItemRow } from "./ItemRow";
import { SectionTagRow } from "./SectionTagRow";

/** What one row draws: the line, its place in the selection, and the edit and menu state the surface holds. */
export interface XmlRowState {
	readonly line: XmlLine;
	/** 0-based row index: `data-row-index`. */
	readonly row: number;
	readonly gutterWidth: string;
	readonly entry: PromptEditorTreeEntry | undefined;
	/**
	 * The row sits inside the selected node's full start..end interval. Drives
	 * the left accent RAIL (and the machine-readable selection stamp) — never
	 * the background fill, which is `selectionFill`'s unit-scoped job.
	 */
	readonly selected: boolean;
	/** The selected node OWNS this row: drives the selection wash and the gutter tint. */
	readonly selectionFill: boolean;
	/**
	 * The row sits inside the active STRUCTURAL selection: the zone paints as
	 * ONE ring overlay drawn by the surface, so this row suppresses its own
	 * washes and shows the grab cursor.
	 */
	readonly inStructuralSelection: boolean;
	readonly inHighlight: boolean;
	readonly isSelectionStart: boolean;
	readonly isSelectionEnd: boolean;
	readonly isLandmark: boolean;
	readonly dragging: boolean;
	readonly flashing: boolean;
	readonly editing: boolean;
	/** Caret to place on the editor's mount when this row owns the edit. */
	readonly editCaret: EditCaret | undefined;
	/** Keys the editor element: a new value remounts the textarea and re-seats the caret. */
	readonly editKey: string;
	/** Combobox wiring while the surface has the slash menu open on this row. */
	readonly editorAria: EditorAriaAttributes | undefined;
	readonly menuOpen: boolean;
	/**
	 * The ONE drag handle, when THIS row anchors the currently resolved unit.
	 * Block-kind mounts the grip+menu cluster; item-kind mounts the item grip.
	 * `indentCh` is the anchor row's leading indent, driving the handle's x.
	 */
	readonly handle: { readonly kind: "block" | "item"; readonly indentCh: number } | undefined;
	/** Whether this row's block can take children (drives the menu's Add child). */
	readonly canInsertChild: boolean;
	/** The item menu is open on THIS row's item. */
	readonly itemMenuOpen: boolean;
	/** Indent is possible (the item has a previous sibling to nest under). */
	readonly canItemIndent: boolean;
	/** Outdent is possible (the item's list is nested inside an item). */
	readonly canItemOutdent: boolean;
}

/** ONE object serves every row: each function takes the row index first. */
export interface XmlRowHandlers<M> {
	/** `pointerenter` on the row (node rows and gap rows). */
	readonly enteredRow: (row: number) => M;
	/** `pointerleave` on the row: the pointer moved off it. A row a render removes reports none. */
	readonly leftRow: M;
	/** A gap row's own click, and its InsertionSlot. */
	readonly clickedGap: (row: number) => M;
	/**
	 * A click on an item row that no child handles (its gutter, bare areas):
	 * React's capture-phase handler covered the whole item row for shift-click.
	 */
	readonly clickedItemRow: (row: number, shift: boolean) => M;
	/** A bare hit on the body column's padding (not a gap, not editing). */
	readonly clickedBody: (row: number, shift: boolean) => M;
	/** RowText: plain rows, item content, section tag name. */
	readonly clickedText: (row: number, point: { x: number; y: number; shift: boolean }) => M;
	/** The item marker and `<` (start); `>` and the tag row's own padding (end). */
	readonly clickedEdge: (row: number, edge: "start" | "end", shift: boolean) => M;
	readonly editor: EditorHandlers<M>;
	readonly pressedBlockHandle: (row: number, point: { x: number; y: number; button: number }) => M | undefined;
	readonly toggledBlockMenu: (row: number) => M;
	readonly blockMenu: {
		readonly closed: (row: number) => M;
		readonly duplicated: (row: number) => M;
		readonly removed: (row: number) => M;
		readonly retagged: (row: number, tag: string) => M;
		readonly insertedChild: (row: number, type: PromptBlockNodeType) => M;
		readonly converted: (row: number, type: "bulletList" | "orderedList") => M;
	};
	readonly pressedItemHandle: (row: number, point: { x: number; y: number; button: number }) => M | undefined;
	readonly toggledItemMenu: (row: number) => M;
	readonly itemMenu: {
		readonly closed: (row: number) => M;
		readonly duplicated: (row: number) => M;
		readonly indented: (row: number) => M;
		readonly outdented: (row: number) => M;
		readonly removed: (row: number) => M;
	};
}

// Hanging indent: continuation lines of a wrapped row align under the line's
// content start. paddingLeft holds the leading whitespace; text-indent pulls
// the first line back to flush.
const leadingIndent = (text: string): number => text.match(/^ */)?.[0].length ?? 0;

/**
 * Role-scoped syntax-variable overrides for one row. Returned as CSS custom
 * properties so every colored descendant — the shared highlighter's spans AND
 * SectionTagRow's trim/editor, which all read `var(--prompt-editor-syntax-*)`
 * — resolves the row's ink without any text or markup change.
 */
const roleInkOverrides = (line: XmlLine): Html.Style => {
	if (line.role !== "open" && line.role !== "close") return {};
	const ink =
		line.depth === 0
			? EDITOR_COLORS.syntaxTagLandmark
			: line.depth === 1
				? EDITOR_COLORS.syntaxTagSublandmark
				: undefined;
	return {
		"--prompt-editor-syntax-tag": ink,
		"--prompt-editor-syntax-punctuation": "var(--prompt-editor-syntax-tag)",
		"--prompt-editor-tag-weight":
			line.role === "open"
				? "var(--prompt-editor-open-tag-weight, 700)"
				: "var(--prompt-editor-close-tag-weight, 600)",
	};
};

/** Container kinds whose open tag starts a new section of the document. */
const isSectionLikeNode = (node: PromptBlockNode): boolean =>
	node.type === "section" || node.type === "example" || node.type === "contextUsage";

/**
 * Height of a gap row. Big seams mark where a SECTION starts, nothing else: a
 * gap row's node is the block that follows it, so only gaps preceding a
 * section-like container take the tiered heights — the full chapter break
 * before a top-level section, roughly half of it before a depth-1 one.
 */
const gapHeightForLine = (line: XmlLine): string => {
	if (!isSectionLikeNode(line.node)) return EDITOR_METRICS.gapHeightBase;
	if (line.depth <= 0) return EDITOR_METRICS.gapHeightTop;
	if (line.depth === 1) return EDITOR_METRICS.gapHeightSub;
	return EDITOR_METRICS.gapHeightBase;
};

/**
 * The ITEM-kind handle: the drag grip whose motionless click opens the compact
 * item menu, right-aligned in the same left rail the block grip uses. The
 * `data-prompt-affordance` stamp lets annotate mode hide it.
 */
const ItemHandle = <M>(h: Html.H<M>, state: XmlRowState, indentCh: number, on: XmlRowHandlers<M>) => {
	const { row } = state;
	return h.div
		.key("item-handle")
		.attr("data-prompt-affordance", "item-handle")
		.attr("data-prompt-handle-indent", String(indentCh))
		.class("absolute top-0 z-[var(--ds-z-raised)] flex items-center justify-end")
		.style({ left: "0", width: dragHandleRailWidth(indentCh), height: EDITOR_METRICS.lineHeight })
		// A click on the handle is the handle's: it never reaches the row.
		.on("click", () => undefined)
		.children(
			h.button
				.key("grip")
				.attr("type", "button")
				.attr("title", "Drag, or click for item menu")
				.attr("aria-label", "Item handle and menu")
				.class(
					"prompt-editor-item-grip pointer-events-auto flex w-7 cursor-grab touch-none select-none items-center justify-center rounded-[var(--ds-radius-base)] hover:bg-foreground/10 active:cursor-grabbing",
				)
				.style({ height: EDITOR_METRICS.lineHeight, color: EDITOR_COLORS.grip })
				// Pointer-down ARMS an item drag, never an edit session. The drag
				// lifts only past the travel threshold, so a motionless
				// press-release stays a click.
				// The press's default is cancelled, as React's drag start did: with a
				// native selection live (a shift-click leaves one), the browser would
				// start its own drag of the selected text and cancel the pointer.
				.on("pointerdown", ({ x, y, button }) => on.pressedItemHandle(row, { x, y, button }), { preventDefault: true })
				.on("click", () => on.toggledItemMenu(row))
				.children(
					Icon(h, "GripVertical", { size: 14 }).style({
						width: EDITOR_METRICS.itemGripSize,
						height: EDITOR_METRICS.itemGripSize,
					}),
				),
			state.itemMenuOpen &&
				ItemMenu(h, {
					canIndent: state.canItemIndent,
					canOutdent: state.canItemOutdent,
					onClose: on.itemMenu.closed(row),
					onDuplicate: on.itemMenu.duplicated(row),
					onIndent: on.itemMenu.indented(row),
					onOutdent: on.itemMenu.outdented(row),
					onRemove: on.itemMenu.removed(row),
				}).key("item-menu"),
		);
};

/** The body column's content: the gap slot, the tag row, the item row, the editor or the text. */
const RowBody = <M>(h: Html.H<M>, state: XmlRowState, on: XmlRowHandlers<M>) => {
	const { line, entry, row, editing } = state;
	const isSectionTag = line.role === "open" && line.node.type === "section" && line.editable;
	if (line.role === "gap") {
		return InsertionSlot(h, { label: "Insert text here", height: gapHeightForLine(line), onInsert: on.clickedGap(row) });
	}
	if (isSectionTag && entry !== undefined) {
		return SectionTagRow(h, { line, entry, editing, editCaret: state.editCaret, editKey: state.editKey, row, on });
	}
	if (line.role === "item" && entry !== undefined) {
		// List items always render their "1." / "-" marker as a fixed,
		// non-editable prefix; only the content area toggles between display
		// and inline editing.
		return ItemRow(h, { line, entry, editing, editCaret: state.editCaret, editKey: state.editKey, row, on });
	}
	if (editing && entry !== undefined) {
		return InlineEditor(h, { line, entry, caret: state.editCaret, aria: state.editorAria, on: on.editor }).key(
			state.editKey,
		);
	}
	return RowText(h, {
		line,
		editable: line.editable,
		// Prose the renderer escaped (paragraph / field content) displays
		// DECODED, matching what edit mode shows; verbatim rows (code / raw /
		// tags) keep the model text byte-for-byte.
		decodeEntities: lineRendersDecodedEntities(line),
		onClick: (point) => on.clickedText(row, point),
	});
};

/**
 * One buffer row. The caller keys it. Clicks report the row and the point;
 * the surface decides what each one means (caret, selection, shift-click
 * range on an item row) and skips them while annotate mode owns the pointer
 * or a native text selection is live.
 */
export const XmlRow = <M>(h: Html.H<M>, state: XmlRowState, on: XmlRowHandlers<M>) => {
	const { line, row, handle } = state;
	const isGap = line.role === "gap";
	const isItem = line.role === "item";
	const isSectionTag = line.role === "open" && line.node.type === "section" && line.editable;
	const indentWidth = promptEditorIndentForSpaces(leadingIndent(line.text));
	// Landmark rows set their type a hair larger. The line-height variable is
	// pixel-valued, so row minHeight and every line box stay on the grid.
	const isTopLandmarkOpen = line.role === "open" && line.depth === 0;
	const isCode = line.node.type === "codeBlock" || line.node.type === "raw";
	const quiet = !state.inStructuralSelection;

	const rowDiv = h.div
		.attr("data-row-index", String(row))
		// Node/role stamps let overlay layers (annotation targeting) resolve a
		// row's owning node straight from the DOM. Gap rows carry no node id.
		// Item rows stamp the ITEM's own id; the parent stamp names the
		// enclosing block.
		.attr("data-prompt-node-id", isGap ? undefined : (line.itemId ?? line.nodeId))
		.attr("data-prompt-parent-node-id", isGap ? undefined : line.parentNodeId)
		.attr("data-prompt-row-role", line.role)
		// Machine-readable selection stamp: the painted washes are style-only.
		.attr("data-prompt-row-selected", state.selected ? "" : undefined)
		.class(
			cn(
				"group relative flex items-stretch transition-opacity",
				// The zone invites dragging: grab at rest, grabbing while its run
				// is lifted. The arbitrary variant outranks the content's own
				// cursor-text, so the affordance covers the text too.
				state.inStructuralSelection &&
					(state.dragging
						? "cursor-grabbing [&_.cursor-text]:cursor-grabbing"
						: "cursor-grab [&_.cursor-text]:cursor-grab"),
			),
		)
		.style({
			// Strict grid: every row is EXACTLY one line-height, except where
			// content wraps, gap rows (graded by the tier of the block they
			// precede) and top-level landmark rows (band padding).
			minHeight: isGap ? gapHeightForLine(line) : EDITOR_METRICS.lineHeight,
			paddingBlock: isTopLandmarkOpen ? EDITOR_METRICS.landmarkPad : undefined,
			...roleInkOverrides(line),
			"--prompt-editor-font-family": isCode ? PROMPT_CODE_FONT_FAMILY : undefined,
			fontFamily: isCode ? PROMPT_CODE_FONT_FAMILY : undefined,
			opacity: state.dragging ? "var(--prompt-editor-drag-opacity, 0.3)" : undefined,
		})
		.on("pointerenter", () => on.enteredRow(row))
		.on("pointerleave", on.leftRow);
	// A gap row is one click target: its gutter, its padding and its slot all
	// insert. An item row reports a click no child handles (its gutter), so the
	// surface can route a shift-click to the item range. Any other row has no
	// click of its own: a click on its gutter falls through to the surface.
	const body = h.div
		.key("body")
		// The row's text region: range-to-offset mapping walks text nodes inside
		// this only.
		.attr("data-prompt-row-text", "")
		.class("relative z-0 min-w-0 flex-1 pr-4 pl-3")
		.style(
			isGap
				? {}
				: {
						fontWeight: isSectionTag ? "var(--ds-font-weight-semibold)" : undefined,
						paddingLeft: `calc(var(--ds-space-3) + ${indentWidth})`,
						textIndent: `calc(0px - ${indentWidth})`,
						// Landmark scale on the body only.
						fontSize: isTopLandmarkOpen
							? `calc(${EDITOR_METRICS.fontSize} * ${EDITOR_METRICS.landmarkFontScale})`
							: undefined,
					},
		);
	const clickableRow = isGap
		? rowDiv.on("click", on.clickedGap(row))
		: isItem
			? rowDiv.on("click", ({ shift }) => on.clickedItemRow(row, shift))
			: rowDiv;
	return clickableRow.children(
		// Landmark tint: a very faint full-width wash marking a top-level
		// section's opening line so section starts scan as landmarks.
		state.isLandmark &&
			h.div
				.key("landmark")
				.class("pointer-events-none absolute inset-0 z-0")
				.style({ background: EDITOR_COLORS.landmark, opacity: "var(--prompt-editor-show-landmarks, 1)" }),
		// Unit wash: hover stays quiet, selection takes the stronger accent
		// wash. Both are UNIT-scoped. Inside the structural selection both
		// are suppressed (the ring is the paint), while the drop flash
		// still reads.
		(state.flashing || ((state.inHighlight || state.selectionFill) && quiet)) &&
			h.div
				.key("wash")
				.class("pointer-events-none absolute inset-0 z-0 transition-colors")
				.style({
					background:
						state.flashing || state.selectionFill ? EDITOR_COLORS.selectionBg : EDITOR_COLORS.hoverBg,
				}),
		// THE selection rail: an accent bar at the row's left edge, spanning
		// every row of the selected node's interval.
		state.selected &&
			quiet &&
			h.div
				.key("rail")
				.attr("data-prompt-selection-rail", "")
				.class("pointer-events-none absolute bottom-0 left-0 top-0 z-10 w-0.5")
				.style({
					background: EDITOR_COLORS.selectionAccent,
					opacity: "1",
					borderTopLeftRadius: state.isSelectionStart ? "1px" : "0",
					borderBottomLeftRadius: state.isSelectionEnd ? "1px" : "0",
				}),
		// Gutter: just the strip the block affordances need. The gutter tint
		// is a FILL, so it follows the unit scope.
		h.div
			.key("gutter")
			.class("sticky left-0 z-10 flex shrink-0 select-none items-start justify-end pr-3 text-right")
			.style({
				minWidth: state.gutterWidth,
				background: state.selectionFill && quiet ? EDITOR_COLORS.activeLineBg : "transparent",
			}),
		// THE drag handle: at most one in the whole surface, on the resolved
		// unit's first row.
		!isGap &&
			handle?.kind === "block" &&
			state.entry !== undefined &&
			BlockCluster(h, {
				node: line.node,
				indentCh: handle.indentCh,
				menuOpen: state.menuOpen,
				canInsertChild: state.canInsertChild,
				row,
				on,
			}).key("block-cluster"),
		!isGap && handle?.kind === "item" && isItem && ItemHandle(h, state, handle.indentCh, on),
		// Body column. Hanging indent via padding-left + negative text-indent.
		// The column's own padding is "past the end of the line": a bare hit
		// puts the caret in this row (or selects it) rather than fall
		// through to the surface. Text, editor and buttons handle their own
		// clicks; a gap or an editing row lets the click through.
		(isGap || state.editing ? body : body.on("click", ({ shift }) => on.clickedBody(row, shift))).children(
			RowBody(h, state, on),
		),
	);
};
