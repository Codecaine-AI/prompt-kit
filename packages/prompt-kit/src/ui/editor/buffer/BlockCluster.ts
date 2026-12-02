// Slice: the single left-edge [⋮⋮] affordance pinned to a block.
import type { Html } from "@effect/ui/html";

import type { PromptBlockNode } from "../../../index";
import { EDITOR_COLORS, EDITOR_METRICS } from "../../surface/editor-surface";
import { Icon } from "../../icons";
import { BlockMenu } from "./BlockMenu";
import { dragHandleRailWidth } from "./drag-handle";
import type { XmlRowHandlers } from "./XmlRow";

/**
 * The BLOCK-kind drag handle, mounted on the block's first row only while the
 * block is the resolved handle unit (see resolveDragHandleUnit — at most one
 * handle exists at a time). It holds ONE control — [⋮⋮], the drag handle whose
 * motionless click opens a compact block menu. Creating blocks is a typing
 * gesture (Enter, or the slash menu), so there is no insert button competing
 * for the same few pixels.
 */
export const BlockCluster = <M>(
	h: Html.H<M>,
	options: {
		readonly node: PromptBlockNode;
		/** Leading indent (spaces) of the block's first row — drives the handle x. */
		readonly indentCh: number;
		readonly menuOpen: boolean;
		readonly canInsertChild: boolean;
		/** 0-based row index, passed back to every handler. */
		readonly row: number;
		readonly on: XmlRowHandlers<M>;
	},
) => {
	const { node, row, on } = options;
	const menu = on.blockMenu;
	return (
		h.div
			// Editor-affordance stamp: annotate mode hides everything carrying
			// `data-prompt-affordance` via the lab's injected stylesheet, so the
			// grip/menu can never be grabbed while targeting.
			.attr("data-prompt-affordance", "block-cluster")
			.attr("data-prompt-handle-indent", String(options.indentCh))
			.class("absolute top-0 z-[var(--ds-z-raised)] flex items-center justify-end")
			.style({
				// The handle floats in the whitespace immediately LEFT of the
				// block's content: the rail runs from the row's left edge to just
				// short of the block's first character, and the grip right-aligns
				// inside it. Absolutely positioned: it never displaces text.
				left: "0",
				width: dragHandleRailWidth(options.indentCh),
				height: EDITOR_METRICS.lineHeight,
			})
			// A click on the cluster is the cluster's: it never reaches the row.
			.on("click", () => undefined)
			.children(
				h.button
					.key("grip")
					.attr("type", "button")
					.attr("title", "Drag, or click for block menu")
					.attr("aria-label", "Block handle and menu")
					// Docs-viewer drag-handle feel: a padded rounded hit box larger
					// than the glyph, with a hover wash and grab/grabbing cursors.
					.class(
						"prompt-editor-grip pointer-events-auto flex w-7 cursor-grab touch-none items-center justify-center rounded-[var(--ds-radius-base)] hover:bg-foreground/10 active:cursor-grabbing",
					)
					.style({ height: EDITOR_METRICS.lineHeight, color: EDITOR_COLORS.grip })
					// Pointer-down begins a drag; a click that never moves opens the
					// block menu. The press's default is cancelled, as React's drag
					// start did: with a native selection live, the browser would
					// start its own drag of the selected text and cancel the pointer.
					.on("pointerdown", ({ x, y, button }) => on.pressedBlockHandle(row, { x, y, button }), { preventDefault: true })
					.on("click", () => on.toggledBlockMenu(row))
					.children(
						Icon(h, "GripVertical", { size: 20 }).style({
							width: EDITOR_METRICS.gripSize,
							height: EDITOR_METRICS.gripSize,
						}),
					),
				options.menuOpen &&
					BlockMenu(h, {
						key: node.id ?? node.type,
						props: { node, canInsertChild: options.canInsertChild, canConvert: true },
						onEmit: {
							RequestedClose: () => menu.closed(row),
							RequestedDuplicate: () => menu.duplicated(row),
							RequestedRemove: () => menu.removed(row),
							RequestedRetag: ({ tag }) => menu.retagged(row, tag),
							RequestedInsertChild: ({ type }) => menu.insertedChild(row, type),
							RequestedConvert: ({ type }) => menu.converted(row, type),
						},
					}),
			)
	);
};
