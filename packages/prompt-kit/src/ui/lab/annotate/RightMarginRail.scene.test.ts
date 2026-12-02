import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { MeasureRowTops, RightMarginRail, RightMarginRailEvents } from "./RightMarginRail";

const groups = [
	{
		nodeId: "para-1",
		row: 2,
		threads: [
			{ key: "R1", label: "R1", body: "Tighten this\nand more", agent: false },
			{ key: "A1", label: "A1", body: "Done?", agent: true },
		],
	},
	{ nodeId: "list-1", row: 7, threads: [{ key: "R2", label: "R2", body: "One item", agent: false }] },
];
const rows = [{ nodeId: "para-1", row: 2 }, { nodeId: "list-1", row: 7 }];
const indicator = (nodeId: string) => Locator.attr("data-lab-comment-indicator", nodeId);
const popover = (nodeId: string) => Locator.attr("data-lab-comment-popover", nodeId);

describe("RightMarginRail", () => {
	it.effect("one bubble per commented block, named by its count, placed at its row", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RightMarginRail, { groups });
			s.expectMount(MeasureRowTops({ rows }))
				.expect(HtmlLocator.role("button", { name: "2 comments on para-1" })).toHaveText("2")
				.expect(HtmlLocator.role("button", { name: "1 comment on list-1" })).toExist()
				.expect(indicator("para-1")).toHaveStyle({ right: "-52px", top: "0" })
				.mounted(MeasureRowTops, { "para-1": 52, "list-1": 182 })
				.expect(indicator("para-1")).toHaveStyle({ top: "52px" })
				.expect(indicator("list-1")).toHaveStyle({ top: "182px" });
		}));

	it.effect("hover lists the threads, first lines only, and lights the block", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RightMarginRail, { groups });
			s.expectMount(MeasureRowTops({ rows }))
				.expect(popover("para-1")).toBeAbsent()
				.fire(indicator("para-1"), "pointerenter", {})
				.emitted(RightMarginRailEvents.RequestedHighlight({ nodeId: "para-1" }))
				.expect(popover("para-1")).toHaveText("R1Tighten thisA1Done?")
				.expect(Locator.inside(popover("para-1"), Locator.attr("class", /lucide-pencil/))).toExist()
				.fire(indicator("para-1"), "pointerleave", {})
				.emitted(RightMarginRailEvents.RequestedHighlight({ nodeId: null }))
				.expect(popover("para-1")).toBeAbsent();
		}));

	it.effect("a click selects the block and its first thread", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RightMarginRail, { groups });
			s.expectMount(MeasureRowTops({ rows }))
				.click(HtmlLocator.role("button", { name: "1 comment on list-1" }))
				.emitted(RightMarginRailEvents.RequestedSelect({ nodeId: "list-1", threadKey: "R2" }));
		}));
});
