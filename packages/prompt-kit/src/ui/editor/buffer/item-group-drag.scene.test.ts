// Multi-item selection (shift-click) and the group drag on the real surface:
// what the surface does with a handle press, a body move and each fact of the
// drag loop. The pointer loop itself is in item-group-drag.browser.test.ts.
import type { View } from "@effect/ui";
import { HtmlLocator } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { assert, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { canonicalizePrompt } from "../../../document/canonical/canonicalize";
import type { BulletListNode, PromptDocument } from "../../../document/nodes/types";
import { applyStep, invertStep } from "../transactions";
import { derivePrompt, promptEditorModelFor } from "./derive";
import { DragFact, type DragRequest, type DragState, type DropCommit } from "./drag-controller";
import "./index";
import {
	click,
	dragFact,
	editorScene,
	emittedByLastStep,
	endFlash,
	hoverRow,
	movePress,
	pressSurface,
	prompt,
	releasePress,
	rowOf,
	selectedRows,
	settle,
	type EditorScene,
} from "./testing";

/**
 * A section-nested list with a MULTI-LINE item (nested child paragraph) inside
 * the group range, so group extents cover more rows than items, plus a second
 * list (cross-list selections must not group) and a trailing paragraph.
 */
const source: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "group-drag-doc",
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
						{ type: "listItem", id: "item-a", content: ["Alpha"] },
						{ type: "listItem", id: "item-b", content: ["Bravo"] },
						{
							type: "listItem",
							id: "item-c",
							content: ["Charlie"],
							children: [{ type: "paragraph", id: "para-c", content: ["Charlie detail"] }],
						},
						{ type: "listItem", id: "item-d", content: ["Delta"] },
						{ type: "listItem", id: "item-e", content: ["Echo"] },
					],
				},
				{
					type: "bulletList",
					id: "list-2",
					items: [
						{ type: "listItem", id: "other-1", content: ["Other one"] },
						{ type: "listItem", id: "other-2", content: ["Other two"] },
					],
				},
				{ type: "paragraph", id: "para-tail", content: ["Not a list"] },
			],
		},
	],
};

const startScene = () => editorScene(promptEditorModelFor(source).prompt);

/** The ghost: the fixed overlay that follows the pointer. */
const GHOST = Locator.attr("class", /origin-top-left/);

const pointer = (options: { readonly x?: number; readonly y?: number; readonly shift?: boolean } = {}) => ({
	button: 0,
	x: options.x ?? 0,
	y: options.y ?? 0,
	shift: options.shift ?? false,
	ctrl: false,
	alt: false,
	meta: false,
	pointerId: 1,
	pointerType: "mouse",
});

/** Anchors the item selection by clicking the item's marker (starts an edit). */
const anchorOn = (s: EditorScene, itemId: string) => {
	s.click(Locator.inside(rowOf(itemId, "item"), Locator.attr("class", /tabular-nums/)));
	return settle(s);
};

/** Shift-clicks the item row of `itemId`. */
const shiftClick = (s: EditorScene, itemId: string) => {
	s.fire(Locator.inside(rowOf(itemId, "item"), Locator.attr("data-prompt-row-content")), "click", pointer({ shift: true }));
	return settle(s);
};

/** Selects the item run anchor → head via click + shift-click. */
const selectRange = (s: EditorScene, anchorId: string, headId: string) => {
	anchorOn(s, anchorId);
	shiftClick(s, headId);
};

/** Hovers the item row of `itemId` and presses its grip. */
const pressItemGrip = (s: EditorScene, itemId: string) => {
	hoverRow(s, itemId, "item");
	s.fire(
		Locator.inside(rowOf(itemId, "item"), HtmlLocator.role("button", { name: "Item handle and menu" })),
		"pointerdown",
		pointer({ x: 5, y: 5 }),
	);
	return settle(s);
};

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

/** The drag `TrackDrag` lifts for `request`: the carried rows and their text. */
const liftedFor = (s: EditorScene, request: DragRequest | null): DragState => {
	const derived = derivePrompt(prompt(s));
	const spec = request?.spec;
	const itemIds = spec?.kind === "item" ? (spec.itemIds ?? [spec.itemId]) : [];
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
		nodeId: spec?.kind === "item" ? spec.itemId : "",
		listId: spec?.kind === "item" ? spec.listId : "",
		itemIndex: spec?.kind === "item" ? spec.itemIndex : 0,
		itemCount: itemIds.length,
		groupItemIds: [...itemIds],
		rowRange: { start, end },
		ghostLines: derived.lines.slice(start, end + 1).map((line) => line.text),
		lineCount: end - start + 1,
		width: 400,
		lineHeight: 26,
		x: request?.x ?? 0,
		y: request?.y ?? 0,
		offsetX: 5,
		offsetY: 5,
	};
};

const itemIdsOf = (doc: PromptDocument, index = 0): ReadonlyArray<string> => itemsOf(doc, index).map((item) => item.id ?? "");
const itemsOf = (doc: PromptDocument, index = 0): BulletListNode["items"] => {
	const section = doc.nodes[0];
	const list = section?.type === "section" ? section.children[index] : undefined;
	return list?.type === "orderedList" || list?.type === "bulletList" ? list.items : [];
};

/** Drops as `commit`, ends the flash, and returns the steps of each change the surface asked for. */
const drop = (s: EditorScene, commit: DropCommit, flashIds: ReadonlyArray<string>) => {
	dragFact(s, DragFact.Dropped({ commit, flashIds }));
	const changes = emittedByLastStep(s).flatMap((event) => (event._tag === "RequestedPromptChange" ? [event.steps ?? []] : []));
	endFlash(s);
	return changes;
};

/** Every ghost span's text. */
const ghostSpans = (s: EditorScene) => s.all(Locator.inside(GHOST, Locator.tag("span"))).map(Locator.textOf);

const GROUP_ROWS = ["item-b", "item-c", "para-c", "item-d"];

describe("PromptFlowXml multi-item selection (shift-click)", () => {
	it.effect("scene: shift-click extends from the anchor item and paints every row of the range's extents", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			selectRange(s, "item-b", "item-d");
			// Items b..d plus the multi-line item's nested child row.
			assert.deepStrictEqual(selectedRows(s), GROUP_ROWS);
			// The shift-click never opened an editor.
			s.expect(Locator.tag("textarea")).toBeAbsent();

			// Extends in either direction (head above the anchor).
			const up = yield* startScene();
			selectRange(up, "item-d", "item-b");
			assert.deepStrictEqual(selectedRows(up), GROUP_ROWS);

			// Without an anchor, shift-click starts a fresh single-item range.
			const fresh = yield* startScene();
			shiftClick(fresh, "item-d");
			assert.deepStrictEqual(selectedRows(fresh), ["item-d"]);

			// Never groups across lists: a cross-list shift-click restarts there.
			const cross = yield* startScene();
			anchorOn(cross, "item-b");
			shiftClick(cross, "other-2");
			assert.deepStrictEqual(selectedRows(cross), ["other-2"]);
		}),
	);

	it.effect("scene: clicking empty surface clears the range", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			selectRange(s, "item-b", "item-d");
			assert.isAbove(selectedRows(s).length, 0);
			click(s, Locator.tag("section"));
			assert.deepStrictEqual(selectedRows(s), []);
		}),
	);
});

describe("PromptFlowXml group drag (selected run moves as one object)", () => {
	it.effect("scene: ghost carries the whole group: first selected line plus '+N more' across the extents", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			selectRange(s, "item-b", "item-d");
			pressItemGrip(s, "item-c");
			// Grabbing a selected item's handle requests the whole run, anchored on the grabbed item.
			assert.deepStrictEqual(dragRequestOf(s)?.spec, {
				kind: "item",
				listId: "list-1",
				itemId: "item-c",
				itemIndex: 1,
				count: 3,
				itemIds: ["item-b", "item-c", "item-d"],
			});
			dragFact(s, DragFact.Lifted({ drag: liftedFor(s, dragRequestOf(s)) }));
			// Group extents: item-b, item-c, para-c, item-d = 4 rows → "+3 more".
			assert.include(ghostSpans(s), "+3 more");
			// The ghost's visible line is the FIRST selected item's.
			expect(Locator.textOf(s.query(GHOST) ?? {})).toContain("Bravo");
			// Every group row dims as lifted out; rows outside the group do not.
			for (const id of GROUP_ROWS) {
				expect(s.query(rowOf(id))?.attrs?.["style"] ?? "").toContain("var(--prompt-editor-drag-opacity");
			}
			expect(s.query(rowOf("item-a", "item"))?.attrs?.["style"] ?? "").not.toContain("opacity");
			expect(s.query(rowOf("item-e", "item"))?.attrs?.["style"] ?? "").not.toContain("opacity");
			dragFact(s, DragFact.Cancelled());
		}),
	);

	it.effect("scene: commits the group in order as ONE invertible step, and undo restores the original", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			selectRange(s, "item-b", "item-d");
			pressItemGrip(s, "item-c");
			dragFact(s, DragFact.Lifted({ drag: liftedFor(s, dragRequestOf(s)) }));
			const changes = drop(
				s,
				{ kind: "items", fromListId: "list-1", fromIndex: 1, count: 3, target: { type: "slot", listId: "list-1", slot: 0 } },
				["item-b", "item-c", "item-d"],
			);
			const next = prompt(s);
			// The run lands at the front IN ORDER.
			assert.deepStrictEqual(itemIdsOf(next), ["item-b", "item-c", "item-d", "item-a", "item-e"]);
			// The multi-line member kept its nested child through the move.
			assert.strictEqual(itemsOf(next)[1]?.children?.length, 1);
			// One invertible update step; inverting restores the original document.
			assert.strictEqual(changes.length, 1);
			const steps = changes[0] ?? [];
			assert.strictEqual(steps.length, 1);
			const step = steps[0];
			assert.strictEqual(step?.op, "update");
			if (step !== undefined) assert.strictEqual(canonicalizePrompt(applyStep(next, invertStep(step))), canonicalizePrompt(source));
		}),
	);

	it.effect("scene: grabbing an UNSELECTED item's handle drags just that item and retires the group", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			selectRange(s, "item-b", "item-c");
			pressItemGrip(s, "item-e");
			// The group selection retired the moment the outside handle was grabbed.
			assert.deepStrictEqual(selectedRows(s), []);
			assert.deepStrictEqual(dragRequestOf(s)?.spec, { kind: "item", listId: "list-1", itemId: "item-e", itemIndex: 4 });
			dragFact(s, DragFact.Lifted({ drag: liftedFor(s, dragRequestOf(s)) }));
			const changes = drop(
				s,
				{ kind: "items", fromListId: "list-1", fromIndex: 4, count: 1, target: { type: "slot", listId: "list-1", slot: 0 } },
				["item-e"],
			);
			// Only the grabbed item moved; the formerly selected run stayed put.
			assert.deepStrictEqual(itemIdsOf(prompt(s)), ["item-e", "item-a", "item-b", "item-c", "item-d"]);
			assert.strictEqual(changes[0]?.length, 1);
		}),
	);
});

describe("PromptFlowXml item-run body drag + one-object paint", () => {
	it.effect("scene: a shift-click run paints the single ring; member rows drop their washes and invite dragging", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			selectRange(s, "item-b", "item-d");
			// ONE contiguous overlay for the whole run.
			s.expect(Locator.attr("data-prompt-selection-ring")).toHaveCount(1);
			for (const id of GROUP_ROWS) {
				const row = s.query(rowOf(id));
				// The machine stamp stays; the per-row wash and accent bar are gone, and the body shows the grab cursor.
				assert.notStrictEqual(row?.attrs?.["data-prompt-row-selected"], undefined);
				s.expect(Locator.inside(rowOf(id), Locator.and(Locator.attr("class", /(^| )absolute( |$)/), Locator.attr("class", /(^| )inset-0( |$)/)))).toHaveCount(0);
				s.expect(Locator.inside(rowOf(id), Locator.attr("class", /w-0\.5/))).toHaveCount(0);
				expect(row?.attrs?.["class"] ?? "").toContain("cursor-grab");
			}
			expect(s.query(rowOf("item-a", "item"))?.attrs?.["class"] ?? "").not.toContain("cursor-grab");
		}),
	);

	it.effect("scene: a PLAIN drag on the run's body lifts the group and commits it as ONE step", () =>
		Effect.gen(function* () {
			const s = yield* startScene();
			selectRange(s, "item-b", "item-d");
			// Plain press on a member row's body (no handle, no modifier)…
			const row = derivePrompt(prompt(s)).itemRanges.get("item-c")?.start ?? -1;
			pressSurface(s, row, { x: 5, y: 5 });
			// …crossing the threshold lifts the group exactly like a handle grab.
			movePress(s, row, { x: 5, y: 40 });
			const request = dragRequestOf(s);
			assert.strictEqual(request?.immediate, true);
			assert.deepStrictEqual(request?.spec, {
				kind: "item",
				listId: "list-1",
				itemId: "item-c",
				itemIndex: 1,
				count: 3,
				itemIds: ["item-b", "item-c", "item-d"],
			});
			dragFact(s, DragFact.Lifted({ drag: liftedFor(s, request) }));
			// 4 carried rows → "+3 more", first visible line from item-b.
			assert.include(ghostSpans(s), "+3 more");
			expect(Locator.textOf(s.query(GHOST) ?? {})).toContain("Bravo");
			const changes = drop(
				s,
				{ kind: "items", fromListId: "list-1", fromIndex: 1, count: 3, target: { type: "slot", listId: "list-1", slot: 0 } },
				["item-b", "item-c", "item-d"],
			);
			releasePress(s);
			assert.deepStrictEqual(itemIdsOf(prompt(s)), ["item-b", "item-c", "item-d", "item-a", "item-e"]);
			assert.strictEqual(changes.length, 1);
			assert.strictEqual(changes[0]?.length, 1);
			assert.strictEqual(changes[0]?.[0]?.op, "update");
		}),
	);
});
