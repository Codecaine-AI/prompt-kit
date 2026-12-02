import { HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptRangeTarget } from "../../../annotations/schema";
import type { PromptDocument } from "../../../document/nodes/types";
import { AttachStyleSheet } from "./AmbientWash";
import { PromptTargeting, PromptTargetingEvents, PromptTargetingMessage, TARGETING_CSS, TrackTargets } from "./PromptTargeting";

const sheet = AttachStyleSheet({ name: "annotation-targeting", css: TARGETING_CSS });

const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "doc",
	nodes: [{ type: "paragraph", id: "para-1", content: ["Hello world"] }],
};
const pinnedNode = { kind: "prompt-node" as const, docId: "doc", nodeId: "para-1" };
const range: PromptRangeTarget = { kind: "prompt-range", docId: "doc", nodeId: "para-1", start: 0, end: 5, quote: "Hello" };
const rect = { top: 40, left: 20, width: 200, height: 26 };

const ui = (name: string) => Locator.attr("data-annotation-ui", name);
const container = Locator.attr("data-annotation-targeting");

describe("PromptTargeting", () => {
	it.effect("scene: off, the container says so and draws no overlays", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptTargeting, { active: false, prompt, pinned: null, className: "relative flex" });
			s.expectMount(TrackTargets({ active: false, prompt, pinned: null }))
				.expect(container).toHaveAttributes({ "data-annotation-targeting": "false", class: "relative flex" })
				.expect(ui("style")).toBeAbsent()
				.expect(ui("hover-ring")).toBeAbsent();
		}));

	it.effect("scene: a hovered row gets a ring 3px outside it and a chip above it", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptTargeting, { active: true, prompt, pinned: null });
			s.expectMount(TrackTargets({ active: true, prompt, pinned: null }))
				.expectMount(sheet)
				.expect(container).toHaveAttribute("data-annotation-targeting", "true")
				.expect(ui("style")).toExist()
				.mounted(TrackTargets, { _tag: "Hovered", hover: { rect, label: "Paragraph" } })
				.expect(ui("hover-ring")).toHaveStyle({ top: "37px", left: "17px", width: "206px", height: "32px", borderStyle: "dotted" })
				.expect(ui("hover-ring")).toHaveAttributes({ "data-annotation-ring": "", class: "pointer-events-none absolute z-20 border-2 border-dotted border-primary" })
				.expect(ui("hover-chip")).toHaveText("Paragraph")
				.expect(ui("hover-chip")).toHaveAttribute("data-annotation-chip-placement", "above")
				.expect(ui("hover-chip")).toHaveStyle({ top: "16px", left: "17px" });
		}));

	it.effect("scene: a chip that would clamp past the top sits inside the ring", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptTargeting, { active: true, prompt, pinned: null });
			s.expectMount(TrackTargets({ active: true, prompt, pinned: null }))
				.expectMount(sheet)
				.mounted(TrackTargets, { _tag: "Hovered", hover: { rect: { ...rect, top: 4 }, label: "Paragraph" } })
				.expect(ui("hover-chip")).toHaveAttribute("data-annotation-chip-placement", "inside")
				.expect(ui("hover-chip")).toHaveStyle({ top: "5px", left: "21px" });
		}));

	it.effect("scene: a live drag replaces the hover ring, and a pin shows only the selected ring", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptTargeting, { active: true, prompt, pinned: null });
			s.expectMount(TrackTargets({ active: true, prompt, pinned: null }))
				.expectMount(sheet)
				.mounted(TrackTargets, { _tag: "Hovered", hover: { rect, label: "Paragraph" } })
				.mounted(TrackTargets, { _tag: "Dragged", rect })
				.expect(ui("drag-ring")).toHaveAttribute("data-annotation-ring-selected", "")
				.expect(ui("hover-ring")).toBeAbsent()
				.mounted(TrackTargets, { _tag: "Dragged", rect: null })
				.props({ active: true, prompt, pinned: pinnedNode })
				.expectMount(TrackTargets({ active: true, prompt, pinned: pinnedNode }))
				.mounted(TrackTargets, { _tag: "Selected", rect })
				.expect(ui("selected-ring")).toHaveStyle({ top: "37px", left: "17px" })
				.expect(ui("hover-ring")).toBeAbsent();
		}));

	it.effect("scene: picks become events", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptTargeting, { active: true, prompt, pinned: null });
			s.expectMount(TrackTargets({ active: true, prompt, pinned: null }))
				.expectMount(sheet)
				.mounted(TrackTargets, { _tag: "PickedNode", nodeId: "para-1" })
				.emitted(PromptTargetingEvents.PickedNode({ nodeId: "para-1" }))
				.mounted(TrackTargets, { _tag: "PickedRange", target: range })
				.emitted(PromptTargetingEvents.PickedRange({ target: range }));
		}));

	it.effect("story: Escape clears the pin only while one is pinned", () =>
		Effect.gen(function* () {
			const idle = yield* Story.make(PromptTargeting, { active: true, prompt, pinned: null });
			idle.send(PromptTargetingMessage.PressedEscape());
			const pinned = yield* Story.make(PromptTargeting, { active: true, prompt, pinned: pinnedNode });
			pinned.send(PromptTargetingMessage.PressedEscape()).emitted(PromptTargetingEvents.RequestedClearPin());
			pinned.send(PromptTargetingMessage.MeasuredSelection({ rect }));
			assert.deepStrictEqual(pinned.model.selected, rect);
		}));
});
