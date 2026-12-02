// The typing commands of the surface (slash, autoformat, paste, the block
// menu's conversion), as tests/ui/editor/buffer/typing-commands.test.tsx
// checked them on the React surface. Focus and the caret are read as data: the
// open editor's `SeatEditor` mount focuses it and seats its caret.
import type { View } from "@effect/ui";
import { Scene } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { BulletListNode, PromptBlockNode } from "../../../document/nodes/types";
import { BlockMenu, BlockMenuEvents } from "./BlockMenu";
import "./index";
import { SlashMenu, SlashMenuEvents } from "./SlashMenu";
import {
	blockMenuEmits,
	clickBlockGrip,
	clickRow,
	editorScene,
	editorValue,
	paragraph,
	pasteText,
	pressDocumentKey,
	pressKey,
	prompt,
	promptOf,
	slashMenuEmits,
	typeText,
	type EditorScene,
} from "./testing";

/** React's `renderEditor`: one paragraph with the id "paragraph", selected or not. */
const renderEditor = (text = "", selected = false) =>
	editorScene(promptOf(paragraph("paragraph", text)), selected ? { selectedNodeId: "paragraph" } : {});

/** React's `startEditing`: a click on the paragraph's text, the caret at the end. */
const startEditing = (s: EditorScene) => clickRow(s, "paragraph");

const node = (s: EditorScene, index: number): PromptBlockNode => {
	const found = prompt(s).nodes[index];
	if (found === undefined) throw new Error(`The document has no node ${index}`);
	return found;
};

const itemContents = (s: EditorScene, index: number) => (node(s, index) as BulletListNode).items.map((item) => item.content);

const slashMenuOpen = (s: EditorScene) => Scene.children(s.view, SlashMenu).length === 1;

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

describe("PromptFlowXml typing commands", () => {
	it.effect("scene: opens slash on a blank row created by Enter and keeps editing the chosen list", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor("Introduction");
			startEditing(s);
			pressKey(s, "Enter");
			expect(prompt(s).nodes).toHaveLength(2);
			expect(editorValue(s)).toBe("");
			typeText(s, "/");
			expect(slashMenuOpen(s)).toBe(true);
			typeText(s, "/bul");
			pressKey(s, "Enter");
			expect(slashMenuOpen(s)).toBe(false);
			expect(node(s, 1).type).toBe("bulletList");
			typeText(s, "First");
			pressKey(s, "Enter");
			typeText(s, "Second");
			expect(itemContents(s, 1)).toEqual([["First"], ["Second"]]);
			pressKey(s, "Tab");
			const nested = node(s, 1) as BulletListNode;
			expect(nested.items).toHaveLength(1);
			expect((nested.items[0]?.children?.[0] as BulletListNode).items[0]?.content).toEqual(["Second"]);
			expect(editorValue(s)).toBe("Second");
		}));

	it.effect("scene: autoformats a typed dash-space after Enter and keeps the new item focused", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor("Introduction");
			startEditing(s);
			pressKey(s, "Enter");
			typeText(s, "-");
			typeText(s, "- ");
			expect(node(s, 1).type).toBe("bulletList");
			expect(editorValue(s)).toBe("");
			expect(seat(s)).toEqual({ value: "", start: 0, end: 0 });
			typeText(s, "First");
			pressKey(s, "Enter");
			typeText(s, "Second");
			expect(itemContents(s, 1)).toEqual([["First"], ["Second"]]);
		}));

	it.effect("scene: opens slash when typing starts on a selected empty paragraph", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor("", true);
			pressDocumentKey(s, "/");
			expect(editorValue(s)).toBe("/");
			expect(slashMenuOpen(s)).toBe(true);
			typeText(s, "/bul");
			pressKey(s, "Tab");
			expect(node(s, 0).type).toBe("bulletList");
			expect(editorValue(s)).toBe("");
		}));

	for (const [marker, target] of [["-", "bulletList"], ["1.", "orderedList"]] as const) {
		it.effect(`scene: autoformats ${marker} when Space starts editing a selected paragraph`, () =>
			Effect.gen(function* () {
				const s = yield* renderEditor(marker, true);
				pressDocumentKey(s, " ");
				expect(node(s, 0).type).toBe(target);
				expect(editorValue(s)).toBe("");
				expect(seat(s)).toEqual({ value: "", start: 0, end: 0 });
			}));
	}

	it.effect("scene: keeps the caret in a list chosen by clicking the slash menu", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor();
			startEditing(s);
			typeText(s, "/");
			// The option's press keeps the focus (SlashMenu cancels its mousedown); its click picks.
			slashMenuEmits(s, "paragraph", SlashMenuEvents.Picked({ commandId: "bullets" }));
			expect(slashMenuOpen(s)).toBe(false);
			expect(node(s, 0).type).toBe("bulletList");
			expect(seat(s)).toEqual({ value: "", start: 0, end: 0 });
			typeText(s, "First");
			pressKey(s, "Enter");
			typeText(s, "Second");
			expect(itemContents(s, 0)).toEqual([["First"], ["Second"]]);
		}));
});

describe("paragraph and paste authoring", () => {
	it.effect("scene: turns a dash-space on a soft new line into a bullet, preserving surrounding prose", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor("Introduction\n-\nConclusion");
			startEditing(s);
			typeText(s, "Introduction\n- \nConclusion", 15);
			expect(prompt(s).nodes.map((block) => block.type)).toEqual(["paragraph", "bulletList", "paragraph"]);
			typeText(s, "First bullet");
			pressKey(s, "Enter");
			typeText(s, "Second bullet");
			expect(itemContents(s, 1)).toEqual([["First bullet"], ["Second bullet"]]);
		}));

	it.effect("scene: turns existing prose into a bullet by completing a marker before it", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor("-Keep this text");
			startEditing(s);
			typeText(s, "- Keep this text", 2);
			expect(node(s, 0).type).toBe("bulletList");
			expect(editorValue(s)).toBe("Keep this text");
			expect(seat(s)?.start).toBe(0);
		}));

	it.effect("scene: converts a paragraph through its menu, with one item per source line", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor("First\nSecond");
			clickBlockGrip(s, "paragraph");
			const [menu] = Scene.children(s.view, BlockMenu);
			// A paragraph's menu offers "Turn into bullets".
			expect((menu?.props as { readonly canConvert?: boolean } | undefined)?.canConvert).toBe(true);
			blockMenuEmits(s, "paragraph", BlockMenuEvents.RequestedConvert({ type: "bulletList" }));
			expect(itemContents(s, 0)).toEqual([["First"], ["Second"]]);
			expect(seat(s)).toBeDefined();
		}));

	it.effect("scene: pastes Markdown lines into a real list instead of one multiline item", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor();
			startEditing(s);
			pasteText(s, "- First\n- Second\n");
			expect(itemContents(s, 0)).toEqual([["First"], ["Second"]]);
			expect(editorValue(s)).toBe("Second");
		}));

	it.effect("scene: pastes ordinary lines into separate items when the caret is in a bullet", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor();
			startEditing(s);
			typeText(s, "- ");
			pasteText(s, "First\nSecond");
			expect(itemContents(s, 0)).toEqual([["First"], ["Second"]]);
			expect(editorValue(s)).toBe("Second");
			pressKey(s, "Enter");
			expect((node(s, 0) as BulletListNode).items).toHaveLength(3);
		}));

	it.effect("scene: replaces selected text when pasting into a bullet and retains its suffix", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor();
			startEditing(s);
			typeText(s, "- ");
			typeText(s, "prefix OLD suffix");
			pasteText(s, "- Alpha\n- Beta", { start: 7, end: 10 });
			expect(itemContents(s, 0)).toEqual([["prefix Alpha"], ["Beta suffix"]]);
			expect(seat(s)?.start).toBe(4);
		}));

	it.effect("scene: pastes ordinary text as paragraphs that can immediately become bullets", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor();
			startEditing(s);
			pasteText(s, "First\nSecond");
			expect(prompt(s).nodes.map((block) => block.type)).toEqual(["paragraph", "paragraph"]);
			expect(editorValue(s)).toBe("Second");
			pressKey(s, "Enter");
			typeText(s, "- ");
			expect(node(s, 2).type).toBe("bulletList");
		}));
});

it.effect("scene: pastes new lines after existing prose even when the first paragraph is unchanged", () =>
	Effect.gen(function* () {
		const s = yield* renderEditor("Keep this");
		startEditing(s);
		pasteText(s, "\n- First\n- Second");
		expect(prompt(s).nodes.map((block) => block.type)).toEqual(["paragraph", "bulletList"]);
		expect(itemContents(s, 1)).toEqual([["First"], ["Second"]]);
		expect(editorValue(s)).toBe("Second");
	}));
