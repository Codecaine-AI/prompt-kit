import { afterEach, describe, expect, it } from "@effect/vitest"
import { cleanup, fireEvent, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";

import type { BulletListNode, PromptDocument } from "../../../../src/index";
import { canonicalizePrompt } from "../../../../src/index";
import {
	createPromptEditorModel,
} from "../../../../src/ui/editor/model";
import {
	applyStep,
	invertStep,
	type PromptStep,
} from "../../../../src/ui/editor/transactions";
import { PromptFlowXml } from "../../../../src/ui/editor/buffer";
import { dragHandleRailWidth } from "../../../../src/ui/editor/buffer/drag-handle";
import { EDITOR_METRICS } from "../../../../src/ui/surface/editor-surface";

afterEach(() => {
	cleanup();
});

/**
 * A section-nested list (the common shape). The MULTI-LINE item — one with a
 * nested child paragraph — sits at index 1, NOT index 0: the list's first item
 * row is the block's anchor row, whose gutter slot belongs to the block grip
 * (collision rule), so the item-handle behaviors are exercised on rows that
 * actually mount one. A trailing paragraph provides "non-list territory".
 */
const prompt: PromptDocument = {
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
							children: [
								{
									type: "paragraph",
									id: "para-1",
									content: ["Second detail"],
								},
							],
						},
						{ type: "listItem", id: "item-3", content: ["Third"] },
					],
				},
				{ type: "paragraph", id: "para-2", content: ["Not a list"] },
			],
		},
	],
};

function renderFlow(
	onPromptChange: (
		next: PromptDocument,
		focusId?: string,
		steps?: PromptStep[],
	) => void = () => {},
) {
	const model = createPromptEditorModel(prompt, {});
	return render(
		<PromptFlowXml
			prompt={model.prompt}
			model={model}
			onSelectNode={() => {}}
			onPromptChange={(next, focusId, steps) =>
				onPromptChange(next, focusId, steps as PromptStep[] | undefined)
			}
		/>,
	);
}

function itemRow(itemId: string): HTMLElement {
	return document.querySelector<HTMLElement>(
		`[data-prompt-node-id="${itemId}"][data-prompt-row-role="item"]`,
	)!;
}

function handleOf(row: HTMLElement): HTMLElement {
	return row.querySelector<HTMLElement>(
		'[data-prompt-affordance="item-handle"]',
	)!;
}

function gripOf(row: HTMLElement): HTMLElement {
	return row.querySelector<HTMLElement>(
		'[data-prompt-affordance="item-handle"] button',
	)!;
}

describe("PromptFlowXml item drag handle (Notion model)", () => {
	it("mounts exactly ONE handle — on the hovered item's row, floating left of its content", () => {
		renderFlow();

		// Nothing hovered: no handle anywhere (and no block cluster either —
		// the ONE handle only exists for the unit under the pointer).
		expect(
			document.querySelectorAll('[data-prompt-affordance="item-handle"]'),
		).toHaveLength(0);

		fireEvent.mouseEnter(itemRow("item-2"));
		const handles = document.querySelectorAll<HTMLElement>(
			'[data-prompt-affordance="item-handle"]',
		);
		expect(handles).toHaveLength(1);
		const handle = handles[0]!;
		// Mounted on the hovered item's own row, OUTSIDE the text flow.
		expect(itemRow("item-2").contains(handle)).toBe(true);
		expect(handle.closest("[data-prompt-row-text]")).toBeNull();
		// The rail spans from the row's left edge to just short of the item's
		// content start (gutter + body padding + indent), so the grip floats in
		// the indentation margin left of the marker. happy-dom drops calc()
		// widths from serialized style, so assert the indent stamp plus the
		// width formula it feeds.
		const indent = handle.getAttribute("data-prompt-handle-indent");
		expect(indent).not.toBeNull();
		expect(dragHandleRailWidth(Number(indent))).toContain(
			"var(--prompt-editor-gutter-width, 36px)",
		);
		// Padded hit box with grab cursors around the smaller item glyph.
		const button = handle.querySelector("button")!;
		expect(button.className).toContain("w-7");
		expect(button.className).toContain("cursor-grab");
		expect(button.className).toContain("active:cursor-grabbing");
		// Smaller glyph than the block grip's 20px (happy-dom drops var()
		// width/height styles, so assert the metric the style feeds).
		expect(button.querySelector("svg")).toBeTruthy();
		expect(EDITOR_METRICS.itemGripSize).toContain(
			"var(--prompt-editor-item-grip-size, 14px)",
		);
		// No floating hint overlays: a plain title attribute is the ceiling —
		// and it names BOTH gestures (drag, and the motionless click that opens
		// the item menu), matching the block grip's wording.
		expect(button.getAttribute("title")).toBe(
			"Drag, or click for item menu",
		);
	});

	it("the deepest unit wins: every item row resolves to the ITEM — including the list's first row", () => {
		renderFlow();

		// Under the one-handle model the list block never owns a hover handle
		// (all its rendered rows belong to its items), so even the FIRST item
		// row mounts the item handle, not the block cluster.
		fireEvent.mouseEnter(itemRow("item-1"));
		const handle = document.querySelector<HTMLElement>(
			'[data-prompt-affordance="item-handle"]',
		)!;
		expect(handle).toBeTruthy();
		expect(itemRow("item-1").contains(handle)).toBe(true);
		expect(
			document.querySelector('[data-prompt-affordance="block-cluster"]'),
		).toBeNull();
	});

	it("nested child rows resolve to their ITEM (handle on its first row); block rows get the block grip", () => {
		renderFlow();

		// Hovering the multi-line item's nested child row mounts the handle on
		// the ITEM's marker row: the whole extent is one hover target.
		const childRow = document.querySelector<HTMLElement>(
			'[data-prompt-node-id="para-1"]',
		)!;
		fireEvent.mouseEnter(childRow);
		let handle = document.querySelector<HTMLElement>(
			'[data-prompt-affordance="item-handle"]',
		)!;
		expect(itemRow("item-2").contains(handle)).toBe(true);

		// Hovering a plain block row swaps to the BLOCK grip — still exactly
		// one handle in the surface.
		const proseRow = document.querySelector<HTMLElement>(
			'[data-prompt-node-id="para-2"]',
		)!;
		fireEvent.mouseEnter(proseRow);
		expect(
			document.querySelector('[data-prompt-affordance="item-handle"]'),
		).toBeNull();
		const cluster = document.querySelector<HTMLElement>(
			'[data-prompt-affordance="block-cluster"]',
		)!;
		expect(cluster).toBeTruthy();
		expect(proseRow.contains(cluster)).toBe(true);
	});

	it("ghost is a compact token: rendered first line plus '+N more' — no line badge", () => {
		renderFlow();

		fireEvent.mouseEnter(itemRow("item-2"));
		fireEvent.pointerDown(gripOf(itemRow("item-2")), {
			button: 0,
			clientX: 5,
			clientY: 5,
		});
		// The press only ARMS the drag; the first past-threshold move lifts it.
		fireEvent.pointerMove(window, { clientX: 5, clientY: 25 });

		// Multi-line item (marker row + child row): first line + "+1 more".
		const more = Array.from(document.querySelectorAll("span")).find(
			(el) => el.textContent === "+1 more",
		);
		expect(more).toBeTruthy();
		// The old "N lines" badge is gone.
		expect(
			Array.from(document.querySelectorAll("span")).some((el) =>
				/^\d+ lines?$/.test(el.textContent ?? ""),
			),
		).toBe(false);

		fireEvent.pointerUp(window);
	});

	it("commits a reorder as ONE invertible update step, and inverting it restores the original order", () => {
		let committed: {
			prompt: PromptDocument;
			steps: PromptStep[] | undefined;
		} | null = null;
		renderFlow((next, _focusId, steps) => {
			committed = { prompt: next, steps };
		});

		// Drag "Second" (index 1). Every row rect is zero in happy-dom, so the
		// nearest boundary is the FIRST candidate — slot 0, before "First".
		fireEvent.mouseEnter(itemRow("item-2"));
		fireEvent.pointerDown(gripOf(itemRow("item-2")), {
			button: 0,
			clientX: 5,
			clientY: 5,
		});
		fireEvent.pointerMove(window, { clientY: 0 });
		fireEvent.pointerUp(window);

		expect(committed).not.toBeNull();
		const { prompt: next, steps } = committed!;
		const section = next.nodes[0] as Extract<
			PromptDocument["nodes"][number],
			{ type: "section" }
		>;
		const list = section.children[0] as BulletListNode;
		expect(list.items.map((item) => item.id)).toEqual([
			"item-2",
			"item-1",
			"item-3",
		]);
		// The multi-line item kept its nested child through the reorder.
		expect(list.items[0]!.children).toHaveLength(1);

		// Undo seam: exactly one update step, and its inverse restores the
		// original document — a drag-drop undoes as one action.
		expect(steps).toHaveLength(1);
		expect(steps![0]!.op).toBe("update");
		expect(canonicalizePrompt(applyStep(next, invertStep(steps![0]!)))).toBe(
			canonicalizePrompt(prompt),
		);
	});

	// happy-dom rects are all zero, so tests that need real geometry stamp a
	// strict 22px line grid onto every rendered row. The drag layer measures
	// these rects ONCE at lift, so the stubs go in before pointer-down.
	const ROW_PITCH = 22;
	function stubRowRects(): void {
		document
			.querySelectorAll<HTMLElement>("[data-row-index]")
			.forEach((row) => {
				const top = Number(row.getAttribute("data-row-index")) * ROW_PITCH;
				row.getBoundingClientRect = () =>
					({
						top,
						bottom: top + ROW_PITCH,
						left: 0,
						right: 400,
						width: 400,
						height: ROW_PITCH,
						x: 0,
						y: top,
						toJSON: () => ({}),
					}) as DOMRect;
			});
	}
	function rowTop(itemId: string): number {
		return Number(itemRow(itemId).getAttribute("data-row-index")) * ROW_PITCH;
	}

	it("clamps an overshot release to the nearest boundary: far below the list drops AFTER the last item", () => {
		let committed: {
			prompt: PromptDocument;
			steps: PromptStep[] | undefined;
		} | null = null;
		renderFlow((next, _focusId, steps) => {
			committed = { prompt: next, steps };
		});
		stubRowRects();

		// Drag "First" way past the document's bottom edge. The old grace band
		// silently cancelled here; a live drag now always resolves to a slot.
		fireEvent.mouseEnter(itemRow("item-1"));
		fireEvent.pointerDown(gripOf(itemRow("item-1")), {
			button: 0,
			clientX: 5,
			clientY: rowTop("item-1") + ROW_PITCH / 2,
		});
		fireEvent.pointerMove(window, { clientX: 5, clientY: 5000 });
		fireEvent.pointerUp(window);

		expect(committed).not.toBeNull();
		const { prompt: next, steps } = committed!;
		const section = next.nodes[0] as Extract<
			PromptDocument["nodes"][number],
			{ type: "section" }
		>;
		const list = section.children[0] as BulletListNode;
		expect(list.items.map((item) => item.id)).toEqual([
			"item-2",
			"item-3",
			"item-1",
		]);
		// Still one invertible update step — the clamp changes targeting only.
		expect(steps).toHaveLength(1);
		expect(canonicalizePrompt(applyStep(next, invertStep(steps![0]!)))).toBe(
			canonicalizePrompt(prompt),
		);
	});

	it("Escape is the ONLY cancel: it drops the drag without committing", () => {
		let calls = 0;
		renderFlow(() => {
			calls += 1;
		});
		stubRowRects();

		fireEvent.mouseEnter(itemRow("item-3"));
		fireEvent.pointerDown(gripOf(itemRow("item-3")), {
			button: 0,
			clientX: 5,
			clientY: rowTop("item-3") + ROW_PITCH / 2,
		});
		// Lift and aim at a real boundary (top of the list)…
		fireEvent.pointerMove(window, { clientX: 5, clientY: rowTop("item-1") });
		expect(
			document.querySelector("[data-prompt-drop-indicator]"),
		).not.toBeNull();
		// …then Escape: overlay gone, and the release commits nothing.
		fireEvent.keyDown(window, { key: "Escape" });
		expect(document.querySelector("[data-prompt-drop-indicator]")).toBeNull();
		fireEvent.pointerUp(window);
		expect(calls).toBe(0);
	});

	it("the run's own edges never light an indicator; crossing a row flips to a real slot", () => {
		let committed: {
			prompt: PromptDocument;
			steps: PromptStep[] | undefined;
		} | null = null;
		renderFlow((next, _focusId, steps) => {
			committed = { prompt: next, steps };
		});
		stubRowRects();

		// Grab "Second" at its marker row's center and jiggle within its own
		// band: the nearest boundaries are the run's own dead edges, so no
		// indicator promises a move that release would no-op.
		const grabY = rowTop("item-2") + ROW_PITCH / 2;
		fireEvent.mouseEnter(itemRow("item-2"));
		fireEvent.pointerDown(gripOf(itemRow("item-2")), {
			button: 0,
			clientX: 5,
			clientY: grabY,
		});
		fireEvent.pointerMove(window, { clientX: 5, clientY: grabY + 6 });
		expect(document.querySelector("[data-prompt-drop-indicator]")).toBeNull();

		// Carrying the ghost's anchor onto "First"'s top boundary lights the
		// slot-0 indicator, and release commits the swap.
		fireEvent.pointerMove(window, {
			clientX: 5,
			clientY: rowTop("item-1") + 2,
		});
		expect(
			document.querySelector("[data-prompt-drop-indicator]"),
		).not.toBeNull();
		fireEvent.pointerUp(window);

		const section = committed!.prompt.nodes[0] as Extract<
			PromptDocument["nodes"][number],
			{ type: "section" }
		>;
		const list = section.children[0] as BulletListNode;
		expect(list.items.map((item) => item.id)).toEqual([
			"item-2",
			"item-1",
			"item-3",
		]);
	});

	it("never starts an edit session from the handle: pointer-down mounts no textarea", () => {
		renderFlow();

		fireEvent.mouseEnter(itemRow("item-3"));
		fireEvent.pointerDown(gripOf(itemRow("item-3")), {
			button: 0,
			clientX: 5,
			clientY: 5,
		});
		expect(document.querySelector("textarea")).toBeNull();
		fireEvent.pointerUp(window);
	});
});
