import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { AttachStyleSheet } from "../annotate/AmbientWash";
import { FadeInView } from "./FadeInView";
import {
	GlassPanel,
	GlassPanelEvents,
	GlassPanelMessage,
	type GlassPanelProps,
	MeasureRegion,
	ReturnFocusToToggle,
} from "./GlassPanel";
import { RailButton, RailButtonEvents } from "./RailButton";

const props: GlassPanelProps = {
	tab: "edit",
	expanded: false,
	views: [
		{ id: "system", tokens: 1234 },
		{ id: "context", tokens: 50 },
	],
	activeView: "system",
};

describe("GlassPanel", () => {
	it.effect("story: the toggle expands the rail, and collapsing from AI also returns to edit", () =>
		Effect.gen(function* () {
			const rail = yield* Story.make(GlassPanel, props);
			rail.send(GlassPanelMessage.PressedToggle());
			rail.emitted(GlassPanelEvents.RequestedExpanded({ expanded: true }));
			const ai = yield* Story.make(GlassPanel, { ...props, tab: "ai" });
			ai.send(GlassPanelMessage.PressedToggle());
			ai.emitted(GlassPanelEvents.RequestedExpanded({ expanded: false }), GlassPanelEvents.RequestedTab({ tab: "edit" }));
		}));

	it.effect("story: a view press selects it and expands; the AI tab toggles", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(GlassPanel, props);
			s.send(GlassPanelMessage.PressedView({ view: "context" }));
			s.emitted(GlassPanelEvents.RequestedView({ view: "context" }), GlassPanelEvents.RequestedExpanded({ expanded: true }));
			s.send(GlassPanelMessage.PressedAiTab());
			s.emitted(GlassPanelEvents.RequestedTab({ tab: "ai" }));
			const ai = yield* Story.make(GlassPanel, { ...props, tab: "ai" });
			ai.send(GlassPanelMessage.PressedAiTab());
			ai.emitted(GlassPanelEvents.RequestedTab({ tab: "edit" }));
			ai.send(GlassPanelMessage.ResizedRegion({ height: 700, width: 900 }));
			assert.deepStrictEqual(ai.model, { regionHeight: 700, regionWidth: 900 });
		}));

	it.effect("scene: the rail state, its controls and the header", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(GlassPanel, { ...props, promptStatus: "Saving", busy: true }, { slots: (h) => ({ content: h.p("Body") }) });
			const panel = HtmlLocator.role("complementary", { name: "Prompt navigation" });
			s.expectMount(MeasureRegion())
				.expectMount(ReturnFocusToToggle({ open: false }))
				.expectMount(FadeInView({ view: "edit:system" }))
				.mounted(AttachStyleSheet)
				.expect(panel).toHaveAttributes({ "data-lab-panel-state": "rail", "data-lab-float-mode": "dock", "data-lab-annotate-panel": false })
				.expect(panel).toHaveStyle({ width: "44px", top: "12px", height: "171px" })
				.expect(Locator.attr("data-lab-panel-content")).toHaveAttributes({ "aria-hidden": "true", inert: "" })
				.expect(Locator.text("1,234 tok")).toExist()
				.expect(Locator.text("Body")).toExist()
				// A rail button's props carry the save state and the pressed view.
				.childEmit(RailButton, "view:context", RailButtonEvents.Pressed())
				.emitted(GlassPanelEvents.RequestedView({ view: "context" }), GlassPanelEvents.RequestedExpanded({ expanded: true }))
				.childEmit(RailButton, "toggle", RailButtonEvents.Pressed())
				.emitted(GlassPanelEvents.RequestedExpanded({ expanded: true }));
		}));

	it.effect("scene: AI widens the panel to 80% of its measured region, under the cap", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(GlassPanel, { ...props, tab: "ai" }, { slots: (h) => ({ content: h.p("Body") }) });
			const panel = HtmlLocator.role("complementary", { name: "AI workspace" });
			s.expectMount(MeasureRegion())
				.expectMount(ReturnFocusToToggle({ open: true }))
				.expectMount(FadeInView({ view: "ai:system" }))
				.mounted(AttachStyleSheet)
				.expect(panel).toHaveStyle({ width: "520px", height: "480px" })
				.mounted(MeasureRegion, { height: 400, width: 800 })
				.expect(panel).toHaveStyle({ height: "320px" })
				.expect(panel).toHaveAttributes({ "data-lab-annotate-panel": "", "data-lab-float-mode": "annotate" })
				.expect(Locator.text("Annotations")).toExist()
				.childEmit(RailButton, "edit-tab", RailButtonEvents.Pressed())
				.emitted(GlassPanelEvents.RequestedTab({ tab: "edit" }));
		}));
});
