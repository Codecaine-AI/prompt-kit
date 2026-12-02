// Slice: inline staged-diff presentation — red deletion rows, green addition
// rows, and the in-flow slot that hosts a per-request action bar or widget.
// Purely presentational: WHAT is staged (and what the bar's buttons do) is
// the host's business; this module only keeps the rows on the surface grid.
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { EDITOR_COLORS, EDITOR_METRICS } from "../../surface/editor-surface";
import type { PromptFlowInlineInsert, PromptFlowStagedRegion } from "../domain";

export type { PromptFlowInlineInsert, PromptFlowStagedRegion } from "../domain";

/**
 * In-flow wrapper aligning an inserted widget with the content column. The
 * widget is the parent's slot content, passed as `children`.
 */
export const InlineInsertSlot = <M, C extends View.Children<M>>(
	h: Html.H<M>,
	{ insert, gutterWidth, children }: { readonly insert: PromptFlowInlineInsert; readonly gutterWidth: string; readonly children: C },
) =>
	h.div
		// The data-annotation-ui stamp keeps annotate-mode targeting (and the
		// lab's capture-phase click hijack) away from the widget's controls.
		.attr("data-annotation-ui", "inline-insert")
		.attr("data-prompt-inline-insert", insert.key)
		// Above the indent guides (absolute z-0, later in the DOM): without
		// this the section hairlines paint THROUGH the inserted widget.
		.class("relative z-10")
		.style(
			insert.align === "ring"
				? { marginLeft: `calc(${gutterWidth} - 3px)`, marginRight: "-3px", marginBlock: "var(--ds-space-1)" }
				: {
						paddingLeft: `calc(${gutterWidth} + var(--ds-space-3))`,
						paddingRight: "var(--ds-space-4)",
						marginBlock: "var(--ds-space-1)",
					},
		)
		.children(children);

/**
 * A staged change rendered IN PLACE: the region's `delLines` (red) then its
 * `addLines` (green), with the action bar (the parent's slot content, passed
 * as `bar`) in flow above them. A press on the bar sends `onPressBar` and
 * keeps the focus where it is, while an insertion is pending.
 */
export const StagedRegionView = <M, C extends View.Children<M>>(
	h: Html.H<M>,
	{
		region,
		gutterWidth,
		bar,
		onPressBar,
	}: {
		readonly region: PromptFlowStagedRegion;
		readonly gutterWidth: string;
		readonly bar: C | undefined;
		readonly onPressBar: M | undefined;
	},
) => {
	const barWrapper = h.div
		.attr("data-annotation-ui", "inline-insert")
		.attr("data-prompt-staged-bar", region.key)
		.style({
			paddingLeft: `calc(${gutterWidth} + var(--ds-space-3))`,
			paddingRight: "var(--ds-space-4)",
			marginBlock: "var(--ds-space-1)",
		});
	return h.div
		.attr("data-prompt-staged-region", region.key)
		.children(
			bar !== undefined &&
				(onPressBar === undefined ? barWrapper : barWrapper.on("mousedown", () => onPressBar, { preventDefault: true })).children(bar),
			...region.delLines.map((text, index) => DiffRow(h, { kind: "del", text, gutterWidth }).key(`del:${index}`)),
			...region.addLines.map((text, index) => DiffRow(h, { kind: "add", text, gutterWidth }).key(`add:${index}`)),
		);
};

/**
 * One diff row on the strict surface grid: same gutter column, same body
 * padding, monospace text shown verbatim (leading indent included via
 * pre-wrap). Deliberately static — no node stamps, no hover affordances —
 * so neither editing nor annotate targeting can grab a staged line.
 */
const DiffRow = <M>(h: Html.H<M>, { kind, text, gutterWidth }: { readonly kind: "del" | "add"; readonly text: string; readonly gutterWidth: string }) => {
	const del = kind === "del";
	return h.div
		.attr("data-prompt-diff-row", kind)
		.class("flex items-stretch")
		.style({ minHeight: EDITOR_METRICS.lineHeight, background: del ? EDITOR_COLORS.diffDelBg : EDITOR_COLORS.diffAddBg })
		.children(
			h.div
				.class("sticky left-0 flex shrink-0 select-none items-start justify-end pr-3 text-right")
				.style({ minWidth: gutterWidth, color: del ? EDITOR_COLORS.diffDelFg : EDITOR_COLORS.diffAddFg })
				.children(del ? "−" : "+"),
			h.div
				.class("min-w-0 flex-1 whitespace-pre-wrap pl-3 pr-4")
				.style({ color: del ? EDITOR_COLORS.lineNumberActive : EDITOR_COLORS.fg })
				// An empty line keeps its height with a no-break space, as React drew it.
				.children(text.length > 0 ? text : "\u00a0"),
		);
};
