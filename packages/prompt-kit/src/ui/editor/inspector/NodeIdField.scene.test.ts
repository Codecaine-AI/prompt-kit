import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { definePrompt } from "../../../index";
import { createPromptEditorModel } from "../model";
import { applySteps, type PromptStep } from "../transactions";
import { NodeIdField, NodeIdFieldEvents, type NodeIdFieldProps } from "./NodeIdField";

const prompt = definePrompt({
	id: "ids",
	nodes: [
		{ type: "section", id: "intro", tag: "intro", children: [] },
		{ type: "section", id: "rules", tag: "rules", children: [] },
	],
});

const props = (selectedNodeId: string): NodeIdFieldProps => {
	const entry = createPromptEditorModel(prompt, { selectedNodeId }).selectedEntry;
	if (!entry) throw new Error(`no entry ${selectedNodeId}`);
	return { prompt, entry };
};

const field = HtmlLocator.role("textbox", { name: "node id" });

/** The rename the field asks for: a remove and an insert at the same path. */
const renamed = ({ entry }: NodeIdFieldProps, nextId: string) => {
	const steps: ReadonlyArray<PromptStep> = [
		{ op: "remove", path: entry.path, removed: entry.node },
		{ op: "insert", path: entry.path, node: { ...entry.node, id: nextId } },
	];
	return NodeIdFieldEvents.RequestedPromptChange({ prompt: applySteps(prompt, steps), selectedNodeId: nextId, steps });
};

describe("NodeIdField", () => {
	it.effect("scene: Enter commits the trimmed id as a remove and insert pair", () =>
		Effect.gen(function* () {
			const intro = props("intro");
			const s = yield* HtmlScene.make(NodeIdField, intro);
			s.expect(field).toHaveValue("intro")
				.type(field, " opening ")
				.keydown(field, "Enter")
				.emitted(renamed(intro, "opening"));
		}));

	it.effect("scene: blur commits too, and an empty id goes back to the stored one", () =>
		Effect.gen(function* () {
			const intro = props("intro");
			const s = yield* HtmlScene.make(NodeIdField, intro);
			s.type(field, "   ")
				.blur(field)
				.expect(field).toHaveValue("intro")
				.type(field, "opening")
				.blur(field)
				.emitted(renamed(intro, "opening"));
		}));

	it.effect("scene: another selected entry shows its own id, not the draft", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(NodeIdField, props("intro"));
			s.type(field, "half typed")
				.props(props("rules"))
				.expect(field).toHaveValue("rules");
		}));
});
