import { HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { PromptTargeting, PromptTargetingEvents } from "./PromptTargeting";
import { TargetingHarness } from "./PromptTargeting.browser.fixture";

describe("TargetingHarness", () => {
	it.effect("pins what targeting picks and lists each event", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(TargetingHarness, {});
			s.childEmit(PromptTargeting, PromptTargetingEvents.PickedNode({ nodeId: "para-1" }))
				.childEmit(PromptTargeting, PromptTargetingEvents.RequestedClearPin())
				.expect(Locator.attr("data-testid", "events")).toHaveText("PickedNode:para-1,RequestedClearPin");
		}));
});
