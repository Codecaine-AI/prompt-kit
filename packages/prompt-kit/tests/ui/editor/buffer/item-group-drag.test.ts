import { describe, expect, it } from "@effect/vitest";

import type { PromptDocument } from "../../../../src/index";
import { buildXmlLineModel } from "../../../../src/document/render/line-model";
import {
	enumerateItemSlotCandidates,
	type ItemSlotCandidate,
} from "../../../../src/ui/editor/buffer/drop-targeting";
import { computeItemRanges } from "../../../../src/ui/editor/buffer/node-geometry";
import { createPromptEditorModel } from "../../../../src/ui/editor/model";

/**
 * A section-nested list with a MULTI-LINE item (nested child paragraph) inside
 * the group range, so group extents cover more rows than items, plus a second
 * list and a trailing paragraph.
 */
const prompt: PromptDocument = {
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

describe("enumerateItemSlotCandidates (group-aware boundaries)", () => {
	const lines = buildXmlLineModel(createPromptEditorModel(prompt, {}).prompt).lines;
	const itemRanges = computeItemRanges(lines);

	/** Union of the run items' extents: the drag descriptor's rowRange. */
	function runRange(...itemIds: string[]): { start: number; end: number } {
		let start = Number.POSITIVE_INFINITY;
		let end = Number.NEGATIVE_INFINITY;
		for (const id of itemIds) {
			const range = itemRanges.get(id)!;
			start = Math.min(start, range.start);
			end = Math.max(end, range.end);
		}
		return { start, end };
	}

	function enumerate(fromIndex: number, count: number, ...itemIds: string[]): ItemSlotCandidate[] {
		return enumerateItemSlotCandidates(lines, itemRanges, {
			listId: "list-1",
			fromIndex,
			count,
			rowRange: runRange(...itemIds),
		});
	}

	function sourceSlots(candidates: ItemSlotCandidate[]): ItemSlotCandidate[] {
		return candidates.filter((candidate) => candidate.kind === "slot" && candidate.listId === "list-1");
	}

	it("a single-item drag offers every boundary; the run's own edges are DEAD (put-it-back, never a drop)", () => {
		const slots = sourceSlots(enumerate(1, 1, "item-b"));
		expect(slots.map((slot) => slot.slot)).toEqual([0, 1, 2, 3, 4, 5]);
		expect(slots.map((slot) => slot.dead)).toEqual([false, true, true, false, false, false]);
		// A group drag erases the slots strictly inside the run (2 and 3); its
		// edges (1 and 4) stay only as the dead band.
		const groupSlots = sourceSlots(enumerate(1, 3, "item-b", "item-c", "item-d"));
		expect(groupSlots.map((slot) => slot.slot)).toEqual([0, 1, 4, 5]);
		expect(groupSlots.map((slot) => slot.dead)).toEqual([false, true, true, false]);
	});

	it("the after-last boundary sits under the last item's full extent", () => {
		const slots = sourceSlots(enumerate(0, 1, "item-a"));
		const last = slots[slots.length - 1]!;
		expect(last.edge).toBe("bottom");
		const lastItemRange = itemRanges.get("item-e")!;
		expect(last.rowIndex).toBe(lastItemRange.end);
	});

	it("every OTHER list contributes real slots: a drag can leave its list", () => {
		const candidates = enumerate(1, 1, "item-b");
		const crossSlots = candidates.filter((candidate) => candidate.kind === "slot" && candidate.listId === "list-2");
		expect(crossSlots.map((slot) => slot.slot)).toEqual([0, 1, 2]);
		expect(crossSlots.every((slot) => !slot.dead)).toBe(true);
	});

	it("items WITHOUT a sub-list offer a nest candidate one depth deeper; run members do not", () => {
		const candidates = enumerate(1, 1, "item-b");
		const nests = candidates.filter((candidate) => candidate.kind === "nest");
		// Every non-carried item lacks a list child here, so each offers a nest
		// target, including multi-line item-c, whose boundary sits under its
		// full extent.
		expect(nests.map((candidate) => [candidate.listId, candidate.parentItemIndex])).toEqual([
			["list-1", 0],
			["list-1", 2],
			["list-1", 3],
			["list-1", 4],
			["list-2", 0],
			["list-2", 1],
		]);
		const itemDepth = lines[itemRanges.get("item-a")!.start]!.depth;
		expect(nests.every((candidate) => candidate.depth === itemDepth + 1)).toBe(true);
		const cNest = nests.find((candidate) => candidate.listId === "list-1" && candidate.parentItemIndex === 2)!;
		expect(cNest.rowIndex).toBe(itemRanges.get("item-c")!.end);
	});
});
