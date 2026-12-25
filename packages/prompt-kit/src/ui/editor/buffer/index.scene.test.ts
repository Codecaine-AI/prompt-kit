import { HtmlLocator } from "@effect/ui/html/testing";
import { Component } from "@effect/ui";
import { Locator, Scene } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { BlockMenu, BlockMenuEvents } from "./BlockMenu";
import { DragFact } from "./drag-controller";
import { SeatEditor } from "./GrowTextArea";
import { MeasureRows } from "./node-geometry";
import {
	PromptFlowXmlEvents,
	LocateRowCaret,
	PromptFlowXmlMessage,
	ResolveScrollerClick,
	ScrollBufferTo,
} from "./index";
import { SlashMenu, SlashMenuEvents } from "./SlashMenu";
import {
	acknowledgeMounts,
	blockMenuEmits,
	bullets,
	cancelPress,
	click,
	clickBlockGrip,
	clickItemGrip,
	clickItemMenuEntry,
	clickRow,
	documentText,
	dragFact,
	editor,
	editorScene,
	editorValue,
	emittedByLastStep,
	endFlash,
	hoverRow,
	movePress,
	paragraph,
	paragraphTexts,
	pasteText,
	pressDocumentKey,
	pressKey,
	pressSurface,
	prompt,
	promptOf,
	releasePress,
	rowOf,
	section,
	selectedNodeId,
	selectedRows,
	settle,
	slashMenuEmits,
	typeText,
} from "./testing";

const twoParagraphs = () => promptOf(paragraph("p0", "Alpha"), paragraph("p1", "Beta"));

describe("PromptFlowXml", () => {
	it.effect("scene: a click on a row opens the editor with the row's text", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs());
			assert.strictEqual(editorValue(s), undefined);
			const events = clickRow(s, "p1", { offset: 2 });
			assert.strictEqual(editorValue(s), "Beta");
			assert.deepStrictEqual(events, [PromptFlowXmlEvents.ChangedEditTarget({ nodeId: "p1" })]);
			s.expect(HtmlLocator.role("textbox")).toHaveValue("Beta");
		}));

	it.effect("scene: a click in an indented code line lands the caret where it was clicked", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(section("s", "code", [{ type: "codeBlock", id: "c", code: "def f():\n    return x" }])));
			// Rows: <code> 0, fence 1, the code 2 and 3. The section adds 4 spaces, the code its own 4.
			s.click(Locator.inside(Locator.attr("data-row-index", "3"), Locator.attr("data-prompt-row-content")));
			s.resolve(LocateRowCaret, PromptFlowXmlMessage.CompletedLocateRowCaret({ row: 3, offset: 15, selecting: false }));
			settle(s);
			s.expectMount(SeatEditor({ caret: "def f():\n    return ".length, value: "def f():\n    return x" }));
		}));

	it.effect("scene: typing asks for the new text, with no selection echo", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs());
			clickRow(s, "p0");
			const [change] = typeText(s, "Alphas");
			assert.strictEqual(change?._tag, "RequestedPromptChange");
			assert.strictEqual(change?._tag === "RequestedPromptChange" ? change.selectedNodeId : "x", undefined);
			assert.deepStrictEqual(paragraphTexts(s), ["Alphas", "Beta"]);
			assert.strictEqual(editorValue(s), "Alphas");
			s.expect(Locator.attr("data-prompt-node-id", "p0")).toExist();
		}));

	it.effect("scene: Enter splits the row at the caret and the caret follows", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs());
			clickRow(s, "p0", { offset: 2 });
			pressKey(s, "Enter", { start: 2 });
			assert.deepStrictEqual(paragraphTexts(s), ["Al", "pha", "Beta"]);
			assert.strictEqual(editorValue(s), "pha");
		}));

	it.effect("scene: Backspace at the start of a row joins it into the row above", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs());
			clickRow(s, "p1", { offset: 0 });
			pressKey(s, "Backspace", { start: 0 });
			assert.deepStrictEqual(paragraphTexts(s), ["AlphaBeta"]);
			assert.strictEqual(editorValue(s), "AlphaBeta");
		}));

	it.effect("scene: `/` opens the slash listbox over the caret, and Enter picks its command", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(paragraph("p0", ""), paragraph("p1", "Beta")));
			clickRow(s, "p0");
			typeText(s, "/");
			s.expect(editor).toHaveAttributes({
				role: "combobox",
				"aria-expanded": "true",
				"aria-controls": "prompt-slash-menu",
				"aria-autocomplete": "list",
				"aria-activedescendant": /./,
			});
			assert.strictEqual(Scene.children(s.view, SlashMenu).length, 1);
			typeText(s, "/bul");
			pressKey(s, "Enter");
			assert.strictEqual(prompt(s).nodes[0]?.type, "bulletList");
			assert.strictEqual(Scene.children(s.view, SlashMenu).length, 0);
			s.expect(editor).toHaveAttribute("role", false);
			assert.strictEqual(editorValue(s), "");
		}));

	it.effect("scene: an undo that takes the `/` back closes the slash menu, and Enter keeps the restored text", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(paragraph("p0", "Hello")));
			const { props } = s.current;
			clickRow(s, "p0");
			typeText(s, "");
			const cleared = s.current.props;
			typeText(s, "/");
			assert.strictEqual(Scene.children(s.view, SlashMenu).length, 1);
			for (const undone of [cleared, props]) {
				s.props(undone);
				acknowledgeMounts(s);
				assert.strictEqual(Scene.children(s.view, SlashMenu).length, 0);
			}
			pressKey(s, "Enter");
			assert.deepStrictEqual(paragraphTexts(s), ["Hello", ""]);
		}));

	it.effect("scene: a grip click opens the block menu, and its actions edit the document", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs());
			clickBlockGrip(s, "p0");
			assert.strictEqual(Scene.children(s.view, BlockMenu).length, 1);
			const events = blockMenuEmits(s, "p0", BlockMenuEvents.RequestedDuplicate());
			assert.strictEqual(events[0]?._tag, "RequestedPromptChange");
			assert.strictEqual(paragraphTexts(s).length, 3);
			blockMenuEmits(s, "p0", BlockMenuEvents.RequestedClose());
			assert.strictEqual(Scene.children(s.view, BlockMenu).length, 0);
		}));

	it.effect("scene: a selected block shows the rail and the row stamps on its rows only", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(paragraph("p0", "Alpha"), bullets("l0", ["One", "Two"])), { selectedNodeId: "l0" });
			assert.deepStrictEqual(selectedRows(s), ["l0-i0", "l0-i1"]);
			s.expect(Locator.inside(Locator.attr("data-prompt-node-id", "l0-i0"), Locator.attr("data-prompt-selection-rail"))).toExist();
			s.expect(Locator.inside(Locator.attr("data-prompt-node-id", "p0"), Locator.attr("data-prompt-selection-rail"))).toBeAbsent();
			// Clicking the surface clears the selection.
			s.click(Locator.attr("data-prompt-flow-rows"));
			assert.deepStrictEqual(settle(s), [PromptFlowXmlEvents.RequestedSelectNode({ nodeId: undefined })]);
			assert.deepStrictEqual(selectedRows(s), []);
		}));

	it.effect("scene: the lead, an inline insert and a staged bar are drawn where React drew them", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs(), {
				hasLead: true,
				inlineInserts: [{ key: "composer", row: 2, slot: "insert0" }],
				stagedRegions: [{ key: "r1", rowStart: 0, rowEnd: 0, delLines: ["Alpha"], addLines: ["Alpha!"], bar: "bar0" }],
				slots: (h) => ({
					lead: h.h1.children("Title"),
					insert0: h.p.attr("data-testid", "composer").children("Composer"),
					bar0: h.button.attr("type", "button").children("Accept"),
				}),
			});
			const lead = Locator.attr("data-prompt-flow-lead");
			s.expect(Locator.inside(Locator.attr("data-prompt-flow-scroll", "xml"), lead)).toHaveText("Title");
			s.expect(Locator.inside(Locator.attr("data-prompt-inline-insert", "composer"), Locator.testId("composer"))).toExist();
			s.expect(Locator.inside(Locator.attr("data-prompt-staged-bar", "r1"), HtmlLocator.role("button", { name: "Accept" }))).toExist();
			// The staged region replaces its row; the insert sits right above p1's row.
			s.expect(Locator.attr("data-prompt-node-id", "p0")).toBeAbsent();
			const rows = s.get(Locator.attr("data-prompt-flow-rows"));
			// The unfilled rail slot is an outlet node with no tag: it draws no element.
			const order = (rows.children ?? []).filter((child) => child.tag !== undefined).map(
				(child) =>
					child.attrs?.["data-prompt-inline-insert"] ??
					child.attrs?.["data-prompt-staged-region"] ??
					child.attrs?.["data-prompt-node-id"] ??
					child.attrs?.["data-prompt-row-role"] ??
					child.tag,
			);
			assert.deepStrictEqual(order, ["div", "r1", "gap", "composer", "p1", "div"]);
		}));

	it.effect("scene: the rail slot is the last child of the rows container, after the rows", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs(), {
				slots: (h) => ({ rail: h.div.attr("data-testid", "rail").children("2") }),
			});
			const rows = s.get(Locator.attr("data-prompt-flow-rows"));
			// The outlet is the container's last child, and the content is all it holds.
			const outlet = (rows.children ?? []).at(-1);
			assert.strictEqual(outlet?.tag, undefined);
			assert.deepStrictEqual((outlet?.children ?? []).map((child) => child.attrs?.["data-testid"]), ["rail"]);
			s.expect(Locator.inside(Locator.attr("data-prompt-flow-rows"), Locator.testId("rail"))).toHaveText("2");
		}));

	it.effect("scene: a press dragged across two blocks rings the run; Backspace on the document removes it", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs());
			pressSurface(s, 0, { x: 10, y: 10 });
			movePress(s, 2, { x: 12, y: 60 });
			assert.deepStrictEqual(emittedByLastStep(s), [PromptFlowXmlEvents.RequestedSelectNode({ nodeId: undefined })]);
			s.expect(Locator.attr("data-prompt-selection-ring", "0-2")).toExist();
			s.expect(Locator.attr("data-prompt-flow-rows")).toHaveStyle({ userSelect: "none" });
			assert.deepStrictEqual(selectedRows(s), ["p0", "p1"]);
			releasePress(s);
			s.expect(Locator.attr("data-prompt-flow-rows")).toHaveStyle({ userSelect: false });
			pressDocumentKey(s, "Backspace");
			assert.deepStrictEqual(prompt(s).nodes, []);
			// The empty document offers the palette instead of rows.
			s.expect(Locator.attr("data-prompt-flow-rows")).toBeAbsent();
			s.expect(Locator.text("Start with a block.")).toExist();
		}));

	it.effect("scene: Escape mid-drag drops the band it painted", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs());
			pressSurface(s, 0);
			movePress(s, 2);
			cancelPress(s);
			s.expect(Locator.attr("data-prompt-selection-ring")).toBeAbsent();
			releasePress(s);
		}));

	it.effect("scene: a highlight released inside one row opens the editor with that range selected", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs());
			pressSurface(s, 2);
			s.check((current) => assert.strictEqual(current.emitted.length, 0));
			releasePress(s, { row: 2, from: 1, to: 3 });
			assert.strictEqual(editorValue(s), "Beta");
			s.expectMount(SeatEditor({ caret: [1, 3], value: "Beta" }));
		}));

	it.effect("scene: a click on the scroller below the last row starts a paragraph there", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs());
			s.click(Locator.attr("data-prompt-flow-scroll", "xml"));
			s.expectExact(ResolveScrollerClick.make({ y: 0 }));
			s.resolve(ResolveScrollerClick, PromptFlowXmlMessage.CompletedResolveScrollerClick({ below: true }));
			settle(s);
			assert.strictEqual(editorValue(s), "");
			// Nothing reached the parent yet: the position is local until its first edit.
			assert.deepStrictEqual(paragraphTexts(s), ["Alpha", "Beta"]);
			typeText(s, "Gamma");
			assert.deepStrictEqual(paragraphTexts(s), ["Alpha", "Beta", "Gamma"]);
		}));

	it.effect("scene: a click on the scroller above the rows clears the selection", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs(), { selectedNodeId: "p0" });
			s.click(Locator.attr("data-prompt-flow-scroll", "xml"));
			s.resolve(ResolveScrollerClick, PromptFlowXmlMessage.CompletedResolveScrollerClick({ below: false }));
			settle(s);
			assert.strictEqual(selectedNodeId(s), undefined);
		}));

	it.effect("scene: hovering a row shows its one grip; the item grip opens the item menu", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(paragraph("p0", "Alpha"), bullets("l0", ["One", "Two"])));
			s.expect(HtmlLocator.role("button", { name: "Block handle and menu" })).toBeAbsent();
			hoverRow(s, "p0");
			s.expect(HtmlLocator.role("button", { name: "Block handle and menu" })).toHaveCount(1);
			clickItemGrip(s, "l0-i1");
			s.expect(HtmlLocator.role("button", { name: "Block handle and menu" })).toBeAbsent();
			clickItemMenuEntry(s, "Duplicate");
			assert.strictEqual(documentText(s), ["Alpha", "", "- One", "- Two", "- Two"].join("\n"));
			// The menu closed with its action.
			s.expect(HtmlLocator.role("button", { name: "Duplicate" })).toBeAbsent();
		}));

	it.effect("scene: a multi-line paste into prose becomes paragraphs", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs());
			clickRow(s, "p1");
			pasteText(s, "One\nTwo");
			assert.deepStrictEqual(paragraphTexts(s), ["Alpha", "BetaOne", "Two"]);
			assert.strictEqual(editorValue(s), "Two");
		}));

	it.effect("scene: a picked slash command converts the paragraph", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(paragraph("p0", ""), paragraph("p1", "Beta")));
			clickRow(s, "p0");
			typeText(s, "/");
			slashMenuEmits(s, "p0", SlashMenuEvents.Picked({ commandId: "section" }));
			assert.strictEqual(prompt(s).nodes[0]?.type, "section");
			// The caret lands on the new section's name, selected.
			assert.strictEqual(editorValue(s), "section");
			s.expectMount(SeatEditor({ caret: [0, 7], value: "section" }));
		}));

	it.effect("scene: typing on a selected block appends the key in a new editor", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs(), { selectedNodeId: "p1" });
			pressDocumentKey(s, "x");
			assert.deepStrictEqual(paragraphTexts(s), ["Alpha", "Betax"]);
			assert.strictEqual(editorValue(s), "Betax");
			assert.strictEqual(selectedNodeId(s), undefined);
		}));

	it.effect("scene: a drag lifts, aims, drops as one change and flashes the landed rows", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs());
			const drag = {
				kind: "block" as const,
				nodeId: "p0",
				rowRange: { start: 0, end: 0 },
				ghostLines: ["Alpha"],
				lineCount: 1,
				width: 400,
				lineHeight: 26,
				x: 10,
				y: 10,
				offsetX: 4,
				offsetY: 4,
			};
			dragFact(s, DragFact.Lifted({ drag }));
			s.expect(rowOf("p0")).toHaveStyle({ opacity: "var(--prompt-editor-drag-opacity, 0.3)" });
			dragFact(s, DragFact.Moved({ x: 10, y: 80, dropTarget: { rowIndex: 2, y: 80, depth: 0, x: 0, width: 400 } }));
			s.expect(Locator.attr("data-prompt-drop-indicator")).toExist();
			dragFact(s, DragFact.Dropped({ commit: { kind: "block", sourceId: "p0", targetId: "p1", side: "after" }, flashIds: ["p0"] }));
			assert.deepStrictEqual(paragraphTexts(s), ["Beta", "Alpha"]);
			assert.strictEqual(selectedNodeId(s), "p0");
			s.expect(Locator.attr("data-prompt-drop-indicator")).toBeAbsent();
			endFlash(s);
		}));

	it.effect("scene: an outline entry scrolls its section into view", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(section("s0", "context", [paragraph("p0", "Alpha")]), section("s1", "rules", [paragraph("p1", "Beta")])), {
				showOutline: true,
			});
			// Rows: 0 <context>, 1 Alpha, 2 </context>, 3 gap, 4 <rules>, 5 Beta, 6 </rules>.
			s.mounted(MeasureRows, {
				rows: [{ top: 0, height: 26, lineHeight: 26 }, null, null, null, { top: 130, height: 26, lineHeight: 26 }],
				clientHeight: 300,
				scrollHeight: 600,
			});
			acknowledgeMounts(s);
			s.expect(HtmlLocator.role("button", { name: /context/ })).toHaveAttribute("aria-current", "location");
			s.expect(HtmlLocator.role("navigation", { name: "Prompt sections" })).toExist();
			click(s, HtmlLocator.role("button", { name: /rules/ }));
			s.expectExact(ScrollBufferTo.make({ top: 104 }));
			s.resolve(ScrollBufferTo, Component.noop);
		}));

	it.effect("scene: host targeting leaves row clicks to the host", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(twoParagraphs(), { targeting: true });
			click(s, Locator.inside(rowOf("p0"), Locator.attr("data-prompt-row-content")));
			assert.strictEqual(editorValue(s), undefined);
			s.expect(editor).toBeAbsent();
		}));
});
