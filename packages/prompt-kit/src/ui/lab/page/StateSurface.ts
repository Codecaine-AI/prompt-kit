// Read-only STATE surface: the rendered state document for the active fixture
// on the same document surface style as the context preview (shared editor
// background, PromptView rendering, native selection/copy only). The fixture
// list and the outline live in the dock — this surface is only the buffer.
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { EDITOR_COLORS, EDITOR_METRICS } from "../../surface/editor-surface";
import { PromptView } from "../../view/PromptView";

/** One selectable state fixture in the dock's FIXTURE zone. */
export const LabFixture = Schema.Struct({ id: Schema.String, label: Schema.String });
export type LabFixture = typeof LabFixture.Type;

/**
 * The STATE view's host contract. When present the dock's view switcher gains
 * a `state` entry; the surface renders `renderedState` read-only for the
 * active fixture (null = loading/none). The host hears a fixture pick from
 * the dock's PanelFixtureList.
 */
export const LabStateZone = Schema.Struct({
	fixtures: Schema.Array(LabFixture),
	activeFixtureId: Schema.NullOr(Schema.String),
	/** Rendered state document for the active fixture; null = loading/none. */
	renderedState: Schema.NullOr(Schema.String),
});
export type LabStateZone = typeof LabStateZone.Type;

/** The scroller and column a read-only lab surface shares with the others. */
export const ReadOnlyDocument = <M>(h: Html.H<M>, scroll: string) =>
	h.div
		.attr("data-context-scroll", scroll)
		.class("min-h-0 min-w-0 flex-1 overflow-auto")
		.style({
			// The lab's floating glass reserves space inside the scroller
			// (scrollbar stays at the region's far right).
			paddingRight: "var(--prompt-editor-reserved-right, 0px)",
			transition: "padding-right var(--ds-motion-duration-slow) var(--ds-motion-easing-emphasized)",
		});

/** The column inside a read-only scroller: the editor's type and content cap. */
export const ReadOnlyColumn = <M>(h: Html.H<M>) =>
	h.div.style({
		// Same breathing room the editor gives line 1 / the last line. The
		// editor's own type on the column so the `ch`-based cap resolves in
		// editor characters (PromptView re-applies its type inside), keeping
		// this column the exact width of the SYSTEM one — left-justified at
		// the shared margins.
		paddingBlock: EDITOR_METRICS.lineHeight,
		fontFamily: EDITOR_METRICS.fontFamily,
		fontSize: EDITOR_METRICS.fontSize,
		maxWidth: EDITOR_METRICS.contentWidth,
		marginInline: "var(--prompt-editor-margin-left, 0px) auto",
		marginTop: "var(--prompt-editor-margin-top, 0px)",
	});

/** The surface's frame: the editor background, full height, mono type. */
export const ReadOnlySurface = <M>(h: Html.H<M>) =>
	h.div.class("flex h-full min-h-0 min-w-0 flex-1 flex-col font-mono").style({ background: EDITOR_COLORS.bg });

/** The centred muted line a read-only surface shows when it has nothing to render. */
export const ReadOnlyEmpty = <M>(h: Html.H<M>, text: string) =>
	h.div
		.class("flex min-h-0 flex-1 items-center justify-center p-6")
		.children(
			h.p
				.class(
					"max-w-64 text-center text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-reading)] text-muted-foreground/70",
				)
				.children(text),
		);

export const StateSurface = <M>(h: Html.H<M>, options: { readonly stateZone: LabStateZone }) => {
	const { stateZone } = options;
	const rendered = stateZone.renderedState ?? "";
	return ReadOnlySurface(h).children(
		rendered.trim().length > 0
			? ReadOnlyDocument(h, "state").children(
					ReadOnlyColumn(h).children(
						PromptView(h, { key: "state", props: { content: rendered, title: "State", bare: true, inheritStyle: true } }),
					),
				)
			: ReadOnlyEmpty(
					h,
					stateZone.fixtures.length === 0
						? "No state fixtures for this agent."
						: stateZone.renderedState === null
							? "No rendered state for this fixture yet."
							: "The rendered state for this fixture is empty.",
				),
	);
};
