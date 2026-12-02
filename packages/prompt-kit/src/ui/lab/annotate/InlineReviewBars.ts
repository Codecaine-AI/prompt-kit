// Slice: the inline session furniture — the compact per-request action bar
// that rides above a staged diff (alias chip + summary + Reject/Accept), and
// the amber waiting-on-human thread bar with its inline reply input. Both are
// pure presentation over the PromptEditSession contract; ordering discipline
// arrives pre-computed as disabled-reasons (buttons disable with a tooltip
// reason, they never error after a click).
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { EDITOR_COLORS, EDITOR_METRICS } from "../../surface/editor-surface";

const PANEL_BORDER = "var(--prompt-editor-panel-border, #2B2B2B)";
const PANEL_RAISE = "var(--prompt-editor-panel-raise, #232323)";

/** Who wrote a request: agent-authored aliases (A1…) take the thread amber. */
const RequestAuthor = Schema.Literals(["you", "agent"]);
type RequestAuthor = typeof RequestAuthor.Type;

export interface AliasChipOptions {
	readonly alias: string;
	readonly author?: RequestAuthor | undefined;
}

/** The R-alias chip. Agent-authored aliases (A1…) take the thread amber. */
const AliasChip = <M>(h: Html.H<M>, { alias, author }: AliasChipOptions) => {
	const agent = author === "agent";
	return h.span
		.attr("data-prompt-alias", alias)
		.class("rounded-[var(--ds-radius-base)] border px-1 text-[length:var(--ds-font-size-micro)] font-bold")
		.style({
			// Text takes the link role, never the accent (the light accent is
			// under 4.5:1); the border keeps the selection accent.
			color: agent ? EDITOR_COLORS.threadAccent : "var(--ds-color-link)",
			borderColor: agent
				? `color-mix(in srgb, ${EDITOR_COLORS.threadAccent} 45%, transparent)`
				: `color-mix(in srgb, ${EDITOR_COLORS.selectionAccent} 40%, transparent)`,
		})
		.children(alias);
};

export interface ProposalActionBarOptions<M> {
	readonly alias: string;
	readonly author?: RequestAuthor | undefined;
	readonly summary: string;
	/** Non-null disables Accept and becomes its tooltip. */
	readonly acceptDisabledReason: string | null;
	/** Non-null disables Reject and becomes its tooltip. */
	readonly rejectDisabledReason: string | null;
	readonly onAccept: M;
	readonly onReject: M;
}

/** The per-request action bar above a staged diff. */
export const ProposalActionBar = <M>(h: Html.H<M>, options: ProposalActionBarOptions<M>) => {
	const { alias, summary, acceptDisabledReason, rejectDisabledReason } = options;
	return h.div
		.attr("data-prompt-proposal-bar", alias)
		.class("flex items-center gap-2.5 rounded-[var(--ds-radius-base)] border px-2.5 py-1")
		.style({ maxWidth: "560px", background: PANEL_RAISE, borderColor: PANEL_BORDER, fontFamily: EDITOR_METRICS.fontFamily })
		.children(
			AliasChip(h, { alias, author: options.author }),
			h.span
				.class("min-w-0 flex-1 truncate text-[length:var(--ds-font-size-ui-2xs)]")
				.style({ color: EDITOR_COLORS.lineNumberActive })
				.children(summary),
			h.button
				.attr("type", "button")
				.attr("aria-label", `Reject ${alias}`)
				.disabled(rejectDisabledReason !== null)
				.attr("title", rejectDisabledReason ?? `Reject ${alias}`)
				.class(
					"rounded-[var(--ds-radius-base)] border px-2 py-0.5 text-[length:var(--ds-font-size-ui-xs)] disabled:cursor-not-allowed disabled:opacity-40",
				)
				.style({ borderColor: PANEL_BORDER, color: EDITOR_COLORS.lineNumberActive, background: "transparent" })
				.on("click", options.onReject)
				.children("Reject"),
			h.button
				.attr("type", "button")
				.attr("aria-label", `Accept ${alias}`)
				.disabled(acceptDisabledReason !== null)
				.attr("title", acceptDisabledReason ?? `Accept ${alias}`)
				.class(
					"rounded-[var(--ds-radius-base)] px-3 py-0.5 text-[length:var(--ds-font-size-ui-xs)] font-semibold disabled:cursor-not-allowed disabled:opacity-40",
				)
				.style({ background: "var(--ds-color-status-success-solid)", color: "var(--ds-color-status-success-on-solid)" })
				.on("click", options.onAccept)
				.children("Accept"),
		);
};

const InlineThreadBarProps = Schema.Struct({
	alias: Schema.String,
	author: Schema.optionalKey(RequestAuthor),
	/** The question being asked — the latest agent message, or the body. */
	message: Schema.String,
});

const InlineThreadBarModel = Schema.Struct({ draft: Schema.String });
type InlineThreadBarModel = typeof InlineThreadBarModel.Type;

const InlineThreadBarMessage = UiSchema.TaggedEnum({
	UpdatedReply: { body: Schema.String },
	PressedEnter: {},
	ClickedReply: {},
});
type InlineThreadBarMessage = typeof InlineThreadBarMessage.Type;

export const InlineThreadBarEvents = UiSchema.TaggedEnum({
	/** Send this trimmed reply to the request's thread. */
	RequestedReply: { body: Schema.String },
});
export type InlineThreadBarEvents = typeof InlineThreadBarEvents.Type;

const InlineThreadBarDef = Html.component({
	name: "InlineThreadBar",
	props: InlineThreadBarProps,
	model: InlineThreadBarModel,
	message: InlineThreadBarMessage,
	events: InlineThreadBarEvents,
});

/** The trimmed reply a draft sends, or nothing for an empty draft. */
const replyOf = (draft: string) => {
	const body = draft.trim();
	return body.length === 0 ? undefined : body;
};

/** Amber waiting-on-human bar, pinned in the file above its target. Sending clears the input. */
export const InlineThreadBar = InlineThreadBarDef.make({
	init: () => ({ draft: "" }),
	update: {
		UpdatedReply: ($, { body }) => $.evolve({ draft: body }),
		PressedEnter: ($) => {
			const body = replyOf($.model.draft);
			return body === undefined ? $.model : $.evolve({ draft: "" }).emit(InlineThreadBarEvents.RequestedReply({ body }));
		},
		ClickedReply: ($) => {
			const body = replyOf($.model.draft);
			return body === undefined ? $.model : $.evolve({ draft: "" }).emit(InlineThreadBarEvents.RequestedReply({ body }));
		},
	},
	view: (h, model) => {
		const { alias, author, message } = h.props;
		return h.div
			.attr("data-prompt-thread-bar", alias)
			.class("flex flex-col gap-1.5 rounded-[var(--ds-radius-base)] border py-1.5 pl-2.5 pr-2.5")
			.style({
				maxWidth: "560px",
				background: PANEL_RAISE,
				borderColor: `color-mix(in srgb, ${EDITOR_COLORS.threadAccent} 45%, transparent)`,
				borderLeftWidth: "var(--ds-border-width-rail)",
				fontFamily: EDITOR_METRICS.fontFamily,
			})
			.children(
				h.div.class("flex items-baseline gap-2").children(
					AliasChip(h, { alias, author }),
					h.span
						.class("min-w-0 flex-1 text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-ui)]")
						.style({ color: EDITOR_COLORS.fg, whiteSpace: "normal" })
						.children(message),
				),
				h.div.class("flex gap-1.5").children(
					h.input
						.attr("placeholder", `Reply to ${alias}…`)
						.attr("aria-label", `Reply to ${alias}`)
						.class("min-w-0 flex-1 rounded-[var(--ds-radius-base)] border px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] outline-none")
						.style({
							background: "var(--prompt-editor-panel-input-bg, #141414)",
							borderColor: PANEL_BORDER,
							color: EDITOR_COLORS.fg,
							fontFamily: EDITOR_METRICS.fontFamily,
						})
						.value(model.draft)
						.on("input", ({ value }) => InlineThreadBarMessage.UpdatedReply({ body: value }))
						// The input's own keydown handler keeps every key from its
						// ancestors' handlers (the editor's keymap), as React's
						// stopPropagation did.
						.on("keydown", ({ key }) => (key === "Enter" ? InlineThreadBarMessage.PressedEnter() : undefined), {
							preventDefault: true,
						}),
					h.button
						.attr("type", "button")
						.attr("aria-label", `Send reply to ${alias}`)
						.class("rounded-[var(--ds-radius-base)] border px-2.5 py-0.5 text-[length:var(--ds-font-size-ui-xs)]")
						.style({ borderColor: PANEL_BORDER, color: EDITOR_COLORS.lineNumberActive, background: "transparent" })
						.on("click", InlineThreadBarMessage.ClickedReply())
						.children("Reply"),
				),
			);
	},
});
