import { describe, expect, it } from "@effect/vitest"
import type { PromptBlockNode, PromptDocument } from "../../../../src/index";
import {
	createPromptEditorModel,
	type PromptEditorTreeEntry,
} from "../../../../src/ui/editor/model";

import { buildXmlLineModel } from "../../../../src/document/render/line-model";
import {
	collectEditPoints,
	findEditPointIndex,
	resolveBackspace,
	resolveDeleteForward,
} from "../../../../src/ui/editor/buffer/edit-navigation";

function doc(...nodes: PromptBlockNode[]): PromptDocument {
	return {
		kind: "prompt",
		schemaVersion: "prompt-kit/v1",
		id: "edit-navigation-test",
		nodes,
	};
}

function paragraph(text: string): PromptBlockNode {
	return { type: "paragraph", content: [text] };
}

function bullets(...texts: string[]): PromptBlockNode {
	return {
		type: "bulletList",
		items: texts.map((text) => ({ type: "listItem" as const, content: [text] })),
	};
}

function section(tag: string, ...children: PromptBlockNode[]): PromptBlockNode {
	return { type: "section", tag, children };
}

/** Builds the exact inputs the surface hands the keyboard model. */
function build(input: PromptDocument) {
	const model = createPromptEditorModel(input);
	const lines = buildXmlLineModel(model.prompt, { variables: undefined }).lines;
	const entriesById = new Map<string, PromptEditorTreeEntry>(
		model.tree.map((entry) => [entry.id, entry]),
	);
	return { prompt: model.prompt, lines, entriesById, points: collectEditPoints(lines) };
}

/** Backspace resolution for the Nth editable caret target. */
function backspaceAt(
	input: PromptDocument,
	pointIndex: number,
	valueIsEmpty = false,
) {
	const { lines, entriesById, points } = build(input);
	return resolveBackspace(lines, points, pointIndex, {
		valueIsEmpty,
		entriesById,
	});
}

describe("collectEditPoints", () => {
	it("yields one ordered caret target per editable line", () => {
		const { lines, points } = build(doc(paragraph("one"), bullets("a", "b")));
		expect(points).toHaveLength(3);
		expect(points.map((point) => lines[point.row]!.text.trim())).toEqual([
			"one",
			"- a",
			"- b",
		]);
		expect(points.map((point) => point.itemIndex)).toEqual([
			undefined,
			0,
			1,
		]);
	});

	it("multi-line leaves collapse to a single point on their first line", () => {
		const { points } = build(
			doc({ type: "raw", value: "line one\nline two\nline three" }),
		);
		expect(points).toHaveLength(1);
		expect(points[0]!.itemIndex).toBeUndefined();
	});

	it("findEditPointIndex matches on node id and item index together", () => {
		const { points } = build(doc(bullets("a", "b", "c")));
		const target = points[2]!;
		expect(
			findEditPointIndex(points, {
				nodeId: target.nodeId,
				itemIndex: target.itemIndex,
			}),
		).toBe(2);
		expect(
			findEditPointIndex(points, { nodeId: target.nodeId, itemIndex: 99 }),
		).toBe(-1);
	});
});

describe("resolveBackspace decision table", () => {
	it("nothing precedes the first caret target", () => {
		expect(backspaceAt(doc(paragraph("one"), paragraph("two")), 0)).toEqual({
			kind: "none",
		});
	});

	it("a paragraph cannot join a list across a section boundary", () => {
		expect(backspaceAt(doc(section("notes", bullets("a")), paragraph("b")), 2).kind).toBe("focus-previous");
	});

	it("sibling paragraphs merge", () => {
		const result = backspaceAt(doc(paragraph("one"), paragraph("two")), 1);
		expect(result.kind).toBe("merge-paragraphs");
		// A list item removes its list level, empty or not.
		for (const empty of [false, true]) {
			expect(backspaceAt(doc(bullets("a", empty ? "" : "b")), 1, empty)).toMatchObject({
				kind: "unlist-item", itemIndex: 1,
			});
		}
		// The first list item removes its marker instead of moving up.
		expect(backspaceAt(doc(paragraph("intro"), bullets("a", "b")), 1)).toMatchObject({
			kind: "unlist-item", itemIndex: 0,
		});
		// A paragraph joins the preceding list.
		expect(backspaceAt(doc(bullets("a"), paragraph("b")), 1)).toMatchObject({
			kind: "merge-paragraph-into-list", itemIndex: 0,
		});
	});

	it("paragraphs in different containers never merge", () => {
		// The top-level paragraph's caret target follows the section's last
		// paragraph directly, but merging would pull text across the tag boundary.
		const input = doc(section("notes", paragraph("inside")), paragraph("outside"));
		expect(backspaceAt(input, 2).kind).toBe("focus-previous");
		const { lines, entriesById, points } = build(input);
		expect(resolveDeleteForward(lines, points, 1, entriesById).kind).toBe("none");
	});

	it("an empty paragraph is removed and focus goes back", () => {
		const result = backspaceAt(doc(paragraph("one"), paragraph("")), 1, true);
		expect(result.kind).toBe("remove-empty-paragraph");
		if (result.kind !== "remove-empty-paragraph") throw new Error("unreachable");
		expect(result.previous).toBeDefined();
	});

	it("a raw block only moves the caret — it never merges", () => {
		const result = backspaceAt(
			doc(paragraph("one"), { type: "raw", value: "literal" }),
			1,
		);
		expect(result.kind).toBe("focus-previous");
	});
});

describe("resolveDeleteForward", () => {
	it("mirrors the item merge from the row above", () => {
		const { lines, entriesById, points } = build(doc(bullets("a", "b")));
		const result = resolveDeleteForward(lines, points, 0, entriesById);
		expect(result.kind).toBe("merge-items");
		if (result.kind !== "merge-items") throw new Error("unreachable");
		expect(result.nextItemIndex).toBe(1);
		// It mirrors the paragraph merge too.
		const paragraphs = build(doc(paragraph("one"), paragraph("two")));
		expect(
			resolveDeleteForward(paragraphs.lines, paragraphs.points, 0, paragraphs.entriesById).kind,
		).toBe("merge-paragraphs");
	});

	it("does nothing at the last caret target", () => {
		const { lines, entriesById, points } = build(doc(paragraph("only")));
		expect(resolveDeleteForward(lines, points, 0, entriesById).kind).toBe(
			"none",
		);
	});

	it("does not pull a paragraph across a container boundary", () => {
		const { lines, entriesById, points } = build(
			doc(paragraph("outside"), section("notes", paragraph("inside"))),
		);
		expect(resolveDeleteForward(lines, points, 0, entriesById).kind).toBe(
			"none",
		);
	});
});

describe("paragraphs with an uneditable block between them", () => {
	it.each<[string, PromptBlockNode]>([
		["context usage", { type: "contextUsage", contextId: "c", instructions: [] }],
		["example", { type: "example", children: [] }],
		["section with attributes", { type: "section", tag: "notes", attrs: { kind: "x" }, children: [] }],
	])("never merge across an empty %s", (_name, between) => {
		const input = doc(paragraph("one"), between, paragraph("two"));
		expect(backspaceAt(input, 1).kind).toBe("focus-previous");
		const { lines, entriesById, points } = build(input);
		expect(points).toHaveLength(2);
		expect(resolveDeleteForward(lines, points, 0, entriesById).kind).toBe("none");
	});
});
