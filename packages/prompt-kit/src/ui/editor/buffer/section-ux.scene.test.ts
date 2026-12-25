// The section authoring paths (name a section, Enter into its body, the block
// menu's Add child and Add subsection), as
// tests/ui/editor/buffer/section-ux.test.tsx checked them on the React
// surface. Focus and the caret are read as data: the open editor's
// `SeatEditor` mount focuses it and seats its caret.
import type { View } from "@effect/ui";
import { Scene } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptBlockNode, SectionNode } from "../../../document/nodes/types";
import { BlockMenu, BlockMenuEvents } from "./BlockMenu";
import "./index";
import {
	blockMenuEmits,
	clickBlockGrip,
	clickRow,
	editorScene,
	editorValue,
	pressKey,
	prompt,
	promptOf,
	typeText,
	type EditorScene,
} from "./testing";

const emptySection = (): SectionNode => ({ type: "section", id: "section", tag: "instructions", children: [] });

const renderEditor = (nodes: ReadonlyArray<PromptBlockNode>) => editorScene(promptOf(...nodes));

/** React's `startEditing`: a click on the section's open-tag row. */
const startEditing = (s: EditorScene, id: string) => clickRow(s, id, { role: "open" });

const firstSection = (s: EditorScene) => prompt(s).nodes[0] as SectionNode;

/** A click on a block menu entry that inserts a child: the menu asks for the child, then closes. */
const addChild = (s: EditorScene, type: "paragraph" | "section") => {
	clickBlockGrip(s, "section", "open");
	expect(Scene.children(s.view, BlockMenu)).toHaveLength(1);
	blockMenuEmits(s, "section", BlockMenuEvents.RequestedInsertChild({ type }));
	if (Scene.children(s.view, BlockMenu).length > 0) blockMenuEmits(s, "section", BlockMenuEvents.RequestedClose());
};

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

describe("section authoring paths", () => {
	for (const followingSibling of [false, true]) {
		it.effect(
			`scene: Enter after naming an empty section creates its body${followingSibling ? " without entering the following sibling" : " at document end"}`,
			() =>
				Effect.gen(function* () {
					const s = yield* renderEditor([
						emptySection(),
						...(followingSibling ? [{ type: "paragraph" as const, id: "after", content: ["Keep sibling"] }] : []),
					]);
					startEditing(s, "section");
					typeText(s, "rules");
					pressKey(s, "Enter");
					const section = firstSection(s);
					expect(section.tag).toBe("rules");
					expect(section.children).toHaveLength(1);
					expect(section.children[0]?.type).toBe("paragraph");
					expect(editorValue(s)).toBe("");
					typeText(s, "Inside");
					expect(firstSection(s).children[0]).toMatchObject({ content: ["Inside"] });
					if (followingSibling) expect(prompt(s).nodes[1]).toMatchObject({ content: ["Keep sibling"] });
				}),
		);
	}

	it.effect("scene: Add child opens an empty body editor ready for slash section", () =>
		Effect.gen(function* () {
			const s = yield* renderEditor([emptySection()]);
			addChild(s, "paragraph");
			expect(firstSection(s).children).toHaveLength(1);
			expect(seat(s)).toEqual({ value: "", start: 0, end: 0 });
			expect(editorValue(s)).toBe("");
			typeText(s, "/section");
			pressKey(s, "Enter");
			typeText(s, "details");
			pressKey(s, "Enter");
			typeText(s, "Nested body");
			expect(firstSection(s).children[0]).toMatchObject({
				type: "section",
				tag: "details",
				children: [{ type: "paragraph", content: ["Nested body"] }],
			});
		}));
});

it.effect("scene: Add subsection immediately selects its name and Enter moves into its empty body", () =>
	Effect.gen(function* () {
		const s = yield* renderEditor([emptySection()]);
		addChild(s, "section");
		expect(editorValue(s)).toBe("section");
		expect(seat(s)).toEqual({ value: "section", start: 0, end: 7 });
		typeText(s, "details");
		pressKey(s, "Enter");
		expect(editorValue(s)).toBe("");
		typeText(s, "Inside subsection");
		expect(firstSection(s).children[0]).toMatchObject({
			type: "section",
			tag: "details",
			children: [{ type: "paragraph", content: ["Inside subsection"] }],
		});
	}));

it.effect.each([
	["my tag", "my_tag"],
	["a<b>", "ab"],
	// An invalid name stays for validation to report.
	["1st", "1st"],
])("scene: a block menu rename to %j names the section %j, as the tag editor does", ([typed, tag]) =>
	Effect.gen(function* () {
		const s = yield* renderEditor([emptySection()]);
		clickBlockGrip(s, "section", "open");
		blockMenuEmits(s, "section", BlockMenuEvents.RequestedRetag({ tag: typed }));
		expect(firstSection(s).tag).toBe(tag);
	}));
