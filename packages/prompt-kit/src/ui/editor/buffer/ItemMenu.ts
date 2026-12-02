// Slice: compact list-item menu (Duplicate / Indent / Outdent / Delete) opened
// from the item grip's motionless click — the item-kind twin of BlockMenu.
import type { Html } from "@effect/ui/html";

import { MenuItem } from "./BlockMenu";

/**
 * Compact item menu opened from the item grip: "list item" as header, then
 * Duplicate, Indent, Outdent, Delete. Indent and Outdent stay visible but
 * disabled where their steps would decline — Indent on a list's first item
 * (nestListItemStep needs a previous sibling), Outdent on an item whose list
 * is not nested inside another item (unnestListItemStep needs an outer list).
 *
 * A click sends one message, so each action's message also closes the menu
 * in the surface's update. Outside clicks close it through the surface's own
 * click handling, and Escape through the surface's document key listener:
 * `onClose` is the surface's close message, which no row of the menu sends.
 */
export const ItemMenu = <M>(
	h: Html.H<M>,
	options: {
		readonly canIndent: boolean;
		readonly canOutdent: boolean;
		readonly onClose: M;
		readonly onDuplicate: M;
		readonly onIndent: M;
		readonly onOutdent: M;
		readonly onRemove: M;
	},
) =>
	h.div
		.class(
			"absolute left-0 top-full z-30 mt-1 w-48 rounded-[var(--ds-radius-base)] border border-border bg-card p-1 shadow-[shadow:var(--ds-shadow-glass)]",
		)
		// A click inside the menu is the menu's: it never reaches the row.
		.on("click", () => undefined)
		.children(
			// Unit name as header, matching BlockMenu's type-name header.
			h.div.key("header").class("flex items-center gap-1.5 border-b border-border/70 px-1.5 pb-1.5 pt-1").children(
				h.span
					.class(
						"text-[length:var(--ds-font-size-ui-2xs)] uppercase tracking-[var(--ds-letter-spacing-micro)] text-muted-foreground",
					)
					.children("list item"),
			),
			MenuItem(h, { icon: "Copy", label: "Duplicate", onClick: options.onDuplicate }).key("duplicate"),
			MenuItem(h, {
				icon: "IndentIncrease",
				label: "Indent",
				disabled: !options.canIndent,
				onClick: options.onIndent,
			}).key("indent"),
			MenuItem(h, {
				icon: "IndentDecrease",
				label: "Outdent",
				disabled: !options.canOutdent,
				onClick: options.onOutdent,
			}).key("outdent"),
			MenuItem(h, { icon: "Trash2", label: "Delete", destructive: true, onClick: options.onRemove }).key("delete"),
		);
