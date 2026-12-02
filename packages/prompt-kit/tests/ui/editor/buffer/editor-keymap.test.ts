// Integration tests for the keymap as the surface wires it: a real document, a
// real line model, real tree entries, and the real step producers behind every
// key. Only the DOM event and the two surface callbacks are stood in for.

import { describe, expect, test } from "bun:test";
import type { PromptBlockNode, PromptDocument } from "../../../../src/index";
import {
	createPromptEditorModel,
	type PromptEditorTreeEntry,
} from "../../../../src/ui/editor/model";
import {
	applySteps,
	revertSteps,
	type PromptStep,
} from "../../../../src/ui/editor/transactions";

import { buildXmlLineModel, type XmlLine } from "../../../../src/document/render/line-model";
import { handleEditorKey, type EditTarget } from "../../../../src/ui/editor/buffer/editor-keymap";
import { registerNestedLists } from "../../../../src/ui/editor/steps/node-mutations";

/* --------------------------------------------------------------- *
 * Harness
 * --------------------------------------------------------------- */

function doc(...nodes: PromptBlockNode[]): PromptDocument {
	return createPromptEditorModel({
		kind: "prompt",
		schemaVersion: "prompt-kit/v1",
		id: "editor-keymap-test",
		nodes,
	}).prompt;
}

interface Pressed {
	/** Document after the keystroke (unchanged when it produced no steps). */
	prompt: PromptDocument;
	steps: PromptStep[];
	/** Where the caret was told to go, if anywhere. */
	moved?: EditTarget | undefined;
	edited: boolean;
	prevented: boolean;
	/** Rendered document, for readable assertions. */
	text: string;
}

/**
 * Presses one key on the row that renders `nodeId` (and `itemIndex`, for a
 * list), with the editor holding `value` and the caret at `caret`.
 */
function press(
	prompt: PromptDocument,
	target: { nodeId: string; itemIndex?: number; role?: XmlLine["role"] },
	key: string,
	options: { value?: string; caret?: number; shiftKey?: boolean } = {},
): Pressed {
	const model = createPromptEditorModel(prompt);
	const lines = buildXmlLineModel(prompt).lines;
	const entriesById = new Map<string, PromptEditorTreeEntry>();
	for (const entry of model.tree) entriesById.set(entry.id, entry);
	for (const entry of model.tree) registerNestedLists(entry, entriesById);

	const line = lines.find(
		(candidate) =>
			candidate.nodeId === target.nodeId &&
			candidate.itemIndex === target.itemIndex &&
			(target.role ? candidate.role === target.role : candidate.editable),
	);
	if (!line) throw new Error(`no row for ${JSON.stringify(target)}`);

	const value = options.value ?? "";
	const caret = options.caret ?? value.length;
	let prevented = false;
	let next = prompt;
	const steps: PromptStep[] = [];
	let moved: EditTarget | undefined;
	let edited = true;

	handleEditorKey(
		{
			key,
			shiftKey: options.shiftKey ?? false,
			metaKey: false,
			ctrlKey: false,
			altKey: false,
			currentTarget: {
				value,
				selectionStart: caret,
				selectionEnd: caret,
			} as HTMLTextAreaElement,
			preventDefault() {
				prevented = true;
			},
		} as unknown as React.KeyboardEvent<HTMLTextAreaElement>,
		line,
		{
			lines,
			entriesById,
			prompt,
			onPromptChange: (result, _id, committed) => {
				next = result;
				steps.push(...(committed ?? []));
			},
			moveEdit: (edit) => {
				moved = edit;
			},
			endEdit: () => {
				edited = false;
			},
		},
	);

	return {
		prompt: next,
		steps,
		moved,
		edited,
		prevented,
		text: buildXmlLineModel(next)
			.lines.map((l) => l.text)
			.join("\n"),
	};
}

/** Ids the editor assigns, so tests can name the nodes they built. */
const id = {
	purpose: "node-section-1",
	nested: "node-section-2",
	para(n: number) {
		return `node-paragraph-${n}`;
	},
	bullets(n: number) {
		return `node-bullet-list-${n}`;
	},
};

function bullets(...items: string[]): PromptBlockNode {
	return {
		type: "bulletList",
		items: items.map((content) => ({ type: "listItem", content: [content] })),
	};
}

/* --------------------------------------------------------------- *
 * Every structural key is ONE transaction
 * --------------------------------------------------------------- */

/**
 * The steps a keystroke reports must be exactly the edit it made: replaying
 * them on the document the key started from has to land on the document the
 * surface was handed. Anything less and undo would restore a state that never
 * existed.
 */
function expectOneTransaction(before: PromptDocument, pressed: Pressed) {
	expect(pressed.steps.length).toBeGreaterThan(0);
	expect(applySteps(before, pressed.steps)).toEqual(pressed.prompt);
}

/* --------------------------------------------------------------- *
 * Enter
 * --------------------------------------------------------------- */

describe("Enter on an empty list item", () => {
	// Preceding nested siblings stay with the parent; the outdented row lands
	// right after them (sibling-carry semantics — trailing siblings are the
	// next test's job).
	test("outdents a nested item to sit after its parent", () => {
		const before = doc({
			type: "bulletList",
			items: [
				{
					type: "listItem",
					content: ["outer"],
					children: [bullets("inner", "")],
				},
			],
		});
		const pressed = press(before, { nodeId: id.bullets(2), itemIndex: 1 }, "Enter");

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("- outer\n    - inner\n-");
		expect(pressed.moved).toEqual({
			nodeId: id.bullets(1),
			itemIndex: 1,
			caret: 0,
		});
	});

	test("outdent carries trailing nested siblings as children of the outdented item", () => {
		const before = doc({
			type: "bulletList",
			items: [
				{
					type: "listItem",
					content: ["outer"],
					children: [bullets("", "tail")],
				},
			],
		});
		const pressed = press(before, { nodeId: id.bullets(2), itemIndex: 0 }, "Enter");

		expectOneTransaction(before, pressed);
		// `tail` follows the outdented row down a level instead of staying
		// stranded under `outer` above it.
		expect(pressed.text).toBe("- outer\n-\n    - tail");
		expect(pressed.moved).toEqual({
			nodeId: id.bullets(1),
			itemIndex: 1,
			caret: 0,
		});
	});

	test("outdents a just-emptied row even when the document text is stale", () => {
		// The textarea runs a keystroke ahead of the committed document: the
		// row was just emptied (value "") while the document still says
		// "stale". The keymap's emptiness verdict wins — the row outdents
		// instead of splitting an empty item into another child.
		const before = doc({
			type: "bulletList",
			items: [
				{
					type: "listItem",
					content: ["outer"],
					children: [bullets("stale")],
				},
			],
		});
		const pressed = press(
			before,
			{ nodeId: id.bullets(2), itemIndex: 0 },
			"Enter",
			{ value: "" },
		);

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("- outer\n- stale");
		expect(pressed.moved).toEqual({
			nodeId: id.bullets(1),
			itemIndex: 1,
			caret: 0,
		});
	});

	test("leaves a top-level list for a paragraph after it", () => {
		const before = doc(bullets("one", ""));
		const pressed = press(before, { nodeId: id.bullets(1), itemIndex: 1 }, "Enter");

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("- one\n\n");
		expect(pressed.moved?.caret).toBe(0);
		expect(pressed.moved?.itemIndex).toBeUndefined();
	});

	test("splits instead when the item carries text", () => {
		const before = doc(bullets("one"));
		const pressed = press(
			before,
			{ nodeId: id.bullets(1), itemIndex: 0 },
			"Enter",
			{ value: "one", caret: 3 },
		);

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("- one\n-");
		expect(pressed.moved).toEqual({
			nodeId: id.bullets(1),
			itemIndex: 1,
			caret: 0,
		});
	});
});

describe("Enter splitting an item that has nested children", () => {
	test("the new item lands as the FIRST child, and the caret follows into that list", () => {
		const before = doc({
			type: "bulletList",
			items: [
				{
					type: "listItem",
					content: ["ab"],
					children: [bullets("kid")],
				},
			],
		});
		const pressed = press(
			before,
			{ nodeId: id.bullets(1), itemIndex: 0 },
			"Enter",
			{ value: "ab", caret: 1 },
		);

		expectOneTransaction(before, pressed);
		// The after-caret text sits directly under the caret — above `kid`,
		// never below the whole subtree.
		expect(pressed.text).toBe("- a\n    - b\n    - kid");
		// The caret moved into the CHILD list (focusListId), not the outer one.
		expect(pressed.moved).toEqual({
			nodeId: id.bullets(2),
			itemIndex: 0,
			caret: 0,
		});
	});
});

describe("Enter on an empty paragraph in a section", () => {
	const build = (...children: PromptBlockNode[]) =>
		doc({ type: "section", tag: "purpose", children });

	test("climbs out when the paragraph trails the section", () => {
		const before = build(
			{ type: "paragraph", content: ["kept"] },
			{ type: "paragraph", content: [""] },
		);
		const pressed = press(before, { nodeId: id.para(2) }, "Enter");

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("<purpose>\n    kept\n</purpose>\n\n");
		expect(pressed.moved).toEqual({
			nodeId: id.para(2),
			itemIndex: undefined,
			caret: 0,
		});
	});

	test("splits when the paragraph is not the last child", () => {
		const before = build(
			{ type: "paragraph", content: [""] },
			{ type: "paragraph", content: ["after"] },
		);
		const pressed = press(before, { nodeId: id.para(1) }, "Enter");

		expectOneTransaction(before, pressed);
		// Still inside the section, now two empty paragraphs where there was one.
		expect(pressed.text).toBe("<purpose>\n    \n\n    \n\n    after\n</purpose>");
	});

	test("splits at the document root, where there is nothing to climb out of", () => {
		const before = doc({ type: "paragraph", content: [""] });
		const pressed = press(before, { nodeId: id.para(1) }, "Enter");

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("\n\n");
	});
});

describe("Enter on a section tag", () => {
	test("drops the caret into the section body without editing anything", () => {
		const before = doc({
			type: "section",
			tag: "purpose",
			children: [{ type: "paragraph", content: ["body"] }],
		});
		const pressed = press(
			before,
			{ nodeId: id.purpose, role: "open" },
			"Enter",
			{ value: "purpose" },
		);

		expect(pressed.steps).toHaveLength(0);
		expect(pressed.moved).toEqual({
			nodeId: id.para(1),
			itemIndex: undefined,
			caret: "end",
		});
	});
});

/* --------------------------------------------------------------- *
 * Backspace
 * --------------------------------------------------------------- */

describe("Backspace at list boundaries", () => {
	for (const kind of ["bulletList", "orderedList"] as const) {
		for (const itemIndex of [0, 1, 2]) {
			for (const text of ["", "Keep {{name}}"] ) {
				test(`${kind} item ${itemIndex} loses its marker and retains text ${JSON.stringify(text)}`, () => {
					const before = doc({type: kind, id: "list", ...(kind === "orderedList" ? {start: 4} : {}), items:
						["First", "Middle", "Last"].map((value, index) => ({type: "listItem", content: [index === itemIndex ? text : value]}))});
					const pressed = press(before, {nodeId: "list", itemIndex}, "Backspace", {value: text, caret: 0});
					expectOneTransaction(before, pressed);
					expect(revertSteps(pressed.prompt, pressed.steps)).toEqual(before);
					const paragraph = pressed.prompt.nodes.find(node => node.type === "paragraph")!;
					expect(paragraph).toMatchObject({content: [text]});
					expect(pressed.moved).toEqual({nodeId: paragraph.id!, itemIndex: undefined, caret: 0});
					if (kind === "orderedList" && itemIndex < 2) expect(pressed.prompt.nodes.at(-1)).toMatchObject({start: 4 + itemIndex + 1});
				});
			}
		}
		for (const prefix of ["", "Existing "]) {
			test(`paragraph joins ${kind} with prefix ${JSON.stringify(prefix)}`, () => {
				const before = doc({type: kind, id: "list", items: [{type: "listItem", content: [prefix]}]}, {type: "paragraph", id: "p", content: ["A diagram"]});
				const pressed = press(before, {nodeId: "p"}, "Backspace", {value: "A diagram", caret: 0});
				expectOneTransaction(before, pressed);
				expect(pressed.prompt.nodes).toHaveLength(1);
				expect(pressed.prompt.nodes[0]).toMatchObject({items: [{content: [prefix + "A diagram"]}]});
				expect(pressed.moved).toEqual({nodeId: "list", itemIndex: 0, caret: prefix.length});
				expect(revertSteps(pressed.prompt, pressed.steps)).toEqual(before);
			});
		}
	}

	test("lifting an item keeps its descendants before following items", () => {
		const before = doc({type: "bulletList", id: "list", items: [
			{type: "listItem", content: ["First"]},
			{type: "listItem", content: ["Lift"], children: [{...bullets("Child"), id: "child"}]},
			{type: "listItem", content: ["Last"]},
		]});
		const pressed = press(before, {nodeId: "list", itemIndex: 1}, "Backspace", {value: "Lift", caret: 0});
		expect(pressed.text).toBe("- First\n\nLift\n\n- Child\n\n- Last");
		expectOneTransaction(before, pressed);
		expect(revertSteps(pressed.prompt, pressed.steps)).toEqual(before);
		expect(pressed.prompt.nodes[2]?.id).toBe("child");
	});

	test("a nested item outdents one level with its text", () => {
		const before = doc({type: "bulletList", id: "list", items: [
			{type: "listItem", content: ["Parent"], children: [{...bullets("Lift", "Following"), id: "child"}]},
		]});
		const pressed = press(before, {nodeId: "child", itemIndex: 0}, "Backspace", {value: "Lift", caret: 0});
		expectOneTransaction(before, pressed);
		expect(pressed.moved).toEqual({nodeId: "list", itemIndex: 1, caret: 0});
		expect(pressed.text).toContain("- Lift");
		expect(pressed.text).toContain("Following");
		expect(revertSteps(pressed.prompt, pressed.steps)).toEqual(before);
	});

	test("a paragraph joins the last visible nested item and retains inline variables", () => {
		const before = doc({type: "bulletList", id: "list", items: [
			{type: "listItem", content: ["Parent"], children: [{...bullets("Child "), id: "child"}]},
		]}, {type: "paragraph", id: "p", content: [{type: "variable", name: "name"}]});
		const pressed = press(before, {nodeId: "p"}, "Backspace", {value: "{{name}}", caret: 0});
		expectOneTransaction(before, pressed);
		expect(pressed.prompt.nodes).toHaveLength(1);
		expect(pressed.moved).toEqual({nodeId: "child", itemIndex: 0, caret: 6});
		expect(JSON.stringify(pressed.prompt)).toContain('"type":"variable"');
		expect(revertSteps(pressed.prompt, pressed.steps)).toEqual(before);
	});
});

/* --------------------------------------------------------------- *
 * Tab / Shift+Tab
 * --------------------------------------------------------------- */

describe("Tab in a list", () => {
	test("nests an item and keeps the caret in it", () => {
		const before = doc(bullets("one", "two"));
		const pressed = press(
			before,
			{ nodeId: id.bullets(1), itemIndex: 1 },
			"Tab",
			{ value: "two", caret: 2 },
		);

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("- one\n    - two");
		// The item moved into a NEW list node; the caret has to follow it there.
		expect(pressed.moved?.nodeId).not.toBe(id.bullets(1));
		expect(pressed.moved?.itemIndex).toBe(0);
		expect(pressed.moved?.caret).toBe(2);
		expect(pressed.edited).toBe(true);
	});

	test("appends to an existing nested list and lands on the new last item", () => {
		const before = doc({
			type: "bulletList",
			items: [
				{ type: "listItem", content: ["one"], children: [bullets("a")] },
				{ type: "listItem", content: ["two"] },
			],
		});
		const pressed = press(
			before,
			{ nodeId: id.bullets(1), itemIndex: 1 },
			"Tab",
			{ value: "two", caret: 3 },
		);

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("- one\n    - a\n    - two");
		expect(pressed.moved).toEqual({
			nodeId: id.bullets(2),
			itemIndex: 1,
			caret: 3,
		});
	});

	test("un-nests with Shift and keeps the caret", () => {
		const before = doc({
			type: "bulletList",
			items: [
				{ type: "listItem", content: ["one"], children: [bullets("two")] },
			],
		});
		const pressed = press(
			before,
			{ nodeId: id.bullets(2), itemIndex: 0 },
			"Tab",
			{ value: "two", caret: 1, shiftKey: true },
		);

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("- one\n- two");
		expect(pressed.moved).toEqual({
			nodeId: id.bullets(1),
			itemIndex: 1,
			caret: 1,
		});
	});

	test("Shift+Tab mid-list carries trailing siblings as children (outliner outdent)", () => {
		const before = doc({
			type: "bulletList",
			items: [
				{
					type: "listItem",
					content: ["one"],
					children: [bullets("a", "b", "c")],
				},
			],
		});
		const pressed = press(
			before,
			{ nodeId: id.bullets(2), itemIndex: 1 },
			"Tab",
			{ value: "b", caret: 1, shiftKey: true },
		);

		expectOneTransaction(before, pressed);
		// `a` stays under `one`; `c` follows `b` down as its child.
		expect(pressed.text).toBe("- one\n    - a\n- b\n    - c");
		expect(pressed.moved).toEqual({
			nodeId: id.bullets(1),
			itemIndex: 1,
			caret: 1,
		});
	});

	test("is swallowed on the first item, which has nothing to nest under", () => {
		const before = doc(bullets("one"));
		const pressed = press(before, { nodeId: id.bullets(1), itemIndex: 0 }, "Tab");

		expect(pressed.steps).toHaveLength(0);
		// Swallowed, so Tab never moves focus out of the buffer.
		expect(pressed.prevented).toBe(true);
	});
});

describe("Tab on a paragraph", () => {
	test("indents into the section directly above it", () => {
		const before = doc(
			{ type: "section", tag: "purpose", children: [{ type: "paragraph", content: ["a"] }] },
			{ type: "paragraph", content: ["moved"] },
		);
		const pressed = press(before, { nodeId: id.para(2) }, "Tab", {
			value: "moved",
			caret: 2,
		});

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("<purpose>\n    a\n\n    moved\n</purpose>");
		expect(pressed.moved).toEqual({
			nodeId: id.para(2),
			itemIndex: undefined,
			caret: 2,
		});
	});

	test("climbs out of its section with Shift", () => {
		const before = doc({
			type: "section",
			tag: "purpose",
			children: [
				{ type: "paragraph", content: ["a"] },
				{ type: "paragraph", content: ["moved"] },
			],
		});
		const pressed = press(before, { nodeId: id.para(2) }, "Tab", {
			value: "moved",
			caret: 5,
			shiftKey: true,
		});

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("<purpose>\n    a\n</purpose>\n\nmoved");
		expect(pressed.moved?.caret).toBe(5);
	});

	test("is swallowed when there is no section beside it", () => {
		const before = doc({ type: "paragraph", content: ["alone"] });
		const pressed = press(before, { nodeId: id.para(1) }, "Tab", {
			value: "alone",
		});

		expect(pressed.steps).toHaveLength(0);
		expect(pressed.prevented).toBe(true);
	});
});

describe("Tab on a section", () => {
	test("nests it under the previous section, children and all", () => {
		const before = doc(
			{ type: "section", tag: "purpose", children: [{ type: "paragraph", content: ["a"] }] },
			{ type: "section", tag: "rules", children: [{ type: "paragraph", content: ["b"] }] },
		);
		const pressed = press(
			before,
			{ nodeId: id.nested, role: "open" },
			"Tab",
			{ value: "rules", caret: 3 },
		);

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe(
			"<purpose>\n    a\n\n    <rules>\n        b\n    </rules>\n</purpose>",
		);
		expect(pressed.moved).toEqual({
			nodeId: id.nested,
			itemIndex: undefined,
			caret: 3,
		});
	});

	test("lifts it back out with Shift", () => {
		const before = doc({
			type: "section",
			tag: "purpose",
			children: [
				{ type: "section", tag: "rules", children: [{ type: "paragraph", content: ["b"] }] },
			],
		});
		const pressed = press(
			before,
			{ nodeId: id.nested, role: "open" },
			"Tab",
			{ value: "rules", caret: 1, shiftKey: true },
		);

		expectOneTransaction(before, pressed);
		expect(pressed.text).toBe("<purpose>\n</purpose>\n\n<rules>\n    b\n</rules>");
		expect(pressed.moved?.caret).toBe(1);
	});
});
