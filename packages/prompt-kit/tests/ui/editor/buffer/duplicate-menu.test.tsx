import { afterEach, expect, it } from "@effect/vitest"
import { cleanup, fireEvent, render } from "@testing-library/react";

import { type PromptDocument, type VariableReferenceNode, validatePrompt } from "../../../../src/index";
import { PromptFlowXml } from "../../../../src/ui/editor/buffer";
import { createPromptEditorModel } from "../../../../src/ui/editor/model";

afterEach(cleanup);

it.each([
	["listItem", "with an inline ID", "inline-topic"],
	["paragraph", "with an inline ID", "inline-topic"],
	["listItem", "without an inline ID", undefined],
	["paragraph", "without an inline ID", undefined],
] as const)("Duplicate keeps a %s %s valid", (type, _label, inlineId) => {
	const reference: VariableReferenceNode = {
		type: "variable",
		name: "topic",
		fallback: [{ type: "variable", name: "topic", id: "node-variable-1" }],
		...(inlineId ? { id: inlineId } : {}),
	};
	const content = [reference];
	const sourceId = "source-node";
	const sourceSnapshot = { type, id: sourceId, content: structuredClone(content) };
	const prompt: PromptDocument = {
		kind: "prompt",
		schemaVersion: "prompt-kit/v1",
		id: "duplicate-menu",
		nodes: type === "listItem"
			? [{
				type: "bulletList",
				id: "source-list",
				items: [{ type, id: sourceId, content }],
			}]
			: [{ type, id: sourceId, content }],
	};
	const options = { declaredVariables: ["topic"] };
	expect(validatePrompt(prompt, options)).toEqual({ ok: true, diagnostics: [] });

	const model = createPromptEditorModel(prompt, options);
	const changes: PromptDocument[] = [];
	const { container, getByRole } = render(
		<PromptFlowXml
			prompt={model.prompt}
			model={model}
			onSelectNode={() => {}}
			onPromptChange={(next) => changes.push(next)}
		/>,
	);

	const row = container.querySelector(`[data-prompt-node-id="${sourceId}"]`);
	if (!row) throw new Error("Source row missing");
	fireEvent.mouseEnter(row);
	const handle = type === "listItem" ? "Item handle and menu" : "Block handle and menu";
	fireEvent.click(getByRole("button", { name: handle }));
	fireEvent.click(getByRole("button", { name: "Duplicate" }));

	expect(changes).toHaveLength(1);
	const [next] = changes;
	const [first] = next.nodes;
	const siblings = first?.type === "bulletList" ? first.items : next.nodes;
	expect(siblings).toHaveLength(2);
	const [original, copy] = siblings;
	expect(original).toEqual(sourceSnapshot);
	if (!copy || (copy.type !== "listItem" && copy.type !== "paragraph")) {
		throw new Error("Duplicate node missing");
	}
	expect(copy.type).toBe(type);
	expect(typeof copy.id).toBe("string");
	expect(copy.id).not.toBe(sourceId);
	expect(copy.content).toHaveLength(1);
	const [copiedReference] = copy.content;
	if (typeof copiedReference === "string" || copiedReference?.type !== "variable") {
		throw new Error("Duplicate variable missing");
	}
	expect(copiedReference.name).toBe("topic");
	const nested = copiedReference.fallback?.[0];
	if (!nested || typeof nested === "string") throw new Error("Copied fallback missing");
	expect(nested.id).toBeDefined();
	expect(nested.id).not.toBe("node-variable-1");
	expect(copiedReference.id).not.toBe("node-variable-1");
	expect(nested.id).not.toBe(copiedReference.id);
	expect(validatePrompt(next, options)).toEqual({ ok: true, diagnostics: [] });
});
