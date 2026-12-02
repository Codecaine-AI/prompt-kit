import { Html } from "@effect/ui/html";
import { HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { DragGhost, DragState, DropIndicator, DropTargetState } from "./drag-controller";

// A host that draws the overlays as the surface does, from its props.
const OverlayHost = Html.component({
	name: "OverlayHost",
	props: Schema.Struct({ drag: Schema.NullOr(DragState), dropTarget: Schema.NullOr(DropTargetState) }),
	model: Schema.Null,
	message: Schema.Never,
}).make({
	init: () => null,
	update: {},
	view: (h) =>
		h.div.children(
			DragGhost(h, h.props.drag),
			DropIndicator(h, { drag: h.props.drag, dropTarget: h.props.dropTarget, gutterWidth: "3ch" }),
		),
});

const drag: DragState = {
	kind: "item",
	nodeId: "item-2",
	listId: "list-1",
	itemIndex: 1,
	itemCount: 1,
	groupItemIds: ["item-2"],
	rowRange: { start: 4, end: 6 },
	ghostLines: [" ", "  2. Second", "    Second detail"],
	lineCount: 3,
	width: 600,
	lineHeight: 22,
	x: 140,
	y: 90,
	offsetX: 20,
	offsetY: 10,
};

const target: DropTargetState = { rowIndex: 2, y: 44, depth: 1, x: 8, width: 500, itemTarget: { type: "slot", listId: "list-1", slot: 0 } };

const ghostOf = (s: { readonly all: (locator: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
	s.all(Locator.attr("class", /prompt-editor-surface/));

describe("DragGhost and DropIndicator", () => {
	it.effect("draw nothing while no drag is live", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(OverlayHost, { drag: null, dropTarget: target });
			expect(ghostOf(s)).toHaveLength(0);
			expect(s.all(Locator.attr("data-prompt-drop-indicator"))).toHaveLength(0);
		}),
	);

	it.effect("the ghost is a compact token: the first visible line, '+N more', seated at the pointer", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(OverlayHost, { drag, dropTarget: null });
			expect(ghostOf(s)).toHaveLength(1);
			const ghost: Locator.Node = ghostOf(s)[0] ?? {};
			expect(ghost.attrs?.["class"]).toBe("prompt-editor-surface pointer-events-none fixed z-50 origin-top-left font-mono");
			const style = ghost.attrs?.["style"] ?? "";
			expect(style).toContain("line-height:22px");
			expect(style).toContain("left:120px");
			expect(style).toContain("top:80px");
			// The width clamps to 480px.
			expect(style).toContain("max-width:480px");
			expect(style).toContain("transform:scale(0.9)");
			expect(Locator.textOf(ghost)).toBe("2. Second+2 more");
			// No drop target: no insertion line.
			expect(s.all(Locator.attr("data-prompt-drop-indicator"))).toHaveLength(0);
		}),
	);

	it.effect("the insertion line sits on the target boundary, indented to its depth's text column", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(OverlayHost, { drag: { ...drag, lineCount: 1 }, dropTarget: target });
			expect(s.all(Locator.attr("data-prompt-drop-indicator"))).toHaveLength(1);
			const line: Locator.Node = s.all(Locator.attr("data-prompt-drop-indicator"))[0] ?? {};
			const style = line.attrs?.["style"] ?? "";
			expect(style).toContain("left:8px");
			expect(style).toContain("width:500px");
			expect(style).toContain("top:calc(44px - (var(--prompt-editor-drop-line-width, 2px) / 2))");
			const inner = line.children?.[0]?.attrs?.["style"] ?? "";
			expect(inner).toContain("margin-left:calc(3ch + var(--ds-space-3) + ");
			// A one-line unit has no "+N more".
			expect(Locator.textOf(ghostOf(s)[0] ?? {})).toBe("2. Second");
		}),
	);
});
