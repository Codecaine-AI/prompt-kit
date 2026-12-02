/**
 * TrackLab: the lab root's one Mount. It reports what only the DOM knows
 * about the whole lab:
 *
 * - `Resized`: whether the lab is wide enough to keep its dock in the
 *   document's margin (DOCK_MARGIN_MIN_WIDTH), now and on every resize.
 * - `Spied`: the outline's active row. It is the last section whose anchor
 *   row sits at or above the top of the active view's scroller (a two-line
 *   grace), and the last section at the bottom of the scroller. Rects, not
 *   offsets: rows live inside each surface's own positioned wrappers.
 * - `Pressed`: the lab's keyboard shortcuts, heard on the document. Cmd/Ctrl+Z
 *   and Cmd/Ctrl+Shift+Z undo and redo, Cmd/Ctrl+S saves, Escape leaves the
 *   mode or folds the outline. A click on a control that then unmounts leaves
 *   focus on <body>, outside the lab, so an element handler would stop
 *   hearing at the moment the user reaches for undo. The guard keeps the
 *   shortcut scoped: it runs for a key pressed inside the lab, or while
 *   nothing holds focus.
 *
 * It also carries out a scroll request (`scroll`): each new `click` scrolls
 * the row of that view to one line below the scroller's top edge. A request
 * with `pin` holds the active row on that row while the smooth scroll moves,
 * and the spy reads again once scrolling settles.
 */
import { Mount, UiSchema } from "@effect/ui";
import { Effect, Queue, Schema, Stream } from "effect";
import { LINE_HEIGHT_PX } from "../surface/editor-surface";
import { LabView } from "./glass/zones";

/**
 * Below this lab width the dock leaves the margin: the column stops
 * centering and the dock becomes a bordered right column.
 */
const DOCK_MARGIN_MIN_WIDTH = 1280;

/**
 * DOM anchors the dock outline steers by, per view. Each surface stamps its
 * own scroller and rows; both resolve at use, so nothing holds an element
 * across a view switch.
 */
const OUTLINE_ANCHORS: Record<LabView, { readonly scroller: string; readonly row: (row: number) => string }> = {
	system: { scroller: '[data-prompt-flow-scroll="xml"]', row: (row) => `[data-row-index="${row}"]` },
	context: { scroller: '[data-context-scroll="context"]', row: (row) => `[data-prompt-row="${row}"]` },
	state: { scroller: '[data-context-scroll="state"]', row: (row) => `[data-prompt-row="${row}"]` },
	tools: { scroller: '[data-context-scroll="tools"]', row: (row) => `[data-prompt-row="${row}"]` },
};

/** A scroll request: the row of `view` to bring up, and which click asked. */
export const LabScrollRequest = Schema.Struct({
	view: LabView,
	row: Schema.Number,
	/** Hold the outline's active row on `row` while the scroll moves. */
	pin: Schema.Boolean,
	click: Schema.Number,
});
export type LabScrollRequest = typeof LabScrollRequest.Type;

export const LabShortcut = Schema.Literals(["Undo", "Redo", "Save", "Escape"]);
export type LabShortcut = typeof LabShortcut.Type;

export const LabSignal = UiSchema.TaggedEnum({
	Resized: { wide: Schema.Boolean },
	Spied: { row: Schema.NullOr(Schema.Number) },
	Pressed: { shortcut: LabShortcut },
});
export type LabSignal = typeof LabSignal.Type;

const TrackLabArgs = {
	/** The view on screen: its scroller is the one the spy reads. */
	view: LabView,
	/** The anchor row of each outline section of that view, in order. */
	rows: Schema.Array(Schema.Number),
	scroll: Schema.NullOr(LabScrollRequest),
	/** The system view is on screen: undo, redo and save apply. */
	system: Schema.Boolean,
	/** What Escape would do now. "None": Escape is left alone. */
	escape: Schema.Literals(["Mode", "Outline", "None"]),
};

const PIN_SETTLE_MS = 120;

export const TrackLab = Mount.makeStream("TrackLab", { args: TrackLabArgs }, (root: HTMLElement, first, changes) =>
	Stream.callback<LabSignal>((queue) =>
		Effect.gen(function* () {
			const document = root.ownerDocument;
			const view = document.defaultView;
			let args = first;
			let lastClick = first.scroll?.click ?? 0;
			let spied: number | null | undefined;
			let pinned: { readonly row: number; timer: number | null } | null = null;
			let started = false;
			// A surface that mounts after the lab has no scroller yet: look again for a few frames.
			let retries = 0;
			let frame: number | null = null;

			const scrollerOf = (labView: LabView) => root.querySelector<HTMLElement>(OUTLINE_ANCHORS[labView].scroller);
			const report = (row: number | null) => {
				if (row === spied) return;
				spied = row;
				Queue.offerUnsafe(queue, LabSignal.Spied({ row }));
			};
			const dropPin = () => {
				if (pinned !== null && pinned.timer !== null) view?.clearTimeout(pinned.timer);
				pinned = null;
			};
			const settleLater = () => {
				const held = pinned;
				if (held === null || view === null) return;
				if (held.timer !== null) view.clearTimeout(held.timer);
				held.timer = view.setTimeout(() => {
					if (pinned !== held) return;
					pinned = null;
					spy();
				}, PIN_SETTLE_MS);
			};
			const spy = () => {
				const scroller = scrollerOf(args.view);
				const rows = args.rows;
				const firstRow = rows[0];
				if (scroller === null && firstRow !== undefined && view !== null && retries < 8 && frame === null) {
					retries += 1;
					frame = view.requestAnimationFrame(() => {
						frame = null;
						spy();
					});
				}
				if (scroller === null || firstRow === undefined) return report(null);
				// A clicked row stays the active one while its smooth scroll moves.
				if (pinned !== null) return settleLater();
				const anchors = OUTLINE_ANCHORS[args.view];
				const threshold = scroller.getBoundingClientRect().top + LINE_HEIGHT_PX * 2;
				let active = firstRow;
				for (const row of rows) {
					const element = scroller.querySelector<HTMLElement>(anchors.row(row));
					if (element !== null && element.getBoundingClientRect().top <= threshold) active = row;
				}
				if (
					scroller.scrollHeight > scroller.clientHeight &&
					scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
				) {
					active = rows[rows.length - 1] ?? active;
				}
				report(active);
			};
			const scrollTo = (request: LabScrollRequest) => {
				if (request.pin) {
					dropPin();
					pinned = { row: request.row, timer: null };
					// The lab marked the clicked row active itself.
					spied = request.row;
					settleLater();
				}
				const anchors = OUTLINE_ANCHORS[request.view];
				const scroller = scrollerOf(request.view);
				const element = scroller?.querySelector<HTMLElement>(anchors.row(request.row)) ?? null;
				if (scroller === null || element === null) return;
				// Land the anchor one line below the top edge, the same breathing
				// the buffer's first line gets from its top padding.
				const top =
					element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - LINE_HEIGHT_PX;
				if (typeof scroller.scrollTo === "function") scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
				else element.scrollIntoView?.({ block: "start", behavior: "smooth" });
			};

			// Scroll events do not bubble: the root hears every scroller in the capture phase.
			const onScroll = (event: Event) => {
				if (event.target === scrollerOf(args.view)) spy();
			};
			const onScrollEnd = (event: Event) => {
				if (pinned === null || event.target !== scrollerOf(args.view)) return;
				dropPin();
				spy();
			};
			root.addEventListener("scroll", onScroll, true);
			root.addEventListener("scrollend", onScrollEnd, true);

			const onKey = (event: KeyboardEvent) => {
				const target = event.target as Node | null;
				const inside = target !== null && typeof target.nodeType === "number" && root.contains(target);
				const active = document.activeElement;
				if (!inside && active !== null && active !== document.body) return;
				if (event.key === "Escape") {
					// An open composer, a tooltip or an editor that took the key owns it.
					if (event.defaultPrevented || args.escape === "None") return;
					event.preventDefault();
					Queue.offerUnsafe(queue, LabSignal.Pressed({ shortcut: "Escape" }));
					return;
				}
				if (!(event.metaKey || event.ctrlKey)) return;
				const key = event.key.toLowerCase();
				if (key === "s") {
					event.preventDefault();
					if (args.system) Queue.offerUnsafe(queue, LabSignal.Pressed({ shortcut: "Save" }));
					return;
				}
				if (key !== "z" || !args.system) return;
				event.preventDefault();
				Queue.offerUnsafe(queue, LabSignal.Pressed({ shortcut: event.shiftKey ? "Redo" : "Undo" }));
			};
			document.addEventListener("keydown", onKey);

			let observer: ResizeObserver | undefined;
			if (view !== null && typeof view.ResizeObserver !== "undefined") {
				let wide: boolean | undefined;
				const measure = () => {
					const next = root.clientWidth >= DOCK_MARGIN_MIN_WIDTH;
					if (next === wide) return;
					wide = next;
					Queue.offerUnsafe(queue, LabSignal.Resized({ wide: next }));
				};
				measure();
				observer = new view.ResizeObserver(measure);
				observer.observe(root);
			}

			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					root.removeEventListener("scroll", onScroll, true);
					root.removeEventListener("scrollend", onScrollEnd, true);
					document.removeEventListener("keydown", onKey);
					observer?.disconnect();
					if (frame !== null) view?.cancelAnimationFrame(frame);
					dropPin();
				}),
			);

			yield* Stream.runForEach(changes, (next) =>
				Effect.sync(() => {
					const moved =
						next.view !== args.view ||
						next.rows.length !== args.rows.length ||
						next.rows.some((row, index) => row !== args.rows[index]);
					const initial = !started;
					started = true;
					args = next;
					// A new view or new sections end a pin: its row may be gone.
					if (moved) {
						dropPin();
						retries = 0;
					}
					if (next.scroll !== null && next.scroll.click !== lastClick) {
						lastClick = next.scroll.click;
						scrollTo(next.scroll);
						return;
					}
					if (moved || initial) spy();
				}),
			).pipe(Effect.forkScoped);
		}),
	),
);
