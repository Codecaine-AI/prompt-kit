import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { definePrompt, type PromptBlockNode, type PromptDocument } from "../../../index";
import { createPromptEditorModel } from "../model";
import { updatePromptBlockNodeByIdWithStep } from "../transactions";
import { PromptFlowInspector, PromptFlowInspectorEvents, type PromptFlowInspectorProps } from "./index";
import { SectionAttributesField, SectionAttributesFieldEvents } from "./SectionAttributesField";

const inspect = (prompt: PromptDocument, selectedNodeId?: string): PromptFlowInspectorProps => {
	const model = createPromptEditorModel(prompt, selectedNodeId === undefined ? {} : { selectedNodeId });
	return { prompt, model, selectedEntry: model.selectedEntry };
};

/** The event the inspector emits for an edit of node `id`. */
const change = (prompt: PromptDocument, id: string, updater: (node: PromptBlockNode) => PromptBlockNode) => {
	const result = updatePromptBlockNodeByIdWithStep(prompt, id, updater);
	if (!result.step) throw new Error("the edit changed nothing");
	return PromptFlowInspectorEvents.RequestedPromptChange({ prompt: result.prompt, selectedNodeId: id, steps: [result.step] });
};

describe("PromptFlowInspector", () => {
	it.effect("scene: selecting a valid sibling clears the section tag diagnostic", () =>
		Effect.gen(function* () {
			const prompt = definePrompt({
				id: "instructions",
				nodes: Array.from({ length: 11 }, (_, index) => ({
					type: "section",
					id: `section-${index}`,
					tag: index === 10 ? "bad tag" : "step",
					children: [],
				})),
			});
			const s = yield* HtmlScene.make(PromptFlowInspector, inspect(prompt, "section-10"));
			s.expect(Locator.text("invalid_section_tag")).toExist()
				.expect(HtmlLocator.role("heading", { name: "Diagnostics" })).toExist()
				.props(inspect(prompt, "section-1"))
				.expect(Locator.text("invalid_section_tag")).toBeAbsent()
				.expect(HtmlLocator.role("heading", { name: "Diagnostics" })).toBeAbsent();
		}));

	it.effect("scene: with no block selected, it asks for one", () =>
		Effect.gen(function* () {
			const prompt = definePrompt({ id: "empty", nodes: [] });
			const s = yield* HtmlScene.make(PromptFlowInspector, inspect(prompt));
			s.expect(Locator.text("Select a prompt block to inspect its structure, metadata, and validation notes.")).toExist();
		}));

	it.effect("scene: typing a field label asks the parent to commit the edit with its step", () =>
		Effect.gen(function* () {
			const prompt = definePrompt({
				id: "fields",
				nodes: [{ type: "field", id: "goal", label: "Goal", value: ["Ship it"] }],
			});
			const s = yield* HtmlScene.make(PromptFlowInspector, inspect(prompt, "goal"));
			s.expect(HtmlLocator.role("heading", { name: "Field" })).toExist()
				.type(HtmlLocator.role("textbox", { name: "label" }), "Aim")
				.emitted(change(prompt, "goal", (node) => (node.type === "field" ? { ...node, label: "Aim" } : node)));
		}));

	it.effect("scene: a code language drops whitespace, and the hint shows the fence", () =>
		Effect.gen(function* () {
			const prompt = definePrompt({
				id: "code",
				nodes: [{ type: "codeBlock", id: "snippet", code: "x = 1" }],
			});
			const s = yield* HtmlScene.make(PromptFlowInspector, inspect(prompt, "snippet"));
			s.expect(Locator.text("```")).toExist()
				.type(HtmlLocator.label("language"), "py thon")
				.emitted(change(prompt, "snippet", (node) => (node.type === "codeBlock" ? { ...node, language: "python" } : node)));
		}));

	it.effect("scene: a section's attribute rows commit as an edit of the section", () =>
		Effect.gen(function* () {
			const prompt = definePrompt({
				id: "attrs",
				nodes: [{ type: "section", id: "steps", tag: "steps", children: [] }],
			});
			const s = yield* HtmlScene.make(PromptFlowInspector, inspect(prompt, "steps"));
			s.expect(HtmlLocator.role("textbox", { name: "name" })).toHaveValue("steps")
				.childEmit(SectionAttributesField, "steps", SectionAttributesFieldEvents.RequestedAttrs({ attrs: { priority: "high" } }))
				.emitted(
					change(prompt, "steps", (node) => (node.type === "section" ? { ...node, attrs: { priority: "high" } } : node)),
				);
		}));
});
