/**
 * Annotate mode through the React wrapper: the AI tab's workspace, row
 * targeting (hover ring, click pin, Cmd+drag range), the inline composer, the
 * queue on the AI tab, comment ticks and the margin bubbles. The wrapper runs
 * the real lab under happy-dom with the browser host, so every Mount runs.
 */
import { afterEach, describe, expect, it } from "@effect/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { targetForNode } from "../annotations/schema";
import { createAnnotationStore } from "../annotations/store";
import { buildXmlLineModel, nodeRenderedText } from "../document/render/line-model";
import type { PromptDocument } from "../index";
import { ANNOTATE_CURSOR_CSS } from "../ui/lab/PromptLab";
import type { PromptEditSession } from "../ui/lab/session/prompt-edit-session";
import { click, clickButton, keyDown, pointerEnter, pointerLeave, renderLab, settle, step, typeInto } from "./lab-testing";
import { PromptInlineLab } from "./PromptInlineLab";

afterEach(cleanup);

const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "controlled-style-test",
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

/** Section > list > items: a three-level chain. */
const nestedPrompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "nested-scope-test",
	nodes: [
		{
			type: "section",
			tag: "steps",
			id: "sec-1",
			children: [
				{
					type: "bulletList",
					id: "list-1",
					items: [
						{ type: "listItem", id: "item-1", content: ["Step one"] },
						{ type: "listItem", id: "item-2", content: ["Step two"] },
					],
				},
			],
		},
	],
};

const row = (nodeId: string) => document.querySelector<HTMLElement>(`[data-prompt-node-id="${nodeId}"]`)!;

/** The inline composer, or null. */
const composer = () => document.querySelector<HTMLElement>("[data-lab-composer]");

/** The selected ring overlay, or null. */
const selectedRing = () => document.querySelector<HTMLElement>('[data-annotation-ui="selected-ring"]');

/** The text of a lab stylesheet in the document head (AttachStyleSheet), or "" when it is not attached. */
const sheet = (name: string) => document.head.querySelector(`style[data-lab-style="${name}"]`)?.textContent ?? "";

/** The text of every stylesheet on the page. */
const allStyleText = () =>
	Array.from(document.querySelectorAll("style"))
		.map((style) => style.textContent)
		.join("\n");

/**
 * The row's `[data-prompt-row-text]` display region. Rings measure these (the
 * ring hugs the content), so geometry stubs go on the region, never the
 * full-width row div.
 */
function textRegion(element: HTMLElement): HTMLElement {
	const region = element.querySelector<HTMLElement>("[data-prompt-row-text]");
	expect(region).toBeTruthy();
	return region!;
}

/** Pins a fixed client rect on `element` (happy-dom rects default to zero). */
function stubRect(element: HTMLElement, top: number, height: number): void {
	element.getBoundingClientRect = () =>
		({ top, left: 0, right: 100, bottom: top + height, width: 100, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
}

const findText = (element: HTMLElement, needle: string): Text => {
	const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	let current: Node | null;
	while ((current = walker.nextNode())) {
		if ((current as Text).data.includes(needle)) return current as Text;
	}
	throw new Error(`No text node containing "${needle}"`);
};

/** Runs `run` while the page's selection is `selection`, then waits for the lab. */
const withSelection = async (selection: Partial<Selection>, run: () => void): Promise<void> => {
	const original = window.getSelection;
	window.getSelection = () => selection as Selection;
	try {
		run();
	} finally {
		window.getSelection = original;
	}
	await settle();
};

/**
 * Drag-selects the word "Hello" in paragraph-1 (a fake Selection released by
 * a mouseup). With `modified` the release holds Cmd, which pins a prompt-range
 * target and opens the composer. A plain drag is ignored in annotate mode.
 */
const dragSelectHello = async (options: { modified?: boolean } = {}): Promise<void> => {
	const region = textRegion(row("paragraph-1"));
	const textNode = findText(region, "Hello");
	const base = textNode.data.indexOf("Hello");
	const range = document.createRange();
	range.setStart(textNode, base);
	range.setEnd(textNode, base + "Hello".length);
	await withSelection({ isCollapsed: false, rangeCount: 1, getRangeAt: () => range, toString: () => "Hello" }, () => {
		fireEvent.mouseUp(region, { metaKey: options.modified !== false });
	});
};

/** Types into the open composer and clicks its Queue action. */
const fileComposer = async (body: string): Promise<void> => {
	const open = composer();
	expect(open).toBeTruthy();
	await typeInto(open!.querySelector("textarea")!, body);
	await click(within(composer()!).getByLabelText("Queue"));
};

/**
 * Types into the open composer and files it with THE gesture: Queue. A node
 * target queues as `batch`, a document target as `global`.
 */
const submitComposer = async (body: string): Promise<void> => {
	const open = composer();
	expect(open).toBeTruthy();
	expect(
		open!.querySelector('[data-annotation-composer-action="batch"], [data-annotation-composer-action="global"]'),
	).toBeTruthy();
	await fileComposer(body);
};

describe("PromptInlineLab annotate mode", () => {
	it("the AI tab swaps the zone stack for the annotations workspace", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);

		// Edit tab: the zone stack is on screen (no COMMENTS zone: what is
		// active lives on the AI tab), the workspace is not mounted.
		expect(document.querySelector("[data-lab-persistent-rail]")).toBeTruthy();
		expect(document.querySelector('[data-lab-zone="comments"]')).toBeNull();
		expect(document.querySelector("[data-lab-annotate-panel]")).toBeNull();
		expect(document.querySelector('[data-plannotator="root"]')).toBeNull();

		const toggle = screen.getByRole("button", { name: "AI" });
		expect(toggle.getAttribute("aria-pressed")).toBe("false");
		await click(toggle);

		// AI tab: the same glass changes role. The zone stack is swapped away
		// and the annotations pane mounts inside it.
		const panel = document.querySelector("[data-lab-annotate-panel]");
		expect(panel).toBeTruthy();
		const pane = document.querySelector('[data-plannotator="root"]');
		expect(pane).toBeTruthy();
		expect(panel!.contains(pane)).toBe(true);
		expect(document.querySelector("[data-lab-persistent-rail]")).toBeTruthy();

		// The Edit tab returns the zones.
		await clickButton("Edit");
		expect(document.querySelector("[data-lab-annotate-panel]")).toBeNull();
		expect(document.querySelector("[data-lab-persistent-rail]")).toBeTruthy();
	});

	it("focusing a listed annotation reopens the anchored popover, not a pane composer", async () => {
		const store = createAnnotationStore();
		// One seeded annotation gives the pane a focusable target. Clicking it
		// selects the node in the lab, which opens the inline composer next to
		// the node's rows.
		store.add({ target: targetForNode(prompt, "paragraph-1"), body: "Seed request.", intent: "agent-request", author: "ford" });

		await renderLab(<PromptInlineLab prompt={prompt} annotationStore={store} />);
		await clickButton("AI");

		await click(screen.getByText("Node paragraph-1"));
		// The sidebar stays list-only; composing happens in the composer.
		expect(document.querySelector('[data-plannotator="composer"]')).toBeNull();
		await submitComposer("Tighten the opener.");

		await waitFor(() => {
			expect(store.list().length).toBe(2);
		});
		const added = store.list()[1]!;
		expect(added.target).toEqual({
			kind: "prompt-node",
			docId: "controlled-style-test",
			nodeId: "paragraph-1",
			// Stamped at FILE time: the node's content fingerprint, the evidence
			// the queue's "target changed since filed" chip compares against.
			fingerprint: expect.any(String),
		});
		expect(added.body).toBe("Tighten the opener.");
		expect(added.intent).toBe("agent-request");
		expect(added.status).toBe("open");
	});

	it("hovering a node's row shows the glide ring and an inspector-named chip", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		await clickButton("AI");

		expect(row("paragraph-1")).toBeTruthy();
		expect(document.querySelector("[data-annotation-targeting]")?.getAttribute("data-annotation-targeting")).toBe("true");

		await step(() => fireEvent.mouseMove(row("paragraph-1")));

		expect(document.querySelector('[data-annotation-ui="hover-ring"]')).toBeTruthy();
		const chip = document.querySelector('[data-annotation-ui="hover-chip"]');
		expect(chip).toBeTruthy();
		// Nodes are named the way the inspector tree names them.
		expect(chip?.textContent).toBe("Paragraph");

		// Item rows stamp the item's own id plus the list as parent, and hover
		// targets exactly the item: Alt does not expand to the parent list.
		const itemRow = row("item-1");
		expect(itemRow.getAttribute("data-prompt-parent-node-id")).toBe("list-1");
		await step(() => fireEvent.mouseMove(itemRow));
		expect(document.querySelector('[data-annotation-ui="hover-chip"]')?.textContent).toBe("List item");
		await step(() => fireEvent.mouseMove(itemRow, { altKey: true }));
		expect(document.querySelector('[data-annotation-ui="hover-chip"]')?.textContent).toBe("List item");
	});

	it("clicking a node opens the inline composer and Annotate lands an agent request", async () => {
		const store = createAnnotationStore();
		await renderLab(<PromptInlineLab prompt={prompt} annotationStore={store} />);
		await clickButton("AI");

		await click(row("paragraph-1"));

		// Pinning draws the selected ring over the node's rows...
		expect(selectedRing()).toBeTruthy();

		// ...and opens the composer IN the document flow, directly above the
		// target's row, not as a floating popover. No intent picker, no scope
		// breadcrumb.
		expect(composer()).toBeTruthy();
		const slot = document.querySelector('[data-prompt-inline-insert="composer"]');
		expect(slot).toBeTruthy();
		// The composer slot PRECEDES the target row in the surface flow.
		expect(slot!.compareDocumentPosition(row("paragraph-1")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(document.querySelector("[data-prompt-flow-rows]")!.contains(slot)).toBe(true);
		expect(within(composer()!).queryByText("Note")).toBeNull();
		expect(composer()!.querySelector("[data-annotation-scope]")).toBeNull();
		await submitComposer("Fix the wording here.");

		await waitFor(() => {
			expect(store.list().length).toBe(1);
		});
		expect(store.list()[0]!.target).toEqual({
			kind: "prompt-node",
			docId: "controlled-style-test",
			nodeId: "paragraph-1",
			fingerprint: expect.any(String),
		});
		expect(store.list()[0]!.intent).toBe("agent-request");
		// Submit closes the composer and clears the pinned target; the
		// annotation now lives in the sidebar list.
		await waitFor(() => {
			expect(composer()).toBeNull();
		});
		expect(selectedRing()).toBeNull();
		expect(screen.getByText("Fix the wording here.")).toBeTruthy();

		// A single bullet targets the ITEM id.
		await click(row("item-1"));
		await submitComposer("Reorder this step.");
		await waitFor(() => {
			expect(store.list().length).toBe(2);
		});
		expect(store.list()[1]!.target).toEqual({
			kind: "prompt-node",
			docId: "controlled-style-test",
			nodeId: "item-1",
			fingerprint: expect.any(String),
		});
		expect(store.list()[1]!.intent).toBe("agent-request");

		// Alt-click still pins the item itself, not its parent list.
		await step(() => fireEvent.click(row("item-2"), { altKey: true }));
		await submitComposer("Merge these bullets.");
		await waitFor(() => {
			expect(store.list().length).toBe(3);
		});
		expect(store.list()[2]!.target).toEqual({
			kind: "prompt-node",
			docId: "controlled-style-test",
			nodeId: "item-2",
			fingerprint: expect.any(String),
		});
	});

	it("Escape and Cancel both dismiss the popover and clear the target", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		await clickButton("AI");

		// Escape (from the composer textarea) clears everything.
		await click(row("paragraph-1"));
		expect(composer()).toBeTruthy();
		await keyDown(composer()!.querySelector("textarea")!, { key: "Escape" });
		expect(composer()).toBeNull();
		expect(selectedRing()).toBeNull();
		// The composer owned that Escape: the mode did not end with it.
		expect(document.querySelector('[data-lab-mode="annotate"]')).toBeTruthy();

		// The Cancel affordance does the same.
		await click(row("paragraph-1"));
		expect(composer()).toBeTruthy();
		await click(within(composer()!).getByLabelText("Cancel"));
		expect(composer()).toBeNull();
		expect(selectedRing()).toBeNull();
	});

	it("the sidebar is list-only with popover-directed empty state and no intent picker", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		await clickButton("AI");

		expect(screen.getByText("No annotations yet. Click a node or select text in the prompt to request a change.")).toBeTruthy();

		// Even with a target pinned, the pane never mounts a composer and no
		// "Note" intent option exists anywhere in the annotate flow.
		await click(row("paragraph-1"));
		expect(composer()).toBeTruthy();
		expect(document.querySelector('[data-plannotator="composer"]')).toBeNull();
		expect(screen.queryByText("Note")).toBeNull();
	});

	it("a Cmd+drag selection produces a prompt-range annotation in the store", async () => {
		const store = createAnnotationStore();
		await renderLab(<PromptInlineLab prompt={prompt} annotationStore={store} />);
		await clickButton("AI");

		// Cmd held on the releasing mouseup: range selection is gated behind
		// the meta modifier in annotate mode.
		await dragSelectHello();

		// The drag release pins the range target and opens the inline composer.
		expect(composer()).toBeTruthy();
		await submitComposer("Tighten this phrase.");

		await waitFor(() => {
			expect(store.list().length).toBe(1);
		});
		// "Hello" is the whole rendered text of the node, so offsets are 0..5 of
		// the node's line-joined rendered string and the quote is the model
		// slice, not the raw DOM selection.
		expect(store.list()[0]!.target).toEqual({
			kind: "prompt-range",
			docId: "controlled-style-test",
			nodeId: "paragraph-1",
			start: 0,
			end: 5,
			quote: "Hello",
			fingerprint: expect.any(String),
		});
	});

	it("a plain (unmodified) drag neither opens the composer nor pins a target", async () => {
		const store = createAnnotationStore();
		await renderLab(<PromptInlineLab prompt={prompt} annotationStore={store} />);
		await clickButton("AI");

		await dragSelectHello({ modified: false });

		// No range target: no composer, no selected ring, nothing stored.
		expect(composer()).toBeNull();
		expect(selectedRing()).toBeNull();
		expect(store.list().length).toBe(0);

		// The release click of the drag must not pin a node target either: the
		// capture handler defers to the (still non-collapsed) selection.
		const region = textRegion(row("paragraph-1"));
		await withSelection(
			{ isCollapsed: false, rangeCount: 1, getRangeAt: () => document.createRange(), toString: () => "Hello" },
			() => {
				fireEvent.click(region);
			},
		);
		expect(composer()).toBeNull();
		expect(store.list().length).toBe(0);
	});

	it("Cmd at mousedown but released before mouseup still lands the range", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		await clickButton("AI");

		// The drag starts with Cmd held; by the time the mouse releases the
		// modifier is already up. The drag must still count as modified.
		await step(() => fireEvent.mouseDown(textRegion(row("paragraph-1")), { metaKey: true }));
		await dragSelectHello({ modified: false });

		expect(composer()).toBeTruthy();
	});

	it("a Cmd+drag across bullets maps to the LIST: ring and composer cover the swath, the ancestor range lands", async () => {
		const store = createAnnotationStore();
		await renderLab(<PromptInlineLab prompt={prompt} annotationStore={store} />);
		await clickButton("AI");

		const itemRowOne = row("item-1");
		const itemRowTwo = row("item-2");
		// Real geometry so the selected ring's union rect is observable. Rings
		// measure the rows' TEXT regions, so the stubs go on those: the row
		// rects stay happy-dom zero.
		stubRect(textRegion(itemRowOne), 10, 10);
		stubRect(textRegion(itemRowTwo), 20, 10);

		const start = findText(itemRowOne, "First item");
		const end = findText(itemRowTwo, "Second item");
		const range = document.createRange();
		range.setStart(start, start.data.indexOf("First"));
		range.setEnd(end, end.data.indexOf("Second item") + "Second item".length);

		await withSelection({ isCollapsed: false, rangeCount: 1, getRangeAt: () => range, toString: () => "raw dom selection" }, () => {
			fireEvent.mouseUp(itemRowOne, { metaKey: true });
		});

		// Start and end rows are different bullets, so the target SILENTLY
		// widens to their LIST (no breadcrumb, no scope UI)...
		expect(composer()).toBeTruthy();
		expect(composer()!.querySelector("[data-annotation-scope]")).toBeNull();
		// ...and the selected ring honestly covers BOTH bullet rows (union of
		// the stubbed rects 10..30, ring inset 3).
		expect(selectedRing()).toBeTruthy();
		expect(selectedRing()!.style.top).toBe("7px");
		expect(selectedRing()!.style.height).toBe("26px");

		await submitComposer("Tighten this list.");
		await waitFor(() => {
			expect(store.list().length).toBe(1);
		});

		// Offsets and quote index the LIST's rendered text: the model slice
		// spans the newline between the bullets, not the raw DOM selection.
		const listText = nodeRenderedText(buildXmlLineModel(prompt).lines, "list-1");
		expect(store.list()[0]!.target).toEqual({
			kind: "prompt-range",
			docId: "controlled-style-test",
			nodeId: "list-1",
			start: listText.indexOf("First item"),
			end: listText.indexOf("Second item") + "Second item".length,
			quote: "First item\n- Second item",
			fingerprint: expect.any(String),
		});
	});

	it("annotate mode disarms click-to-edit and keeps row text natively selectable", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		await clickButton("AI");

		// The annotate stylesheet pins `user-select: text` on the row text
		// regions: the native selection a Cmd+drag reads must be able to form.
		// The sheet is in the document head while the mode is on.
		expect(sheet("annotate-cursor")).toBe(ANNOTATE_CURSOR_CSS);
		expect(sheet("annotate-cursor")).toContain('[data-annotation-targeting="true"] [data-prompt-row-text]');
		expect(sheet("annotate-cursor")).toContain("user-select: text");

		// Clicking the row's TEXT (the surface that starts an inline edit in
		// edit mode) must NOT mount the editor: annotate mode takes the click
		// as a target pick instead.
		const rowText = () => document.querySelector<HTMLElement>('[data-prompt-node-id="paragraph-1"] [data-prompt-row-text] > div')!;
		await click(rowText());
		expect(document.querySelector("[data-prompt-row-text] textarea")).toBeNull();
		expect(composer()).toBeTruthy();

		// Back in edit mode the very same click starts the inline editor: the
		// hijack is gated on annotate mode, not gone.
		await clickButton("Edit");
		await click(rowText());
		expect(document.querySelector("[data-prompt-row-text] textarea")).toBeTruthy();
	});

	it("annotate mode hides every stamped editor affordance via the stylesheet", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);

		// Edit mode: the block grip/menu cluster mounts on the hovered block's
		// row, carrying the `data-prompt-affordance` stamp the annotate
		// stylesheet keys on. The per-item remove × is gone in every mode, so
		// hovering an item row must mount nothing with the retired stamp.
		await pointerEnter(row("paragraph-1"));
		expect(document.querySelector('[data-prompt-affordance="block-cluster"]')).toBeTruthy();
		await pointerEnter(row("item-1"));
		expect(document.querySelector('[data-prompt-affordance="remove-item"]')).toBeNull();

		await clickButton("AI");

		// The attached stylesheet display:none-hides every stamped affordance.
		// This is what makes annotate mode annotation-ONLY: targeting skips
		// `button`, so without this rule the grip would stay clickable.
		const affordanceRule = allStyleText()
			.split("}")
			.find((rule) => rule.includes('[data-annotation-targeting="true"] [data-prompt-affordance]'));
		expect(affordanceRule).toBeTruthy();
		expect(affordanceRule).toContain("display: none");

		// Back in edit mode the stylesheet is gone: hiding is annotate-scoped.
		await clickButton("Edit");
		expect(allStyleText()).not.toContain("[data-prompt-affordance]");
	});

	it("the targeting rings hug the row's text region, not the full row", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		await clickButton("AI");

		const target = row("paragraph-1");
		// Distinct rects: the full ROW spans 100..140, its TEXT region 10..20.
		// Ring geometry proves which one the display path measured.
		stubRect(target, 100, 40);
		stubRect(textRegion(target), 10, 10);

		await step(() => fireEvent.mouseMove(target));
		const hoverRing = document.querySelector<HTMLElement>('[data-annotation-ui="hover-ring"]');
		expect(hoverRing).toBeTruthy();
		// Region-derived (top 10, height 10, ring inset 3), NOT the row's 100.
		expect(hoverRing!.style.top).toBe("7px");
		expect(hoverRing!.style.height).toBe("16px");

		// Pinning measures the same text region for the selected ring. The row
		// keeps its element when the composer mounts above it.
		await click(target);
		expect(row("paragraph-1")).toBe(target);
		expect(selectedRing()!.style.top).toBe("7px");
		expect(selectedRing()!.style.height).toBe("16px");
	});

	it("an open composer suppresses the hover ring/chip; closing restores them", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		await clickButton("AI");

		await step(() => fireEvent.mouseMove(row("paragraph-1")));
		expect(document.querySelector('[data-annotation-ui="hover-chip"]')).toBeTruthy();

		// Pinning opens the composer: hover resolution stops entirely, but the
		// selected ring stays.
		await click(row("paragraph-1"));
		expect(composer()).toBeTruthy();
		await step(() => fireEvent.mouseMove(row("item-1")));
		expect(document.querySelector('[data-annotation-ui="hover-chip"]')).toBeNull();
		expect(document.querySelector('[data-annotation-ui="hover-ring"]')).toBeNull();
		expect(selectedRing()).toBeTruthy();

		// Cancel closes the composer and hover targeting resumes.
		await click(within(composer()!).getByLabelText("Cancel"));
		await step(() => fireEvent.mouseMove(row("item-1")));
		expect(document.querySelector('[data-annotation-ui="hover-chip"]')?.textContent).toBe("List item");
	});

	it("Run agent forwards the annotation id to onAnnotationAgentRun", async () => {
		const store = createAnnotationStore();
		const added = store.add({
			target: targetForNode(prompt, "paragraph-1"),
			body: "Make this stricter.",
			intent: "agent-request",
			author: "ford",
		});
		const runCalls: string[] = [];

		await renderLab(
			<PromptInlineLab
				prompt={prompt}
				annotationStore={store}
				onAnnotationAgentRun={async (annotationId) => {
					runCalls.push(annotationId);
					return { ok: true, summary: "Stricter now.", patchId: "patch-1", changedIds: ["paragraph-1"] };
				}}
			/>,
		);

		await clickButton("AI");
		await click(screen.getByText("Run agent"));

		await waitFor(() => {
			expect(runCalls).toEqual([added.id]);
		});
	});
});

describe("PromptInlineLab inline composer", () => {
	it("Enter queues; the clicked leaf is what lands", async () => {
		const store = createAnnotationStore();
		await renderLab(<PromptInlineLab prompt={nestedPrompt} annotationStore={store} />);
		await clickButton("AI");

		await click(row("item-1"));
		const textarea = composer()!.querySelector("textarea")!;
		await typeInto(textarea, "Split this step.");
		// Bare Enter is THE gesture: Queue.
		await keyDown(composer()!.querySelector("textarea")!, { key: "Enter" });

		await waitFor(() => {
			expect(store.list().length).toBe(1);
		});
		expect(store.list()[0]!.target).toEqual({
			kind: "prompt-node",
			docId: "nested-scope-test",
			nodeId: "item-1",
			fingerprint: expect.any(String),
		});
		expect(composer()).toBeNull();
	});

	it("every gesture queues — bare Enter, legacy chords, and the button", async () => {
		const filed: Array<{ disposition: string; nodeId: string | null; body: string }> = [];
		const session: PromptEditSession = {
			requests: [],
			proposals: [],
			onFileRequest: (filing) => {
				filed.push({ disposition: filing.disposition, nodeId: filing.target ? filing.target.nodeId : null, body: filing.body });
			},
		};
		await renderLab(<PromptInlineLab prompt={nestedPrompt} promptEditSession={session} />);
		await clickButton("AI");

		const pin = () => click(row("item-1"));
		const type = async (body: string) => {
			await typeInto(composer()!.querySelector("textarea")!, body);
			return composer()!.querySelector("textarea")!;
		};

		// Bare Enter queues.
		await pin();
		await keyDown(await type("Queue this."), { key: "Enter" });
		// The legacy chords stay forgiving aliases for the same door.
		await pin();
		await keyDown(await type("Queue that."), { key: "Enter", metaKey: true });
		// ...and the button is the same door again.
		await pin();
		await fileComposer("Queue too.");

		await waitFor(() => {
			expect(filed.length).toBe(3);
		});
		expect(filed).toEqual([
			{ disposition: "batch", nodeId: "item-1", body: "Queue this." },
			{ disposition: "batch", nodeId: "item-1", body: "Queue that." },
			{ disposition: "batch", nodeId: "item-1", body: "Queue too." },
		]);
	});

	it("filing never launches a run — the queue waits for Apply", async () => {
		const filed: string[] = [];
		const ran: string[] = [];
		const session: PromptEditSession = {
			requests: [],
			proposals: [],
			onFileRequest: (filing) => {
				filed.push(filing.annotationId);
			},
			onRunRequest: (annotationId) => {
				ran.push(annotationId);
			},
		};
		await renderLab(<PromptInlineLab prompt={prompt} promptEditSession={session} />);
		await clickButton("AI");
		await click(row("paragraph-1"));
		await fileComposer("Tighten the opener.");

		await waitFor(() => {
			expect(filed.length).toBe(1);
		});
		// The lab minted the note's id before the host saw anything.
		expect(filed[0]).toMatch(/\S/);
		expect(ran).toEqual([]);
	});

	it("an open composer is sticky: only × or Escape closes it", async () => {
		await renderLab(<PromptInlineLab prompt={nestedPrompt} />);
		await clickButton("AI");

		await click(row("item-1"));
		expect(composer()).toBeTruthy();

		// Clicking another node neither cancels nor re-targets...
		await click(row("item-2"));
		expect(composer()).toBeTruthy();
		// ...and a background click inside the surface doesn't either.
		await click(document.querySelector("[data-prompt-flow-rows]")!);
		expect(composer()).toBeTruthy();
		// The composer still sits above the first target.
		const slot = document.querySelector('[data-prompt-inline-insert="composer"]')!;
		expect(slot.compareDocumentPosition(row("item-1")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

		// × closes it.
		await click(within(composer()!).getByLabelText("Cancel"));
		expect(composer()).toBeNull();
	});

	it("the composer inserts in flow above the first row of a nested target", async () => {
		await renderLab(<PromptInlineLab prompt={nestedPrompt} />);
		await clickButton("AI");

		await click(row("item-2"));
		const slot = document.querySelector('[data-prompt-inline-insert="composer"]')!;
		expect(slot).toBeTruthy();
		// In flow: after item-1, before item-2, directly above the target.
		expect(slot.compareDocumentPosition(row("item-2")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(slot.compareDocumentPosition(row("item-1")) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
	});

	it("composer submits route to onSendRequest when the session owns requests", async () => {
		const sent: Array<{ nodeId: string | null; body: string }> = [];
		const store = createAnnotationStore();
		await renderLab(
			<PromptInlineLab
				prompt={prompt}
				annotationStore={store}
				promptEditSession={{
					requests: [],
					proposals: [],
					onSendRequest: (target, body) => {
						sent.push({ nodeId: target && "nodeId" in target ? target.nodeId : null, body });
					},
				}}
			/>,
		);
		await clickButton("AI");
		await click(row("paragraph-1"));
		await submitComposer("Tighten the opener.");

		await waitFor(() => {
			expect(sent).toEqual([{ nodeId: "paragraph-1", body: "Tighten the opener." }]);
		});
		// The container owns request creation: nothing lands in the store.
		expect(store.list().length).toBe(0);
	});
});

describe("PromptInlineLab comments on the AI tab", () => {
	// The COMMENTS zone left the Edit tab: what is active (open requests,
	// comments, runs) shows only in the AI state's workspace.
	it("the Edit tab carries no comments zone; open requests list on the AI tab", async () => {
		const session: PromptEditSession = {
			requests: [
				{
					alias: "R1",
					annotationId: "ann-R1",
					author: "you",
					status: "open",
					body: "Tighten the opener of this paragraph, it rambles far too long.",
					target: { kind: "prompt-node", docId: "controlled-style-test", nodeId: "paragraph-1" },
					disposition: "batch",
				},
			],
			proposals: [],
		};
		await renderLab(<PromptInlineLab prompt={prompt} promptEditSession={session} />);

		// Edit tab: wayfinding only.
		expect(document.querySelector('[data-lab-zone="comments"]')).toBeNull();
		expect(document.querySelector("[data-prompt-session-rail]")).toBeNull();

		// AI tab: the session rail holds the open request.
		await clickButton("AI");
		const sessionRail = document.querySelector<HTMLElement>("[data-prompt-session-rail]")!;
		expect(sessionRail).toBeTruthy();
		const card = sessionRail.querySelector<HTMLElement>('[data-prompt-session-card="R1"]')!;
		expect(card).toBeTruthy();
		expect(card.textContent).toContain("Tighten the opener");
	});

	it("closed loops file as ✓/✕ records on the AI tab", async () => {
		const closed = (alias: string, status: "applied" | "declined"): PromptEditSession["requests"][number] => ({
			alias,
			author: "you",
			status,
			body: `Request ${alias}`,
			target: { kind: "prompt-node", docId: "controlled-style-test", nodeId: "paragraph-1" },
			disposition: "batch",
		});
		await renderLab(
			<PromptInlineLab prompt={prompt} promptEditSession={{ requests: [closed("R1", "applied"), closed("R2", "declined")], proposals: [] }} />,
		);
		await clickButton("AI");
		const records = document.querySelectorAll("[data-prompt-session-record]");
		expect(records.length).toBe(2);
		const text = [...records].map((record) => record.textContent).join(" ");
		expect(text).toContain("✓");
		expect(text).toContain("✕");
	});
});

describe("PromptInlineLab comment ticks", () => {
	it("commented blocks carry a tick; hovering the queue card lights them", async () => {
		const session: PromptEditSession = {
			requests: [
				{
					alias: "R1",
					author: "you",
					status: "open",
					body: "Tighten this.",
					target: { kind: "prompt-node", docId: "controlled-style-test", nodeId: "paragraph-1" },
					disposition: "batch",
				},
			],
			proposals: [],
		};
		await renderLab(<PromptInlineLab prompt={prompt} promptEditSession={session} />);
		// The ticks are the head stylesheet "comment-ticks"; its marker sits in
		// the targeting container while the sheet is attached.
		const ticks = () => sheet("comment-ticks");
		const wash = "background: color-mix(in srgb, var(--prompt-annotate-accent, #8A7AB0) 14%, transparent)";

		// Edit mode stays clean of the annotation layer: no ticks at all.
		expect(document.querySelector("[data-lab-comment-ticks]")).toBeNull();
		expect(ticks()).toBe("");

		// The AI state marks the commented block's rows; no wash before hover.
		await clickButton("AI");
		expect(document.querySelector("[data-annotation-targeting] [data-lab-comment-ticks]")).toBeTruthy();
		expect(ticks()).toContain('[data-row-index="0"]');
		expect(ticks()).not.toContain(wash);

		// Hovering the queue card washes the block; leaving drops it.
		const card = () => document.querySelector('[data-prompt-session-card="R1"]')!;
		await pointerEnter(card());
		expect(ticks()).toContain(wash);
		await pointerLeave(card());
		expect(ticks()).not.toContain(wash);
	});
});

describe("PromptInlineLab margin comment indicators", () => {
	it("an annotated block grows a count bubble inside the rows container", async () => {
		const store = createAnnotationStore();
		store.add({ target: targetForNode(prompt, "paragraph-1"), body: "Tighten this.", intent: "agent-request", author: "ford" });
		await renderLab(<PromptInlineLab prompt={prompt} annotationStore={store} />);
		const indicator = () => document.querySelector<HTMLElement>('[data-lab-comment-indicator="paragraph-1"]');

		// Edit mode stays clean of the annotation layer: no bubble yet.
		expect(indicator()).toBeNull();

		// The AI state shows the bubble.
		await clickButton("AI");
		expect(indicator()).toBeTruthy();
		// INSIDE the rows container (the editor's `rail` slot), so it rides the
		// scroll with the text.
		expect(document.querySelector("[data-prompt-flow-rows]")!.contains(indicator())).toBe(true);
		expect(indicator()!.textContent).toContain("1");

		// Hover lists the thread: author + first line.
		await pointerEnter(indicator()!);
		const popover = document.querySelector('[data-lab-comment-popover="paragraph-1"]')!;
		expect(popover).toBeTruthy();
		expect(popover.textContent).toContain("ford");
		expect(popover.textContent).toContain("Tighten this.");

		// Click selects the block: visible back on the Edit tab, where the
		// DETAILS zone mounts for the selection.
		await click(within(indicator()!).getByRole("button"));
		await clickButton("Edit");
		expect(document.querySelector('[data-lab-zone="details"]')).toBeTruthy();
	});

	it("clicking a bubble reopens the inline composer prefilled; saving refiles and dismisses", async () => {
		const filed: Array<{ body: string; nodeId: string | null }> = [];
		const dismissed: string[] = [];
		const session: PromptEditSession = {
			requests: [
				{
					alias: "R1",
					annotationId: "ann-R1",
					author: "you",
					status: "open",
					body: "Tighten this.",
					target: { kind: "prompt-node", docId: "controlled-style-test", nodeId: "paragraph-1" },
					disposition: "batch",
				},
			],
			proposals: [],
			onFileRequest: (filing) => {
				filed.push({ body: filing.body, nodeId: filing.target ? filing.target.nodeId : null });
			},
			onDismissRequest: (id) => {
				dismissed.push(id);
			},
		};
		await renderLab(<PromptInlineLab prompt={prompt} promptEditSession={session} />);
		await clickButton("AI");

		const indicator = document.querySelector<HTMLElement>('[data-lab-comment-indicator="paragraph-1"]')!;
		await click(within(indicator).getByRole("button"));

		// The inline composer opens PREFILLED with the note.
		const textarea = () => composer()!.querySelector("textarea")!;
		expect(textarea().value).toBe("Tighten this.");

		// Saving refiles (same target, new body) and dismisses the original.
		await typeInto(textarea(), "Tighten this a lot.");
		await keyDown(textarea(), { key: "Enter" });
		await waitFor(() => {
			expect(dismissed).toEqual(["ann-R1"]);
		});
		expect(filed).toEqual([{ body: "Tighten this a lot.", nodeId: "paragraph-1" }]);
		expect(composer()).toBeNull();
	});

	it("document-level notes grow no bubble", async () => {
		await renderLab(
			<PromptInlineLab
				prompt={prompt}
				promptEditSession={{
					requests: [{ alias: "R3", author: "you", status: "open", body: "Whole-document note.", target: null, disposition: "global" }],
					proposals: [],
				}}
			/>,
		);
		expect(document.querySelector("[data-lab-comment-indicator]")).toBeNull();
		// ...and none in the AI state either, where the note still lists in the session rail.
		await clickButton("AI");
		expect(document.querySelector("[data-lab-comment-indicator]")).toBeNull();
		expect(document.querySelector('[data-prompt-session-card="R3"]')).toBeTruthy();
	});
});
