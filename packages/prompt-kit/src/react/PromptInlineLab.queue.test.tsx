// The settled annotate interaction, end to end through the React wrapper:
//
//   Every note queues (run-now retired): a legacy run-now request is a queue
//   card, a staged proposal is a diff in place with its action bar, and a
//   closed loop files a record in the rail.
//   BATCH and GLOBAL live in the sidebar — filed instantly, run on Apply,
//   narrated one card at a time.
//   The mode itself is ambient: a tinted dock and a working dot on the AI tab.

import { afterEach, describe, expect, it } from "@effect/vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { useState } from "react";

import { buildXmlLineModel } from "../document/render/line-model";
import type { PromptDocument } from "../index";
import type {
	PromptEditProposal,
	PromptEditRequest,
	PromptEditRequestStatus,
	PromptEditSession,
	PromptRequestDisposition,
} from "../ui/lab/session/prompt-edit-session";
import { click, clickButton, keyDown, renderLab, typeInto } from "./lab-testing";
import { PromptInlineLab } from "./PromptInlineLab";

afterEach(() => {
	cleanup();
});

const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "annotate-interaction",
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

const renderedBase = buildXmlLineModel(prompt).rendered;

function request(
	alias: string,
	disposition: PromptRequestDisposition,
	status: PromptEditRequestStatus,
	overrides: Partial<PromptEditRequest> = {},
): PromptEditRequest {
	return {
		alias,
		annotationId: `ann-${alias}`,
		author: "you",
		status,
		disposition,
		body: `Request ${alias}`,
		target: disposition === "global" ? null : { kind: "prompt-node", docId: prompt.id, nodeId: "paragraph-1" },
		...overrides,
	};
}

function proposal(alias: string): PromptEditProposal {
	return {
		requestAlias: alias,
		transactionId: `txn-${alias}`,
		changedIds: ["paragraph-1"],
		summary: `Change for ${alias}`,
		renderedBefore: renderedBase,
		renderedAfter: renderedBase.replace("Hello", "Hi there"),
		steps: [],
	};
}

/** Renders the lab in annotate mode with the given session. */
async function openAnnotate(session: PromptEditSession) {
	const result = await renderLab(<PromptInlineLab prompt={prompt} promptEditSession={session} />);
	await clickButton("AI");
	return result;
}

const railCard = (alias: string) => document.querySelector(`[data-prompt-session-card="${alias}"]`);
const railRecord = (alias: string) => document.querySelector(`[data-prompt-session-record="${alias}"]`);

/* ------------------------------------------------------------------ */
/* The queue owns agent work (run-now retired 2026-08-05)              */
/* ------------------------------------------------------------------ */

describe("the queue owns agent work", () => {
	it("a legacy run-now request queues like everything else", async () => {
		await openAnnotate({
			requests: [request("R4", "run-now", "working")],
			proposals: [],
		});

		// No inline thread, no hidden population: the request is a queue card.
		expect(document.querySelector("[data-prompt-run-thread]")).toBeNull();
		expect(railCard("R4")).toBeTruthy();
	});

	it("staged: the diff in place carries the proposal action bar", async () => {
		const accepted: string[] = [];
		const discarded: string[] = [];
		await openAnnotate({
			requests: [request("R4", "batch", "ready")],
			proposals: [proposal("R4")],
			onAccept: (alias) => {
				accepted.push(alias);
			},
			onReject: (alias) => {
				discarded.push(alias);
			},
		});

		// The staged diff is rendered in place, with ONE action bar on it.
		expect(document.querySelector("[data-prompt-staged-region]")).toBeTruthy();
		const bar = document.querySelector<HTMLElement>("[data-prompt-proposal-bar]")!;
		expect(bar).toBeTruthy();
		expect(document.querySelectorAll('[aria-label="Accept R4"]')).toHaveLength(1);

		await click(within(bar).getByLabelText("Accept R4"));
		expect(accepted).toEqual(["R4"]);
		await click(within(bar).getByLabelText("Reject R4"));
		expect(discarded).toEqual(["R4"]);
	});

	it("Accept resolves that ONE request: the diff closes and a record files", async () => {
		// A miniature host: accepting flips the request to `applied` and drops
		// its proposal, exactly as the container does.
		function Host() {
			const [requests, setRequests] = useState<PromptEditRequest[]>([
				request("R4", "batch", "ready"),
				request("R5", "batch", "open"),
			]);
			const [proposals, setProposals] = useState<PromptEditProposal[]>([proposal("R4")]);
			return (
				<PromptInlineLab
					prompt={prompt}
					promptEditSession={{
						requests,
						proposals,
						undoableAlias: "R4",
						onUndo: () => {},
						onAccept: (alias) => {
							setProposals((current) => current.filter((entry) => entry.requestAlias !== alias));
							setRequests((current) =>
								current.map((entry) => (entry.alias === alias ? { ...entry, status: "applied" } : entry)),
							);
						},
					}}
				/>
			);
		}
		await renderLab(<Host />);
		await clickButton("AI");

		expect(railRecord("R4")).toBeNull();
		const bar = document.querySelector<HTMLElement>("[data-prompt-proposal-bar]")!;
		await click(within(bar).getByLabelText("Accept R4"));

		// The loop is closed: no staged diff, and the request has filed itself
		// into the rail as `✓ R4 · paragraph-1 · resolved`.
		expect(document.querySelector("[data-prompt-staged-region]")).toBeNull();
		const record = railRecord("R4")!;
		expect(record.textContent).toContain("R4");
		expect(record.textContent).toContain("paragraph-1");
		expect(record.getAttribute("data-prompt-record-state")).toBe("resolved");
		// Undo stayed reachable on the record.
		expect(within(record as HTMLElement).getByLabelText("Undo R4")).toBeTruthy();
		// The other request's queue card is untouched — one loop closed, not two.
		expect(railCard("R5")).toBeTruthy();
	});
});

/* ------------------------------------------------------------------ */
/* The sidebar — batch, global, Apply, narration                       */
/* ------------------------------------------------------------------ */

describe("the sidebar queue", () => {
	it("Apply launches the queued set in order and narrates one card at a time", async () => {
		const applied: string[][] = [];
		function Host() {
			const [proposals, setProposals] = useState<PromptEditProposal[]>([]);
			return (
				<>
					<button
						type="button"
						aria-label="stage next"
						onClick={() => setProposals((current) => [...current, proposal(current.length === 0 ? "R1" : "R2")])}
					/>
					<PromptInlineLab
						prompt={prompt}
						promptEditSession={{
							requests: [request("R1", "batch", "open"), request("R2", "batch", "open"), request("R3", "global", "open")],
							proposals,
							onApplyQueue: (ids) => {
								applied.push(ids);
							},
						}}
					/>
				</>
			);
		}
		await renderLab(<Host />);
		await clickButton("AI");

		const cardState = (alias: string) => document.querySelector(`[data-prompt-card-state="${alias}"]`)!.textContent;

		// Filed and waiting: nothing runs until Apply, and rows carry NO
		// position chatter — order is the list order (2026-08-05).
		expect(cardState("R1")).toBe("");
		expect(cardState("R3")).toBe("");
		expect(document.querySelector("[data-prompt-queue-pipeline]")).toBeNull();

		await click(screen.getByLabelText("Apply queue"));
		// The host is handed the queued annotation ids, in queue order.
		expect(applied).toEqual([["ann-R1", "ann-R2", "ann-R3"]]);
		expect(cardState("R1")).toBe("processing");
		expect(cardState("R2")).toBe("");
		expect(cardState("R3")).toBe("");
		// Apply does not re-arm mid-run.
		expect((screen.getByLabelText("Apply queue") as HTMLButtonElement).disabled).toBe(true);

		// A proposal stages → the narration advances by itself.
		await click(screen.getByLabelText("stage next"));
		expect(cardState("R1")).toBe("staged");
		expect(cardState("R2")).toBe("processing");

		await click(screen.getByLabelText("stage next"));
		expect(cardState("R3")).toBe("processing");
	});

	it("a global note is a queue entry with a document chip and no node", async () => {
		await openAnnotate({
			requests: [request("R3", "global", "open")],
			proposals: [],
		});
		const card = railCard("R3")!;
		expect(card.querySelector('[data-prompt-card-target="R3"]')!.textContent).toBe("document");
	});

	it("the rail's document input files a global note", async () => {
		const filed: Array<[string, string | null]> = [];
		await openAnnotate({
			requests: [],
			proposals: [],
			onFileRequest: (filing) => {
				filed.push([filing.disposition, filing.target ? filing.target.nodeId : null]);
			},
		});
		await typeInto(screen.getByLabelText("Message the whole prompt"), "Check for contradictions.");
		// The lab mints the note's id in a Command: the callback fires a task later.
		await keyDown(screen.getByLabelText("Message the whole prompt"), { key: "Enter" });
		expect(filed).toEqual([["global", null]]);
	});

	it("a queued note whose node moved under it picks up the conflict chip", async () => {
		await openAnnotate({
			requests: [
				// Filed against paragraph-1 when it rendered something else.
				request("R2", "batch", "open", {
					target: { kind: "prompt-node", docId: prompt.id, nodeId: "paragraph-1", fingerprint: "stale-fingerprint" },
				}),
				// Filed against a node that has NOT moved (no stamp, no claim).
				request("R6", "batch", "open", {
					target: { kind: "prompt-node", docId: prompt.id, nodeId: "item-1" },
				}),
			],
			proposals: [],
		});

		const chip = document.querySelector('[data-prompt-card-conflict="R2"]')!;
		expect(chip.textContent).toBe("target changed since filed");
		expect(document.querySelector('[data-prompt-card-conflict="R6"]')).toBeNull();
	});
});

/* ------------------------------------------------------------------ */
/* The mode as a temperature                                           */
/* ------------------------------------------------------------------ */

describe("ambient mode signals", () => {
	it("entering expands AI while keeping the rail and idle icon quiet", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		expect(document.querySelector("[data-lab-annotate-chip]")).toBeNull();
		// Edit mode: the floating glass dock is up in its dock shape.
		expect(document.querySelector("[data-lab-dock]")!.getAttribute("data-lab-float-mode")).toBe("dock");
		expect(document.querySelector("[data-lab-annotate-panel]")).toBeNull();

		await clickButton("AI");

		// The far-left edge line retired 2026-08-05 — no stray chrome.
		expect(document.querySelector("[data-lab-annotate-edge]")).toBeNull();
		// The same glass morphs into the annotations shape.
		expect(document.querySelector("[data-lab-dock]")!.getAttribute("data-lab-float-mode")).toBe("annotate");
		expect(document.querySelector("[data-lab-annotate-panel]")).toBeTruthy();
		const header = document.querySelector("[data-lab-annotate-panel-header]")!;
		expect(header.textContent).toContain("Annotations");
		expect(document.querySelector("[data-lab-persistent-rail]")).toBeTruthy();
		expect(document.querySelector("[data-lab-annotate-dot]")).toBeNull();
	});

	it("the rail marks AI busy while the queue is draining", async () => {
		await openAnnotate({
			requests: [request("R4", "batch", "open")],
			proposals: [],
			onApplyQueue: () => {},
		});
		await click(screen.getByLabelText("Apply queue"));
		expect(document.querySelector("[data-lab-annotate-dot]")!.getAttribute("data-lab-annotate-dot")).toBe("fast");
	});

	it("Escape finishes the mode when no composer is open", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		await clickButton("AI");
		// Mode state reads off the root.
		const annotating = () => document.querySelector("[data-lab-mode]")!.getAttribute("data-lab-mode") === "annotate";
		expect(annotating()).toBe(true);

		// An open composer owns Escape first — the target clears, mode stays.
		await click(document.querySelector('[data-prompt-node-id="paragraph-1"]')!);
		expect(document.querySelector("[data-lab-composer]")).toBeTruthy();
		await keyDown(document.querySelector("[data-lab-composer]")!.querySelector("textarea")!, { key: "Escape" });
		expect(document.querySelector("[data-lab-composer]")).toBeNull();
		expect(annotating()).toBe(true);

		// With nothing pinned, Escape finishes.
		await keyDown(document, { key: "Escape" });
		expect(annotating()).toBe(false);
	});
});
