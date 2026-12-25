// The lab's draft history as data holds to createPromptLabHistory, the object it replaces in the lab's Model.
import { describe, expect, it } from "@effect/vitest";
import { canonicalizePrompt, type PromptDocument } from "../../../../src/index";
import { nestListItemStep, splitListItemStep } from "../../../../src/ui/editor/steps/list-item-steps";
import { updatePromptBlockNodeByIdWithStep } from "../../../../src/ui/editor/transactions";
import {
	commitDraftMeta,
	commitDraftSteps,
	isDraftDirty,
	markDraftSaved,
	redoDraft,
	startDraftHistory,
	undoDraft,
	withNodeIds,
	type DraftHistory,
} from "../../../../src/ui/lab/session/draft-history";
import { createPromptLabHistory, type PromptLabHistory } from "../../../../src/ui/lab/session/prompt-lab-history";

const base: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "history-doc",
	title: "Reader",
	nodes: [
		{ type: "paragraph", id: "a", content: ["Alpha"] },
		{ type: "bulletList", items: [{ type: "listItem", content: ["one"] }, { type: "listItem", content: ["two"] }] },
	],
};

type Op =
	| { readonly op: "edit"; readonly id: string; readonly text: string }
	| { readonly op: "meta"; readonly title?: string; readonly description?: string }
	| { readonly op: "undo" | "redo" | "save" };

/** Runs one op on both histories. */
const step = (data: DraftHistory, object: PromptLabHistory, op: Op): DraftHistory => {
	switch (op.op) {
		case "edit": {
			const { prompt, step } = updatePromptBlockNodeByIdWithStep(data.present, op.id, (node) =>
				node.type === "paragraph" ? { ...node, content: [op.text] } : node,
			);
			if (step === undefined) return data;
			object.commitSteps([step]);
			return commitDraftSteps(data, [step], prompt);
		}
		case "meta":
			object.commitMeta(op);
			return commitDraftMeta(data, op);
		case "undo":
			object.undo();
			return undoDraft(data);
		case "redo":
			object.redo();
			return redoDraft(data);
		case "save":
			object.markSaved();
			return markDraftSaved(data);
	}
};

const SCRIPTS: ReadonlyArray<readonly [string, ReadonlyArray<Op>]> = [
	["edits and undo to the start", [{ op: "edit", id: "a", text: "Beta" }, { op: "edit", id: "a", text: "Gamma" }, { op: "undo" }, { op: "undo" }, { op: "undo" }]],
	["redo after undo, and a new edit drops the redo stack", [{ op: "edit", id: "a", text: "Beta" }, { op: "undo" }, { op: "redo" }, { op: "undo" }, { op: "edit", id: "a", text: "Delta" }, { op: "redo" }]],
	["metadata shares the stack with block edits", [{ op: "meta", title: "Scene reader" }, { op: "edit", id: "a", text: "Beta" }, { op: "meta", description: "Reads." }, { op: "undo" }, { op: "undo" }, { op: "undo" }, { op: "redo" }]],
	["a save moves the baseline and undo survives it", [{ op: "edit", id: "a", text: "Beta" }, { op: "save" }, { op: "undo" }, { op: "redo" }, { op: "edit", id: "a", text: "Gamma" }, { op: "save" }, { op: "undo" }]],
	["no-op commits change nothing", [{ op: "meta", title: "Reader" }, { op: "edit", id: "a", text: "Alpha" }, { op: "redo" }, { op: "undo" }]],
];

describe("draft history", () => {
	it.each(SCRIPTS)("%s: the draft and its dirty flag match the history object after every op", (_name, script) => {
		let data = startDraftHistory(base);
		const object = createPromptLabHistory(base);
		expect(canonicalizePrompt(data.present)).toBe(canonicalizePrompt(object.current()));
		for (const op of script) {
			data = step(data, object, op);
			expect(canonicalizePrompt(data.present)).toBe(canonicalizePrompt(object.current()));
			expect(isDraftDirty(data)).toBe(object.isDirty());
			expect(data.undo.length > 0).toBe(object.canUndo());
			expect(data.redo.length > 0).toBe(object.canRedo());
		}
	});

	it("a history starts with an id on every node, and keeps the editor's document object when it has them all", () => {
		const data = startDraftHistory(base);
		const list = data.present.nodes[1];
		expect(list?.id).toBeTruthy();
		expect(list?.type === "bulletList" && list.items.every((item) => item.id !== undefined)).toBe(true);
		expect(withNodeIds(data.present)).toBe(data.present);
		const { prompt, step } = updatePromptBlockNodeByIdWithStep(data.present, "a", (node) =>
			node.type === "paragraph" ? { ...node, content: ["Beta"] } : node,
		);
		expect(commitDraftSteps(data, [step!], prompt).present).toBe(prompt);
		// Without the editor's document the steps are applied here, to the same content.
		expect(canonicalizePrompt(commitDraftSteps(data, [step!]).present)).toBe(canonicalizePrompt(prompt));
	});

	it.each([
		["nest", (present: PromptDocument, listId: string) => nestListItemStep(present, listId, 1)],
		["split", (present: PromptDocument, listId: string) => splitListItemStep(present, listId, 0, "o", "ne")],
	] as const)("redo of a list %s brings back the ids of the first run", (_name, edit) => {
		const start = startDraftHistory(base);
		const { prompt, step } = edit(start.present, start.present.nodes[1]!.id!);
		const committed = commitDraftSteps(start, [step!], prompt);
		const redone = redoDraft(undoDraft(committed));
		expect(redone.present).toEqual(committed.present);
		expect(withNodeIds(redone.present)).toBe(redone.present);
	});

	it("a change that changes nothing returns the same history", () => {
		const data = startDraftHistory(base);
		expect(commitDraftSteps(data, [])).toBe(data);
		expect(commitDraftMeta(data, { title: "Reader" })).toBe(data);
		expect(undoDraft(data)).toBe(data);
		expect(redoDraft(data)).toBe(data);
		expect(markDraftSaved(data)).toBe(data);
	});
});
