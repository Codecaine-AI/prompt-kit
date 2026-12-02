import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Story } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { PlaceTooltip, RailButton, RailButtonEvents, RailButtonMessage, WaitBeforeToggle } from "./RailButton";

const position = { x: 60, y: 120, right: true, font: "Inter" };
const tooltip = HtmlLocator.role("tooltip");
const idle = PlaceTooltip({ phase: "Hidden", watching: false });

describe("RailButton", () => {
	it.effect("hover opens an accessible tooltip in the top layer after the delay", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RailButton, { tip: "Context", label: "Context" }, { slots: (h) => ({ content: h.span("Icon") }) });
			const button = HtmlLocator.role("button", { name: "Context" });
			s.expectMount(idle)
				.fire(button, "pointerenter", {})
				.expectMount(PlaceTooltip({ phase: "Hidden", watching: true }))
				.expect(tooltip).toBeAbsent()
				.resolve(WaitBeforeToggle, RailButtonMessage.CompletedWaitBeforeToggle())
				.expectMount(PlaceTooltip({ phase: "Placing", watching: true }))
				.mounted(PlaceTooltip, { _tag: "Placed", position })
				.expectMount(PlaceTooltip({ phase: "Shown", watching: true }))
				.expect(tooltip).toHaveText("Context")
				// A manual popover sits in the top layer, so no clipping ancestor hides it.
				.expect(tooltip).toHaveAttribute("popover", "manual")
				.expect(tooltip).toHaveStyle({ position: "fixed", left: "60px", top: "120px" })
				.expect(button).toHaveAttribute("title", false);
			const id = s.get(tooltip).attrs?.["id"];
			assert.isString(id);
			s.expect(button).toHaveAttribute("aria-describedby", id);
		}));

	it.effect("keyboard focus shows the label, and Escape on the button dismisses it", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RailButton, { tip: "State", label: "State" }, { slots: (h) => ({ content: h.span("Icon") }) });
			const button = HtmlLocator.role("button", { name: "State" });
			s.expectMount(idle)
				.focus(button)
				.expectMount(PlaceTooltip({ phase: "Hidden", watching: true }))
				.expect(tooltip).toBeAbsent()
				.resolve(WaitBeforeToggle, RailButtonMessage.CompletedWaitBeforeToggle())
				.expectMount(PlaceTooltip({ phase: "Placing", watching: true }))
				.mounted(PlaceTooltip, { _tag: "Placed", position })
				.expectMount(PlaceTooltip({ phase: "Shown", watching: true }))
				.expect(tooltip).toHaveText("State")
				.keydown(button, "Escape")
				.expectHandled()
				.expectMount(idle)
				.expect(tooltip).toBeAbsent();
		}));

	it.effect("Escape anywhere closes a shown tooltip and cancels the key's default", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RailButton, { tip: "State", label: "State" }, { slots: (h) => ({ content: h.span("Icon") }) });
			s.expectMount(idle)
				.focus(HtmlLocator.role("button", { name: "State" }))
				.expectMount(PlaceTooltip({ phase: "Hidden", watching: true }))
				.resolve(WaitBeforeToggle, RailButtonMessage.CompletedWaitBeforeToggle())
				.expectMount(PlaceTooltip({ phase: "Placing", watching: true }))
				.mounted(PlaceTooltip, { _tag: "Placed", position })
				.expectMount(PlaceTooltip({ phase: "Shown", watching: true }))
				.fireDocument("keydown", { key: "Escape" })
				.expectDefaultPrevented()
				.expectMount(idle)
				.expect(tooltip).toBeAbsent();
		}));

	it.effect("clicking reports the press and the tooltip never opens", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RailButton, { tip: "Tools" }, { slots: (h) => ({ content: h.span("Tools") }) });
			// A slot's content names the button in the browser; the scene reads the slot as opaque.
			const button = HtmlLocator.role("button");
			s.expectMount(idle)
				.fire(button, "pointerenter", {})
				.expectMount(PlaceTooltip({ phase: "Hidden", watching: true }))
				.click(button)
				.emitted(RailButtonEvents.Pressed())
				.expectMount(idle)
				.resolve(WaitBeforeToggle, RailButtonMessage.CompletedWaitBeforeToggle())
				.expect(tooltip).toBeAbsent();
		}));

	it.effect("story: a blur before the delay ends keeps the tooltip closed", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(RailButton, { tip: "State" });
			s.send(RailButtonMessage.FocusedButton()).expectExact(WaitBeforeToggle);
			s.send(RailButtonMessage.BlurredButton());
			s.resolve(WaitBeforeToggle, RailButtonMessage.CompletedWaitBeforeToggle());
			assert.deepStrictEqual(s.model, { phase: "Hidden", timer: null, position: null });
		}));

	it.effect("story: leaving for the tooltip keeps it open, leaving both closes it", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(RailButton, { tip: "State" });
			s.given({ phase: "Shown", timer: null, position });
			s.send(RailButtonMessage.LeftButton()).expectExact(WaitBeforeToggle);
			s.send(RailButtonMessage.EnteredTooltip());
			s.resolve(WaitBeforeToggle, RailButtonMessage.CompletedWaitBeforeToggle());
			assert.strictEqual(s.model.phase, "Shown");
			s.send(RailButtonMessage.LeftTooltip()).resolve(WaitBeforeToggle, RailButtonMessage.CompletedWaitBeforeToggle());
			assert.strictEqual(s.model.phase, "Hidden");
		}));

	it.effect("story: a resize or scroll closes the tooltip", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(RailButton, { tip: "State" });
			s.given({ phase: "Shown", timer: null, position });
			s.send(RailButtonMessage.MovedViewport());
			assert.strictEqual(s.model.position, null);
		}));
});
