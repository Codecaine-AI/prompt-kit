// Slice: the caret-anchored slash menu. Renders and reports — the editor owns
// the query and the selection.

/**
 * Integration contract
 * ====================
 *
 * The menu is controlled. It never listens for keys, never holds the query,
 * and never takes focus: the caret must keep blinking in the textarea the
 * whole time it is open. The editor drives it.
 *
 * Trigger
 *   Open when `/` is typed at the START of an empty editable line. Nothing else
 *   opens it — a slash mid-sentence is just a slash.
 *
 * While open
 *   - Typing extends the query (the text after `/`); pass it in as `query`.
 *   - Up/Down move `selectedIndex` (wrap or clamp — the editor decides).
 *   - Enter or Tab choose: the editor removes the literal `/query` text, and
 *     inserts the command's type. A click on a row emits `Picked`.
 *   - Escape dismisses and leaves the literal text alone.
 *   - A keystroke that empties the match list dismisses too, again leaving the
 *     literal text: `matchSlashCommands(query).length === 0` is the signal, and
 *     this component draws nothing in that case so it cannot be left orphaned.
 *   - Backspacing over the `/` dismisses.
 *
 * Anchor
 *   `column` is the caret column (the text length) on the editing line. The
 *   menu finds the line's textarea in its `.prompt-editor-surface` itself
 *   (`PlaceSlashMenu`), positions itself `fixed` under the caret, flips above
 *   it when there is no room below, and clamps horizontally so it never runs
 *   off screen. It emits `RequestedDismiss` on a window resize and on a
 *   pointer press outside itself.
 *
 * Selection index
 *   Out-of-range values are clamped for rendering, so exactly one row is always
 *   marked selected while the list is non-empty. The editor should still keep
 *   its own index inside `matchSlashCommands(query).length` — the same call this
 *   component makes.
 *
 * Screen readers
 *   The textarea should carry `role="combobox"`, `aria-expanded`,
 *   `aria-controls={SLASH_MENU_LISTBOX_ID}` and
 *   `aria-activedescendant={slashMenuOptionId(selectedCommand.id)}`.
 */
import { Mount, UiSchema, View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import cn from "classnames";
import { Effect, Queue, Schema, Stream } from "effect";

import { InsertOptionIcon } from "../shared";
import { caretAnchor } from "./caret-rect";
import { matchSlashCommands, type SlashCommand, type SlashCommandId } from "./slash-commands";

/** For the textarea's `aria-controls`. */
export const SLASH_MENU_LISTBOX_ID = "prompt-slash-menu";

/** For the textarea's `aria-activedescendant`. */
export function slashMenuOptionId(id: SlashCommandId): string {
	return `${SLASH_MENU_LISTBOX_ID}-${id}`;
}

/** Distance between the caret line and the menu edge. */
const CARET_GAP = 4;
/** Smallest allowed gap between the menu and a viewport edge. */
const VIEWPORT_MARGIN = 8;
const MENU_WIDTH = 236;

const SLASH_COMMAND_IDS = ["text", "section", "bullets", "steps", "code"] as const satisfies ReadonlyArray<SlashCommandId>;
const SlashCommandIdSchema = Schema.Literals(SLASH_COMMAND_IDS);

/** Where the menu sits, in viewport coordinates, and how tall it may grow. */
export const SlashMenuPlacement = Schema.Struct({ top: Schema.Number, left: Schema.Number, maxHeight: Schema.Number });
export type SlashMenuPlacement = typeof SlashMenuPlacement.Type;

const SlashMenuProps = Schema.Struct({
	/** Text typed after the `/`. Empty string shows the whole vocabulary. */
	query: Schema.String,
	/** Index into `matchSlashCommands(query)`. Clamped for rendering. */
	selectedIndex: Schema.Number,
	/** The caret column on the editing line: the menu anchors to it. */
	column: Schema.Number,
});

export const SlashMenuMessage = UiSchema.TaggedEnum({
	ClickedOption: { commandId: SlashCommandIdSchema },
	HoveredOption: { index: Schema.Number },
	/** A press on the menu: its default is cancelled, so the textarea keeps the focus. */
	PressedMenu: {},
	Placed: { placement: SlashMenuPlacement },
	PressedOutside: {},
	ResizedWindow: {},
});
export type SlashMenuMessage = typeof SlashMenuMessage.Type;

export const SlashMenuEvents = UiSchema.TaggedEnum({
	/** A click on a row. The editor performs the insertion. */
	Picked: { commandId: SlashCommandIdSchema },
	/** The pointer moved onto a row: move the editor's selection here. */
	RequestedSelectIndex: { index: Schema.Number },
	/** A pointer press outside the menu, or a window resize (the caret moved). */
	RequestedDismiss: {},
});

/**
 * Places the menu under the caret column of the surface's textarea, and
 * reports the presses outside the menu and the window resizes. It measures
 * at mount and on each change of `column` or `count`, after waiting a frame
 * at a time for the textarea to mount.
 */
export const PlaceSlashMenu = Mount.makeStream(
	"PlaceSlashMenu",
	{ args: { column: Schema.Number, count: Schema.Number } },
	(node: HTMLElement, _args, changes) =>
		Stream.callback<SlashMenuMessage>(
			Effect.fnUntraced(function* (queue) {
				const doc = node.ownerDocument;
				const win = doc.defaultView;
				// The caret rect belongs to the editor and cannot be recomputed
				// here, so a resize retires the menu rather than leaving it pinned
				// to a stale spot. An outside press is a deliberate move away
				// from the slash.
				yield* Effect.acquireRelease(
					Effect.sync(() => {
						const pressed = (event: MouseEvent) => {
							if (event.target instanceof Node && node.contains(event.target)) return;
							Queue.offerUnsafe(queue, SlashMenuMessage.PressedOutside());
						};
						const resized = () => {
							Queue.offerUnsafe(queue, SlashMenuMessage.ResizedWindow());
						};
						doc.addEventListener("mousedown", pressed, true);
						win?.addEventListener("resize", resized);
						return () => {
							doc.removeEventListener("mousedown", pressed, true);
							win?.removeEventListener("resize", resized);
						};
					}),
					(stop) => Effect.sync(stop),
				);
				let frame: number | undefined;
				const cancelFrame = () => {
					if (frame !== undefined) win?.cancelAnimationFrame(frame);
					frame = undefined;
				};
				yield* Effect.addFinalizer(() => Effect.sync(cancelFrame));
				const place = (column: number): void => {
					cancelFrame();
					const textarea = node.closest(".prompt-editor-surface")?.querySelector("textarea");
					if (textarea === null || textarea === undefined) {
						// The editor's textarea mounts with the same render: wait for it.
						frame = win?.requestAnimationFrame(() => {
							frame = undefined;
							place(column);
						});
						return;
					}
					const anchor = caretAnchor(textarea, column);
					Queue.offerUnsafe(
						queue,
						SlashMenuMessage.Placed({
							placement: resolvePlacement({
								anchorTop: anchor.top,
								anchorBottom: anchor.bottom ?? anchor.top + (anchor.height ?? 0),
								anchorLeft: anchor.left,
								width: node.offsetWidth,
								height: node.offsetHeight,
								viewportWidth: win?.innerWidth ?? 0,
								viewportHeight: win?.innerHeight ?? 0,
							}),
						}),
					);
				};
				yield* Stream.runForEach(changes, ({ column }) => Effect.sync(() => place(column)));
			}),
		),
);

const SlashMenuDef = Html.component({
	name: "SlashMenu",
	props: SlashMenuProps,
	model: Schema.Struct({ placement: Schema.NullOr(SlashMenuPlacement) }),
	message: SlashMenuMessage,
	events: SlashMenuEvents,
	// The placement is a measure of the page: it never survives history.
	restore: false,
});

export const SlashMenu = SlashMenuDef.make({
	init: () => ({ placement: null }),
	update: {
		ClickedOption: ($, { commandId }) => $.emit(SlashMenuEvents.Picked({ commandId })),
		HoveredOption: ($, { index }) => $.emit(SlashMenuEvents.RequestedSelectIndex({ index })),
		PressedMenu: ($) => $.model,
		Placed: ($, { placement }) => $.evolve({ placement }),
		PressedOutside: ($) => $.emit(SlashMenuEvents.RequestedDismiss()),
		ResizedWindow: ($) => $.emit(SlashMenuEvents.RequestedDismiss()),
	},
	view: (h, model) => {
		const commands = matchSlashCommands(h.props.query);
		const count = commands.length;
		// No matches: the editor dismisses, and until it does there is nothing to show.
		if (count === 0) return View.text("");
		const activeIndex = Math.min(Math.max(h.props.selectedIndex, 0), count - 1);
		const placement = model.placement;
		return h.div
			.id(SLASH_MENU_LISTBOX_ID)
			.attr("role", "listbox")
			.attr("aria-label", "Insert block")
			// Editor-affordance stamp: annotate mode CSS-hides everything carrying
			// `data-prompt-affordance`. The menu only mounts mid-edit, which
			// annotate mode blocks — this is belt-and-suspenders for a menu left
			// open across the mode switch.
			.attr("data-prompt-affordance", "slash-menu")
			// Keep focus — and the caret — in the textarea: a press on the menu
			// or a row cancels its default.
			.on("mousedown", SlashMenuMessage.PressedMenu(), { preventDefault: true })
			// The surface's background click ends editing. A click on the menu
			// stops here, so choosing an option keeps the caret the command placed.
			.on("click", () => undefined)
			.class(
				"fixed z-40 overflow-y-auto overflow-x-hidden rounded-[var(--ds-radius-base)] border border-border bg-card p-1 shadow-[shadow:var(--ds-shadow-glass)]",
			)
			.style(
				placement === null
					? // Hidden only for the measurement pass, before the first placement.
						{ width: `${MENU_WIDTH}px`, visibility: "hidden" }
					: {
							width: `${MENU_WIDTH}px`,
							top: `${placement.top}px`,
							left: `${placement.left}px`,
							maxHeight: `${placement.maxHeight}px`,
							visibility: "visible",
						},
			)
			.onMount(PlaceSlashMenu({ column: h.props.column, count }))
			.children(...commands.map((command, index) => SlashMenuRow(h, command, index === activeIndex, index).key(command.id)));
	},
});

const SlashMenuRow = (h: Html.H<SlashMenuMessage>, command: SlashCommand, selected: boolean, index: number) =>
	h.div
		.id(slashMenuOptionId(command.id))
		.attr("role", "option")
		.attr("aria-selected", selected ? "true" : "false")
		.on("pointerenter", () => (selected ? undefined : SlashMenuMessage.HoveredOption({ index })))
		.on("click", SlashMenuMessage.ClickedOption({ commandId: command.id }))
		.class(
			cn(
				"flex cursor-pointer items-center gap-2 rounded-[var(--ds-radius-base)] px-1.5 py-1",
				selected ? "bg-accent/50 text-foreground" : "text-muted-foreground",
			),
		)
		.children(
			h.span
				.class("flex h-3.5 w-3.5 shrink-0 items-center justify-center")
				.children(InsertOptionIcon(h, command.type, { size: 12, className: selected ? "text-accent-foreground" : undefined })),
			h.span.class("text-[length:var(--ds-font-size-ui-xs)] leading-none").children(command.label),
			h.span
				.class("ml-auto truncate text-[length:var(--ds-font-size-ui-2xs)] leading-none text-muted-foreground/70")
				.children(command.description),
		);

/**
 * Below the caret by default; above it when the menu would not fit below but
 * does fit above. Horizontally clamped to the viewport, and capped in height so
 * a short viewport scrolls the rows instead of hiding them.
 */
function resolvePlacement({
	anchorTop,
	anchorBottom,
	anchorLeft,
	width,
	height,
	viewportWidth,
	viewportHeight,
}: {
	anchorTop: number;
	anchorBottom: number;
	anchorLeft: number;
	width: number;
	height: number;
	viewportWidth: number;
	viewportHeight: number;
}): SlashMenuPlacement {
	const spaceBelow = viewportHeight - VIEWPORT_MARGIN - (anchorBottom + CARET_GAP);
	const spaceAbove = anchorTop - CARET_GAP - VIEWPORT_MARGIN;
	const above = height > spaceBelow && spaceAbove > spaceBelow;

	const maxHeight = Math.max(0, above ? spaceAbove : spaceBelow);
	const cappedHeight = Math.min(height, maxHeight);
	const top = above ? anchorTop - CARET_GAP - cappedHeight : anchorBottom + CARET_GAP;

	const maxLeft = viewportWidth - VIEWPORT_MARGIN - width;
	const left = Math.max(VIEWPORT_MARGIN, Math.min(anchorLeft, maxLeft));

	return { top, left, maxHeight };
}
