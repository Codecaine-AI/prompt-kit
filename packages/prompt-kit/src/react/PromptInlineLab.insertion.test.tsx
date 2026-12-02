/**
 * Writing positions through the React wrapper: the insert-at-start and
 * insert-at-end slots, the empty document, and how a pending insertion sits
 * beside staged proposals and waiting thread bars.
 */
import { afterEach, expect, it } from "@effect/vitest";
import { cleanup } from "@testing-library/react";
import { useState } from "react";

import { buildXmlLineModel } from "../document/render/line-model";
import type { PromptDocument } from "../index";
import type { PromptEditSession } from "../ui/lab/session/prompt-edit-session";
import { click, renderLab, typeInto } from "./lab-testing";
import { PromptInlineLab } from "./PromptInlineLab";

afterEach(cleanup);

const twoParagraphs: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "waiting-thread",
	nodes: [
		{ type: "paragraph", id: "first", content: ["First text"] },
		{ type: "paragraph", id: "second", content: ["Second text"] },
	],
};
const twoParagraphsRendered = buildXmlLineModel(twoParagraphs).rendered;

const waiting = (nodeId: string): PromptEditSession["requests"][number] => ({
	alias: "R2",
	author: "agent",
	status: "waiting",
	body: "Keep the current wording?",
	target: { kind: "prompt-node", docId: twoParagraphs.id, nodeId },
});

const firstParagraphProposal: PromptEditSession["proposals"][number] = {
	requestAlias: "R1",
	transactionId: "txn-1",
	summary: "Change first paragraph",
	changedIds: ["first"],
	renderedBefore: twoParagraphsRendered,
	renderedAfter: twoParagraphsRendered.replace("First text", "Revised first text"),
	steps: [],
};

it("a document reply is available while starting its first paragraph", async () => {
	const prompt: PromptDocument = {
		kind: "prompt",
		schemaVersion: "prompt-kit/v1",
		id: "empty-prompt",
		nodes: [],
	};
	const view = await renderLab(
		<PromptInlineLab
			prompt={prompt}
			declaredVariables="unknown"
			promptEditSession={{
				requests: [
					{
						alias: "R7",
						author: "agent",
						body: "What should the prompt cover?",
						status: "waiting",
						target: { kind: "prompt-node", docId: prompt.id, nodeId: prompt.id },
					},
				],
				proposals: [],
			}}
		/>,
	);
	await click(view.getByRole("button", { name: /^Text$/ }));
	expect(document.activeElement).toBeInstanceOf(HTMLTextAreaElement);
	expect(view.queryByRole("textbox", { name: "Reply to R7" })).not.toBeNull();
});

const endInsertion: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "end-insertion",
	nodes: [
		{
			type: "section",
			id: "first",
			tag: "first",
			children: [{ type: "paragraph", id: "first-body", content: ["Existing first text"] }],
		},
		{ type: "paragraph", id: "second", content: ["Existing second text"] },
	],
};

it.each([
	["no selection", false],
	["selected section", true],
])("appends typed text at the end with %s", async (_selection, selectSection) => {
	const drafts: PromptDocument[] = [];
	const view = await renderLab(
		<PromptInlineLab prompt={endInsertion} declaredVariables="unknown" onDraftChange={(draft) => drafts.push(draft)} />,
	);
	const selectedSection = '[data-prompt-node-id="first"][data-prompt-row-selected]';
	if (selectSection) {
		const closeTag = view.container.querySelector(
			'[data-prompt-node-id="first"][data-prompt-row-role="close"] [data-prompt-row-content]',
		);
		if (!closeTag) throw new Error("Expected the section's closing tag");
		await click(closeTag);
		expect(Boolean(view.container.querySelector(selectedSection))).toBe(true);
	}

	await click(view.getByRole("button", { name: "Insert text at end" }));
	expect(Boolean(view.container.querySelector(selectedSection))).toBe(false);
	expect(drafts).toHaveLength(0);
	const field = document.activeElement;
	if (!(field instanceof HTMLTextAreaElement)) throw new Error("Expected a focused text field");
	await typeInto(field, "New end text");
	expect(drafts.at(-1)?.nodes).toEqual([
		...endInsertion.nodes,
		{ type: "paragraph", id: expect.any(String), content: ["New end text"] },
	]);
});

it.each([true, false])("keeps an unsent reply after rejecting a proposal, shared target %s", async (shared) => {
	const replies: Array<{ alias: string; body: string }> = [];
	function Lab() {
		const [staged, setStaged] = useState(true);
		return (
			<PromptInlineLab
				prompt={twoParagraphs}
				declaredVariables="unknown"
				promptEditSession={{
					requests: [waiting(shared ? "first" : "second")],
					proposals: staged ? [firstParagraphProposal] : [],
					onReject: () => setStaged(false),
					onReplyToRequest: (alias, body) => {
						replies.push({ alias, body });
					},
				}}
			/>
		);
	}
	const view = await renderLab(<Lab />);
	const input = () => view.getByRole("textbox", { name: "Reply to R2" });
	await typeInto(input(), "Keep  my reply, please.");
	await click(view.getByRole("button", { name: "Reject R1" }));
	expect(view.queryByRole("button", { name: "Reject R1" })).toBeNull();
	await click(view.getByRole("button", { name: "Send reply to R2" }));
	expect(replies).toEqual([{ alias: "R2", body: "Keep  my reply, please." }]);
});

it.each([true, false])("can type at the start beside a blank first paragraph, staged %s", async (staged) => {
	const blank: PromptDocument = {
		...twoParagraphs,
		nodes: [
			{ type: "paragraph", id: "first", content: [""] },
			{ type: "paragraph", id: "second", content: ["Second text"] },
		],
	};
	const blankBefore = buildXmlLineModel(blank).rendered;
	const view = await renderLab(
		<PromptInlineLab
			prompt={blank}
			declaredVariables="unknown"
			promptEditSession={{
				requests: [],
				proposals: staged
					? [
							{
								...firstParagraphProposal,
								renderedBefore: blankBefore,
								renderedAfter: buildXmlLineModel({
									...blank,
									nodes: [{ type: "paragraph", id: "first", content: ["Proposed text"] }, ...blank.nodes.slice(1)],
								}).rendered,
							},
						]
					: [],
			}}
		/>,
	);
	if (staged) {
		expect(view.getByText("Proposed text")).toBeDefined();
	}
	await click(view.getByRole("button", { name: "Insert text at start" }));
	expect(document.activeElement instanceof HTMLTextAreaElement).toBe(true);
});

const stagedInsertion: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "staged-insertion",
	nodes: [{ type: "paragraph", id: "body", content: ["Existing text"] }],
};

it.each(["end", "start"])("keeps the staged paragraph protected during insertion at the %s", async (boundary) => {
	const before = buildXmlLineModel(stagedInsertion).rendered;
	const session: PromptEditSession = {
		requests: [],
		proposals: [
			{
				requestAlias: "R1",
				transactionId: "txn-1",
				summary: "Replace the paragraph",
				changedIds: ["body"],
				renderedBefore: before,
				renderedAfter: before.replace("Existing text", "Proposed text"),
				steps: [],
			},
		],
	};
	const view = await renderLab(<PromptInlineLab prompt={stagedInsertion} declaredVariables="unknown" promptEditSession={session} />);
	const originalRow = () => view.container.querySelector('[data-prompt-node-id="body"][data-prompt-row-role="content"]');

	expect(view.container.querySelector("[data-prompt-staged-region]")?.textContent).toContain("Proposed text");
	expect(originalRow()).toBeNull();
	await click(view.getByRole("button", { name: `Insert text at ${boundary}` }));
	expect({
		originalVisible: originalRow() !== null,
		insertionFocused: document.activeElement instanceof HTMLTextAreaElement,
	}).toEqual({ originalVisible: false, insertionFocused: true });
});

it("the waiting bar stays between its preceding paragraph and target during insertion", async () => {
	const view = await renderLab(
		<PromptInlineLab
			prompt={twoParagraphs}
			declaredVariables="unknown"
			promptEditSession={{ requests: [waiting("second")], proposals: [] }}
		/>,
	);
	const bar = () => view.getByLabelText("Reply to R2");
	const row = (id: string) => view.container.querySelector(`[data-prompt-node-id="${id}"][data-prompt-row-role="content"]`);
	const ordering = () => [
		Boolean((row("first")?.compareDocumentPosition(bar()) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING),
		Boolean((row("second")?.compareDocumentPosition(bar()) ?? 0) & Node.DOCUMENT_POSITION_PRECEDING),
	];
	expect(ordering()).toEqual([true, true]);
	await click(view.getByRole("button", { name: "Insert text at start" }));
	expect(document.activeElement instanceof HTMLTextAreaElement).toBe(true);
	expect(ordering()).toEqual([true, true]);
});
