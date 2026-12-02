import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { PROMPT_STYLE_DEFAULTS } from "./prompt-style-settings";
import {
	PromptStyleRail,
	PromptStyleRailEvents,
	PromptStyleRailMessage,
	ReadOpenSections,
	StoreOpenSection,
} from "./PromptStyleRail";

const settings = { ...PROMPT_STYLE_DEFAULTS };
const read = (sections: Record<string, boolean> = {}) =>
	PromptStyleRailMessage.CompletedReadOpenSections({ sections });

describe("PromptStyleRail", () => {
	it.effect("scene: the header resets and closes; only Type starts open", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptStyleRail, { settings });
			s.resolve(ReadOpenSections, read())
				.expect(HtmlLocator.role("complementary", { name: "Prompt style" })).toExist()
				.expect(HtmlLocator.role("button", { name: "Type" })).toHaveAttribute("aria-expanded", "true")
				.expect(HtmlLocator.role("button", { name: "Layout" })).toHaveAttribute("aria-expanded", "false")
				.expect(HtmlLocator.role("slider", { name: "Font size" })).toExist()
				.expect(HtmlLocator.role("slider", { name: "Indent" })).toBeAbsent()
				.expect(Locator.text("15.5px")).toBeAbsent()
				.click(HtmlLocator.role("button", { name: "Reset to defaults" }))
				.emitted(PromptStyleRailEvents.RequestedReset())
				.click(HtmlLocator.role("button", { name: "Close style sidebar" }))
				.emitted(PromptStyleRailEvents.RequestedClose());
		}),
	);

	it.effect("scene: a slider shows its value and asks for the new one", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptStyleRail, { settings: { ...settings, fontSize: 15.5 } });
			s.resolve(ReadOpenSections, read())
				.expect(Locator.text("15.5px")).toExist()
				.type(HtmlLocator.role("slider", { name: "Font size" }), "18")
				.emitted(PromptStyleRailEvents.RequestedSettings({ settings: { ...settings, fontSize: 18 } }))
				.change(HtmlLocator.role("combobox", { name: "Font family" }), "ibm-plex-mono")
				.emitted(PromptStyleRailEvents.RequestedSettings({ settings: { ...settings, fontSize: 15.5, fontFamily: "ibm-plex-mono" } }));
		}),
	);

	it.effect("scene: an opened section shows its fields; the guides switch asks for the flip", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptStyleRail, { settings });
			s.resolve(ReadOpenSections, read({ Layout: true }))
				.expect(HtmlLocator.role("slider", { name: "Section gap ramp" })).toExist()
				.expect(Locator.text("50%")).toExist()
				.expect(HtmlLocator.role("switch", { name: "Indent guides" })).toHaveAttribute("aria-checked", "true")
				.click(HtmlLocator.role("switch", { name: "Indent guides" }))
				.emitted(PromptStyleRailEvents.RequestedSettings({ settings: { ...settings, showGuides: false } }))
				.click(HtmlLocator.role("button", { name: "Layout" }))
				.resolve(StoreOpenSection, undefined)
				.expect(HtmlLocator.role("slider", { name: "Section gap ramp" })).toBeAbsent();
		}),
	);

	it.effect("scene: color pickers stay hidden while SHOW_COLOR_CONTROLS is off", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptStyleRail, { settings });
			s.resolve(ReadOpenSections, read({ Marks: true, Interaction: true }));
			expect(s.all(HtmlLocator.role("button", { name: "Syntax colors" }))).toHaveLength(0);
			expect(s.all(HtmlLocator.label("Guide"))).toHaveLength(0);
			s.expect(HtmlLocator.role("slider", { name: "Guide opacity" })).toExist();
		}),
	);
});
