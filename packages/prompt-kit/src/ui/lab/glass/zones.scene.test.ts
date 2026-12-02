import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { LabView, PanelFixtureList, PanelOutlineList, PanelViewSwitcher, PanelZone } from "./zones";

const SECTIONS = [
	{ row: 0, nodeId: "a", label: "rules", depth: 0 },
	{ row: 2, nodeId: "b", label: "voice", depth: 1 },
	{ row: 5, nodeId: "c", label: "tools", depth: 0 },
];

const DockMessage = UiSchema.TaggedEnum({
	PickedView: { view: LabView },
	PickedSection: { nodeId: Schema.String },
	ToggledSection: { nodeId: Schema.String },
	PickedFixture: { id: Schema.String },
});

/** The lab's dock, reduced to the zones under test. */
const Dock = Html.component({
	name: "Dock",
	props: Schema.Struct({ activeRow: Schema.NullOr(Schema.Number), collapsed: Schema.Array(Schema.String), reducedMotion: Schema.Boolean }),
	model: Schema.Struct({ picked: Schema.String }),
	message: DockMessage,
}).make({
	init: () => ({ picked: "" }),
	update: {
		PickedView: ($, { view }) => $.evolve({ picked: `view:${view}` }),
		PickedSection: ($, { nodeId }) => $.evolve({ picked: `section:${nodeId}` }),
		ToggledSection: ($, { nodeId }) => $.evolve({ picked: `toggle:${nodeId}` }),
		PickedFixture: ($, { id }) => $.evolve({ picked: `fixture:${id}` }),
	},
	view: (h, model) =>
		h.div.children(
			h.output.children(model.picked),
			PanelZone(h, {
				id: "views",
				label: "View",
				action: [h.span("2 open")],
				children: [PanelViewSwitcher(h, {
					views: [
						{ id: "system", tokens: 1200 },
						{ id: "state", tokens: 30 },
					],
					active: "system",
					onSelect: (view) => DockMessage.PickedView({ view }),
					rowSublines: { system: h.span("Saving") },
				})],
			}),
			PanelZone(h, {
				id: "outline",
				label: "Outline",
				children: [PanelOutlineList(h, {
					sections: SECTIONS,
					activeRow: h.props.activeRow,
					onSelect: (section) => DockMessage.PickedSection({ nodeId: section.nodeId }),
					collapsedIds: new Set(h.props.collapsed),
					onToggle: (section) => DockMessage.ToggledSection({ nodeId: section.nodeId }),
					reducedMotion: h.props.reducedMotion,
				})],
			}),
			PanelZone(h, {
				id: "fixture",
				label: "Fixture",
				children: [
					PanelFixtureList(h, { fixtures: [{ id: "f1", label: "Happy path" }], activeFixtureId: "f1", onSelect: (id) => DockMessage.PickedFixture({ id }) }),
					PanelFixtureList(h, { fixtures: [], activeFixtureId: null, onSelect: (id) => DockMessage.PickedFixture({ id }) }),
				],
			}),
		),
});

const picked = Locator.tag("output");

describe("dock zones", () => {
	it.effect("zones stamp their ids and headers; the switcher marks the active view and reports picks", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Dock, { activeRow: null, collapsed: [], reducedMotion: false });
			s.expect(Locator.attr("data-lab-zone", "views")).toExist()
				.expect(Locator.attr("data-lab-zone-header")).toHaveCount(3)
				.expect(Locator.text("2 open")).toExist()
				.expect(Locator.attr("data-lab-view", "system")).toHaveAttribute("aria-pressed", "true")
				.expect(Locator.attr("data-lab-view", "state")).toHaveAttribute("aria-pressed", "false")
				.expect(Locator.attr("data-lab-view-subline", "system")).toHaveText("Saving")
				.expect(Locator.text("1,200")).toHaveAttribute("title", "Estimated tokens in the system view")
				.click(Locator.attr("data-lab-view", "state"))
				.expect(picked).toHaveText("view:state");
		}));

	it.effect("the outline marks the active row, draws the accent and dot, and reports picks and toggles", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Dock, { activeRow: 2, collapsed: [], reducedMotion: false });
			s.expect(HtmlLocator.role("button", { name: "voice" })).toHaveAttribute("aria-current", "location")
				.expect(HtmlLocator.role("button", { name: "rules" })).toHaveAttribute("aria-current", false)
				.expect(Locator.inside(Locator.attr("shape-rendering"), Locator.tag("path"))).toHaveCount(3)
				.expect(HtmlLocator.role("button", { name: "Toggle rules" })).toHaveAttribute("aria-expanded", "true")
				.click(HtmlLocator.role("button", { name: "voice" }))
				.expect(picked).toHaveText("section:b")
				.click(HtmlLocator.role("button", { name: "Toggle rules" }))
				.expect(picked).toHaveText("toggle:a");
		}));

	it.effect("a folded parent hides its rows and stands in for the active row; reduced motion stills the slide", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Dock, { activeRow: 2, collapsed: ["a"], reducedMotion: true });
			s.expect(Locator.attr("data-lab-outline-row", "b")).toHaveAttribute("hidden", "")
				.expect(Locator.attr("data-lab-outline-row", "b")).toHaveStyle({ display: "none" })
				.expect(HtmlLocator.role("button", { name: "Toggle rules" })).toHaveAttribute("aria-expanded", "false")
				.expect(Locator.attr("title", "<rules> (contains current section)")).toExist()
				.expect(Locator.attr("title", "<rules> (contains current section)")).toHaveStyle({ transition: "none" });
		}));

	it.effect("the fixture list marks the active fixture, and says when there are none", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Dock, { activeRow: null, collapsed: [], reducedMotion: false });
			s.expect(Locator.attr("data-lab-fixture", "f1")).toHaveAttribute("aria-pressed", "true")
				.expect(Locator.text("No fixtures.")).toExist()
				.click(Locator.attr("data-lab-fixture", "f1"))
				.expect(picked).toHaveText("fixture:f1")
				// No active row: no accent or dot, only the hairline.
				.expect(Locator.inside(Locator.attr("shape-rendering"), Locator.tag("path"))).toHaveCount(1);
		}));
});
