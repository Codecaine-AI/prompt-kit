/**
 * Prompt-kit annotation pane: the list half of the annotations package's
 * `AnnotationPanel`, rebuilt for prompt-kit's targets (prompt-node and
 * prompt-range) with the same DOM, the `data-plannotator*` attributes
 * included.
 *
 * The pane is LIST-ONLY: composing happens next to the target on the prompt
 * surface, so there is no composer and no intent picker. Every annotation is
 * an agent request.
 *
 * The parent owns the annotation store: it passes the store's document in
 * `annotations` and applies `RequestedResolve` and `RequestedReply`. A
 * group label click asks for its target's node with `RequestedSelectNode`.
 * Agent runs and undos are Commands over the `AnnotationAgent` service,
 * which the parent provides from the host's callbacks; `canRunAgent` and
 * `canUndoPatch` say whether the host has them.
 *
 * Run `ensurePromptNodeIds` on the prompt before annotating so every node
 * (and list item) is addressable.
 */
import { placeAttrs } from "@codecaine-ai/design-system/place";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html, HtmlCommand } from "@effect/ui/html";
import { Context, Data, Effect, Layer, Schema } from "effect";

import { promptAnnotationSchema, type PromptAnnotation, type PromptAnnotationTarget } from "../../../annotations/schema";
import type { PromptDocument as PromptDocumentType } from "../../../document/nodes/types";
import { PromptDocument } from "../../domain/PromptDocument";
import { Icon } from "../../icons";
import {
	PromptAnnotationsDocument,
	type PromptAnnotationRunAgentResult,
	type PromptAnnotationUndoPatchResult,
} from "./domain";

/* ------------------------------------------------------------------ */
/* The host's agent                                                    */
/* ------------------------------------------------------------------ */

/** A host agent call that threw or rejected. */
export class AnnotationAgentError extends Data.TaggedError("AnnotationAgentError")<{ readonly cause: unknown }> {}

/** The host's agent runner, which the lab root builds from its callbacks. */
export class AnnotationAgent extends Context.Service<AnnotationAgent, {
	run(annotationId: string): Effect.Effect<PromptAnnotationRunAgentResult, AnnotationAgentError>;
	undo(
		patchId: string,
		changedIds: ReadonlyArray<string> | undefined,
	): Effect.Effect<PromptAnnotationUndoPatchResult, AnnotationAgentError>;
}>()("prompt-kit/AnnotationAgent") {}

const failureText = (error: AnnotationAgentError, fallback: string) =>
	error.cause instanceof Error ? error.cause.message : fallback;

/* ------------------------------------------------------------------ */
/* Schemas                                                             */
/* ------------------------------------------------------------------ */

const PromptAnnotationsPaneProps = Schema.Struct({
	/** The prompt the annotations target. Its `id` is the stable docId. */
	prompt: PromptDocument,
	/** The annotation store's document. */
	annotations: PromptAnnotationsDocument,
	/** Author recorded on replies. Default "you". */
	author: Schema.optionalKey(Schema.String),
	/** The host can run an agent: agent requests get a Run agent button. */
	canRunAgent: Schema.Boolean,
	/** The host can undo an applied patch: agent runs get an Undo button. */
	canUndoPatch: Schema.Boolean,
	className: Schema.optionalKey(Schema.String),
});

const PromptAnnotationsPaneModel = Schema.Struct({
	runningIds: Schema.Array(Schema.String),
	undoingIds: Schema.Array(Schema.String),
	undoneIds: Schema.Array(Schema.String),
	agentErrors: Schema.Record(Schema.String, Schema.String),
	/** The annotation whose reply composer is open: one at a time. */
	replyingId: Schema.NullOr(Schema.String),
	replyBody: Schema.String,
});
type PromptAnnotationsPaneModel = typeof PromptAnnotationsPaneModel.Type;

export const PromptAnnotationsPaneMessage = UiSchema.TaggedEnum({
	ClickedTarget: { nodeId: Schema.String },
	ClickedResolve: { annotationId: Schema.String },
	ClickedRunAgent: { annotationId: Schema.String },
	SucceededRunAnnotationAgent: { annotationId: Schema.String },
	FailedRunAnnotationAgent: { annotationId: Schema.String, reason: Schema.String },
	ClickedUndo: { annotationId: Schema.String, patchId: Schema.String, changedIds: Schema.optionalKey(Schema.Array(Schema.String)) },
	SucceededUndoAnnotationPatch: { annotationId: Schema.String },
	FailedUndoAnnotationPatch: { annotationId: Schema.String, reason: Schema.String },
	ClickedReply: { annotationId: Schema.String },
	UpdatedReplyBody: { body: Schema.String },
	ClickedCancelReply: {},
	/** The Reply button, or Cmd/Ctrl+Enter in the reply field. */
	RequestedSubmitReply: { annotationId: Schema.String },
});

export const PromptAnnotationsPaneEvents = UiSchema.TaggedEnum({
	/** A group label was clicked: select its target's node. */
	RequestedSelectNode: { nodeId: Schema.String },
	RequestedResolve: { annotationId: Schema.String },
	RequestedReply: { annotationId: Schema.String, author: Schema.String, body: Schema.String },
});

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

export class RunAnnotationAgent extends Command.Service<RunAnnotationAgent>()("annotate/RunAnnotationAgent", {
	args: { annotationId: Schema.String },
	success: PromptAnnotationsPaneMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const agent = yield* AnnotationAgent;
			return ({ annotationId }) =>
				agent.run(annotationId).pipe(
					Effect.match({
						onSuccess: (result) =>
							result.ok
								? PromptAnnotationsPaneMessage.SucceededRunAnnotationAgent({ annotationId })
								: PromptAnnotationsPaneMessage.FailedRunAnnotationAgent({ annotationId, reason: result.detail }),
						onFailure: (error) =>
							PromptAnnotationsPaneMessage.FailedRunAnnotationAgent({
								annotationId,
								reason: failureText(error, "Failed to run agent."),
							}),
					}),
				);
		}),
	);
}

export class UndoAnnotationPatch extends Command.Service<UndoAnnotationPatch>()("annotate/UndoAnnotationPatch", {
	args: { annotationId: Schema.String, patchId: Schema.String, changedIds: Schema.optionalKey(Schema.Array(Schema.String)) },
	success: PromptAnnotationsPaneMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const agent = yield* AnnotationAgent;
			return ({ annotationId, patchId, changedIds }) =>
				agent.undo(patchId, changedIds).pipe(
					Effect.match({
						onSuccess: (result) =>
							result.ok
								? PromptAnnotationsPaneMessage.SucceededUndoAnnotationPatch({ annotationId })
								: PromptAnnotationsPaneMessage.FailedUndoAnnotationPatch({ annotationId, reason: result.detail }),
						onFailure: (error) =>
							PromptAnnotationsPaneMessage.FailedUndoAnnotationPatch({
								annotationId,
								reason: failureText(error, "Failed to undo patch."),
							}),
					}),
				);
		}),
	);
}

/* ------------------------------------------------------------------ */
/* Derived values                                                      */
/* ------------------------------------------------------------------ */

const danglingCache = new WeakMap<object, WeakMap<object, ReadonlyMap<string, string>>>();

/** annotationId → why its target no longer resolves, cached by document and prompt identity. */
const danglingReasons = (
	annotations: PromptAnnotationsPaneProps["annotations"],
	prompt: PromptDocumentType,
): ReadonlyMap<string, string> => {
	let byPrompt = danglingCache.get(annotations);
	if (byPrompt === undefined) {
		byPrompt = new WeakMap();
		danglingCache.set(annotations, byPrompt);
	}
	const cached = byPrompt.get(prompt);
	if (cached !== undefined) return cached;
	const dangling = promptAnnotationSchema.detectDanglingTargets(annotations, {
		"prompt-node": prompt,
		"prompt-range": prompt,
	});
	const reasons = new Map(dangling.map((entry) => [entry.annotationId, entry.reason]));
	byPrompt.set(prompt, reasons);
	return reasons;
};
type PromptAnnotationsPaneProps = typeof PromptAnnotationsPaneProps.Type;

/** Groups annotations by target, in first-appearance order. */
const groupByTarget = (annotations: ReadonlyArray<PromptAnnotation>) => {
	const groups = new Map<string, Array<PromptAnnotation>>();
	for (const annotation of annotations) {
		const key = promptAnnotationSchema.targetKey(annotation.target);
		const existing = groups.get(key);
		if (existing) existing.push(annotation);
		else groups.set(key, [annotation]);
	}
	return groups;
};

const withoutOne = (ids: ReadonlyArray<string>, id: string) => {
	const index = ids.indexOf(id);
	return index < 0 ? ids : [...ids.slice(0, index), ...ids.slice(index + 1)];
};

const withoutKey = (record: Readonly<Record<string, string>>, key: string) => {
	if (!(key in record)) return record;
	const next = { ...record };
	delete next[key];
	return next;
};

/* ------------------------------------------------------------------ */
/* The panel's primitives, with the annotations package's class strings */
/* ------------------------------------------------------------------ */

const BUTTON_GHOST_XS =
	"inline-flex items-center justify-center whitespace-nowrap font-medium font-sans transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50 h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3";
const BUTTON_DEFAULT_XS =
	"inline-flex items-center justify-center whitespace-nowrap font-medium font-sans transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive bg-primary text-primary-foreground hover:bg-primary/90 h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3";
const BADGE_SECONDARY =
	"inline-flex items-center justify-center rounded-md border border-transparent px-2 py-0.5 text-xs font-medium font-display uppercase tracking-wider w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90";
const BADGE_SECONDARY_GAP =
	"inline-flex items-center justify-center rounded-md border border-transparent px-2 py-0.5 text-xs font-medium font-display uppercase tracking-wider w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90 gap-1";
const BADGE_DESTRUCTIVE_GAP =
	"inline-flex items-center justify-center rounded-md border border-transparent px-2 py-0.5 text-xs font-medium font-display uppercase tracking-wider w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden bg-destructive text-white [a&]:hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60 gap-1";
const BADGE_OUTLINE_GAP =
	"inline-flex items-center justify-center rounded-md border px-2 py-0.5 text-xs font-medium font-display uppercase tracking-wider w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground gap-1";
const REPLY_TEXTAREA =
	"placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/30 border-input field-sizing-content w-full min-w-0 rounded-md border bg-transparent px-3 py-2 transition-[color,box-shadow] outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive min-h-12 resize-none text-xs";

const Button = <M>(h: Html.H<M>, variant: "ghost" | "default") =>
	h.button
		.attr("type", "button")
		.attr("data-slot", "button")
		.attr("data-variant", variant)
		.attr("data-size", "xs")
		.class(variant === "ghost" ? BUTTON_GHOST_XS : BUTTON_DEFAULT_XS);

const Badge = <M>(h: Html.H<M>, variant: "secondary" | "destructive" | "outline", className: string) =>
	h.span.attr("data-slot", "badge").attr("data-variant", variant).class(className);

const ReplyField = Html.ref("ReplyField", "textarea");

const EMPTY_STATE = "No annotations yet. Click a node or select text in the prompt to request a change.";

/* ------------------------------------------------------------------ */
/* The component                                                       */
/* ------------------------------------------------------------------ */

const PromptAnnotationsPaneDef = Html.component({
	name: "PromptAnnotationsPane",
	props: PromptAnnotationsPaneProps,
	model: PromptAnnotationsPaneModel,
	message: PromptAnnotationsPaneMessage,
	events: PromptAnnotationsPaneEvents,
});

const Message = PromptAnnotationsPaneMessage;

const closedReply = { replyingId: null, replyBody: "" } satisfies Partial<PromptAnnotationsPaneModel>;

const paneView = PromptAnnotationsPaneDef.view((h, model) => {
	const { annotations, prompt } = h.props;
	const reasons = danglingReasons(annotations, prompt);
	const groups = groupByTarget(annotations.annotations);
	const running = new Set(model.runningIds);
	const undoing = new Set(model.undoingIds);
	const undone = new Set(model.undoneIds);

	const AnnotationRow = (annotation: PromptAnnotation) => {
		const agentError = model.agentErrors[annotation.id];
		const open = annotation.status === "open";
		const agentRun = annotation.agentRun;
		return h.div
			.key(annotation.id)
			.attrs(placeAttrs("annotation", annotation.id))
			.class("flex flex-col gap-1 rounded-sm border bg-muted/20 p-2")
			.attr("data-plannotator-annotation-id", annotation.id)
			.attr("data-plannotator-annotation-status", annotation.status)
			.children(
				h.div.class("flex items-center justify-between gap-2").children(
					h.div.class("flex items-center gap-1.5 text-xs text-muted-foreground").children(
						h.span.class("font-medium text-foreground").children(annotation.author),
						annotation.intent === "agent-request" &&
							Badge(h, "outline", BADGE_OUTLINE_GAP).children(Icon(h, "Sparkles", { className: "h-3 w-3" }), "Agent request"),
						h.span(new Date(annotation.createdAt).toLocaleString()),
					),
					open &&
						Button(h, "ghost")
							.on("click", Message.ClickedResolve({ annotationId: annotation.id }))
							.children(Icon(h, "Check", { className: "h-3.5 w-3.5" }), "Resolve"),
					annotation.status === "resolved" &&
						Badge(h, "secondary", BADGE_SECONDARY_GAP).children(Icon(h, "Check", { className: "h-3 w-3" }), "Resolved"),
					annotation.intent === "agent-request" &&
						open &&
						!agentRun &&
						h.props.canRunAgent &&
						Button(h, "ghost")
							.disabled(running.has(annotation.id))
							.on("click", Message.ClickedRunAgent({ annotationId: annotation.id }))
							.children(
								Icon(h, "Sparkles", { className: "h-3.5 w-3.5" }),
								running.has(annotation.id) ? "Running..." : "Run agent",
							),
				),
				h.p.class("whitespace-pre-wrap text-sm").children(annotation.body),
				agentRun &&
					h.div.class("flex items-center justify-between gap-2").children(
						h.div.class("text-xs text-muted-foreground").children(`Agent run: ${agentRun.summary}`),
						h.props.canUndoPatch &&
							Button(h, "ghost")
								.disabled(undoing.has(annotation.id) || undone.has(annotation.id))
								.on(
									"click",
									Message.ClickedUndo({
										annotationId: annotation.id,
										patchId: agentRun.patchId,
										...(agentRun.changedIds === undefined ? {} : { changedIds: agentRun.changedIds }),
									}),
								)
								.children(undone.has(annotation.id) ? "Undone" : undoing.has(annotation.id) ? "Undoing..." : "Undo"),
					),
				agentError !== undefined &&
					h.div.class("text-xs text-destructive").attr("data-plannotator-agent-error", "").children(agentError),
				annotation.replies !== undefined &&
					annotation.replies.length > 0 &&
					h.div
						.class("mt-1 flex flex-col gap-1.5 border-l-2 border-border pl-2")
						.style({ marginLeft: "4px", paddingLeft: "8px", borderLeft: "2px solid rgba(128, 128, 128, 0.25)" })
						.attr("data-plannotator-replies", "")
						.children(
							annotation.replies.map((reply) =>
								h.div
									.key(reply.id)
									.class("flex flex-col gap-0.5 rounded-sm bg-muted/20 p-1.5")
									.attr("data-annotation-reply-id", reply.id)
									.children(
										h.div.class("flex items-center gap-1.5 text-[11px] text-muted-foreground").children(
											h.span.class("font-medium text-foreground").children(reply.author),
											h.span(new Date(reply.createdAt).toLocaleString()),
										),
										h.p.class("whitespace-pre-wrap text-xs").children(reply.body),
									),
							),
						),
				open &&
					(model.replyingId === annotation.id
						? h.div.class("flex flex-col gap-1").attr("data-plannotator-reply-composer", "").children(
								h.textarea
									.ref(ReplyField)
									.attr("data-slot", "textarea")
									.class(REPLY_TEXTAREA)
									.attr("rows", "2")
									.attr("placeholder", "Reply...")
									.value(model.replyBody)
									.on("input", ({ value }) => Message.UpdatedReplyBody({ body: value }))
									.on(
										"keydown",
										({ key, meta, ctrl }) =>
											(meta || ctrl) && key === "Enter"
												? Message.RequestedSubmitReply({ annotationId: annotation.id })
												: undefined,
										{ preventDefault: true },
									),
								h.div.class("flex justify-end gap-1").children(
									Button(h, "ghost").on("click", Message.ClickedCancelReply()).children("Cancel"),
									Button(h, "default")
										.attr("data-plannotator-reply-submit", "")
										.disabled(model.replyBody.trim().length === 0)
										.on("click", Message.RequestedSubmitReply({ annotationId: annotation.id }))
										.children("Reply"),
								),
							)
						: h.div.class("flex justify-start").children(
								Button(h, "ghost")
									.attr("data-plannotator-reply-open", "")
									.on("click", Message.ClickedReply({ annotationId: annotation.id }))
									.children("Reply"),
							)),
			);
	};

	return h.div
		.class("flex flex-col gap-4", h.props.className)
		.attr("data-plannotator", "root")
		.children(
			h.div.class("flex flex-col gap-3").attr("data-plannotator", "list").children(
				groups.size === 0 && h.div.class("text-sm text-muted-foreground").children(EMPTY_STATE),
				Array.from(groups.entries()).map(([key, group]) => {
					const openCount = group.filter((annotation) => annotation.status === "open").length;
					const target: PromptAnnotationTarget = group[0]!.target;
					const dangling = group.find((annotation) => reasons.has(annotation.id));
					return h.div
						.key(key)
						.class("flex flex-col gap-2 rounded-md border p-3")
						.attr("data-plannotator-target", key)
						.children(
							h.div.class("flex items-center justify-between gap-2").children(
								h.button
									.attr("type", "button")
									.class("text-left text-xs font-medium text-muted-foreground hover:text-foreground")
									.disabled(dangling !== undefined)
									.on("click", Message.ClickedTarget({ nodeId: target.nodeId }))
									.children(promptAnnotationSchema.targetLabel(target)),
								h.div.class("flex items-center gap-1").children(
									dangling !== undefined &&
										Badge(h, "destructive", BADGE_DESTRUCTIVE_GAP).children(
											Icon(h, "TriangleAlert", { className: "h-3 w-3" }),
											"Target removed",
										),
									openCount > 0 && Badge(h, "secondary", BADGE_SECONDARY).children(`${openCount} open`),
								),
							),
							dangling !== undefined &&
								h.div
									.class("text-xs text-muted-foreground")
									.attr("data-plannotator-dangling-reason", "")
									.children(reasons.get(dangling.id)),
							h.div.class("flex flex-col gap-2").children(group.map(AnnotationRow)),
						);
				}),
			),
		);
});

export const PromptAnnotationsPaneNoDeps = PromptAnnotationsPaneDef.make({
	init: () => ({ runningIds: [], undoingIds: [], undoneIds: [], agentErrors: {}, ...closedReply }),
	update: {
		ClickedTarget: ($, { nodeId }) => $.emit(PromptAnnotationsPaneEvents.RequestedSelectNode({ nodeId })),
		ClickedResolve: ($, { annotationId }) => $.emit(PromptAnnotationsPaneEvents.RequestedResolve({ annotationId })),
		ClickedRunAgent: ($, { annotationId }) =>
			$.evolve({ runningIds: (ids) => [...ids, annotationId], agentErrors: (errors) => withoutKey(errors, annotationId) })
				.run(RunAnnotationAgent.make({ annotationId })),
		SucceededRunAnnotationAgent: ($, { annotationId }) =>
			$.evolve({ runningIds: (ids) => withoutOne(ids, annotationId) }),
		FailedRunAnnotationAgent: ($, { annotationId, reason }) =>
			$.evolve({
				runningIds: (ids) => withoutOne(ids, annotationId),
				agentErrors: (errors) => ({ ...errors, [annotationId]: reason }),
			}),
		ClickedUndo: ($, { annotationId, patchId, changedIds }) =>
			$.evolve({ undoingIds: (ids) => [...ids, annotationId], agentErrors: (errors) => withoutKey(errors, annotationId) })
				.run(UndoAnnotationPatch.make({ annotationId, patchId, ...(changedIds === undefined ? {} : { changedIds }) })),
		SucceededUndoAnnotationPatch: ($, { annotationId }) =>
			$.evolve({
				undoingIds: (ids) => withoutOne(ids, annotationId),
				undoneIds: (ids) => (ids.includes(annotationId) ? ids : [...ids, annotationId]),
			}),
		FailedUndoAnnotationPatch: ($, { annotationId, reason }) =>
			$.evolve({
				undoingIds: (ids) => withoutOne(ids, annotationId),
				agentErrors: (errors) => ({ ...errors, [annotationId]: reason }),
			}),
		ClickedReply: ($, { annotationId }) =>
			$.evolve({ replyingId: annotationId, replyBody: "" }).run(HtmlCommand.Focus.make({ ref: ReplyField }).pipe(Command.asNoop)),
		UpdatedReplyBody: ($, { body }) => $.evolve({ replyBody: body }),
		ClickedCancelReply: ($) => $.evolve(closedReply),
		RequestedSubmitReply: ($, { annotationId }) => {
			const body = $.model.replyBody.trim();
			if (body.length === 0 || $.model.replyingId !== annotationId) return $.model;
			return $.evolve(closedReply).emit(
				PromptAnnotationsPaneEvents.RequestedReply({ annotationId, author: $.props.author ?? "you", body }),
			);
		},
	},
	view: paneView,
});

/** The pane with its Commands; the parent provides `AnnotationAgent`. */
export const PromptAnnotationsPane = PromptAnnotationsPaneNoDeps.pipe(
	Component.provide(Layer.merge(RunAnnotationAgent.layer, UndoAnnotationPatch.layer)),
);
