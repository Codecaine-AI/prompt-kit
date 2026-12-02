import { HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { GlassPanel, GlassPanelEvents } from "./GlassPanel";
import { GlassPanelHarness } from "./GlassPanel.browser.fixture";

describe("GlassPanelHarness", () => {
	it.effect("feeds each request of the panel back as its props", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(GlassPanelHarness, {});
			s.childEmit(GlassPanel, GlassPanelEvents.RequestedExpanded({ expanded: true }))
				.childEmit(GlassPanel, GlassPanelEvents.RequestedView({ view: "context" }))
				.expect(Locator.text("Inside context")).toExist();
		}));
});
