import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { type PromptDocument, type VariableReferenceNode, validatePrompt } from "../../../index";
import { createPromptEditorModel } from "../model";
import { BlockMenuEvents } from "./BlockMenu";
import "./index";
import type { PromptFlowXmlEvents } from "./index";
import { blockMenuEmits, clickBlockGrip, clickItemGrip, clickItemMenuEntry, editorScene } from "./testing";

/** React's checks on the one change a Duplicate committed. */
const checkDuplicate = (
	changes: ReadonlyArray<PromptDocument>,
	{ type, sourceId, sourceSnapshot, options }: {
		readonly type: "listItem" | "paragraph";
		readonly sourceId: string;
		readonly sourceSnapshot: unknown;
		readonly options: { readonly declaredVariables: Array<string> };
	},
): void => {
	expect(changes).toHaveLength(1);
	const [next] = changes;
	if (next === undefined) throw new Error("No change");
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
};

it.effect.each([
	["listItem", "with an inline ID", "inline-topic"],
	["paragraph", "with an inline ID", "inline-topic"],
	["listItem", "without an inline ID", undefined],
	["paragraph", "without an inline ID", undefined],
] as const)("scene: Duplicate keeps a %s %s valid", ([type, _label, inlineId]) =>
	Effect.gen(function* () {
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
			nodes:
				type === "listItem"
					? [{ type: "bulletList", id: "source-list", items: [{ type, id: sourceId, content }] }]
					: [{ type, id: sourceId, content }],
		};
		const options = { declaredVariables: ["topic"] };
		expect(validatePrompt(prompt, options)).toEqual({ ok: true, diagnostics: [] });

		const model = createPromptEditorModel(prompt, options);
		const s = yield* editorScene(model.prompt);
		const changes: Array<PromptDocument> = [];
		const record = (events: ReadonlyArray<PromptFlowXmlEvents>) => {
			for (const event of events) if (event._tag === "RequestedPromptChange") changes.push(event.prompt);
		};

		// Hover the source row, click its grip, then the menu's Duplicate.
		if (type === "listItem") {
			record(clickItemGrip(s, sourceId));
			record(clickItemMenuEntry(s, "Duplicate"));
		} else {
			record(clickBlockGrip(s, sourceId));
			// The block menu is a child (a leaf in a scene): its Duplicate asks for the copy, then to close.
			record(blockMenuEmits(s, sourceId, BlockMenuEvents.RequestedDuplicate()));
			record(blockMenuEmits(s, sourceId, BlockMenuEvents.RequestedClose()));
		}

		checkDuplicate(changes, { type, sourceId, sourceSnapshot, options });
	}),
);
