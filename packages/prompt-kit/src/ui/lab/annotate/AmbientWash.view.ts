// generated from src/ui/lab/annotate/AmbientWash.tsx@f0902e01767368dd6b0783b4d2949c05f585c6ffe90c34c598620754e2f31de2
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

export const ANNOTATE_COLORS = {
	accent: "var(--prompt-annotate-accent, #8A7AB0)",
	accentLit: "var(--prompt-annotate-accent-lit, #AD9DD0)",
	accentDim: "var(--prompt-annotate-accent-dim, #7A6D98)",
	line: "var(--prompt-annotate-line, rgb(138 122 176 / 0.26))",
	wash: "var(--prompt-annotate-wash, rgb(138 122 176 / 0.075))",
	fill: "var(--prompt-annotate-fill, rgb(138 122 176 / 0.055))",
	panel: "var(--prompt-editor-panel-bg, #181818)",
} as const;

export function annotateAmbientCss(shimmerRows: readonly number[]): string {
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

export interface AmbientWashProps {
	/** Annotate mode is on. */
	active: boolean;
	/** Line-model row indices to wash with the working shimmer. */
	shimmerRows: readonly number[];
}

export const AmbientWash = <M>(h: Html.H<M>, { active, shimmerRows }: AmbientWashProps) => {
  if (!active) return null;
  return h.el("style").children(viewChild(annotateAmbientCss(shimmerRows)));
}
