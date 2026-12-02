import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Story } from "@effect/ui/testing";
import { assert, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { PROMPT_STYLE_DEFAULTS } from "./prompt-style-settings";
import { PromptStyleRail, PromptStyleRailEvents } from "./PromptStyleRail";
import {
	clampPromptStyleSidebarWidth,
	PromptStyleSidebar,
	PromptStyleSidebarEvents,
	PromptStyleSidebarMessage,
	TrackResizeDrag,
} from "./PromptStyleSidebar";

const settings = { ...PROMPT_STYLE_DEFAULTS };
const separator = HtmlLocator.role("separator", { name: "Resize style sidebar" });

describe("PromptStyleSidebar", () => {
	it("clamps widths to the sidebar's range", () => {
		expect(clampPromptStyleSidebarWidth(100)).toBe(280);
		expect(clampPromptStyleSidebarWidth(400)).toBe(400);
		expect(clampPromptStyleSidebarWidth(900)).toBe(520);
	});

	it.effect("scene: a closed sidebar draws nothing", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptStyleSidebar, { docked: true, open: false, settings, width: 340 });
			s.expect(HtmlLocator.role("complementary", { name: "Prompt style settings" })).toBeAbsent();
		}),
	);

	it.effect("scene: the docked handle reports its width and resizes from keys, a double click and a drag", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptStyleSidebar, { docked: true, open: true, settings, width: 340 });
			s.expectMount(TrackResizeDrag({ width: 340 }))
				.expect(HtmlLocator.role("complementary", { name: "Prompt style settings" })).toHaveAttribute(
					"style",
					"width:340px",
				)
				.expect(separator).toHaveAttributes({ "aria-valuenow": "340", "aria-valuemin": "280", "aria-valuemax": "520" })
				.expect(HtmlLocator.role("button", { name: "Close style sidebar" })).toHaveCount(0)
				.keydown(separator, "ArrowLeft")
				.emitted(PromptStyleSidebarEvents.RequestedWidth({ width: 350 }))
				.expectDefaultPrevented()
				.keydown(separator, "ArrowRight")
				.emitted(PromptStyleSidebarEvents.RequestedWidth({ width: 330 }))
				.keydown(separator, "Enter")
				.expectDefaultPrevented(false)
				.expectIgnored()
				.fire(separator, "dblclick")
				.emitted(PromptStyleSidebarEvents.RequestedWidth({ width: 340 }))
				.mounted(TrackResizeDrag, 410)
				.emitted(PromptStyleSidebarEvents.RequestedWidth({ width: 410 }));
		}),
	);

	it.effect("scene: floating mode closes from the scrim and from Escape", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptStyleSidebar, { docked: false, open: true, settings, width: 340 });
			s.expectMount(TrackResizeDrag({ width: 340 }))
				.expect(HtmlLocator.role("complementary", { name: "Prompt style settings" })).toHaveAttribute(
					"style",
					"width:min(340px, 90vw)",
				)
				.click(HtmlLocator.role("button", { name: "Close style sidebar" }))
				.emitted(PromptStyleSidebarEvents.RequestedClose())
				.fireDocument("keydown", { key: "Escape" })
				.emitted(PromptStyleSidebarEvents.RequestedClose())
				.expectDefaultPrevented();
		}),
	);

	it.effect("scene: the rail's requests pass through", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptStyleSidebar, { docked: true, open: true, settings, width: 340 });
			const next = { ...settings, fontSize: 18 };
			s.expectMount(TrackResizeDrag({ width: 340 }))
				.childEmit(PromptStyleRail, PromptStyleRailEvents.RequestedSettings({ settings: next }))
				.emitted(PromptStyleSidebarEvents.RequestedSettings({ settings: next }))
				.childEmit(PromptStyleRail, PromptStyleRailEvents.RequestedReset())
				.emitted(PromptStyleSidebarEvents.RequestedReset())
				.childEmit(PromptStyleRail, PromptStyleRailEvents.RequestedClose())
				.emitted(PromptStyleSidebarEvents.RequestedClose());
		}),
	);

	it.effect("story: Escape listens only while a floating sidebar is open", () =>
		Effect.gen(function* () {
			const floating = yield* Story.make(PromptStyleSidebar, { docked: false, open: true, settings, width: 340 });
			assert.strictEqual(floating.subscriptions.length, 1);
			floating.send(PromptStyleSidebarMessage.PressedEscape()).emitted(PromptStyleSidebarEvents.RequestedClose());

			const docked = yield* Story.make(PromptStyleSidebar, { docked: true, open: true, settings, width: 340 });
			assert.deepStrictEqual(docked.subscriptions, []);
			const closed = yield* Story.make(PromptStyleSidebar, { docked: false, open: false, settings, width: 340 });
			assert.deepStrictEqual(closed.subscriptions, []);
		}),
	);
});
