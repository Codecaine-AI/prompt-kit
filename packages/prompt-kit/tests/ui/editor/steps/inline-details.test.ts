// A text edit re-parses a row's variables and references from their `{{name}}`
// form. What that form does not show (fallback, id, metadata) must survive.
import { describe, expect, it } from "@effect/vitest"
import type { PromptBlockNode, PromptDocument, PromptInline, ReferenceNode, VariableReferenceNode } from "../../../../src/index";
import { visitPrompt } from "../../../../src/document/transforms/visit";
import { derivePrompt } from "../../../../src/ui/editor/buffer/derive";
import { ensurePromptNodeIds } from "../../../../src/ui/editor/model";
import { pasteListItemsStep, splitListItemStep } from "../../../../src/ui/editor/steps/list-item-steps";
import { commitEdit, splitParagraphSteps } from "../../../../src/ui/editor/steps/node-mutations";
import { convertParagraphToStep } from "../../../../src/ui/editor/steps/structure-steps";
import { autoformatParagraphLine, pasteParagraphLines } from "../../../../src/ui/editor/steps/writing-steps";

const variable = (id: string, name = "topic"): VariableReferenceNode => ({
	type: "variable", name, id, fallback: [`default ${id}`], metadata: { source: id },
});
const reference: ReferenceNode = { type: "reference", kind: "tool", name: "search", id: "r", metadata: { source: "r" } };

const doc = (node: PromptBlockNode): PromptDocument =>
	ensurePromptNodeIds({ kind: "prompt", schemaVersion: "prompt-kit/v1", id: "details", nodes: [node] });
const paragraph = (...content: PromptInline[]) => doc({ type: "paragraph", id: "n", content });
const list = (...content: PromptInline[]) => doc({ type: "bulletList", id: "n", items: [{ type: "listItem", id: "i", content }] });
const field = (...content: PromptInline[]) => doc({ type: "field", id: "n", label: "L", value: content });

/** Types `text` over the first editable row. */
const type = (before: PromptDocument, text: string): PromptDocument => {
	const { entriesById, lines } = derivePrompt(before);
	let after = before;
	commitEdit(before, entriesById.get("n")!, lines[0]!, text, (next) => { after = next; });
	return after;
};

/** Every top-level variable and reference, in document order. */
const tokens = (prompt: PromptDocument) => {
	const found: Array<unknown> = [];
	visitPrompt(prompt, ({ node }) => {
		if ("type" in node && (node.type === "variable" || node.type === "reference")) found.push(node);
	});
	return found;
};

describe("variables and references across a text edit", () => {
	const v = variable("v");

	it.each([
		["a paragraph", () => type(paragraph("Study ", v, " with ", reference), "Study {{topic}} with {{tool:search}}!")],
		["a list item", () => type(list("Study ", v, " with ", reference), "Study {{topic}} with {{tool:search}}!")],
		["a field", () => type(field("Study ", v, " with ", reference), "Study {{topic}} with {{tool:search}}!")],
		["a paragraph split", () => splitParagraphSteps(paragraph("Study ", v, " with ", reference), "n", "Study {{topic}} wi", "th {{tool:search}}").prompt],
		["an item split", () => splitListItemStep(list("Study ", v, " with ", reference), "n", 0, "Study {{topic}} wi", "th {{tool:search}}").prompt],
		["a paste in a paragraph", () => pasteParagraphLines(paragraph(v, " ", reference), "n", "{{topic}} a\n- b\n- c {{tool:search}}", 0)!.prompt],
		["a paste in an item", () => pasteListItemsStep(list(v, " ", reference), "n", 0, "{{topic}} ", "a\n- b\n- c", "{{tool:search}}").prompt],
		["a line that becomes a list", () => autoformatParagraphLine(paragraph(v, "\n-", reference), "n", "{{topic}}\n- {{tool:search}}", 10, 27)!.prompt],
		["a block conversion", () => convertParagraphToStep(paragraph("-", v, reference), "n", "bulletList", {
			content: [{ type: "variable", name: "topic" }, { type: "reference", kind: "tool", name: "search" }],
		})!.prompt],
	] as const)("keep their fallback, id and metadata in %s", (_name, edit) => {
		expect(tokens(edit())).toEqual([v, reference]);
	});

	const first = variable("one");
	const second = variable("two");
	const bare = (name: string) => ({ type: "variable", name });

	it.each([
		["edits the text between them", "{{topic}} or {{topic}}", [first, second]],
		["removes the first", " and {{topic}}", [second]],
		["removes the second", "{{topic}} and ", [first]],
		["renames the first", "{{goal}} and {{topic}}", [bare("goal"), second]],
		["changes the first to a reference", "{{tool:topic}} and {{topic}}", [{ type: "reference", kind: "tool", name: "topic" }, second]],
		["adds one between them", "{{topic}}, {{topic}} and {{topic}}", [first, bare("topic"), second]],
	] as const)("two of the same name each keep their own details when the user %s", (_name, text, expected) => {
		expect(tokens(type(paragraph(first, " and ", second), text))).toEqual(expected);
	});
});
