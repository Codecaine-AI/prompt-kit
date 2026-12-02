// Slice: the mode as a TEMPERATURE, not a gesture. Entering annotate mode
// moves nothing and resizes nothing — one restrained desaturated violet
// appears in two places at once:
//
//   (a) the dock's hairlines and zone micro-headers tint toward it,
//   (b) the target rows of in-flight work shimmer where the work is happening.
//
// Retired: the status chip (its breathing dot lives in the glass panel's AI
// tab now) and the far-left edge line (2026-08-05 — read as stray chrome).
import { Component, Mount } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";

/**
 * The mode's hue, one step off the surface's tag purple, behind host-
 * overridable custom properties like every other colour in the lab.
 */
export const ANNOTATE_COLORS = {
	accent: "var(--prompt-annotate-accent, #8A7AB0)",
	accentLit: "var(--prompt-annotate-accent-lit, #AD9DD0)",
	accentDim: "var(--prompt-annotate-accent-dim, #7A6D98)",
	line: "var(--prompt-annotate-line, rgb(138 122 176 / 0.26))",
	wash: "var(--prompt-annotate-wash, rgb(138 122 176 / 0.075))",
	fill: "var(--prompt-annotate-fill, rgb(138 122 176 / 0.055))",
	panel: "var(--prompt-editor-panel-bg, #181818)",
} as const;

/**
 * Signal (a) + (b): the dock tint and the working shimmer, as one stylesheet
 * mounted only while the mode is on.
 *
 * The shimmer is keyed on `data-row-index` rather than the node id because
 * prompt node ids are user-editable and may carry selector metacharacters;
 * row indices are integers the lab already derives from the line model.
 * `!important` is required (not decorative): `XmlRow` paints its zebra tint
 * through the inline `background` SHORTHAND, which would otherwise reset the
 * gradient this rule installs.
 */
function annotateAmbientCss(shimmerRows: readonly number[]): string {
	const rowSelector = shimmerRows
		.map(
			(row) =>
				`[data-annotation-targeting="true"] [data-row-index="${row}"]`,
		)
		.join(",\n  ");
	return `
  @keyframes prompt-annotate-shimmer {
    from { background-position: -130% 0; }
    to   { background-position: 230% 0; }
  }
  @keyframes prompt-annotate-breathe {
    0%, 100% { opacity: 0.3; transform: scale(0.82); }
    50%      { opacity: 1;   transform: scale(1); }
  }
  [data-lab-dock][data-lab-annotating="true"] [data-lab-zone] {
    border-bottom-color: ${ANNOTATE_COLORS.line};
  }
  [data-lab-dock][data-lab-annotating="true"] [data-lab-zone-header] {
    color: ${ANNOTATE_COLORS.accentDim};
  }
${
	rowSelector
		? `  ${rowSelector} {
    background-image: linear-gradient(100deg,
      color-mix(in srgb, ${ANNOTATE_COLORS.accent} 0%, transparent) 22%,
      color-mix(in srgb, ${ANNOTATE_COLORS.accent} 19%, transparent) 46%,
      color-mix(in srgb, ${ANNOTATE_COLORS.accent} 5%, transparent) 58%,
      color-mix(in srgb, ${ANNOTATE_COLORS.accent} 0%, transparent) 76%) !important;
    background-size: 230% 100% !important;
    background-repeat: no-repeat !important;
    animation: prompt-annotate-shimmer 1.6s linear infinite !important;
    box-shadow: inset 2px 0 0 ${ANNOTATE_COLORS.accent};
  }`
		: ""
}
  @media (prefers-reduced-motion: reduce) {
    [data-lab-annotate-chip] [data-lab-annotate-dot],
    [data-annotation-targeting="true"] [data-row-index] {
      animation: none !important;
    }
  }
`;
}

/**
 * Effect UI has no `<style>` element, so a lab stylesheet rides a Mount: it
 * adds a `<style>` to the document head (with `data-lab-style` set to `name`)
 * while its element lives, and keeps its text equal to `css`.
 */
export const AttachStyleSheet = Mount.make(
	"AttachStyleSheet",
	{ args: { name: Schema.String, css: Schema.String } },
	(node: Element, first, changes) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const style = node.ownerDocument.createElement("style");
				style.dataset["labStyle"] = first.name;
				node.ownerDocument.head.append(style);
				return style;
			}),
			(style) => Effect.sync(() => style.remove()),
		).pipe(
			Effect.flatMap((style) =>
				Stream.runForEach(changes, ({ css }) =>
					Effect.sync(() => {
						if (style.textContent !== css) style.textContent = css;
					}),
				),
			),
			Effect.as(Component.noop),
		),
);

export interface AmbientWashOptions {
	/** Annotate mode is on. */
	readonly active: boolean;
	/** Line-model row indices to wash with the working shimmer. */
	readonly shimmerRows: readonly number[];
}

/**
 * Carries (a) and (b) as one stylesheet while the mode is on, and nothing at
 * all while it is off. The element is a hidden marker; the stylesheet itself
 * lives in the document head (see AttachStyleSheet).
 */
export const AmbientWash = <M>(h: Html.H<M>, { active, shimmerRows }: AmbientWashOptions) =>
	active &&
	h.span
		.attr("hidden", "")
		.attr("data-lab-ambient-wash", "")
		.onMount(AttachStyleSheet({ name: "ambient-wash", css: annotateAmbientCss(shimmerRows) }));
