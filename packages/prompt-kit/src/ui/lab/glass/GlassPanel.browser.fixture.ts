import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import { GlassPanel, LabPanelTab } from "./GlassPanel";
import { LabView } from "./zones";

export const GlassPanelHarnessMessage = UiSchema.TaggedEnum({
	RequestedTabPanel: { tab: LabPanelTab },
	RequestedExpandedPanel: { expanded: Schema.Boolean },
	RequestedViewPanel: { view: LabView },
	PressedKeyInLab: {},
	ClickedContentButton: {},
});

/**
 * The lab's part in the browser checks: a 600px region that controls the
 * glass panel as the lab does (each request becomes the next props), counts
 * the keys that reach it, and fills the panel with one focusable button.
 */
export const GlassPanelHarness = Html.component({
	name: "GlassPanelHarness",
	props: Schema.Struct({}),
	model: Schema.Struct({ tab: LabPanelTab, expanded: Schema.Boolean, activeView: LabView, keys: Schema.Number }),
	message: GlassPanelHarnessMessage,
}).make({
	init: () => ({ tab: "edit" as const, expanded: false, activeView: "system" as const, keys: 0 }),
	update: {
		RequestedTabPanel: ($, { tab }) => $.evolve({ tab }),
		RequestedExpandedPanel: ($, { expanded }) => $.evolve({ expanded }),
		RequestedViewPanel: ($, { view }) => $.evolve({ activeView: view }),
		PressedKeyInLab: ($) => $.evolve({ keys: (n) => n + 1 }),
		ClickedContentButton: ($) => $.model,
	},
	view: (h, model) =>
		h.div
			.attr("data-testid", "region")
			.style({ position: "relative", width: "900px", height: "600px", overflow: "hidden" })
			.on("keydown", GlassPanelHarnessMessage.PressedKeyInLab())
			.children(
				h.p.attr("data-testid", "keys").children(`keys ${model.keys}`),
				GlassPanel(h, {
					props: {
						tab: model.tab,
						expanded: model.expanded,
						views: [
							{ id: "system", tokens: 1200 },
							{ id: "context", tokens: 300 },
						],
						activeView: model.activeView,
						promptStatus: "Unsaved changes",
					},
					onEmit: {
						RequestedTab: ({ tab }) => GlassPanelHarnessMessage.RequestedTabPanel({ tab }),
						RequestedExpanded: ({ expanded }) => GlassPanelHarnessMessage.RequestedExpandedPanel({ expanded }),
						RequestedView: ({ view }) => GlassPanelHarnessMessage.RequestedViewPanel({ view }),
					},
					slots: {
						content: h.button
							.attr("type", "button")
							.on("click", GlassPanelHarnessMessage.ClickedContentButton())
							.children(`Inside ${model.activeView}`),
					},
				}),
			),
});

export default (root: HTMLElement) => {
	Layer.launch(BrowserHost.mount(GlassPanelHarness, {}, root)).pipe(Effect.runFork);
};
