// A host for MeasureRows: a scroller around a rows container. The container is
// positioned, as the surface's is, so row offsets are relative to it. Its
// height is fixed, so a new row changes `lineCount` without resizing it, and
// its width follows the viewport, so a narrower viewport wraps the long row.
import { Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import { MeasureRows, RowsMeasure } from "./node-geometry";

// About 430px of 14px monospace: one line in a 640px scroller, two in a 300px one.
const LONG_TEXT = "a row long enough to wrap once the viewport narrows";

const MeasureHostMessage = UiSchema.TaggedEnum({
	MeasuredRows: { measure: RowsMeasure },
	ClickedAddRow: {},
});

const MeasureHost = Html.component({
	name: "MeasureHost",
	props: Schema.Struct({}),
	model: Schema.Struct({ lineCount: Schema.Number, measure: Schema.NullOr(RowsMeasure), measures: Schema.Number }),
	message: MeasureHostMessage,
}).make({
	init: () => ({ lineCount: 3, measure: null, measures: 0 }),
	update: {
		MeasuredRows: ($, { measure }) => $.evolve({ measure, measures: (n) => n + 1 }),
		ClickedAddRow: ($) => $.evolve({ lineCount: (n) => n + 1 }),
	},
	view: (h, model) =>
		h.main.children(
			h.button.attr("type", "button").on("click", MeasureHostMessage.ClickedAddRow()).children("Add row"),
			h.div
				.attr("data-prompt-flow-scroll", "xml")
				.style({ width: "50vw", height: "120px", overflow: "auto", fontFamily: "monospace" })
				.children(
					h.div
						.attr("data-prompt-flow-rows", "")
						.style({ position: "relative", height: "400px" })
						.onMount(MeasureRows({ lineCount: model.lineCount }).pipe(Mount.map((measure) => MeasureHostMessage.MeasuredRows({ measure }))))
						.children(
							...Array.from({ length: model.lineCount }, (_, index) =>
								h.div
									.key(String(index))
									.attr("data-row-index", String(index))
									.style({ lineHeight: "20px", fontSize: "14px" })
									.children(index === 1 ? LONG_TEXT : `row ${index}`),
							),
						),
				),
			h.pre.attr("data-testid", "measure").children(JSON.stringify(model.measure)),
			h.p.attr("data-testid", "measures").children(String(model.measures)),
		),
});

export default (root: HTMLElement) => {
	Layer.launch(BrowserHost.mount(MeasureHost, {}, root)).pipe(Effect.runFork);
};
