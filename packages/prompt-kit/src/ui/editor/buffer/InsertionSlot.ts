import type { Html } from "@effect/ui/html";

import { EDITOR_METRICS } from "../../surface/editor-surface";

/**
 * A blank writing position, accessible by pointer or keyboard. The row keeps
 * the buffer's line height. The button centers on it and grows to the
 * design system's large control height, so the hit target never drops under
 * it while the rhythm of the rows stays the same.
 *
 * The surface's press tracker skips `[data-prompt-affordance]`, so the button
 * needs no pointerdown handler of its own.
 */
export const InsertionSlot = <M>(
	h: Html.H<M>,
	options: {
		readonly label: string;
		readonly height?: string | undefined;
		readonly onInsert: M;
	},
) =>
	h.div.class("relative").style({ height: options.height ?? EDITOR_METRICS.lineHeight }).children(
		h.button
			.attr("type", "button")
			.attr("aria-label", options.label)
			.attr("title", "Click to write here. Type / to choose a block.")
			.attr("data-prompt-affordance", "insert")
			.class(
				"absolute block cursor-text border-0 bg-transparent p-0 text-left outline-none focus-visible:bg-foreground/5 focus-visible:[outline:var(--ds-border-width-focus)_solid_var(--ds-color-focus-ring)] focus-visible:[outline-offset:calc(-1*var(--ds-border-width-focus))]",
			)
			.style({
				insetInline: "0",
				top: "50%",
				transform: "translateY(-50%)",
				height: "100%",
				minHeight: "var(--ds-control-height-lg)",
			})
			.on("click", options.onInsert),
	);
