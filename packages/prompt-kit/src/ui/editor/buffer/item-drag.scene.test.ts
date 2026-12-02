// The item drag handle (Notion model) on the real surface: what the surface
// does with a handle press and with each fact of the drag loop. The pointer
// loop itself (lift threshold, the slot the pointer picks, Escape) is in
// item-drag.browser.test.ts.
import type { View } from "@effect/ui";
import { HtmlLocator } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { assert, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { canonicalizePrompt } from "../../../document/canonical/canonicalize";
import type { BulletListNode, PromptDocument } from "../../../document/nodes/types";
import { EDITOR_METRICS } from "../../surface/editor-surface";
import { applyStep, invertStep } from "../transactions";
import { derivePrompt, promptEditorModelFor } from "./derive";
import { dragHandleRailWidth } from "./drag-handle";
import { DragFact, type DragRequest, type DragState, type DropCommit } from "./drag-controller";
import "./index";
import { dragFact, editorScene, emittedByLastStep, endFlash, hoverRow, prompt, rowOf, settle, type EditorScene } from "./testing";

/**
 * A section-nested list. The MULTI-LINE item (one with a nested child
 * paragraph) sits at index 1, and a trailing paragraph is non-list territory.
 */
const source: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "item-drag-doc",
	nodes: [
		{
			type: "section",
			tag: "steps",
			id: "sec-1",
			children: [
				{
					type: "orderedList",
					id: "list-1",
					items: [
						{ type: "listItem", id: "item-1", content: ["First"] },
						{
							type: "listItem",
							id: "item-2",
							content: ["Second"],
							children: [{ type: "paragraph", id: "para-1", content: ["Second detail"] }],
						},
						{ type: "listItem", id: "item-3", content: ["Third"] },
					],
				},
				{ type: "paragraph", id: "para-2", content: ["Not a list"] },
			],
		},
	],
};

const ITEM_HANDLE = Locator.attr("data-prompt-affordance", "item-handle");
const BLOCK_CLUSTER = Locator.attr("data-prompt-affordance", "block-cluster");

/** The drag request the surface hands its `TrackDrag` Mount now. */
const dragRequestOf = (s: EditorScene): DragRequest | null => {
	const find = (node: View.Node<any, any>): DragRequest | null | undefined => {
		if (node._tag !== "Element") return undefined;
		if (node.mount?.name === "TrackDrag") return (node.mount.args as { readonly request: DragRequest | null }).request;
		for (const child of node.children) {
			const found = find(child);
			if (found !== undefined) return found;
		}
		return undefined;
	};
	return find(s.view) ?? null;
};

/** A primary-button pointer press at (x, y), as the browser host reports it. */
const press = (x: number, y: number) => ({
	button: 0,
	x,
	y,
	shift: false,
	ctrl: false,
	alt: false,
	meta: false,
	pointerId: 1,
	pointerType: "mouse",
});

/** Hovers the item row of `itemId` and presses its grip: the surface arms a drag request. */
const pressItemGrip = (s: EditorScene, itemId: string, point = { x: 5, y: 5 }) => {
	hoverRow(s, itemId, "item");
	s.fire(Locator.inside(rowOf(itemId, "item"), HtmlLocator.role("button", { name: "Item handle and menu" })), "pointerdown", press(point.x, point.y));
	return settle(s);
};

/** The drag `TrackDrag` lifts for the item run `itemIds` of the current document. */
const liftedItems = (s: EditorScene, listId: string, itemIndex: number, itemIds: ReadonlyArray<string>): DragState => {
	const derived = derivePrompt(prompt(s));
	let start = Number.POSITIVE_INFINITY;
	let end = Number.NEGATIVE_INFINITY;
	for (const id of itemIds) {
		const range = derived.itemRanges.get(id);
		if (range === undefined) continue;
		start = Math.min(start, range.start);
		end = Math.max(end, range.end);
	}
	return {
		kind: "item",
		nodeId: itemIds[0] ?? "",
		listId,
		itemIndex,
		itemCount: itemIds.length,
		groupItemIds: [...itemIds],
		rowRange: { start, end },
		ghostLines: derived.lines.slice(start, end + 1).map((line) => line.text),
		lineCount: end - start + 1,
		width: 400,
		lineHeight: 26,
		x: 5,
		y: 25,
		offsetX: 5,
		offsetY: 5,
	};
};

const itemsOf = (doc: PromptDocument): BulletListNode["items"] => {
	const section = doc.nodes[0];
	const list = section?.type === "section" ? section.children[0] : undefined;
	return list?.type === "orderedList" || list?.type === "bulletList" ? list.items : [];
};

/** Drops the run as `commit` and returns the one change the surface asked for. */
const drop = (s: EditorScene, commit: DropCommit, flashIds: ReadonlyArray<string>) => {
	dragFact(s, DragFact.Dropped({ commit, flashIds }));
	const changes = emittedByLastStep(s).filter((event) => event._tag === "RequestedPromptChange");
	endFlash(s);
	return changes;
};

/** The surface on the editor model's document. */
const startScene = () => editorScene(promptEditorModelFor(source).prompt);

/** The ghost: the fixed overlay that follows the pointer. */
const GHOST = Locator.attr("class", /origin-top-left/);

describe("PromptFlowXml item drag handle (Notion model)", () => {
	it.effect("scene: mounts exactly ONE handle — on the hovered item's row, floating left of its content", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			// Nothing hovered: no handle anywhere.
			s.expect(ITEM_HANDLE).toHaveCount(0);
			hoverRow(s, "item-2", "item");
			s.expect(ITEM_HANDLE).toHaveCount(1);
			// Mounted on the hovered item's own row, OUTSIDE the text flow.
			s.expect(Locator.inside(rowOf("item-2", "item"), ITEM_HANDLE)).toHaveCount(1);
			s.expect(Locator.inside(Locator.attr("data-prompt-row-text"), ITEM_HANDLE)).toHaveCount(0);
			// The rail spans to just short of the item's content start.
			const handle = s.query(ITEM_HANDLE);
			const indent = handle?.attrs?.["data-prompt-handle-indent"];
			assert.notStrictEqual(indent, undefined);
			expect(dragHandleRailWidth(Number(indent))).toContain("var(--prompt-editor-gutter-width, 36px)");
			// Padded hit box with grab cursors around the smaller item glyph.
			const button = s.query(Locator.inside(ITEM_HANDLE, Locator.tag("button")));
			const className = button?.attrs?.["class"] ?? "";
			expect(className).toContain("w-7");
			expect(className).toContain("cursor-grab");
			expect(className).toContain("active:cursor-grabbing");
			s.expect(Locator.inside(ITEM_HANDLE, Locator.tag("svg"))).toExist();
			expect(EDITOR_METRICS.itemGripSize).toContain("var(--prompt-editor-item-grip-size, 14px)");
			// A plain title names both gestures.
			assert.strictEqual(button?.attrs?.["title"], "Drag, or click for item menu");
		}),
	);

	it.effect("scene: the deepest unit wins: every item row resolves to the ITEM — including the list's first row", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			hoverRow(s, "item-1", "item");
			s.expect(Locator.inside(rowOf("item-1", "item"), ITEM_HANDLE)).toHaveCount(1);
			s.expect(BLOCK_CLUSTER).toBeAbsent();
		}),
	);

	it.effect("scene: nested child rows resolve to their ITEM (handle on its first row); block rows get the block grip", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			// The multi-line item's nested child row: the handle mounts on the item's marker row.
			hoverRow(s, "para-1");
			s.expect(Locator.inside(rowOf("item-2", "item"), ITEM_HANDLE)).toHaveCount(1);
			// A plain block row swaps to the BLOCK grip: still exactly one handle.
			hoverRow(s, "para-2");
			s.expect(ITEM_HANDLE).toBeAbsent();
			s.expect(Locator.inside(rowOf("para-2"), BLOCK_CLUSTER)).toHaveCount(1);
		}),
	);

	it.effect("scene: ghost is a compact token: rendered first line plus '+N more' — no line badge", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			pressItemGrip(s, "item-2");
			dragFact(s, DragFact.Lifted({ drag: liftedItems(s, "list-1", 1, ["item-2"]) }));
			// Multi-line item (marker row + child row): first line + "+1 more".
			const spans = s.all(Locator.inside(GHOST, Locator.tag("span"))).map(Locator.textOf);
			assert.strictEqual(spans.filter((text) => text === "+1 more").length, 1);
			// The old "N lines" badge is gone.
			assert.isFalse(s.all(Locator.tag("span")).some((node) => /^\d+ lines?$/.test(Locator.textOf(node))));
			dragFact(s, DragFact.Cancelled());
		}),
	);

	it.effect("scene: commits a reorder as ONE invertible update step, and inverting it restores the original order", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			pressItemGrip(s, "item-2");
			assert.deepStrictEqual(dragRequestOf(s)?.spec, { kind: "item", listId: "list-1", itemId: "item-2", itemIndex: 1 });
			dragFact(s, DragFact.Lifted({ drag: liftedItems(s, "list-1", 1, ["item-2"]) }));
			const changes = drop(s, { kind: "items", fromListId: "list-1", fromIndex: 1, count: 1, target: { type: "slot", listId: "list-1", slot: 0 } }, ["item-2"]);
			const next = prompt(s);
			assert.deepStrictEqual(itemsOf(next).map((item) => item.id), ["item-2", "item-1", "item-3"]);
			// The multi-line item kept its nested child through the reorder.
			assert.strictEqual(itemsOf(next)[0]?.children?.length, 1);
			// Undo seam: exactly one update step, and its inverse restores the original document.
			assert.strictEqual(changes.length, 1);
			const steps = changes[0]?._tag === "RequestedPromptChange" ? (changes[0].steps ?? []) : [];
			assert.strictEqual(steps.length, 1);
			const step = steps[0];
			assert.strictEqual(step?.op, "update");
			if (step !== undefined) assert.strictEqual(canonicalizePrompt(applyStep(next, invertStep(step))), canonicalizePrompt(source));
		}),
	);

	it.effect("scene: clamps an overshot release to the nearest boundary: far below the list drops AFTER the last item", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			pressItemGrip(s, "item-1");
			dragFact(s, DragFact.Lifted({ drag: liftedItems(s, "list-1", 0, ["item-1"]) }));
			// The clamped target is the after-last slot (the browser check proves the clamp).
			const changes = drop(s, { kind: "items", fromListId: "list-1", fromIndex: 0, count: 1, target: { type: "slot", listId: "list-1", slot: 3 } }, ["item-1"]);
			const next = prompt(s);
			assert.deepStrictEqual(itemsOf(next).map((item) => item.id), ["item-2", "item-3", "item-1"]);
			// Still one invertible update step: the clamp changes targeting only.
			const steps = changes[0]?._tag === "RequestedPromptChange" ? (changes[0].steps ?? []) : [];
			assert.strictEqual(steps.length, 1);
			const step = steps[0];
			if (step !== undefined) assert.strictEqual(canonicalizePrompt(applyStep(next, invertStep(step))), canonicalizePrompt(source));
		}),
	);

	it.effect("scene: Escape is the ONLY cancel: it drops the drag without committing", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			pressItemGrip(s, "item-3");
			dragFact(s, DragFact.Lifted({ drag: liftedItems(s, "list-1", 2, ["item-3"]) }));
			// Lift and aim at a real boundary (top of the list)…
			const top = derivePrompt(prompt(s)).itemRanges.get("item-1")?.start ?? 0;
			dragFact(s, DragFact.Moved({ x: 5, y: 26, dropTarget: { rowIndex: top, y: 26, depth: 1, x: 0, width: 400, itemTarget: { type: "slot", listId: "list-1", slot: 0 } } }));
			s.expect(Locator.attr("data-prompt-drop-indicator")).toExist();
			// …then Escape (TrackDrag reports it): overlay gone, and nothing commits.
			dragFact(s, DragFact.Cancelled());
			s.expect(Locator.attr("data-prompt-drop-indicator")).toBeAbsent();
			s.expect(GHOST).toBeAbsent();
			assert.deepStrictEqual(emittedByLastStep(s), []);
			assert.strictEqual(canonicalizePrompt(prompt(s)), canonicalizePrompt(source));
		}),
	);

	it.effect("scene: never starts an edit session from the handle: pointer-down mounts no textarea", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			pressItemGrip(s, "item-3");
			s.expect(Locator.tag("textarea")).toBeAbsent();
			// The press only arms a drag: nothing lifted yet.
			assert.strictEqual(dragRequestOf(s)?.immediate, false);
			s.expect(Locator.attr("data-prompt-drop-indicator")).toBeAbsent();
		}),
	);
});
