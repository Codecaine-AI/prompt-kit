import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import type { PromptDocument } from "../../../index";
import { BlockMenu, BlockMenuEvents } from "./BlockMenu";
import { derivePrompt } from "./derive";
import { SeatEditor } from "./GrowTextArea";
import { XmlRow, type XmlRowHandlers } from "./XmlRow";

// Rows: 0 "Intro", 1 gap, 2 "<role>", 3 "    Hello", 4 "</role>", 5 gap, 6 "- One".
const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "doc",
	nodes: [
		{ type: "paragraph", id: "p0", content: ["Intro"] },
		{ type: "section", id: "s1", tag: "role", children: [{ type: "paragraph", id: "p1", content: ["Hello"] }] },
		{ type: "bulletList", id: "l1", items: [{ type: "listItem", id: "i1", content: ["One"] }] },
	],
};
const derived = derivePrompt(prompt);

const RowHostMessage = UiSchema.TaggedEnum({ Handled: { what: Schema.String } });
const RowHostEvents = UiSchema.TaggedEnum({ Reported: { what: Schema.String } });
const handled = (what: string) => RowHostMessage.Handled({ what });
const reported = (what: string) => RowHostEvents.Reported({ what });

const on: XmlRowHandlers<typeof RowHostMessage.Type> = {
	enteredRow: (row) => handled(`entered ${row}`),
	leftRow: handled("left"),
	clickedGap: (row) => handled(`gap ${row}`),
	clickedItemRow: (row, shift) => handled(`item row ${row} ${shift}`),
	clickedBody: (row, shift) => handled(`body ${row} ${shift}`),
	clickedText: (row, { shift }) => handled(`text ${row} ${shift}`),
	clickedEdge: (row, edge, shift) => handled(`edge ${row} ${edge} ${shift}`),
	editor: {
		updatedText: ({ value }) => handled(`typed ${value}`),
		pressedKey: () => undefined,
		blurred: handled("blurred"),
		pasted: () => undefined,
	},
	pressedBlockHandle: (row) => handled(`press block ${row}`),
	toggledBlockMenu: (row) => handled(`block menu ${row}`),
	blockMenu: {
		closed: (row) => handled(`close ${row}`),
		duplicated: (row) => handled(`duplicate ${row}`),
		removed: (row) => handled(`remove ${row}`),
		retagged: (row, tag) => handled(`retag ${row} ${tag}`),
		insertedChild: (row, type) => handled(`child ${row} ${type}`),
		converted: (row, type) => handled(`convert ${row} ${type}`),
	},
	pressedItemHandle: (row) => handled(`press item ${row}`),
	toggledItemMenu: (row) => handled(`item menu ${row}`),
	itemMenu: {
		closed: (row) => handled(`item close ${row}`),
		duplicated: (row) => handled(`item duplicate ${row}`),
		indented: (row) => handled(`item indent ${row}`),
		outdented: (row) => handled(`item outdent ${row}`),
		removed: (row) => handled(`item remove ${row}`),
	},
};

/** One row of the sample document, with the edit, selection and handle state the surface would give it. */
const RowHost = Html.component({
	name: "RowHost",
	props: Schema.Struct({
		row: Schema.Number,
		editing: Schema.Boolean,
		selected: Schema.Boolean,
		menuOpen: Schema.Boolean,
		itemMenuOpen: Schema.Boolean,
		handle: Schema.NullOr(Schema.Literals(["block", "item"])),
	}),
	model: Schema.Null,
	message: RowHostMessage,
	events: RowHostEvents,
}).make({
	init: () => null,
	update: { Handled: ($, { what }) => $.emit(RowHostEvents.Reported({ what })) },
	view: (h) => {
		const { row, editing, selected, menuOpen, itemMenuOpen, handle } = h.props;
		const line = derived.lines[row];
		if (line === undefined) return h.p("no row");
		return XmlRow(
			h,
			{
				line,
				row,
				gutterWidth: "36px",
				entry: derived.entriesById.get(line.nodeId),
				selected,
				selectionFill: selected,
				inStructuralSelection: false,
				inHighlight: false,
				isSelectionStart: selected,
				isSelectionEnd: selected,
				isLandmark: line.role === "open" && line.depth === 0,
				dragging: false,
				flashing: false,
				editing,
				editCaret: editing ? "end" : undefined,
				editKey: "edit:1",
				editorAria: undefined,
				menuOpen,
				handle: handle === null ? undefined : { kind: handle, indentCh: 0 },
				canInsertChild: true,
				itemMenuOpen,
				canItemIndent: false,
				canItemOutdent: false,
			},
			on,
		);
	},
});

const props = (row: number) => ({ row, editing: false, selected: false, menuOpen: false, itemMenuOpen: false, handle: null });
const rowContent = Locator.attr("data-prompt-row-content");
const body = Locator.attr("data-prompt-row-text");

describe("XmlRow scene", () => {
	it.effect("a paragraph row stamps its node, reports hover, a text click and a padding click", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RowHost, { ...props(0), selected: true });
			s.expect(Locator.attr("data-row-index", "0")).toHaveAttributes({
				"data-prompt-node-id": "p0",
				"data-prompt-row-role": "content",
				"data-prompt-row-selected": "",
			})
				.expect(Locator.attr("data-prompt-selection-rail")).toExist()
				.expect(rowContent).toHaveText("Intro")
				.fire(Locator.attr("data-row-index", "0"), "pointerenter")
				.emitted(reported("entered 0"))
				.fire(Locator.attr("data-row-index", "0"), "pointerleave")
				.emitted(reported("left"))
				.click(rowContent)
				.emitted(reported("text 0 false"))
				.click(body)
				.emitted(reported("body 0 false"));
		}),
	);

	it.effect("a gap row carries no node id, and its gutter and its slot both insert", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RowHost, props(1));
			s.expect(Locator.attr("data-row-index", "1")).toHaveAttribute("data-prompt-node-id", false)
				.click(HtmlLocator.role("button", { name: "Insert text here" }))
				.emitted(reported("gap 1"))
				.click(body)
				.emitted(reported("gap 1"));
		}),
	);

	it.effect("a section tag row: the brackets are the name's edges, the name is text", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RowHost, props(2));
			s.expect(rowContent).toHaveText("role")
				.click(Locator.text("<"))
				.emitted(reported("edge 2 start false"))
				.click(Locator.text(">"))
				.emitted(reported("edge 2 end false"))
				.click(rowContent)
				.emitted(reported("text 2 false"));
		}),
	);

	it.effect("an item row stamps the item's id, its marker is the item's start, and its gutter reports the item row", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RowHost, props(6));
			s.expect(Locator.attr("data-row-index", "6")).toHaveAttributes({
				"data-prompt-node-id": "i1",
				"data-prompt-parent-node-id": "l1",
			})
				.expect(rowContent).toHaveText("One")
				.click(Locator.text("-"))
				.emitted(reported("edge 6 start false"))
				// The gutter is the row's own: a shift-click there reports the item row.
				.fire(Locator.inside(Locator.attr("data-row-index", "6"), Locator.className("sticky")), "click", { shift: true })
				.emitted(reported("item row 6 true"));
		}),
	);

	it.effect("an editing row seats the editor and reports typing; its padding click falls through", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RowHost, { ...props(0), editing: true });
			s.expectMount(SeatEditor({ caret: "end", value: "Intro" }))
				.type(Locator.tag("textarea"), "Intro!")
				.emitted(reported("typed Intro!"))
				.click(Locator.tag("textarea"))
				.expectIgnored();
		}),
	);

	it.effect("the block handle arms a drag, toggles the menu, and maps the menu's requests to the row", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RowHost, { ...props(2), handle: "block" });
			s.click(HtmlLocator.role("button", { name: "Block handle and menu" }))
				// A click is a press, then the click: the press arms a drag.
				.emitted(reported("press block 2"), reported("block menu 2"))
				.props({ ...props(2), handle: "block", menuOpen: true })
				.childEmit(BlockMenu, "s1", BlockMenuEvents.RequestedRetag({ tag: "persona" }))
				.emitted(reported("retag 2 persona"));
		}),
	);

	it.effect("the item handle arms a drag, toggles the item menu, whose rows report for the row", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(RowHost, { ...props(6), handle: "item", itemMenuOpen: true });
			s.click(HtmlLocator.role("button", { name: "Item handle and menu" }))
				.emitted(reported("press item 6"), reported("item menu 6"))
				.expect(HtmlLocator.role("button", { name: "Indent" })).toBeDisabled()
				.click(HtmlLocator.role("button", { name: "Duplicate" }))
				.emitted(reported("item duplicate 6"));
		}),
	);
});
