// Slice: compact block menu (rename/duplicate/add-child/delete) + its rows.
import { Command, UiSchema } from "@effect/ui";
import { Html, HtmlCommand } from "@effect/ui/html";
import cn from "classnames";
import { Schema } from "effect";

import type { PromptBlockNode as PromptBlockNodeType } from "../../../index";
import { Icon, type IconName } from "../../icons";
import { sanitizeSectionTag } from "../steps/node-mutations";

/** A block node of the document: its kind is checked, the rest is plain data. */
const PromptBlockNode = Schema.declare(
	(value: unknown): value is PromptBlockNodeType =>
		typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string",
	{ identifier: "PromptBlockNode" },
);

const InsertChildType = Schema.Literals(["paragraph", "section"]);
const ConvertType = Schema.Literals(["bulletList", "orderedList"]);

const BlockMenuProps = Schema.Struct({
	node: PromptBlockNode,
	canInsertChild: Schema.Boolean,
	/** Offer "Turn into bullets" and "Turn into numbered list" on a paragraph. */
	canConvert: Schema.Boolean,
});
type BlockMenuProps = typeof BlockMenuProps.Type;

/** The section tag as the user types it in the header. */
const BlockMenuModel = Schema.Struct({ tag: Schema.String });
type BlockMenuModel = typeof BlockMenuModel.Type;

const BlockMenuMessage = UiSchema.TaggedEnum({
	UpdatedTag: { tag: Schema.String },
	BlurredTagInput: {},
	PressedTagEnter: {},
	PressedTagEscape: {},
	ClickedTurnIntoBullets: {},
	ClickedTurnIntoNumbered: {},
	ClickedDuplicate: {},
	ClickedAddChild: {},
	ClickedAddSubsection: {},
	ClickedDelete: {},
});
type BlockMenuMessage = typeof BlockMenuMessage.Type;

export const BlockMenuEvents = UiSchema.TaggedEnum({
	RequestedClose: {},
	RequestedDuplicate: {},
	RequestedRemove: {},
	RequestedRetag: { tag: Schema.String },
	RequestedInsertChild: { type: InsertChildType },
	RequestedConvert: { type: ConvertType },
});
export type BlockMenuEvents = typeof BlockMenuEvents.Type;

const TagInputRef = Html.ref("BlockMenu.tagInput", "input");

const BlockMenuDef = Html.component({
	name: "BlockMenu",
	props: BlockMenuProps,
	model: BlockMenuModel,
	message: BlockMenuMessage,
	events: BlockMenuEvents,
	restore: false,
});

/** The trimmed draft when it names a new tag for a section, else undefined. A draft with no character a tag can hold is blank. */
const retagOf = (props: BlockMenuProps, model: BlockMenuModel): string | undefined => {
	const tag = model.tag.trim();
	return props.node.type === "section" && sanitizeSectionTag(tag) !== "" && model.tag !== props.node.tag ? tag : undefined;
};

const MENU_ITEM_CLASS =
	"flex w-full items-center gap-2 rounded-[var(--ds-radius-base)] px-1.5 py-1 text-left text-[length:var(--ds-font-size-ui-xs)]";

/**
 * One menu row. Shared with ItemMenu (the item-kind twin) so both menus keep
 * one row treatment. A disabled row stays visible — the option exists, the
 * current position just doesn't allow it — but takes no hover ink and no click.
 */
export const MenuItem = <M>(
	h: Html.H<M>,
	options: {
		readonly icon: IconName;
		readonly label: string;
		readonly destructive?: boolean | undefined;
		readonly disabled?: boolean | undefined;
		readonly onClick: M;
	},
) => {
	const disabled = options.disabled === true;
	return h.button
		.attr("type", "button")
		.disabled(disabled)
		.on("click", () => (disabled ? undefined : options.onClick))
		.class(
			cn(
				MENU_ITEM_CLASS,
				disabled
					? "cursor-default text-muted-foreground/40"
					: options.destructive === true
						? "text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
						: "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
			),
		)
		.children(Icon(h, options.icon, { size: 12 }), options.label);
};

const blockMenuView = BlockMenuDef.view((h, model) => {
	const { node, canInsertChild, canConvert } = h.props;
	return (
		h.div
			.class(
				"absolute left-0 top-full z-30 mt-1 w-48 rounded-[var(--ds-radius-base)] border border-border bg-card p-1 shadow-[shadow:var(--ds-shadow-glass)]",
			)
			// A click inside the menu is the menu's: it never reaches the row.
			.on("click", () => undefined)
			.children(
				// Type name as header — editable (rename tag) for sections.
				h.div.key("header").class("flex items-center gap-1.5 border-b border-border/70 px-1.5 pb-1.5 pt-1").children(
					Icon(h, "Tag", { size: 11, className: "shrink-0 text-muted-foreground" }),
					node.type === "section"
						? h.input
								.ref(TagInputRef)
								.value(model.tag)
								.attr("spellcheck", "false")
								.class(
									"w-full rounded-[var(--ds-radius-base)] border border-border bg-background px-1 py-0.5 text-[length:var(--ds-font-size-ui-2xs)] text-foreground outline-none focus:border-status-success",
								)
								.on("input", ({ value }) => BlockMenuMessage.UpdatedTag({ tag: value }))
								.on("blur", BlockMenuMessage.BlurredTagInput())
								.on("keydown", ({ key }) =>
									key === "Enter"
										? BlockMenuMessage.PressedTagEnter()
										: key === "Escape"
											? BlockMenuMessage.PressedTagEscape()
											: undefined,
								)
						: h.span
								.class(
									"text-[length:var(--ds-font-size-ui-2xs)] uppercase tracking-[var(--ds-letter-spacing-micro)] text-muted-foreground",
								)
								.children(node.type),
				),
				node.type === "paragraph" &&
					canConvert &&
					MenuItem(h, {
						icon: "List",
						label: "Turn into bullets",
						onClick: BlockMenuMessage.ClickedTurnIntoBullets(),
					}).key("bullets"),
				node.type === "paragraph" &&
					canConvert &&
					MenuItem(h, {
						icon: "ListOrdered",
						label: "Turn into numbered list",
						onClick: BlockMenuMessage.ClickedTurnIntoNumbered(),
					}).key("numbered"),
				MenuItem(h, { icon: "Copy", label: "Duplicate", onClick: BlockMenuMessage.ClickedDuplicate() }).key("duplicate"),
				canInsertChild &&
					MenuItem(h, { icon: "CornerDownRight", label: "Add child", onClick: BlockMenuMessage.ClickedAddChild() }).key(
						"add-child",
					),
				canInsertChild &&
					MenuItem(h, { icon: "Tag", label: "Add subsection", onClick: BlockMenuMessage.ClickedAddSubsection() }).key(
						"add-subsection",
					),
				MenuItem(h, { icon: "Trash2", label: "Delete", destructive: true, onClick: BlockMenuMessage.ClickedDelete() }).key(
					"delete",
				),
			)
	);
});

/**
 * Compact block menu opened from the [⋮⋮] handle: type name as header,
 * Duplicate, Delete, and — for container blocks — Add child. For sections the
 * type header doubles as a rename field (edits the tag), focused on open so it
 * reads as "rename here". Each action asks its parent for the change, then to
 * close the menu.
 */
export const BlockMenu = BlockMenuDef.make({
	init: ($) => {
		const node = $.props.node;
		const step = $.set({ tag: node.type === "section" ? node.tag : node.type });
		return node.type === "section" ? step.run(HtmlCommand.Focus.make({ ref: TagInputRef }).pipe(Command.asNoop)) : step;
	},
	update: {
		UpdatedTag: ($, { tag }) => $.evolve({ tag }),
		BlurredTagInput: ($) => {
			const tag = retagOf($.props, $.model);
			return tag === undefined ? $.model : $.emit(BlockMenuEvents.RequestedRetag({ tag }));
		},
		PressedTagEnter: ($) => {
			const tag = retagOf($.props, $.model);
			const close = BlockMenuEvents.RequestedClose();
			return tag === undefined
				? $.emit(close)
				: $.emit(BlockMenuEvents.RequestedRetag({ tag })).emit(close);
		},
		PressedTagEscape: ($) => $.emit(BlockMenuEvents.RequestedClose()),
		ClickedTurnIntoBullets: ($) => $.emit(BlockMenuEvents.RequestedConvert({ type: "bulletList" })),
		ClickedTurnIntoNumbered: ($) => $.emit(BlockMenuEvents.RequestedConvert({ type: "orderedList" })),
		ClickedDuplicate: ($) =>
			$.emit(BlockMenuEvents.RequestedDuplicate()).emit(BlockMenuEvents.RequestedClose()),
		ClickedAddChild: ($) =>
			$.emit(BlockMenuEvents.RequestedInsertChild({ type: "paragraph" })).emit(BlockMenuEvents.RequestedClose()),
		ClickedAddSubsection: ($) =>
			$.emit(BlockMenuEvents.RequestedInsertChild({ type: "section" })).emit(BlockMenuEvents.RequestedClose()),
		ClickedDelete: ($) => $.emit(BlockMenuEvents.RequestedRemove()).emit(BlockMenuEvents.RequestedClose()),
	},
	view: blockMenuView,
});
