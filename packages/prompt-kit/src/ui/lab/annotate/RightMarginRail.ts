// NOTION-STYLE MARGIN COMMENTS (2026-08-04 redesign): every block with open
// comments grows a small count bubble at the RIGHT EDGE of the content
// column, vertically aligned with the block's first row. Absolute
// positioning keeps them out of the flow (nothing shifts). Hover lists the
// threads; click selects the block. AI state ONLY (2026-08-05): edit mode
// stays clean of the annotation layer.
//
// Placement: the rail's root is a `display: contents` div, so its bubbles
// position against the element it is placed in. Place it INSIDE the editor's
// [data-prompt-flow-rows] element (the positioned rows container), so the
// bubbles ride the scroll with the text. Its Mount measures each group's
// first row there (`offsetTop`), again whenever the rows change or the
// container resizes.
import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { Icon } from "../../icons";

/** One open comment/request, reduced to what the bubble popover shows. */
export const CommentIndicatorThread = Schema.Struct({
	key: Schema.String,
	/** Queue alias (session) or author (store annotations). */
	label: Schema.String,
	body: Schema.String,
	/** Agent-authored — rendered with ✎ instead of 💬. */
	agent: Schema.Boolean,
});
export type CommentIndicatorThread = typeof CommentIndicatorThread.Type;

export const CommentIndicatorGroup = Schema.Struct({
	nodeId: Schema.String,
	/** First row of the block's rendered extent (index into the line model). */
	row: Schema.Number,
	threads: Schema.Array(CommentIndicatorThread),
});
export type CommentIndicatorGroup = typeof CommentIndicatorGroup.Type;

const RightMarginRailProps = Schema.Struct({ groups: Schema.Array(CommentIndicatorGroup) });

const RightMarginRailModel = Schema.Struct({
	/** Each group's first-row offsetTop in the rows container, by node id. */
	tops: Schema.Record(Schema.String, Schema.Number),
	hoverNodeId: Schema.NullOr(Schema.String),
});
type RightMarginRailModel = typeof RightMarginRailModel.Type;

const RightMarginRailMessage = UiSchema.TaggedEnum({
	MeasuredRowTops: { tops: Schema.Record(Schema.String, Schema.Number) },
	EnteredIndicator: { nodeId: Schema.String },
	LeftIndicator: { nodeId: Schema.String },
	ClickedIndicator: { nodeId: Schema.String, threadKey: Schema.String },
});
type RightMarginRailMessage = typeof RightMarginRailMessage.Type;

export const RightMarginRailEvents = UiSchema.TaggedEnum({
	/** Select the node and highlight its first thread. */
	RequestedSelect: { nodeId: Schema.String, threadKey: Schema.String },
	/** Light the bubble's block in the document, or none. */
	RequestedHighlight: { nodeId: Schema.NullOr(Schema.String) },
});
export type RightMarginRailEvents = typeof RightMarginRailEvents.Type;

const RowAnchor = Schema.Struct({ nodeId: Schema.String, row: Schema.Number });

/**
 * Measures each group's first row (`[data-row-index]`) in the enclosing
 * [data-prompt-flow-rows] element (or the element the rail sits in). Rows sit in normal flow inside the (relative) rows container,
 * so offsetTop is already container-relative and wrapped rows measure true.
 */
export const MeasureRowTops = Mount.makeStream(
	"MeasureRowTops",
	{ args: { rows: Schema.Array(RowAnchor) } },
	(node: HTMLElement, first, changes) =>
		Stream.callback<Record<string, number>>((queue) =>
			Effect.gen(function* () {
				const container = node.closest<HTMLElement>("[data-prompt-flow-rows]") ?? node.parentElement ?? node;
				let rows = first.rows;
				const measure = () => {
					const tops: Record<string, number> = {};
					for (const { nodeId, row } of rows) {
						const element = container.querySelector<HTMLElement>(`[data-row-index="${row}"]`);
						if (element) tops[nodeId] = element.offsetTop;
					}
					Queue.offerUnsafe(queue, tops);
				};
				const view = node.ownerDocument.defaultView;
				if (view !== null && typeof view.ResizeObserver === "function") {
					const observer = new view.ResizeObserver(measure);
					observer.observe(container);
					yield* Effect.addFinalizer(() => Effect.sync(() => observer.disconnect()));
				}
				yield* Stream.runForEach(changes, (next) =>
					Effect.sync(() => {
						rows = next.rows;
						measure();
					}),
				).pipe(Effect.forkScoped);
			}),
		),
);

const RightMarginRailDef = Html.component({
	name: "RightMarginRail",
	props: RightMarginRailProps,
	model: RightMarginRailModel,
	message: RightMarginRailMessage,
	events: RightMarginRailEvents,
});

/** React's style rule for a number: 0 stays unitless, anything else takes px. */
const px = (value: number) => (value === 0 ? "0" : `${value}px`);

export const RightMarginRail = RightMarginRailDef.make({
	init: () => ({ tops: {}, hoverNodeId: null }),
	update: {
		MeasuredRowTops: ($, { tops }) => $.evolve({ tops }),
		EnteredIndicator: ($, { nodeId }) =>
			$.evolve({ hoverNodeId: nodeId }).emit(RightMarginRailEvents.RequestedHighlight({ nodeId })),
		LeftIndicator: ($, { nodeId }) =>
			$.evolve({ hoverNodeId: (current) => (current === nodeId ? null : current) }).emit(
				RightMarginRailEvents.RequestedHighlight({ nodeId: null }),
			),
		ClickedIndicator: ($, { nodeId, threadKey }) => $.emit(RightMarginRailEvents.RequestedSelect({ nodeId, threadKey })),
	},
	view: (h, model) =>
		h.div
			.style({ display: "contents" })
			.onMount(
				MeasureRowTops({ rows: h.props.groups.map(({ nodeId, row }) => ({ nodeId, row })) }).pipe(
					Mount.map((tops) => RightMarginRailMessage.MeasuredRowTops({ tops })),
				),
			)
			.children(
				h.props.groups.map((group) => {
					const count = group.threads.length;
					const first = group.threads[0];
					return h.div
						.key(group.nodeId)
						.attr("data-lab-comment-indicator", group.nodeId)
						.class("absolute z-[var(--ds-z-raised)]")
						// The content column's free right margin: a negative right offset
						// sits the bubble past the column's edge, CLEAR of the targeting
						// ring's dotted border (+3px outset) with breathing room.
						.style({ right: "-52px", top: px(model.tops[group.nodeId] ?? 0) })
						.on("pointerenter", RightMarginRailMessage.EnteredIndicator({ nodeId: group.nodeId }))
						.on("pointerleave", RightMarginRailMessage.LeftIndicator({ nodeId: group.nodeId }))
						.children(
							h.button
								.attr("type", "button")
								.attr("aria-label", `${count} ${count === 1 ? "comment" : "comments"} on ${group.nodeId}`)
								.on("click", () =>
									first === undefined
										? undefined
										: RightMarginRailMessage.ClickedIndicator({ nodeId: group.nodeId, threadKey: first.key }),
								)
								.class(
									"flex items-center gap-1 rounded-full border border-border/50 bg-card/80 px-1.5 py-0.5 text-[length:var(--ds-font-size-micro)] tabular-nums text-muted-foreground/60 transition-colors hover:border-border hover:text-foreground",
								)
								.children(Icon(h, "MessageSquare", { size: 11 }), String(count)),
							model.hoverNodeId === group.nodeId &&
								h.div
									.attr("data-lab-comment-popover", group.nodeId)
									.class(
										"absolute right-0 top-full z-30 mt-1 flex w-60 flex-col gap-1 rounded-[var(--ds-radius-base)] border border-border bg-card p-2 shadow-[shadow:var(--ds-shadow-glass)]",
									)
									.children(
										group.threads.map((thread) =>
											h.p
												.key(thread.key)
												.class(
													"flex items-baseline gap-1.5 text-[length:var(--ds-font-size-ui-2xs)] leading-[var(--ds-line-height-ui)] text-muted-foreground",
												)
												.children(
													Icon(h, thread.agent ? "Pencil" : "MessageSquare", {
														size: 10,
														className: "shrink-0 translate-y-px",
													}),
													h.span.class("shrink-0 text-foreground/80").children(thread.label),
													h.span.class("min-w-0 truncate").children(thread.body.split("\n", 1)[0] ?? ""),
												),
										),
									),
						);
				}),
			),
});

