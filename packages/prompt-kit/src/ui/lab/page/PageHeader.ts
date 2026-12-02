// THE NOTION PAGE HEADER (2026-08-04 redesign, second pass): the agent IS
// the document, so its identity renders where the page begins — the name as
// a large title, the description underneath as muted, collapsible text that
// edits IN PLACE (the editor is styled exactly like the display text, so
// entering edit changes nothing but the caret). No model chip — the title
// row is the name alone (Ford: "this should just be the agent name").
// Saves route through the same manifest-save path the old AGENT zone used:
// the header emits RequestedSaveDescription and the host saves.
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";

import { EDITOR_METRICS } from "../../surface/editor-surface";

/** Collapsed state persists — a hidden description should stay hidden. */
const DESCRIPTION_COLLAPSED_KEY = "promptLab.pageHeader.descriptionCollapsed.v1";

export const PromptPageHeaderProps = Schema.Struct({
	name: Schema.String,
	description: Schema.String,
	/** When false the description is display-only. */
	editable: Schema.Boolean,
	error: Schema.optionalKey(Schema.String),
});
export type PromptPageHeaderProps = typeof PromptPageHeaderProps.Type;

const PromptPageHeaderModel = Schema.Struct({
	collapsed: Schema.Boolean,
	/** In-place description editing: click → the same text becomes a caret. */
	editing: Schema.Boolean,
	draft: Schema.String,
});

export const PromptPageHeaderMessage = UiSchema.TaggedEnum({
	CompletedReadDescriptionCollapsed: { collapsed: Schema.Boolean },
	ClickedDescriptionToggle: {},
	ClickedDescription: {},
	UpdatedDraft: { draft: Schema.String },
	BlurredDescriptionInput: {},
	PressedEnter: {},
	PressedEscape: {},
});
export type PromptPageHeaderMessage = typeof PromptPageHeaderMessage.Type;

export const PromptPageHeaderEvents = UiSchema.TaggedEnum({
	RequestedSaveDescription: { description: Schema.String },
});
export type PromptPageHeaderEvents = typeof PromptPageHeaderEvents.Type;

/** Reads the persisted collapsed flag. Storage may be unavailable (private mode). */
export const ReadDescriptionCollapsed = Command.make("ReadDescriptionCollapsed", {}, () =>
	Effect.sync(() => {
		try {
			return window.localStorage.getItem(DESCRIPTION_COLLAPSED_KEY) === "1";
		} catch {
			return false;
		}
	}).pipe(Effect.map((collapsed) => PromptPageHeaderMessage.CompletedReadDescriptionCollapsed({ collapsed }))),
);

/** Persists the collapsed flag; without storage the session state holds. */
export const WriteDescriptionCollapsed = Command.make(
	"WriteDescriptionCollapsed",
	{ args: { collapsed: Schema.Boolean } },
	({ collapsed }) =>
		Effect.sync(() => {
			try {
				window.localStorage.setItem(DESCRIPTION_COLLAPSED_KEY, collapsed ? "1" : "0");
			} catch {
				// Storage may be unavailable (private mode); session state holds.
			}
		}).pipe(Effect.as(Component.noop)),
);

/**
 * The seamless inline editor: focus on open, and the textarea auto-grows to
 * its content so it never scrolls or shows a box — visually identical to the
 * display text.
 */
export const GrowDescriptionInput = Mount.make(
	"GrowDescriptionInput",
	{ args: { draft: Schema.String } },
	(node: HTMLTextAreaElement, _first, changes) =>
		Effect.sync(() => node.focus()).pipe(
			Effect.andThen(
				Stream.runForEach(changes, () =>
					Effect.sync(() => {
						node.style.height = "0px";
						node.style.height = `${node.scrollHeight}px`;
					}),
				),
			),
			Effect.as(Component.noop),
		),
);

const PromptPageHeaderDef = Html.component({
	name: "PromptPageHeader",
	props: PromptPageHeaderProps,
	model: PromptPageHeaderModel,
	message: PromptPageHeaderMessage,
	events: PromptPageHeaderEvents,
});

const TEXT_CLASS = "text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-reading)] text-muted-foreground/70";

export const PromptPageHeader = PromptPageHeaderDef.make({
	init: ($) => $.set({ collapsed: false, editing: false, draft: $.props.description }).run(ReadDescriptionCollapsed.make({})),
	update: {
		CompletedReadDescriptionCollapsed: ($, { collapsed }) => $.evolve({ collapsed }),
		ClickedDescriptionToggle: ($) => {
			const collapsed = !$.model.collapsed;
			return $.evolve({ collapsed }).run(WriteDescriptionCollapsed.make({ collapsed }));
		},
		ClickedDescription: ($) => ($.props.editable ? $.evolve({ editing: true, draft: $.props.description }) : $.model),
		UpdatedDraft: ($, { draft }) => $.evolve({ draft }),
		BlurredDescriptionInput: ($) =>
			!$.model.editing
				? $.model
				: $.model.draft === $.props.description
					? $.evolve({ editing: false })
					: $.evolve({ editing: false }).emit(PromptPageHeaderEvents.RequestedSaveDescription({ description: $.model.draft })),
		PressedEnter: ($) =>
			!$.model.editing
				? $.model
				: $.model.draft === $.props.description
					? $.evolve({ editing: false })
					: $.evolve({ editing: false }).emit(PromptPageHeaderEvents.RequestedSaveDescription({ description: $.model.draft })),
		PressedEscape: ($) => $.evolve({ editing: false }),
	},
	view: (h, model) =>
		h.div
			.attr("data-lab-page-header", "")
			.class("flex min-w-0 flex-col gap-1")
			.children(
				h.div.class("flex min-w-0 items-baseline gap-2.5").children(
					h.h1
						.attr("data-lab-page-title", "")
						.class("min-w-0 truncate text-[24px] font-semibold leading-[var(--ds-line-height-tight)] text-foreground")
						.style({ fontFamily: EDITOR_METRICS.fontFamily })
						.children(h.props.name),
					h.button
						.attr("type", "button")
						.attr("data-lab-page-description-toggle", "")
						.attr("aria-label", model.collapsed ? "Expand description" : "Collapse description")
						.attr("aria-expanded", model.collapsed ? "false" : "true")
						.on("click", PromptPageHeaderMessage.ClickedDescriptionToggle())
						.class("shrink-0 text-[length:var(--ds-font-size-micro)] text-muted-foreground/50 transition-colors hover:text-foreground")
						.children(model.collapsed ? "▸" : "▾"),
				),
				!model.collapsed &&
					(model.editing
						? h.textarea
								.attr("data-lab-page-description-input", "")
								.attr("aria-label", "Agent description")
								.attr("rows", "1")
								.attr("spellcheck", "false")
								.value(model.draft)
								.on("input", ({ value }) => PromptPageHeaderMessage.UpdatedDraft({ draft: value }))
								.on("blur", PromptPageHeaderMessage.BlurredDescriptionInput())
								.on(
									"keydown",
									({ key, shift }) =>
										key === "Enter" && !shift
											? PromptPageHeaderMessage.PressedEnter()
											: key === "Escape"
												? PromptPageHeaderMessage.PressedEscape()
												: undefined,
									{ preventDefault: true },
								)
								.onMount(GrowDescriptionInput({ draft: model.draft }))
								// Styled as the display text: transparent, borderless,
								// auto-grown — editing is a caret, not a form control.
								.class(
									"w-full resize-none overflow-hidden bg-transparent p-0 text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-reading)] text-muted-foreground/70 caret-current outline-none",
								)
								.style({ maxWidth: "64ch" })
						: h.p
								.attr("data-lab-page-description", "")
								.attr("title", h.props.editable ? "Click to edit description" : undefined)
								.on("click", PromptPageHeaderMessage.ClickedDescription())
								.class(TEXT_CLASS + (h.props.editable ? " cursor-text" : ""))
								.style({ maxWidth: "64ch" })
								.children(h.props.description || (h.props.editable ? "Add a description…" : ""))),
				h.props.error !== undefined &&
					h.props.error !== "" &&
					h.p.class("text-[length:var(--ds-font-size-ui-2xs)] text-destructive").children(h.props.error),
			),
});

