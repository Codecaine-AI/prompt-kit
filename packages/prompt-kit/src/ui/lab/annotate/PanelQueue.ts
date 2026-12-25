// Slice: the AI panel's queue — restyled 2026-08-05 (mockup A) as a CHAT
// PANEL:
//
//   TARGETS   one flat row per node note, filing order: target label
//             (violet, human-readable) · note text · quiet state · × on
//             hover. No positions, no counts — order IS the order, and only
//             meaningful states (staged/processing/waiting) speak.
//   DOCUMENT  whole-document notes, with their own input right in the
//             section. Closed loops follow under a hairline as slim ✓/✕
//             records (Undo stays reachable).
//   DOCK      pinned at the bottom: just Apply, click-only. One Apply for
//             the whole queue — both sections run as one batch in filing
//             order.
//
// Renders the derived RequestQueueModel plus what the session can do (as
// flags); every action is an event the lab maps to the session's callbacks.
import { placeAttrs } from "@codecaine-ai/design-system/place";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import type { PromptEditRequest } from "../session/prompt-edit-session";
import { requestRunId, undoDisabledReason } from "../session/prompt-edit-session";
import { requestNodeId, type QueueEntry, type RecordEntry } from "../session/request-queue";
import { ANNOTATE_COLORS } from "./AmbientWash";
import { RequestQueueModel } from "./domain";

/** Live-status wording for cards the queue model does not narrate itself. */
const STATUS_LABEL: Record<PromptEditRequest["status"], string> = {
	open: "open",
	working: "working",
	waiting: "waiting on you",
	ready: "proposal ready",
	applied: "applied",
	declined: "declined",
	resolved: "resolved",
};

const PanelQueueProps = Schema.Struct({
	/** The derived queue/records split — see `buildRequestQueue`. */
	queue: RequestQueueModel,
	/** Apply has been pressed and the batch has not drained. */
	applying: Schema.Boolean,
	/** Alias of the most recently applied request — the only undoable one. */
	undoableAlias: Schema.optionalKey(Schema.String),
	/** A document note can be filed (the lab's onFileGlobal, or the session's onSendRequest). */
	canFileGlobal: Schema.optionalKey(Schema.Boolean),
	/** The session can dismiss a queued note (onDismissRequest). */
	canDismiss: Schema.optionalKey(Schema.Boolean),
	/** The session takes replies (onReplyToRequest). */
	canReply: Schema.optionalKey(Schema.Boolean),
	/** The session can undo an applied change (onUndo). */
	canUndo: Schema.optionalKey(Schema.Boolean),
	/** Human-readable label per target node id (outline section name); the raw id is the fallback. */
	targetLabels: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
	/** The host's session epoch: the next session uses the same aliases for other requests. */
	sessionEpoch: Schema.optionalKey(Schema.Number),
});

export const PanelQueueModel = Schema.Struct({
	/** The document-note input's text. */
	docDraft: Schema.String,
	/** Each waiting card's reply input text, by session epoch and alias (replyKey). */
	replyDrafts: Schema.Record(Schema.String, Schema.String),
});
export type PanelQueueModel = typeof PanelQueueModel.Type;

export const PanelQueueMessage = UiSchema.TaggedEnum({
	UpdatedDocNote: { body: Schema.String },
	PressedEnterInDocNote: {},
	ClickedApply: {},
	EnteredRow: { nodeId: Schema.String },
	LeftRow: {},
	ClickedRow: { nodeId: Schema.String },
	ClickedDismiss: { runId: Schema.String },
	UpdatedReply: { alias: Schema.String, body: Schema.String },
	PressedEnterInReply: { alias: Schema.String },
	ClickedReply: { alias: Schema.String },
	ClickedRecord: { nodeId: Schema.String },
	ClickedUndo: { alias: Schema.String },
});
export type PanelQueueMessage = typeof PanelQueueMessage.Type;

export const PanelQueueEvents = UiSchema.TaggedEnum({
	/** Start the batch session over the queued set. */
	RequestedApply: {},
	/** File a document-level note from the section's input. */
	RequestedFileGlobal: { body: Schema.String },
	/** Select the card's target node on the surface (and bring it into view). */
	RequestedFocusTarget: { nodeId: Schema.String },
	/** Light the card's target rows in the document, or none. */
	RequestedHighlight: { nodeId: Schema.NullOr(Schema.String) },
	/** Dismiss a queued note nobody ran yet, by its run id. */
	RequestedDismiss: { runId: Schema.String },
	/** Reply to a waiting request to unblock it. */
	RequestedReply: { alias: Schema.String, body: Schema.String },
	/** Undo an applied request. */
	RequestedUndo: { alias: Schema.String },
});
export type PanelQueueEvents = typeof PanelQueueEvents.Type;

const PanelQueueDef = Html.component({
	name: "PanelQueue",
	props: PanelQueueProps,
	model: PanelQueueModel,
	message: PanelQueueMessage,
	events: PanelQueueEvents,
});

/** A section's micro-header: uppercase, letterspaced, nothing else. */
const GroupHeader = <M>(h: Html.H<M>, label: string) =>
	h.div
		.class(
			"px-1.5 pb-0.5 pt-2 text-[length:var(--ds-font-size-micro)] uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-muted-foreground/60 first:pt-0.5",
		)
		.children(label);

/**
 * The place id of a row that shows one stored annotation. A request with no
 * annotation has only its per-session alias, which names no stored record.
 */
const annotationPlace = (request: PromptEditRequest) =>
	request.annotationId === undefined ? {} : placeAttrs("annotation", request.annotationId);

/** A click on an input stays in the input (the row would otherwise take it). */
const keepClick = () => undefined;

const DIFF_ADD = "var(--prompt-editor-diff-add-fg, var(--editor-diff-add-fg, #3FB950))";

export const PanelQueue = PanelQueueDef.make({
	init: () => ({ docDraft: "", replyDrafts: {} }),
	update: {
		UpdatedDocNote: ($, { body }) => $.evolve({ docDraft: body }),
		PressedEnterInDocNote: ($) => {
			const body = $.model.docDraft.trim();
			if (body.length === 0 || $.props.canFileGlobal !== true) return $.model;
			return $.evolve({ docDraft: "" }).emit(PanelQueueEvents.RequestedFileGlobal({ body }));
		},
		ClickedApply: ($) => $.emit(PanelQueueEvents.RequestedApply()),
		EnteredRow: ($, { nodeId }) => $.emit(PanelQueueEvents.RequestedHighlight({ nodeId })),
		LeftRow: ($) => $.emit(PanelQueueEvents.RequestedHighlight({ nodeId: null })),
		ClickedRow: ($, { nodeId }) => $.emit(PanelQueueEvents.RequestedFocusTarget({ nodeId })),
		ClickedRecord: ($, { nodeId }) => $.emit(PanelQueueEvents.RequestedFocusTarget({ nodeId })),
		ClickedDismiss: ($, { runId }) => $.emit(PanelQueueEvents.RequestedDismiss({ runId })),
		UpdatedReply: ($, { alias, body }) => $.evolve({ replyDrafts: (drafts) => ({ ...drafts, [replyKey($.props, alias)]: body }) }),
		PressedEnterInReply: ($, { alias }) => {
			const body = replyBody($.model, $.props, alias);
			return body === undefined
				? $.model
				: $.evolve({ replyDrafts: (drafts) => ({ ...drafts, [replyKey($.props, alias)]: "" }) }).emit(PanelQueueEvents.RequestedReply({ alias, body }));
		},
		ClickedReply: ($, { alias }) => {
			const body = replyBody($.model, $.props, alias);
			return body === undefined
				? $.model
				: $.evolve({ replyDrafts: (drafts) => ({ ...drafts, [replyKey($.props, alias)]: "" }) }).emit(PanelQueueEvents.RequestedReply({ alias, body }));
		},
		ClickedUndo: ($, { alias }) => $.emit(PanelQueueEvents.RequestedUndo({ alias })),
	},
	view: (h, model) => {
		const props = h.props;
		const queue = props.queue;
		const showDocInput = props.canFileGlobal === true;
		// The two sections: whole-document notes vs node-targeted notes. Filing
		// order holds within each; the RUN still drains the whole queue in
		// filing order — the split is wayfinding, not scheduling.
		const documentEntries = queue.queue.filter((entry) => entry.disposition === "global");
		const targetEntries = queue.queue.filter((entry) => entry.disposition !== "global");
		const row = (entry: QueueEntry) => QueueRow(h, { key: entry.request.alias, entry, model, props });

		return h.div.class("flex h-full min-h-0 flex-col").attr("data-prompt-session-rail", "").children(
			h.div.class("flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain").children(
				GroupHeader(h, "Targets"),
				targetEntries.length === 0
					? h.p
						.class(
							"px-1.5 py-1 text-[length:var(--ds-font-size-ui-sm)] leading-[var(--ds-line-height-reading)] text-muted-foreground/60",
						)
						.children("Nothing queued — Enter in a composer files here.")
					: targetEntries.map(row),
				(documentEntries.length > 0 || showDocInput) && [
					GroupHeader(h, "Document"),
					...documentEntries.map(row),
					// The input lives WITH its section — a document note is composed
					// here, far from Apply, so nothing implies the two are one gesture.
					showDocInput &&
						h.input
							.attr("aria-label", "Message the whole prompt")
							.attr("placeholder", "Note about the whole document…")
							.class(
								"mx-1.5 mb-1.5 mt-0.5 min-w-0 rounded-[var(--ds-radius-base)] border border-border bg-background px-2 py-1.5 text-[length:var(--ds-font-size-ui-sm)] outline-none focus:border-ring",
							)
							.value(model.docDraft)
							.on("input", ({ value }) => PanelQueueMessage.UpdatedDocNote({ body: value }))
							.on("keydown", ({ key }) => (key === "Enter" ? PanelQueueMessage.PressedEnterInDocNote() : undefined), {
								preventDefault: true,
							}),
				],
				queue.records.length > 0 && [
					h.div.attr("aria-hidden", "true").class("mx-1.5 mb-1 mt-2 h-px shrink-0 bg-border/60"),
					...queue.records.map((record) => RecordRow(h, { key: record.request.alias, record, props })),
				],
			),
			// THE DOCK — just the one run affordance, click-only (no Enter
			// binding): a keystroke should never start the batch by accident.
			h.div
				.class("mt-2 flex shrink-0 items-center justify-end gap-2 border-t pt-2.5")
				.style({ borderColor: ANNOTATE_COLORS.line })
				.children(
					h.button
						.attr("type", "button")
						.attr("aria-label", "Apply queue")
						.attr("data-prompt-queue-apply", "")
						.disabled(!queue.canApply)
						.attr("title", queue.canApply ? "Run the queued notes" : props.applying ? "The queue is running" : "Nothing queued")
						.class(
							"shrink-0 rounded-[var(--ds-radius-base)] border px-2.5 py-1 text-[length:var(--ds-font-size-ui-xs)] tracking-[var(--ds-letter-spacing-normal)] transition-colors disabled:cursor-default disabled:opacity-50",
						)
						.style(
							queue.canApply
								? {
									color: ANNOTATE_COLORS.accentLit,
									borderColor: ANNOTATE_COLORS.line,
									background: `color-mix(in srgb, ${ANNOTATE_COLORS.accent} 11%, transparent)`,
								}
								: { borderColor: "var(--prompt-editor-panel-border, #2B2B2B)" },
						)
						.on("click", PanelQueueMessage.ClickedApply())
						.children(props.applying ? "running…" : "Apply"),
				),
		);
	},
});

type Props = typeof PanelQueueProps.Type;

/** Where a card's typed reply is kept. */
const replyKey = (props: Props, alias: string): string => `${props.sessionEpoch ?? 0}:${alias}`;

/** The trimmed reply a waiting card would send, or nothing. */
const replyBody = (model: PanelQueueModel, props: Props, alias: string) => {
	const body = (model.replyDrafts[replyKey(props, alias)] ?? "").trim();
	return body.length === 0 || props.canReply !== true ? undefined : body;
};

/**
 * One open note, flat: target · text · quiet state · × on hover. The row is
 * the whole affordance — hover lights the target in the document, click
 * jumps to it. Waiting rows keep their thread + reply inline below.
 */
const QueueRow = (
	h: Html.H<PanelQueueMessage>,
	{ key, entry, model, props }: { readonly key: string; readonly entry: QueueEntry; readonly model: PanelQueueModel; readonly props: Props },
) => {
	const { request } = entry;
	const focusNodeId = requestNodeId(request) ?? undefined;
	const waiting = request.status === "waiting";
	const stateLabel = entry.staged ? "staged" : entry.processing ? "processing" : waiting ? STATUS_LABEL.waiting : "";
	const label =
		entry.disposition === "global"
			? "document"
			: focusNodeId
				? (props.targetLabels?.[focusNodeId] ?? focusNodeId)
				: "document";
	const thread = request.thread ?? [];

	return h.div
		.key(key)
		.attrs(annotationPlace(request))
		.attr("data-prompt-session-card", request.alias)
		.class(
			"group rounded-[var(--ds-radius-base)] border-l-2 px-1.5 py-1 transition-colors",
			entry.processing || waiting ? "border-transparent" : "border-transparent hover:bg-foreground/[0.03]",
			focusNodeId !== undefined && "cursor-pointer",
		)
		.style(
			entry.processing
				? { borderLeftColor: ANNOTATE_COLORS.accent, background: ANNOTATE_COLORS.fill }
				: waiting
					? { borderLeftColor: "var(--ds-color-status-warning-line)" }
					: {},
		)
		.on("pointerenter", () => (focusNodeId ? PanelQueueMessage.EnteredRow({ nodeId: focusNodeId }) : undefined))
		.on("pointerleave", PanelQueueMessage.LeftRow())
		.on("click", () => (focusNodeId ? PanelQueueMessage.ClickedRow({ nodeId: focusNodeId }) : undefined))
		.children(
			h.div.class("flex items-baseline gap-2").children(
				h.span
					.attr("data-prompt-card-target", request.alias)
					.attr("title", entry.disposition === "global" ? undefined : focusNodeId)
					.class("min-w-0 truncate text-[length:var(--ds-font-size-ui-xs)]")
					.style({ color: ANNOTATE_COLORS.accentLit })
					.children(entry.disposition === "global" ? "document" : label),
				entry.processing &&
					h.span
						.attr("aria-hidden", "true")
						.class("shrink-0 self-center rounded-full")
						.style({
							width: "5px",
							height: "5px",
							background: ANNOTATE_COLORS.accent,
							animation: "prompt-annotate-breathe 0.72s ease-in-out infinite",
						}),
				h.span
					.attr("data-prompt-card-state", request.alias)
					.class("ml-auto shrink-0 text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-normal)]")
					.style({
						color: entry.staged
							? DIFF_ADD
							: entry.processing
								? ANNOTATE_COLORS.accentLit
								: waiting
									? "var(--ds-color-status-warning-text)"
									: undefined,
					})
					.children(stateLabel),
				// Dismiss: a queued note nobody ran yet can simply leave. Hidden while
				// a run consumes the card or a proposal is staged on it.
				props.canDismiss === true &&
					!entry.processing &&
					!entry.staged &&
					h.button
						.attr("type", "button")
						.attr("aria-label", `Dismiss ${request.alias}`)
						.attr("title", `Dismiss ${request.alias} — removes it from the queue`)
						.class(
							"shrink-0 text-[length:var(--ds-font-size-ui-xs)] leading-none text-muted-foreground/0 transition-colors group-hover:text-muted-foreground/60 hover:!text-[color:var(--ds-color-status-danger-text)]",
						)
						.on("click", PanelQueueMessage.ClickedDismiss({ runId: requestRunId(request) }))
						.children("✕"),
			),
			// The note itself, INDENTED under its target.
			h.p
				.class("mt-0.5 pl-4 text-[length:var(--ds-font-size-ui-sm)] leading-[var(--ds-line-height-ui)] text-foreground")
				.children(request.body),
			entry.conflict &&
				h.p
					.attr("data-prompt-card-conflict", request.alias)
					.attr("title", "An accepted change touched this node after the note was filed.")
					.class("mt-0.5 text-[length:var(--ds-font-size-ui-2xs)] text-[color:var(--ds-color-status-warning-text)]")
					.children("target changed since filed"),
			thread.length > 0 &&
				h.div.class("mt-1 border-l-2 border-border pl-2").children(
					thread.map((message, index) =>
						h.p
							.key(`${request.alias}:msg:${index}`)
							.class("mb-0.5 text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-ui)]")
							.children(
								h.span
									.class(
										"text-[length:var(--ds-font-size-ui-2xs)]",
										message.author === "agent" ? "text-[color:var(--ds-color-teal-text)]" : "text-muted-foreground/70",
									)
									.children(`${message.author} · `),
								h.span.class("text-muted-foreground").children(message.body),
							),
					),
				),
			waiting &&
				props.canReply === true &&
				h.div.class("mt-1 flex gap-1.5").children(
					h.input
						.attr("aria-label", `Reply to unblock ${request.alias}`)
						.attr("placeholder", `Reply to unblock ${request.alias}…`)
						.class(
							"min-w-0 flex-1 rounded-[var(--ds-radius-base)] border border-border bg-background px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] outline-none focus:border-[color:var(--ds-color-status-warning-line)]",
						)
						.value(model.replyDrafts[replyKey(props, request.alias)] ?? "")
						.on("input", ({ value }) => PanelQueueMessage.UpdatedReply({ alias: request.alias, body: value }))
						.on(
							"keydown",
							({ key }) => (key === "Enter" ? PanelQueueMessage.PressedEnterInReply({ alias: request.alias }) : undefined),
							{ preventDefault: true },
						)
						.on("click", keepClick),
					h.button
						.attr("type", "button")
						.attr("aria-label", `Rail reply to ${request.alias}`)
						.class("rounded-[var(--ds-radius-base)] border border-border px-2 py-0.5 text-[length:var(--ds-font-size-ui-2xs)] text-muted-foreground")
						.on("click", PanelQueueMessage.ClickedReply({ alias: request.alias }))
						.children("Reply"),
				),
		);
};

/** A closed loop, slim: `✓ R4 · rules-voice · resolved`. Undo stays. */
const RecordRow = (
	h: Html.H<PanelQueueMessage>,
	{ key, record, props }: { readonly key: string; readonly record: RecordEntry; readonly props: Props },
) => {
	const { request } = record;
	const focusNodeId = requestNodeId(request) ?? undefined;
	const undoReason = undoDisabledReason({ undoableAlias: props.undoableAlias }, request.alias);

	return h.div
		.key(key)
		.attrs(annotationPlace(request))
		.attr("data-prompt-session-record", request.alias)
		.attr("data-prompt-record-state", record.stateLabel)
		.class(
			"flex items-baseline gap-2 px-1.5 py-0.5 text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-ui)] text-muted-foreground/70",
			focusNodeId !== undefined && "cursor-pointer hover:text-foreground",
		)
		.attr("title", request.body)
		.on("click", () => (focusNodeId ? PanelQueueMessage.ClickedRecord({ nodeId: focusNodeId }) : undefined))
		.children(
			h.span.attr("aria-hidden", "true").style({ color: record.ok ? DIFF_ADD : undefined }).children(record.ok ? "✓" : "✕"),
			h.span.class("text-muted-foreground").children(request.alias),
			h.span.class("text-muted-foreground/40").children("·"),
			h.span.class("min-w-0 truncate").children(record.targetLabel),
			h.span.class("text-muted-foreground/40").children("·"),
			h.span.class("text-[length:var(--ds-font-size-ui-2xs)] text-muted-foreground/60").children(record.stateLabel),
			request.status === "applied" &&
				props.canUndo === true &&
				h.button
					.attr("type", "button")
					.attr("aria-label", `Undo ${request.alias}`)
					.disabled(undoReason !== null)
					.attr("title", undoReason ?? `Undo ${request.alias}`)
					.attr("data-prompt-record-undo", requestRunId(request))
					.class(
						"ml-auto rounded-[var(--ds-radius-base)] border border-border px-2 text-[length:var(--ds-font-size-micro)] text-muted-foreground disabled:cursor-not-allowed disabled:opacity-40",
					)
					.on("click", PanelQueueMessage.ClickedUndo({ alias: request.alias }))
					.children("Undo"),
		);
};
