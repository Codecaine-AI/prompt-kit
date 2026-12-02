import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ConfigSurface, LabConfigZone } from "./ConfigSurface";
import { FixtureSelect, LabContextFixtures } from "./FixtureSelect";

const ZoneMessage = UiSchema.TaggedEnum({ PickedModel: { model: Schema.String }, PickedFixture: { id: Schema.String } });

/** The lab's CONFIG and Preview zones, recording what the host would hear. */
const Zones = Html.component({
	name: "Zones",
	props: Schema.Struct({ configZone: LabConfigZone, fixtures: LabContextFixtures }),
	model: Schema.String,
	message: ZoneMessage,
}).make({
	init: () => "",
	update: {
		PickedModel: (_, { model }) => `model:${model}`,
		PickedFixture: (_, { id }) => `fixture:${id}`,
	},
	view: (h, heard) =>
		h.div.children(
			h.span.attr("data-testid", "heard").children(heard),
			ConfigSurface(h, { configZone: h.props.configZone, onModelChange: (model) => ZoneMessage.PickedModel({ model }) }),
			FixtureSelect(h, { ...h.props.fixtures, onFixtureSelect: (id) => ZoneMessage.PickedFixture({ id }) }),
		),
});

describe("config and fixture zones", () => {
	it.effect("a field with options and a handler is a select; one without is text", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Zones, {
				configZone: { model: "old", modelOptions: ["a", "b"], thinking: "high", thinkingOptions: ["low", "high"], status: "Saving", error: "Nope" },
				fixtures: { fixtures: [{ id: "f1", label: "One" }], activeFixtureId: null },
			});
			const model = HtmlLocator.role("combobox", { name: "Model" });
			s.expect(model).toHaveValue("old")
				// The current value is not an option: it shows as a disabled one.
				.expect(HtmlLocator.role("option", { name: "old" })).toHaveAttribute("disabled", "")
				// No thinking handler: the value reads as text.
				.expect(Locator.text("high")).toExist()
				.expect(HtmlLocator.role("status")).toHaveText("Saving")
				.expect(HtmlLocator.role("alert")).toHaveText("Nope")
				.change(model, "b")
				.expect(Locator.attr("data-testid", "heard")).toHaveText("model:b")
				.expect(HtmlLocator.role("option", { name: "Select a fixture" })).toExist()
				.change(HtmlLocator.role("combobox", { name: "Context fixture" }), "f1")
				.expect(Locator.attr("data-testid", "heard")).toHaveText("fixture:f1")
				.expect(Locator.text("Preview only")).toExist();
		}));

	it.effect("an unset model reads as not configured, and no thinking row shows without thinking", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Zones, {
				configZone: { model: null },
				fixtures: { fixtures: [], activeFixtureId: "f1" },
			});
			s.expect(Locator.text("Not configured")).toExist().expect(Locator.text("Default thinking")).toBeAbsent();
		}));
});
