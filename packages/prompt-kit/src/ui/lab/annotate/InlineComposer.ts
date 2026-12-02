// Slice: the inline annotation composer — spawns IN the document flow,
// directly above the clicked target (Cursor ⌘K feel). No scope breadcrumb,
// no target label: what you clicked is the target, and the pinned ring
// already shows it.
//
// ONE gesture (2026-08-05, run-now retired): Enter files the note into the
// queue. Node targets queue as `batch`, a document target queues as `global`
// — you say "do this, do this, do this," then Apply sends the agent through
// the whole set. Esc cancels — the targeting container's Mount hears it
// natively, so the composer does nothing for Escape itself.
import { Component, Mount, UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { Icon } from "../../icons";
import { EDITOR_COLORS, EDITOR_METRICS } from "../../surface/editor-surface";
import { ANNOTATE_COLORS } from "./AmbientWash";

/** Where a filed note lives: `batch` keeps its node target, `global` is the whole document. */
const ComposerDisposition = Schema.Literals(["run-now", "batch", "global"]);

const InlineComposerProps = Schema.Struct({
	/** The pinned target is the document itself — Enter files a `global` note. Default false. */
	documentTarget: Schema.optionalKey(Schema.Boolean),
	/** A seed, read only in init: editing an existing note opens prefilled with it. */
	initialValue: Schema.optionalKey(Schema.String),
});

const ComposerTipName = Schema.Literals(["Close", "Queue"]);

const InlineComposerModel = Schema.Struct({
	draft: Schema.String,
	/** The pointer is over × (its color is an inline theme var a hover class cannot beat). */
	closeHover: Schema.Boolean,
	/** The Cursor-style tooltip being shown, if any. */
	tip: Schema.NullOr(ComposerTipName),
});
type InlineComposerModel = typeof InlineComposerModel.Type;

const InlineComposerMessage = UiSchema.TaggedEnum({
	UpdatedDraft: { body: Schema.String },
	PressedEnter: {},
	ClickedQueue: {},
	ClickedCancel: {},
	EnteredCloseButton: {},
	LeftCloseButton: {},
	EnteredCloseTip: {},
	LeftCloseTip: {},
	EnteredQueueTip: {},
	LeftQueueTip: {},
});
type InlineComposerMessage = typeof InlineComposerMessage.Type;

export const InlineComposerEvents = UiSchema.TaggedEnum({
	/** File the trimmed note with the disposition the gesture chose. */
	RequestedFile: { body: Schema.String, disposition: ComposerDisposition },
	/** The × was clicked. */
	RequestedCancel: {},
});
export type InlineComposerEvents = typeof InlineComposerEvents.Type;

/** Focuses the textarea as it mounts, with the caret after a prefilled note. */
export const FocusAtEnd = Mount.make("FocusAtEnd", {}, (node: HTMLTextAreaElement) =>
	Effect.sync(() => {
		node.focus();
		const end = node.value.length;
		if (end > 0) node.setSelectionRange(end, end);
	}).pipe(Effect.as(Component.noop)),
);

const InlineComposerDef = Html.component({
	name: "InlineComposer",
	props: InlineComposerProps,
	model: InlineComposerModel,
	message: InlineComposerMessage,
	events: InlineComposerEvents,
});

/**
 * Cursor-style tooltip: a small dark bubble ABOVE the control, instantly on
 * hover. Label first, then the key in muted small caps — `Close esc`,
 * `Queue ⏎`. Centered over the control.
 */
const ComposerTip = <M>(
	h: Html.H<M>,
	options: {
		readonly label: string;
		readonly keys: string;
		readonly shown: boolean;
		readonly entered: M;
		readonly left: M;
		readonly control: View.Content<M>;
	},
) =>
	h.span
		.class("relative inline-flex shrink-0")
		.on("pointerenter", options.entered)
		.on("pointerleave", options.left)
		.children(
			options.control,
			options.shown &&
				h.span
					.attr("data-lab-composer-tip", "")
					.class(
						"pointer-events-none absolute bottom-full left-1/2 z-[var(--ds-z-overlay)] mb-1.5 flex -translate-x-1/2 items-baseline gap-1.5 whitespace-nowrap rounded-[var(--ds-radius-base)] border px-2 py-1 text-[length:var(--ds-font-size-ui-2xs)] shadow-[shadow:var(--ds-shadow-glass)]",
					)
					.style({
						background: "var(--prompt-editor-panel-bg, #181818)",
						borderColor: "var(--prompt-editor-panel-border, #2B2B2B)",
						color: EDITOR_COLORS.fg,
					})
					.children(
						options.label,
						h.span
							.class("text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-normal)]")
							.style({ color: EDITOR_COLORS.lineNumber })
							.children(options.keys),
					),
		);

const disposition = (documentTarget: boolean | undefined) => (documentTarget === true ? "global" : "batch");

/** The note a draft files, or nothing for an empty draft. */
const filing = (draft: string, documentTarget: boolean | undefined) => {
	const body = draft.trim();
	return body.length === 0 ? undefined : InlineComposerEvents.RequestedFile({ body, disposition: disposition(documentTarget) });
};

export const InlineComposer = InlineComposerDef.make({
	init: ($) => ({ draft: $.props.initialValue ?? "", closeHover: false, tip: null }),
	update: {
		UpdatedDraft: ($, { body }) => $.evolve({ draft: body }),
		PressedEnter: ($) => {
			const event = filing($.model.draft, $.props.documentTarget);
			return event === undefined ? $.model : $.emit(event);
		},
		ClickedQueue: ($) => {
			const event = filing($.model.draft, $.props.documentTarget);
			return event === undefined ? $.model : $.emit(event);
		},
		ClickedCancel: ($) => $.emit(InlineComposerEvents.RequestedCancel()),
		EnteredCloseButton: ($) => $.evolve({ closeHover: true }),
		LeftCloseButton: ($) => $.evolve({ closeHover: false }),
		EnteredCloseTip: ($) => $.evolve({ tip: "Close" }),
		LeftCloseTip: ($) => $.evolve({ tip: null }),
		EnteredQueueTip: ($) => $.evolve({ tip: "Queue" }),
		LeftQueueTip: ($) => $.evolve({ tip: null }),
	},
	view: (h, model) => {
		const documentTarget = h.props.documentTarget === true;
		const action = disposition(h.props.documentTarget);
		return h.div
			// NOT `data-annotation-composer`: that attribute belongs to the
			// annotations package's floating popover, whose TARGETING_CSS would
			// make it position:absolute/360px.
			.attr("data-lab-composer", "")
			.class("rounded-[var(--ds-radius-base)] border shadow-[shadow:var(--ds-shadow-glass)]")
			.style({
				background: "var(--prompt-editor-panel-bg, #181818)",
				borderColor: "var(--prompt-editor-panel-border, #2B2B2B)",
				fontFamily: EDITOR_METRICS.fontFamily,
				fontSize: "var(--ds-font-size-ui-sm)",
				padding: "10px var(--ds-space-3)",
				width: "min(var(--prompt-editor-composer-width, 640px), 100%)",
			})
			.children(
				h.div.class("flex items-start gap-2").children(
					h.textarea
						.attr("rows", "2")
						.attr("placeholder", documentTarget ? "Note about the whole document" : "What should change here?")
						.class("w-full flex-1 resize-none bg-transparent outline-none")
						.style({
							color: EDITOR_COLORS.fg,
							fontFamily: EDITOR_METRICS.fontFamily,
							fontSize: "var(--ds-font-size-ui-sm)",
							lineHeight: "var(--ds-line-height-ui)",
						})
						.value(model.draft)
						.on("input", ({ value }) => InlineComposerMessage.UpdatedDraft({ body: value }))
						// Every Enter queues — modifiers included, so old ⌘Enter/⇧Enter
						// muscle memory still files instead of silently doing nothing.
						.on("keydown", ({ key }) => (key === "Enter" ? InlineComposerMessage.PressedEnter() : undefined), {
							preventDefault: true,
						})
						.onMount(FocusAtEnd()),
					ComposerTip(h, {
						label: "Close",
						keys: "esc",
						shown: model.tip === "Close",
						entered: InlineComposerMessage.EnteredCloseTip(),
						left: InlineComposerMessage.LeftCloseTip(),
						control: h.button
							.attr("type", "button")
							.attr("aria-label", "Cancel")
							.class("grid h-6 w-6 shrink-0 place-items-center rounded-[var(--ds-radius-base)] transition-colors")
							.style({ color: model.closeHover ? EDITOR_COLORS.diffDelFg : EDITOR_COLORS.lineNumber })
							.on("pointerenter", InlineComposerMessage.EnteredCloseButton())
							.on("pointerleave", InlineComposerMessage.LeftCloseButton())
							.on("click", InlineComposerMessage.ClickedCancel())
							.children(Icon(h, "X", { size: 14 })),
					}),
				),
				h.div.class("mt-1.5 flex items-center justify-end").children(
					ComposerTip(h, {
						label: documentTarget ? "Queue · document" : "Queue",
						keys: "⏎",
						shown: model.tip === "Queue",
						entered: InlineComposerMessage.EnteredQueueTip(),
						left: InlineComposerMessage.LeftQueueTip(),
						control: h.button
							.attr("type", "button")
							.attr("aria-label", "Queue")
							.attr("data-annotation-composer-action", action)
							.class("grid h-6 w-6 shrink-0 place-items-center rounded-full transition-colors")
							.style({
								color: ANNOTATE_COLORS.accentLit,
								background: `color-mix(in srgb, ${ANNOTATE_COLORS.accent} 16%, transparent)`,
							})
							.on("click", InlineComposerMessage.ClickedQueue())
							.children(Icon(h, "ArrowUp", { size: 13 })),
					}),
				),
			);
	},
});
