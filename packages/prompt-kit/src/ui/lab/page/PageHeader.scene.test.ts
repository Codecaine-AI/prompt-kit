import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
	GrowDescriptionInput,
	PromptPageHeader,
	PromptPageHeaderEvents,
	PromptPageHeaderMessage,
	ReadDescriptionCollapsed,
	WriteDescriptionCollapsed,
} from "./PageHeader";

const props = { name: "Planner", description: "Plans the week.", editable: true };
const input = HtmlLocator.role("textbox", { name: "Agent description" });
const toggle = Locator.attr("data-lab-page-description-toggle");

describe("PromptPageHeader", () => {
	it.effect("scene: the name, then the description as text that becomes an in-place editor", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptPageHeader, props);
			s.resolve(ReadDescriptionCollapsed, PromptPageHeaderMessage.CompletedReadDescriptionCollapsed({ collapsed: false }))
				.expect(HtmlLocator.role("heading", { name: "Planner" })).toExist()
				.expect(Locator.attr("data-lab-page-description")).toHaveAttributes({ title: "Click to edit description" })
				.click(Locator.attr("data-lab-page-description"))
				.expectMount(GrowDescriptionInput({ draft: "Plans the week." }))
				.expect(input).toHaveValue("Plans the week.")
				.type(input, "Plans the month.")
				.expectMount(GrowDescriptionInput({ draft: "Plans the month." }))
				.keydown(input, "Enter")
				.expectDefaultPrevented()
				.emitted(PromptPageHeaderEvents.RequestedSaveDescription({ description: "Plans the month." }))
				.expect(input).toBeAbsent();
		}));

	it.effect("scene: Escape cancels the edit, and an unchanged blur saves nothing", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptPageHeader, props);
			s.resolve(ReadDescriptionCollapsed, PromptPageHeaderMessage.CompletedReadDescriptionCollapsed({ collapsed: false }))
				.click(Locator.attr("data-lab-page-description"))
				.expectMount(GrowDescriptionInput({ draft: "Plans the week." }))
				.type(input, "Draft")
				.expectMount(GrowDescriptionInput({ draft: "Draft" }))
				.keydown(input, "Escape")
				.expect(input).toBeAbsent()
				.expect(Locator.text("Plans the week.")).toExist()
				.click(Locator.attr("data-lab-page-description"))
				.expectMount(GrowDescriptionInput({ draft: "Plans the week." }))
				.blur(input)
				.expect(input).toBeAbsent();
		}));

	it.effect("scene: the toggle collapses the description and persists the choice", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptPageHeader, props);
			s.resolve(ReadDescriptionCollapsed, PromptPageHeaderMessage.CompletedReadDescriptionCollapsed({ collapsed: false }))
				.expect(toggle).toHaveAttributes({ "aria-label": "Collapse description", "aria-expanded": "true" })
				.click(toggle)
				.resolve(WriteDescriptionCollapsed, Component.noop)
				.expect(toggle).toHaveAttributes({ "aria-label": "Expand description", "aria-expanded": "false" })
				.expect(Locator.attr("data-lab-page-description")).toBeAbsent();
		}));

	it.effect("scene: a read-only header shows its text without an editor, and its error", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptPageHeader, { name: "Planner", description: "", editable: false, error: "Save failed" });
			s.resolve(ReadDescriptionCollapsed, PromptPageHeaderMessage.CompletedReadDescriptionCollapsed({ collapsed: true }))
				.expect(Locator.attr("data-lab-page-description")).toBeAbsent()
				.click(toggle)
				.resolve(WriteDescriptionCollapsed, Component.noop)
				.expect(Locator.attr("data-lab-page-description")).toHaveAttributes({ title: false })
				.click(Locator.attr("data-lab-page-description"))
				.expect(input).toBeAbsent()
				.expect(Locator.text("Save failed")).toExist();
		}));

	it.effect("story: an empty editable description invites one", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptPageHeader, { ...props, description: "" });
			s.resolve(ReadDescriptionCollapsed, PromptPageHeaderMessage.CompletedReadDescriptionCollapsed({ collapsed: false }));
			assert.deepStrictEqual(s.model, { collapsed: false, editing: false, draft: "" });
		}));
});
