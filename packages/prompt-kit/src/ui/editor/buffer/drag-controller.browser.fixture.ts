// A self-contained host for the drag loop: rows built from the document's line
// model with the stamps the surface's rows carry, a grip per block and per
// list item, the TrackDrag Mount on the section, the ghost and the drop
// indicator. The host owns the document and applies each DropCommit itself,
// as the surface does. `[data-drag-facts]` lists the tag of every fact, and
// `[data-drag-flash]` the ids the last drop flashes.
import { Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import type { PromptDocument as PromptDocumentType } from "../../../document/nodes/types";
import { PromptDocument } from "../../domain/PromptDocument";
import { XmlLine } from "../../surface/xml-highlight";
import { moveNearChange } from "../shared";
import { moveBlocksStep } from "../steps/block-run-steps";
import { getListById, moveListItemsAcrossStep, nestListItemStep, removeListWithStep } from "../steps/list-item-steps";
import { derivePrompt } from "./derive";
import {
	DragFact,
	DragGhost,
	DragRequest,
	DragState,
	DropIndicator,
	DropTargetState,
	TrackDrag,
	type DropCommit,
} from "./drag-controller";

const prompt: PromptDocumentType = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "drag-doc",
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
							children: [{ type: "paragraph", id: "para-1", content: ["Second detail"] }],
						},
						{ type: "listItem", id: "item-3", content: ["Third"] },
					],
				},
				{ type: "paragraph", id: "para-2", content: ["Not a list"] },
			],
		},
		{ type: "paragraph", id: "para-a", content: ["Alpha paragraph"] },
		{ type: "paragraph", id: "para-b", content: ["Bravo paragraph"] },
	],
};

/** The surface's commit of each DropCommit kind (React's moveNear, moveBlocks and moveItems). */
const applyCommit = (doc: PromptDocumentType, commit: DropCommit): PromptDocumentType => {
	switch (commit.kind) {
		case "block":
			return moveNearChange(doc, derivePrompt(doc).tree, commit.sourceId, commit.targetId, commit.side)?.prompt ?? doc;
		case "blockRun":
			return moveBlocksStep(doc, commit.parentId, commit.fromIndex, commit.count, commit.toSlot).prompt;
		case "items": {
			const { target } = commit;
			const toSlot = target.type === "slot" ? target.slot : target.parentItemIndex + 1;
			const moved = moveListItemsAcrossStep(doc, commit.fromListId, commit.fromIndex, commit.count, target.listId, toSlot);
			let next = moved.prompt;
			if (target.type === "nest") {
				const runStart = moved.focusItemIndex ?? toSlot;
				for (let offset = 0; offset < commit.count; offset += 1) {
					const nested = nestListItemStep(next, target.listId, runStart);
					if (!nested.step) break;
					next = nested.prompt;
				}
			}
			if (commit.fromListId !== target.listId && getListById(next, commit.fromListId)?.items.length === 0) {
				next = removeListWithStep(next, commit.fromListId).prompt;
			}
			return next;
		}
	}
};

const Message = UiSchema.TaggedEnum({
	PressedHandle: { row: Schema.Number, x: Schema.Number, y: Schema.Number },
	TrackedDrag: { fact: DragFact },
});

const DragHost = Html.component({
	name: "DragHost",
	props: Schema.Struct({}),
	model: Schema.Struct({
		prompt: PromptDocument,
		seq: Schema.Number,
		request: Schema.NullOr(DragRequest),
		drag: Schema.NullOr(DragState),
		dropTarget: Schema.NullOr(DropTargetState),
		flashIds: Schema.Array(Schema.String),
		facts: Schema.Array(Schema.String),
	}),
	message: Message,
}).make({
	init: () => ({ prompt, seq: 0, request: null, drag: null, dropTarget: null, flashIds: [], facts: [] }),
	update: {
		PressedHandle: ($, { row, x, y }) => {
			const line = derivePrompt($.model.prompt).lines[row];
			if (line === undefined) return $;
			const seq = $.model.seq + 1;
			const spec =
				line.role === "item" && line.itemId !== undefined && line.itemIndex !== undefined
					? { kind: "item" as const, listId: line.nodeId, itemId: line.itemId, itemIndex: line.itemIndex }
					: { kind: "block" as const, nodeId: line.nodeId };
			return $.evolve({ seq, request: { id: seq, x, y, immediate: false, spec } });
		},
		TrackedDrag: ($, { fact }) => {
			const facts = [...$.model.facts, fact._tag];
			return DragFact.match(fact, {
				Lifted: ({ drag }) => $.evolve({ drag, facts }),
				Moved: ({ x, y, dropTarget }) =>
					$.evolve({ drag: $.model.drag === null ? null : { ...$.model.drag, x, y }, dropTarget, facts }),
				Dropped: ({ commit, flashIds }) =>
					$.evolve({
						prompt: commit === null ? $.model.prompt : applyCommit($.model.prompt, commit),
						drag: null,
						dropTarget: null,
						flashIds,
						facts,
					}),
				Cancelled: () => $.evolve({ drag: null, dropTarget: null, facts }),
			});
		},
	},
	view: (h, model) => {
		const derived = derivePrompt(model.prompt);
		const range = model.drag?.rowRange;
		return h.section
			.class("relative")
			.onMount(TrackDrag({ request: model.request, prompt: model.prompt }).pipe(Mount.map((fact) => Message.TrackedDrag({ fact }))))
			.children(
				h.output.attr("data-drag-facts", model.facts.join(" ")).attr("data-drag-flash", model.flashIds.join(" ")),
				h.div
					.attr("data-prompt-flow-scroll", "xml")
					.style({ height: "600px", overflowY: "auto", width: "640px" })
					.children(
						h.div.attr("data-prompt-flow-rows", "").class("relative font-mono").children(
							derived.lines.map((line, row) => {
								const isItem = line.role === "item" && line.itemId !== undefined;
								const isBlockStart = !isItem && line.role !== "gap" && derived.nodeRanges.get(line.nodeId)?.start === row;
								const dimmed = range !== undefined && row >= range.start && row <= range.end;
								return h.div
									.key(String(row))
									.attr("data-row-index", String(row))
									.attr("data-prompt-node-id", isItem ? line.itemId : line.nodeId)
									.attr("data-prompt-row-role", line.role)
									.class("flex items-center")
									.style({ height: "26px", lineHeight: "26px", opacity: dimmed ? "0.3" : undefined })
									.children(
										h.span.style({ width: "40px", flexShrink: "0" }).children(
											(isItem || isBlockStart) &&
												h.button
													.attr("type", "button")
													.attr("data-prompt-affordance", isItem ? "item-handle" : "block-handle")
													.attr("aria-label", `Drag ${isItem ? line.itemId : line.nodeId}`)
													.style({ width: "24px", height: "20px", touchAction: "none" })
													.on("pointerdown", ({ button, x, y }) => (button === 0 ? Message.PressedHandle({ row, x, y }) : undefined), {
														preventDefault: true,
													})
													.children("::"),
										),
										h.span.attr("data-prompt-row-text", "").class("whitespace-pre").children(XmlLine(h, line.text)),
									);
							}),
						),
					),
				DragGhost(h, model.drag),
				DropIndicator(h, { drag: model.drag, dropTarget: model.dropTarget, gutterWidth: "40px" }),
			);
	},
});

export default (root: HTMLElement) => {
	Layer.launch(BrowserHost.mount(DragHost, {}, root)).pipe(Effect.runFork);
};
