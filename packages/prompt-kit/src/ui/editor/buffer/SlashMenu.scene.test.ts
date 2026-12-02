import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
	PlaceSlashMenu,
	SLASH_MENU_LISTBOX_ID,
	SlashMenu,
	SlashMenuEvents,
	SlashMenuMessage,
	slashMenuOptionId,
} from "./SlashMenu";

const listbox = HtmlLocator.role("listbox", { name: "Insert block" });
const option = (name: string | RegExp) => HtmlLocator.role("option", { name });
const optionId = (id: Parameters<typeof slashMenuOptionId>[0]) => Locator.attr("id", slashMenuOptionId(id));

describe("SlashMenu", () => {
	it.effect("lists the commands that match the query, in order, with the selected one marked", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(SlashMenu, { query: "li", selectedIndex: 1, column: 1 });
			s.expectMount(PlaceSlashMenu({ column: 1, count: 2 }))
				.expect(listbox).toHaveAttributes({ id: SLASH_MENU_LISTBOX_ID, "data-prompt-affordance": "slash-menu" })
				.expect(HtmlLocator.role("option")).toHaveCount(2)
				.expect(optionId("bullets")).toHaveAttribute("aria-selected", "false")
				.expect(optionId("steps")).toHaveAttribute("aria-selected", "true")
				.expect(optionId("steps")).toHaveText("StepsNumbered list")
				// Before the first placement the menu is drawn hidden, for the measure.
				.expect(listbox).toHaveStyle({ width: "236px", visibility: "hidden" });
			expect(s.all(HtmlLocator.role("option")).map((node) => node.attrs?.["id"])).toEqual([
				slashMenuOptionId("bullets"),
				slashMenuOptionId("steps"),
			]);
			// A new query and an out-of-range index: the last row is selected.
			s.props({ query: "", selectedIndex: 9, column: 1 })
				.expectMount(PlaceSlashMenu({ column: 1, count: 5 }))
				.expect(HtmlLocator.role("option")).toHaveCount(5)
				.expect(Locator.attr("aria-selected", "true")).toHaveAttribute("id", slashMenuOptionId("code"));
		}),
	);

	it.effect("a click on a row picks its command, and a press keeps the textarea's focus", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(SlashMenu, { query: "", selectedIndex: 0, column: 0 });
			s.expectMount(PlaceSlashMenu({ column: 0, count: 5 }))
				.fire(option(/^Section/), "mousedown", {})
				.expectDefaultPrevented()
				.click(option(/^Section/))
				.emitted(SlashMenuEvents.Picked({ commandId: "section" }))
				// A click on the menu around the rows stops at the menu.
				.fire(listbox, "click", {})
				.expectIgnored();
		}),
	);

	it.effect("the pointer on another row requests its index", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(SlashMenu, { query: "", selectedIndex: 0, column: 0 });
			s.expectMount(PlaceSlashMenu({ column: 0, count: 5 }))
				.fire(option(/^Steps/), "pointerenter", {})
				.emitted(SlashMenuEvents.RequestedSelectIndex({ index: 3 }))
				.fire(option(/^Text/), "pointerenter", {})
				.expectIgnored();
		}),
	);

	it.effect("an empty match list draws nothing and starts no mount", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(SlashMenu, { query: "zzz", selectedIndex: 0, column: 4 });
			s.expect(listbox).toBeAbsent().expect(HtmlLocator.role("option")).toBeAbsent();
		}),
	);

	it.effect("PlaceSlashMenu places the menu, and an outside press or a resize requests a dismissal", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(SlashMenu, { query: "", selectedIndex: 0, column: 3 });
			s.expectMount(PlaceSlashMenu({ column: 3, count: 5 }))
				.mounted(PlaceSlashMenu, SlashMenuMessage.Placed({ placement: { top: 120, left: 48, maxHeight: 300 } }))
				.expect(listbox)
				.toHaveStyle({ width: "236px", top: "120px", left: "48px", maxHeight: "300px", visibility: "visible" })
				.mounted(PlaceSlashMenu, SlashMenuMessage.PressedOutside())
				.emitted(SlashMenuEvents.RequestedDismiss())
				.mounted(PlaceSlashMenu, SlashMenuMessage.ResizedWindow())
				.emitted(SlashMenuEvents.RequestedDismiss());
		}),
	);
});
