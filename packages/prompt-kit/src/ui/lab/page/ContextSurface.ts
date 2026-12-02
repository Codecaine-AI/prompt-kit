// Read-only CONTEXT surface: the assembled context preview rendered on the
// shared editor surface (same gutter, grid, zebra tokens, and opportunistic
// XML highlighting as the prompt views) via PromptView. Read-only means no
// hover/insert/drag affordances — native selection/copy only, and the
// rendered text stays byte-exact. The context token count surfaces in the lab
// statusbar, not here.
//
// It carries the same wayfinding column as the SYSTEM view: the outline is a
// map of the document, not an editing affordance, so a read-only surface
// wants it just as much. Entries are recovered from the rendered string (no
// document model here) and click scrolls the buffer — nothing writes.
import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

import { type OutlineSection, SectionOutline } from "../../editor/buffer/SectionOutline";
import { EDITOR_COLORS, EDITOR_METRICS, LINE_HEIGHT_PX } from "../../surface/editor-surface";
import { PromptView } from "../../view/PromptView";
import { contextOutlineSections } from "./context-outline";
import { ReadOnlyEmpty } from "./StateSurface";

export const LabContextPreview = Schema.Struct({
	renderedContext: Schema.optionalKey(Schema.NullOr(Schema.String)),
	inputs: Schema.optionalKey(
		Schema.Array(Schema.Struct({ loaderKind: Schema.String, inputRef: Schema.String, status: Schema.String, bytes: Schema.Number })),
	),
	modulePath: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type LabContextPreview = typeof LabContextPreview.Type;

const ContextSurfaceProps = Schema.Struct({
	context: Schema.optionalKey(LabContextPreview),
	/** Geometric guard from the host: below the lab's breakpoint, no column. Default true. */
	showOutline: Schema.optionalKey(Schema.Boolean),
});

/** A click's scroll request: the row to bring to the top, and which click asked. */
const ScrollRequest = Schema.Struct({ row: Schema.Number, click: Schema.Number });

const ContextSurfaceModel = Schema.Struct({
	activeRow: Schema.NullOr(Schema.Number),
	scroll: Schema.NullOr(ScrollRequest),
});

const ContextSurfaceMessage = UiSchema.TaggedEnum({
	ClickedSection: { row: Schema.Number },
	ScrolledToSection: { row: Schema.NullOr(Schema.Number) },
});

const sectionsCache = new Map<string, ReadonlyArray<OutlineSection>>();
/** One entry per top-level open tag plus its depth-1 children, names only; the last text's result is kept. */
const sectionsOf = (rendered: string): ReadonlyArray<OutlineSection> => {
	const cached = sectionsCache.get(rendered);
	if (cached !== undefined) return cached;
	const sections = rendered.trim().length > 0 ? contextOutlineSections(rendered) : [];
	sectionsCache.clear();
	sectionsCache.set(rendered, sections);
	return sections;
};

/**
 * Scroll tracking mirrors the editor's: the active entry is the last section
 * whose open tag sits at or above the top of the viewport (a two-line grace),
 * snapping to the last section at the bottom of the scroller. Rects, not
 * offsets — rows live inside PromptView's own positioned wrapper. Rows are
 * addressed by the `data-prompt-row` stamp PromptView puts on each line. A
 * new click request scrolls its row to one line below the top edge.
 */
export const TrackContextSection = Mount.makeStream(
	"TrackContextSection",
	{ args: { rows: Schema.Array(Schema.Number), tracking: Schema.Boolean, scroll: Schema.NullOr(ScrollRequest) } },
	(scroller: HTMLElement, first, changes) =>
		Stream.callback<number | null>((queue) =>
			Effect.gen(function* () {
				let current = first;
				let lastClick = first.scroll?.click ?? 0;
				const rowElement = (row: number) => scroller.querySelector<HTMLElement>(`[data-prompt-row="${row}"]`);
				const report = () => {
					const { rows, tracking } = current;
					if (!tracking || rows.length === 0) return Queue.offerUnsafe(queue, null);
					const threshold = scroller.getBoundingClientRect().top + LINE_HEIGHT_PX * 2;
					let active = rows[0] ?? null;
					for (const row of rows) {
						const element = rowElement(row);
						if (element && element.getBoundingClientRect().top <= threshold) active = row;
					}
					if (
						scroller.scrollHeight > scroller.clientHeight &&
						scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
					) {
						active = rows[rows.length - 1] ?? active;
					}
					Queue.offerUnsafe(queue, active);
				};
				const onScroll = () => {
					if (current.tracking) report();
				};
				scroller.addEventListener("scroll", onScroll, { passive: true });
				yield* Effect.addFinalizer(() => Effect.sync(() => scroller.removeEventListener("scroll", onScroll)));
				yield* Stream.runForEach(changes, (next) =>
					Effect.sync(() => {
						const trackingChanged = next.tracking !== current.tracking || next.rows.join() !== current.rows.join();
						current = next;
						if (next.scroll !== null && next.scroll.click !== lastClick) {
							lastClick = next.scroll.click;
							const element = rowElement(next.scroll.row);
							if (element) {
								// Land the open tag one line below the top edge, the same
								// breathing the buffer's first line gets from its top padding.
								const top =
									element.getBoundingClientRect().top -
									scroller.getBoundingClientRect().top +
									scroller.scrollTop -
									LINE_HEIGHT_PX;
								if (typeof scroller.scrollTo === "function") {
									scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
								} else {
									element.scrollIntoView?.({ block: "start", behavior: "smooth" });
								}
							}
						} else if (trackingChanged || next === first) {
							report();
						}
					}),
				).pipe(Effect.forkScoped);
			}),
		),
);

const ContextSurfaceDef = Html.component({
	name: "ContextSurface",
	props: ContextSurfaceProps,
	model: ContextSurfaceModel,
	message: ContextSurfaceMessage,
});

export const ContextSurface = ContextSurfaceDef.make({
	init: () => ({ activeRow: null, scroll: null }),
	update: {
		// Clicking is the selection here — mark it immediately rather than
		// waiting on a smooth scroll to settle.
		ClickedSection: ($, { row }) =>
			$.evolve({ activeRow: row, scroll: { row, click: ($.model.scroll?.click ?? 0) + 1 } }),
		ScrolledToSection: ($, { row }) => $.evolve({ activeRow: row }),
	},
	view: (h, model) => {
		const context = h.props.context;
		const rendered = context?.renderedContext ?? "";
		const hasContent = rendered.trim().length > 0;
		const sections = hasContent ? sectionsOf(rendered) : [];
		const outlineShown = (h.props.showOutline ?? true) && sections.length > 0;
		return h.div
			.class("flex h-full min-h-0 min-w-0 flex-1 flex-col font-mono")
			.style({ background: EDITOR_COLORS.bg })
			.children(
				hasContent
					? h.div.class("flex min-h-0 min-w-0 flex-1").children(
							h.div
								.attr("data-context-scroll", "context")
								.class("min-h-0 min-w-0 flex-1 overflow-auto")
								.style({
									// The lab's floating glass reserves space inside the scroller
									// (scrollbar stays at the region's far right).
									paddingRight: "var(--prompt-editor-reserved-right, 0px)",
									transition: "padding-right var(--ds-motion-duration-slow) var(--ds-motion-easing-emphasized)",
									// Alongside the column the buffer stops at the content width,
									// so the outline hugs the text instead of stranding canvas.
									maxWidth: outlineShown && EDITOR_METRICS.contentWidth,
								})
								.onMount(
									TrackContextSection({
										rows: sections.map((section) => section.row),
										tracking: outlineShown,
										scroll: model.scroll,
									}).pipe(Mount.map((row) => ContextSurfaceMessage.ScrolledToSection({ row }))),
								)
								.children(
									// Same breathing room the editor gives line 1 / the last line,
									// in the editor's own type so the `ch`-based cap resolves in
									// editor characters, keeping this column the exact width of
									// the SYSTEM one — left-justified at the shared margins.
									h.div
										.style({
											paddingBlock: EDITOR_METRICS.lineHeight,
											fontFamily: EDITOR_METRICS.fontFamily,
											fontSize: EDITOR_METRICS.fontSize,
											maxWidth: EDITOR_METRICS.contentWidth,
											marginInline: "var(--prompt-editor-margin-left, 0px) auto",
											marginTop: "var(--prompt-editor-margin-top, 0px)",
										})
										.children(
											PromptView(h, {
												key: "context",
												props: { content: rendered, title: "Context", bare: true, inheritStyle: true, highlightJson: true },
											}),
										),
								),
							outlineShown &&
								SectionOutline(h, {
									sections,
									activeRow: model.activeRow,
									onSelect: (section) => ContextSurfaceMessage.ClickedSection({ row: section.row }),
								}),
						)
					: ReadOnlyEmpty(
							h,
							context?.modulePath
								? "The context preview could not be assembled for this agent."
								: "This agent has no context module.",
						),
			);
	},
});

