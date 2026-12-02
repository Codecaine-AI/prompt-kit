/**
 * TrackLab in a real page, for its browser check: a root with a system
 * scroller of 60 stamped rows (sections at rows 0, 20 and 40), a button
 * inside the root and an input outside it. The page shows what the Mount
 * reported, and its buttons change the Mount's args as the lab would.
 */
import { Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import { LabScrollRequest, LabSignal, TrackLab } from "./TrackLab";

const Escape = Schema.Literals(["Mode", "Outline", "None"]);

const HarnessMessage = UiSchema.TaggedEnum({
	HeardSignal: { signal: LabSignal },
	ClickedSection: { row: Schema.Number },
	ClickedEscape: { escape: Escape },
	ClickedSystem: {},
});

const ROWS = Array.from({ length: 60 }, (_, row) => row);
const SECTIONS = [0, 20, 40];

const TrackLabHarness = Html.component({
	name: "TrackLabHarness",
	props: Schema.Struct({}),
	model: Schema.Struct({
		wide: Schema.NullOr(Schema.Boolean),
		row: Schema.NullOr(Schema.Number),
		pressed: Schema.Array(Schema.String),
		scroll: Schema.NullOr(LabScrollRequest),
		escape: Escape,
		system: Schema.Boolean,
	}),
	message: HarnessMessage,
}).make({
	init: () => ({ wide: null, row: null, pressed: [], scroll: null, escape: "None" as const, system: true }),
	update: {
		HeardSignal: ($, { signal }) =>
			LabSignal.match(signal, {
				Resized: ({ wide }) => $.evolve({ wide }),
				Spied: ({ row }) => $.evolve({ row }),
				Pressed: ({ shortcut }) => $.evolve({ pressed: (all) => [...all, shortcut] }),
			}),
		ClickedSection: ($, { row }) =>
			$.evolve({ row, scroll: { view: "system", row, pin: true, click: ($.model.scroll?.click ?? 0) + 1 } }),
		ClickedEscape: ($, { escape }) => $.evolve({ escape }),
		ClickedSystem: ($) => $.evolve({ system: (on) => !on }),
	},
	view: (h, model) =>
		h.div
			.attr("data-testid", "lab")
			.style({ display: "flex", flexDirection: "column", height: "400px", width: "100%" })
			.onMount(
				TrackLab({ view: "system", rows: SECTIONS, scroll: model.scroll, system: model.system, escape: model.escape }).pipe(
					Mount.map((signal) => HarnessMessage.HeardSignal({ signal })),
				),
			)
			.children(
				h.p.attr("data-testid", "wide").children(String(model.wide)),
				h.p.attr("data-testid", "row").children(String(model.row)),
				h.p.attr("data-testid", "pressed").children(model.pressed.join(",")),
				h.button.attr("type", "button").attr("data-testid", "inside").on("click", HarnessMessage.ClickedSystem()).children(`system ${model.system}`),
				SECTIONS.map((row) =>
					h.button.key(`go:${row}`).attr("type", "button").on("click", HarnessMessage.ClickedSection({ row })).children(`go ${row}`),
				),
				(["Mode", "Outline", "None"] as const).map((escape) =>
					h.button.key(`escape:${escape}`).attr("type", "button").on("click", HarnessMessage.ClickedEscape({ escape })).children(`escape ${escape}`),
				),
				h.div
					.attr("data-prompt-flow-scroll", "xml")
					.style({ height: "200px", overflow: "auto", position: "relative" })
					.children(
						ROWS.map((row) =>
							h.div.key(String(row)).attr("data-row-index", String(row)).style({ height: "24px" }).children(`row ${row}`),
						),
					),
			),
});

export default (root: HTMLElement) => {
	const outside = root.ownerDocument.createElement("input");
	outside.setAttribute("data-testid", "outside");
	root.ownerDocument.body.append(outside);
	Layer.launch(BrowserHost.mount(TrackLabHarness, {}, root)).pipe(Effect.runFork);
};
