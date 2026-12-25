import { HtmlCommand } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect } from "effect";

import type { PromptBlockNode } from "../../../index";
import { BlockMenu, BlockMenuEvents } from "./BlockMenu";

const section: PromptBlockNode = { type: "section", id: "s1", tag: "role", children: [] };
const paragraph: PromptBlockNode = { type: "paragraph", id: "p1", content: ["Hello"] };
const list: PromptBlockNode = { type: "bulletList", id: "l1", items: [{ type: "listItem", id: "i1", content: ["One"] }] };

const item = (name: string) => HtmlLocator.role("button", { name });
const tagInput = Locator.tag("input");

/** Opens the menu on a section: its tag input takes the focus. */
const openOnSection = (canInsertChild = true) =>
	HtmlScene.make(BlockMenu, { node: section, canInsertChild, canConvert: true }).pipe(
		Effect.map((s) => s.resolve(HtmlCommand.Focus, { found: true })),
	);

describe("BlockMenu scene", () => {
	it.effect("a section shows its tag as a rename field, then Duplicate, Add child, Add subsection and Delete", () =>
		Effect.gen(function* () {
			const s = yield* openOnSection();
			s.expect(tagInput).toHaveValue("role")
				.expect(Locator.tag("button")).toHaveCount(4)
				.expect(item("Duplicate")).toExist()
				.expect(item("Add child")).toExist()
				.expect(item("Add subsection")).toExist()
				.expect(item("Delete")).toExist()
				.expect(item("Turn into bullets")).toBeAbsent();
		}),
	);

	it.effect("a paragraph shows its type, the two list conversions, Duplicate and Delete", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(BlockMenu, { node: paragraph, canInsertChild: false, canConvert: true });
			s.expect(tagInput).toBeAbsent()
				.expect(Locator.text("paragraph")).toExist()
				.expect(Locator.tag("button")).toHaveCount(4)
				.expect(item("Turn into bullets")).toExist()
				.expect(item("Turn into numbered list")).toExist()
				.expect(item("Duplicate")).toExist()
				.expect(item("Delete")).toExist()
				.expect(item("Add child")).toBeAbsent();
		}),
	);

	it.effect("a paragraph without a conversion handler shows no conversions", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(BlockMenu, { node: paragraph, canInsertChild: false, canConvert: false });
			s.expect(Locator.tag("button")).toHaveCount(2).expect(item("Turn into bullets")).toBeAbsent();
		}),
	);

	it.effect("a list shows its type, Duplicate and Delete only", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(BlockMenu, { node: list, canInsertChild: false, canConvert: true });
			s.expect(Locator.text("bulletList")).toExist()
				.expect(Locator.tag("button")).toHaveCount(2)
				.expect(item("Duplicate")).toExist()
				.expect(item("Delete")).toExist();
		}),
	);

	it.effect("a conversion asks for the list kind and leaves the menu open", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(BlockMenu, { node: paragraph, canInsertChild: false, canConvert: true });
			s.click(item("Turn into bullets"))
				.emitted(BlockMenuEvents.RequestedConvert({ type: "bulletList" }))
				.click(item("Turn into numbered list"))
				.emitted(BlockMenuEvents.RequestedConvert({ type: "orderedList" }));
		}),
	);

	it.effect("Duplicate, Add child, Add subsection and Delete each ask for the change, then to close", () =>
		Effect.gen(function* () {
			const s = yield* openOnSection();
			const close = BlockMenuEvents.RequestedClose();
			s.click(item("Duplicate"))
				.emitted(BlockMenuEvents.RequestedDuplicate(), close)
				.click(item("Add child"))
				.emitted(BlockMenuEvents.RequestedInsertChild({ type: "paragraph" }), close)
				.click(item("Add subsection"))
				.emitted(BlockMenuEvents.RequestedInsertChild({ type: "section" }), close)
				.click(item("Delete"))
				.emitted(BlockMenuEvents.RequestedRemove(), close);
		}),
	);

	it.effect("a list's Delete asks to remove it, then to close", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(BlockMenu, { node: list, canInsertChild: false, canConvert: true });
			s.click(item("Delete")).emitted(BlockMenuEvents.RequestedRemove(), BlockMenuEvents.RequestedClose());
		}),
	);

	it.effect("the retag draft commits trimmed on blur, and not when it is unchanged or blank", () =>
		Effect.gen(function* () {
			const s = yield* openOnSection();
			s.type(tagInput, "  persona ")
				.expect(tagInput).toHaveValue("  persona ")
				.blur(tagInput)
				.emitted(BlockMenuEvents.RequestedRetag({ tag: "persona" }))
				.type(tagInput, "role")
				.blur(tagInput)
				.type(tagInput, "   ")
				// The end check fails on any event no step acknowledged.
				.blur(tagInput);
		}),
	);

	it.effect("a draft with no character a tag can hold is blank", () =>
		Effect.gen(function* () {
			const s = yield* openOnSection();
			s.type(tagInput, "<>").blur(tagInput);
		}),
	);

	it.effect("Enter commits the draft and closes; Escape closes without a commit", () =>
		Effect.gen(function* () {
			const s = yield* openOnSection();
			s.type(tagInput, "persona")
				.keydown(tagInput, "Enter")
				.emitted(BlockMenuEvents.RequestedRetag({ tag: "persona" }), BlockMenuEvents.RequestedClose())
				.type(tagInput, "rules")
				.keydown(tagInput, "Escape")
				.emitted(BlockMenuEvents.RequestedClose())
				.keydown(tagInput, "a")
				.expectIgnored();
		}),
	);

	it.effect("Enter on an unchanged tag only closes", () =>
		Effect.gen(function* () {
			const s = yield* openOnSection(false);
			s.expect(item("Add child")).toBeAbsent()
				.keydown(tagInput, "Enter")
				.emitted(BlockMenuEvents.RequestedClose());
		}),
	);
});
