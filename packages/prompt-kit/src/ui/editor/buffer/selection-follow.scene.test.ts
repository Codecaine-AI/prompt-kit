import { Locator } from "@effect/ui/testing";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptBlockNode } from "../../../document/nodes/types";
import { BlockMenuEvents } from "./BlockMenu";
import { DragFact } from "./drag-controller";
import {
	blockMenuEmits,
	bullets,
	clickBlockGrip,
	clickItemGrip,
	clickItemMenuEntry,
	clickWith,
	dragFact,
	editorScene,
	endFlash,
	movePress,
	paragraph,
	pressDocumentKey,
	pressSurface,
	prompt,
	promptOf,
	releasePress,
	selectedRows,
	type EditorScene,
} from "./testing";

/** Rows: x 0, gap, y 2, gap, z 4, gap, w 6. */
const blocks = ["x", "y", "z", "w"].map((id) => paragraph(id, id));
const itemsOf = (s: EditorScene) => prompt(s).nodes.flatMap((node) => (node.type === "bulletList" ? node.items.map((item) => item.id) : []));
const idsOf = (s: EditorScene) => prompt(s).nodes.map((node) => node.id);

/** Drags over the rows `from` to `to` and lets go: that run is selected. */
const selectRun = (s: EditorScene, from: number, to: number) => {
	pressSurface(s, from);
	movePress(s, to);
	releasePress(s);
	clickWith(s, Locator.tag("section"), {});
};
const selectedYZ = (nodes: ReadonlyArray<PromptBlockNode> = blocks) =>
	Effect.map(editorScene(promptOf(...nodes)), (s) => {
		selectRun(s, 2, 4);
		expect(selectedRows(s)).toEqual(["y", "z"]);
		return s;
	});
/** The items l-i0 to l-i3 with l-i1 and l-i2 selected. */
const selectedItems = Effect.map(editorScene(promptOf(bullets("l", ["1", "2", "3", "4"]))), (s) => {
	selectRun(s, 1, 2);
	expect(selectedRows(s)).toEqual(["l-i1", "l-i2"]);
	return s;
});

it.effect("a dragged block run stays selected in its new place", () =>
	Effect.gen(function* () {
		const s = yield* selectedYZ();
		dragFact(
			s,
			DragFact.Dropped({ commit: { kind: "blockRun", parentId: null, fromIndex: 1, count: 2, toSlot: 0 }, flashIds: ["y", "z"] }),
		);
		endFlash(s);
		expect(selectedRows(s)).toEqual(["y", "z"]);
		pressDocumentKey(s, "Backspace");
		expect(idsOf(s)).toEqual(["x", "w"]);
	}));

it.effect("a dragged item run stays selected in its new place", () =>
	Effect.gen(function* () {
		const s = yield* selectedItems;
		dragFact(
			s,
			DragFact.Dropped({
				commit: { kind: "items", fromListId: "l", fromIndex: 1, count: 2, target: { type: "slot", listId: "l", slot: 0 } },
				flashIds: ["l-i1", "l-i2"],
			}),
		);
		endFlash(s);
		pressDocumentKey(s, "Backspace");
		expect(itemsOf(s)).toEqual(["l-i0", "l-i3"]);
	}));

it.effect("Delete in the block menu takes the block out of the selected run and adds none", () =>
	Effect.gen(function* () {
		const s = yield* selectedYZ();
		clickBlockGrip(s, "y");
		blockMenuEmits(s, "y", BlockMenuEvents.RequestedRemove());
		expect(selectedRows(s)).toEqual(["z"]);
		pressDocumentKey(s, "Backspace");
		expect(idsOf(s)).toEqual(["x", "w"]);
	}));

it.effect("Delete in the item menu takes the item out of the selected run and adds none", () =>
	Effect.gen(function* () {
		const s = yield* selectedItems;
		clickItemGrip(s, "l-i1");
		clickItemMenuEntry(s, "Delete");
		pressDocumentKey(s, "Backspace");
		expect(itemsOf(s)).toEqual(["l-i0", "l-i3"]);
	}));

it.effect("a copy made inside the selected run ends that selection: Backspace removes nothing", () =>
	Effect.gen(function* () {
		const s = yield* selectedYZ();
		clickBlockGrip(s, "y");
		blockMenuEmits(s, "y", BlockMenuEvents.RequestedDuplicate());
		pressDocumentKey(s, "Backspace");
		expect(prompt(s).nodes).toHaveLength(5);
	}));

it.effect("the selection follows its blocks when an undo puts a block above them", () =>
	Effect.gen(function* () {
		const s = yield* selectedYZ();
		s.props({ prompt: promptOf(paragraph("n", "New"), ...blocks) });
		expect(selectedRows(s)).toEqual(["y", "z"]);
		pressDocumentKey(s, "Backspace");
		expect(idsOf(s)).toEqual(["n", "x", "w"]);
	}));
