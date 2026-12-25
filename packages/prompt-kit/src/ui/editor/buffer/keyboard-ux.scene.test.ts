// The editor's keys (Enter, Backspace, Delete, the arrows, IME, Shift+Enter)
// and a host's undo, as tests/ui/editor/buffer/keyboard-ux.test.tsx checked
// them on the React surface. Focus and the caret are read as data: the open
// editor's `SeatEditor` mount focuses it and seats its caret.
import type { View } from "@effect/ui";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptBlockNode, PromptDocument } from "../../../document/nodes/types";
import { PromptFlowXmlMessage } from "./index";
import {
	clickRow,
	editor,
	editorScene,
	editorValue,
	paragraph,
	pasteText,
	pressKey,
	prompt,
	promptOf,
	selectedNodeId,
	settle,
	typeText,
	type EditorScene,
} from "./testing";

/** React's `setup`: paragraphs `p0`, `p1`, ... of `texts`, or the given nodes. */
const setup = (texts: ReadonlyArray<string> = ["Alpha", "Beta"], nodes?: ReadonlyArray<PromptBlockNode>) =>
	editorScene(promptOf(...(nodes ?? texts.map((text, index) => paragraph(`p${index}`, text)))));

/** React's `edit`: a click on the row of `id` that seats the caret at `start` (the selection then reaches `end` in the keys that follow). */
const edit = (s: EditorScene, id: string, start: number) => clickRow(s, id, { offset: start });

/** The host writes an earlier document back, as its undo does, and the surface recovers its caret. */
const restore = (s: EditorScene, before: PromptDocument) => {
	s.props({ ...s.current.props, prompt: before });
	settle(s);
	const recover = s.subscriptions.find((key) => key.startsWith("recover-edit"));
	if (recover !== undefined) {
		s.subscription(recover, PromptFlowXmlMessage.LostEditTarget());
		settle(s);
	}
};

const contents = (s: EditorScene) => prompt(s).nodes.map((node) => (node as { readonly content?: unknown }).content);

/**
 * The open editor as focus sees it: its value, and the caret its `SeatEditor`
 * mount seats (focusing it), as a range of the value. Undefined without an editor.
 */
const seat = (s: EditorScene) => {
	const find = (view: View.Node<any, any>): View.Element<any, any> | undefined => {
		if (view._tag !== "Element") return undefined;
		if (view.tag === "textarea") return view;
		for (const child of view.children) {
			const found = find(child);
			if (found !== undefined) return found;
		}
		return undefined;
	};
	const textarea = find(s.view);
	if (textarea === undefined) return undefined;
	if (textarea.mount?.name !== "SeatEditor") throw new Error("The open editor has no SeatEditor mount");
	const { caret, value } = (textarea.mount as unknown as { readonly args: { readonly caret?: number | "end" | readonly [number, number]; readonly value: string } }).args;
	const clamp = (offset: number) => Math.max(0, Math.min(value.length, offset));
	const [start, end] =
		caret === undefined || caret === "end"
			? [value.length, value.length]
			: typeof caret === "number"
				? [clamp(caret), clamp(caret)]
				: [clamp(caret[0]), clamp(caret[1])];
	return { value, start, end };
};

it.effect("scene: Enter replaces selected text and focuses the new paragraph", () =>
	Effect.gen(function* () {
		const s = yield* setup(["Alpha OLD Beta"]);
		edit(s, "p0", 6);
		pressKey(s, "Enter", { start: 6, end: 9 });
		expect(contents(s)).toEqual([["Alpha "], [" Beta"]]);
		expect(seat(s)).toEqual({ value: " Beta", start: 0, end: 0 });
	}));

it.effect("scene: Backspace joins adjacent paragraphs at the caret", () =>
	Effect.gen(function* () {
		const s = yield* setup();
		edit(s, "p1", 0);
		pressKey(s, "Backspace", { start: 0 });
		expect(contents(s)).toEqual([["AlphaBeta"]]);
		expect(seat(s)).toEqual({ value: "AlphaBeta", start: 5, end: 5 });
	}));

it.effect("scene: Delete joins adjacent paragraphs at the caret", () =>
	Effect.gen(function* () {
		const s = yield* setup();
		edit(s, "p0", 5);
		pressKey(s, "Delete", { start: 5 });
		expect(contents(s)).toEqual([["AlphaBeta"]]);
		expect(seat(s)?.start).toBe(5);
	}));

it.effect("scene: IME confirmation Enter does not split the composing paragraph", () =>
	Effect.gen(function* () {
		const s = yield* setup(["日本"]);
		edit(s, "p0", 2);
		pressKey(s, "Enter", { start: 2, composing: true });
		expect(prompt(s).nodes).toHaveLength(1);
	}));

it.effect("scene: ArrowRight at paragraph end continues at next paragraph start", () =>
	Effect.gen(function* () {
		const s = yield* setup();
		edit(s, "p0", 5);
		pressKey(s, "ArrowRight", { start: 5 });
		expect(editorValue(s)).toBe("Beta");
		expect(seat(s)?.start).toBe(0);
		pressKey(s, "ArrowLeft", { start: 0 });
		expect(editorValue(s)).toBe("Alpha");
		expect(seat(s)?.start).toBe(5);
	}));

it.effect("scene: host undo of Enter retains a typing caret", () =>
	Effect.gen(function* () {
		const s = yield* setup(["AlphaBeta"]);
		const before = prompt(s);
		edit(s, "p0", 5);
		pressKey(s, "Enter", { start: 5 });
		expect(editorValue(s)).toBe("Beta");
		restore(s, before);
		s.expect(editor).toExist();
		expect(seat(s)).toEqual({ value: "AlphaBeta", start: 5, end: 5 });
	}));

it.effect("scene: ShiftEnter permits a literal soft newline without structural mutation", () =>
	Effect.gen(function* () {
		const s = yield* setup(["AlphaBeta"]);
		edit(s, "p0", 5);
		pressKey(s, "Enter", { start: 5, shift: true });
		// The surface leaves the key to the textarea: its default (the newline) runs.
		expect(s.defaultPrevented).toBe(false);
		expect(prompt(s).nodes).toHaveLength(1);
		typeText(s, "Alpha\nBeta", 6);
		expect(contents(s)).toEqual([["Alpha\nBeta"]]);
		expect(seat(s)?.value).toBe("Alpha\nBeta");
	}));

it.effect("scene: Left/Right with a selected range does not jump to another row", () =>
	Effect.gen(function* () {
		const s = yield* setup();
		edit(s, "p0", 0);
		pressKey(s, "ArrowRight", { start: 0, end: 5 });
		expect(editorValue(s)).toBe("Alpha");
		pressKey(s, "ArrowLeft", { start: 0, end: 5, shift: true });
		expect(editorValue(s)).toBe("Alpha");
	}));

it.effect("scene: host undo of a multiline paste returns to the original item and keeps typing", () =>
	Effect.gen(function* () {
		const s = yield* setup([""]);
		edit(s, "p0", 0);
		typeText(s, "- ", 2);
		const before = prompt(s);
		pasteText(s, "One\nTwo");
		expect(editorValue(s)).toBe("Two");
		restore(s, before);
		s.expect(editor).toExist();
		expect(seat(s)?.value).toBe("");
		expect(editorValue(s)).toBe("");
		typeText(s, "Keep typing");
		expect(JSON.stringify(prompt(s))).toContain("Keep typing");
	}));

describe("Backspace into a bullet", () => {
	for (const prefix of ["", "Existing "]) {
		it.effect(`scene: Backspace carries paragraph text into a bullet with prefix ${JSON.stringify(prefix)} and focuses the join`, () =>
			Effect.gen(function* () {
				const s = yield* setup([], [
					{ type: "bulletList", id: "list", items: [{ type: "listItem", content: [prefix] }] },
					{ type: "paragraph", id: "p", content: ["A diagram is a visual argument"] },
				]);
				const before = prompt(s);
				edit(s, "p", 0);
				pressKey(s, "Backspace", { start: 0 });
				expect(prompt(s).nodes).toHaveLength(1);
				expect(editorValue(s)).toBe(prefix + "A diagram is a visual argument");
				expect(seat(s)?.start).toBe(prefix.length);
				restore(s, before);
				expect(prompt(s).nodes).toHaveLength(2);
			}));
	}
});

it.effect("scene: Backspace removes an existing bullet in place, keeping the text focused", () =>
	Effect.gen(function* () {
		const s = yield* setup([], [
			{ type: "paragraph", id: "intro", content: ["A diagram is a visual argument"] },
			{
				type: "bulletList",
				id: "list",
				items: [
					{ type: "listItem", id: "item", content: ["The isomorphism Test"] },
					{ type: "listItem", content: ["If the supporting prose disappeared"] },
				],
			},
		]);
		edit(s, "item", 0);
		pressKey(s, "Backspace", { start: 0 });
		expect(prompt(s).nodes.map((node) => node.type)).toEqual(["paragraph", "paragraph", "bulletList"]);
		expect(seat(s)).toEqual({ value: "The isomorphism Test", start: 0, end: 0 });
	}));

describe("a block nested in a list item takes no caret", () => {
	/** Items one (with the nested blocks) and two, then a paragraph. */
	const withNested = (children: ReadonlyArray<PromptBlockNode>, items: ReadonlyArray<string> = ["one", "two"]) =>
		setup([], [
			{
				type: "bulletList",
				id: "list",
				items: items.map((text, index) => ({
					type: "listItem" as const,
					id: text,
					content: [text],
					...(index === 0 ? { children: [...children] } : {}),
				})),
			},
			paragraph("after", "after"),
		]);

	it.effect.each([
		["paragraph", paragraph("np", "note")],
		["codeBlock", { type: "codeBlock", id: "np", code: "note" }],
		["raw", { type: "raw", id: "np", value: "note" }],
		["field", { type: "field", id: "np", label: "Tone", value: ["note"] }],
		[
			"section with a list",
			{
				type: "section",
				id: "np",
				tag: "note",
				children: [{ type: "bulletList", id: "inside", items: [{ type: "listItem", id: "in", content: ["in"] }] }],
			},
		],
	] as ReadonlyArray<readonly [string, PromptBlockNode]>)("scene: the arrows skip a nested %s", ([, nested]) =>
		Effect.gen(function* () {
			const s = yield* withNested([nested]);
			edit(s, "one", 3);
			pressKey(s, "ArrowDown");
			expect(seat(s)).toEqual({ value: "two", start: 0, end: 0 });
			pressKey(s, "ArrowUp", { start: 0 });
			expect(seat(s)?.value).toBe("one");
		}));

	it.effect("scene: a click on it selects the block", () =>
		Effect.gen(function* () {
			const s = yield* withNested([paragraph("np", "note")]);
			edit(s, "one", 3);
			clickRow(s, "np", { offset: 1 });
			expect(selectedNodeId(s)).toBe("np");
			expect(seat(s)).toBeUndefined();
		}));

	it.effect("scene: Backspace and Delete do not join text across it", () =>
		Effect.gen(function* () {
			const s = yield* withNested([paragraph("np", "note")], ["one"]);
			const before = prompt(s);
			edit(s, "after", 0);
			pressKey(s, "Backspace", { start: 0 });
			expect(prompt(s)).toBe(before);
			expect(seat(s)).toEqual({ value: "one", start: 3, end: 3 });

			const two = yield* withNested([paragraph("np", "note")]);
			const untouched = prompt(two);
			edit(two, "one", 3);
			pressKey(two, "Delete");
			expect(prompt(two)).toBe(untouched);
		}));
});
