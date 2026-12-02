import { Html } from "@effect/ui/html";
import { HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { LabStateZone, StateSurface } from "./StateSurface";
import { LabToolsZone, ToolsSurface } from "./ToolsSurface";

/** The lab's view area, reduced to the two read-only surfaces. */
const Surfaces = Html.component({
	name: "Surfaces",
	props: Schema.Struct({ stateZone: LabStateZone, toolsZone: LabToolsZone }),
	model: Schema.Null,
	message: Schema.Never,
}).make({
	init: () => null,
	update: {},
	view: (h) => h.div.children(StateSurface(h, { stateZone: h.props.stateZone }), ToolsSurface(h, { toolsZone: h.props.toolsZone })),
});

const fixtures = [{ id: "f1", label: "Happy" }];

describe("read-only surfaces", () => {
	it.effect("render their documents in PromptView inside the shared scroller", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Surfaces, {
				stateZone: { fixtures, activeFixtureId: "f1", renderedState: "<state>\n</state>" },
				toolsZone: { renderedTools: '<available_tools>\n    <tool name="a" label="b" />\n</available_tools>' },
			});
			s.expect(Locator.attr("data-context-scroll", "state")).toExist()
				.expect(Locator.attr("data-context-scroll", "tools")).toExist()
				.expect(Locator.tag("table")).toBeAbsent();
		}));

	it.effect("say why a surface is empty", () =>
		Effect.gen(function* () {
			const none = yield* HtmlScene.make(Surfaces, {
				stateZone: { fixtures: [], activeFixtureId: null, renderedState: null },
				toolsZone: { renderedTools: null },
			});
			none.expect(Locator.text("No state fixtures for this agent.")).toExist()
				.expect(Locator.text("No tool preview for this agent.")).toExist();
			const loading = yield* HtmlScene.make(Surfaces, {
				stateZone: { fixtures, activeFixtureId: "f1", renderedState: null },
				toolsZone: { renderedTools: "  " },
			});
			loading.expect(Locator.text("No rendered state for this fixture yet.")).toExist();
			const empty = yield* HtmlScene.make(Surfaces, {
				stateZone: { fixtures, activeFixtureId: "f1", renderedState: " " },
				toolsZone: { renderedTools: null },
			});
			empty.expect(Locator.text("The rendered state for this fixture is empty.")).toExist();
		}));
});
