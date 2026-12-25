import { describe, expect, it } from "@effect/vitest"
import type { PromptDocument } from "../../../../src/index";

import { buildXmlLineModel } from "../../../../src/document/render/line-model";
import {
	acceptDisabledReason,
	rejectDisabledReason,
	stagedRowPlan,
	targetAnchorRow,
	undoDisabledReason,
	type PromptEditProposal,
} from "../../../../src/ui/lab/session/prompt-edit-session";

/* ------------------------------------------------------------------ */
/* Fixture                                                             */
/* ------------------------------------------------------------------ */

const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "session-test",
	nodes: [
		{ type: "paragraph", id: "paragraph-1", content: ["Hello"] },
		{
			type: "bulletList",
			id: "list-1",
			items: [
				{ type: "listItem", id: "item-1", content: ["First item"] },
				{ type: "listItem", id: "item-2", content: ["Second item"] },
			],
		},
	],
};

// The current whole-document render — the invariant base of every proposal.
const renderedBase = buildXmlLineModel(prompt).rendered;

function proposalFor(
	alias: string,
	options: {
		changedIds: string[];
		renderedAfter: string;
		summary?: string;
	},
): PromptEditProposal {
	return {
		requestAlias: alias,
		transactionId: `txn-${alias}`,
		changedIds: options.changedIds,
		summary: options.summary ?? `Change for ${alias}`,
		renderedBefore: renderedBase,
		renderedAfter: options.renderedAfter,
		steps: [],
	};
}

const paragraphProposal = proposalFor("R1", {
	changedIds: ["paragraph-1"],
	renderedAfter: renderedBase.replace("Hello", "Hi there"),
	summary: "Made the greeting concrete.",
});

const itemProposal = proposalFor("R2", {
	changedIds: ["item-1"],
	renderedAfter: renderedBase.replace("- First item", "- First item, tightened"),
	summary: "Tightened the first bullet.",
});

/* ------------------------------------------------------------------ */
/* Pure helpers                                                        */
/* ------------------------------------------------------------------ */

describe("prompt-edit-session helpers", () => {
	const lines = buildXmlLineModel(prompt).lines;

	it("stagedRowPlan derives del/add lines at the changed node's rows", () => {
		const plan = stagedRowPlan(lines, paragraphProposal)!;
		expect(plan).toBeTruthy();
		expect(plan.rowStart).toBe(0);
		expect(plan.rowEnd).toBe(0);
		expect(plan.delLines).toEqual(["Hello"]);
		expect(plan.addLines).toEqual(["Hi there"]);
	});

	it("stagedRowPlan anchors list items at their own rows", () => {
		const plan = stagedRowPlan(lines, itemProposal)!;
		expect(plan.delLines).toEqual(["- First item"]);
		expect(plan.addLines).toEqual(["- First item, tightened"]);
		// Row 1 is the gap between paragraph and list; row 2 is item-1.
		expect(plan.rowStart).toBe(2);
	});

	it("stagedRowPlan shows the replacement of the second of two equal paragraphs", () => {
		const twins: PromptDocument = {
			...prompt,
			nodes: ["first", "second"].map((id) => ({ type: "paragraph", id, content: ["Same"] })),
		};
		const before = buildXmlLineModel(twins);
		const second = { changedIds: ["second"], renderedBefore: before.rendered, renderedAfter: "Same\n\nNew" };
		expect(stagedRowPlan(before.lines, second)).toMatchObject({ rowStart: 2, delLines: ["Same"], addLines: ["New"] });
		// A draft with a paragraph above has other row numbers than the proposal's text: the search still finds the rows.
		const shifted = buildXmlLineModel({
			...twins,
			nodes: [{ type: "paragraph", id: "added", content: ["Added"] }, ...twins.nodes],
		});
		const first = { changedIds: ["first"], renderedBefore: before.rendered, renderedAfter: "New\n\nSame" };
		expect(stagedRowPlan(shifted.lines, first)).toMatchObject({ rowStart: 2, delLines: ["Same"], addLines: ["New"] });
	});

	it("stagedRowPlan returns null when no changed id is on screen", () => {
		expect(
			stagedRowPlan(lines, {
				...paragraphProposal,
				changedIds: ["missing-node"],
			}),
		).toBeNull();
	});

	it("targetAnchorRow: node, item, range, and document targets", () => {
		expect(
			targetAnchorRow(lines, {
				kind: "prompt-node",
				docId: prompt.id,
				nodeId: "paragraph-1",
			}),
		).toBe(0);
		expect(
			targetAnchorRow(lines, {
				kind: "prompt-node",
				docId: prompt.id,
				nodeId: "item-2",
			}),
		).toBe(3);
		// Range offsets inside the list's rendered extent anchor at the first
		// intersecting row: "Second item" starts past the first bullet's line.
		expect(
			targetAnchorRow(lines, {
				kind: "prompt-range",
				docId: prompt.id,
				nodeId: "list-1",
				start: 15,
				end: 26,
				quote: "Second item",
			}),
		).toBe(3);
		// Document-level (null target, or nodeId === docId) anchors at row 0.
		expect(targetAnchorRow(lines, null)).toBe(0);
	});

	it("ordering discipline reasons", () => {
		const proposals = [paragraphProposal, itemProposal];
		expect(acceptDisabledReason(proposals, "R1")).toBeNull();
		expect(acceptDisabledReason(proposals, "R2")).toContain("R1");
		expect(rejectDisabledReason(proposals, "R2")).toBeNull();
		expect(rejectDisabledReason(proposals, "R1")).toContain("R2");
		expect(undoDisabledReason({ undoableAlias: "R1" }, "R1")).toBeNull();
		expect(undoDisabledReason({ undoableAlias: "R1" }, "R2")).toContain("R1");
		expect(undoDisabledReason({}, "R2")).toBe("Nothing to undo.");
	});
});
