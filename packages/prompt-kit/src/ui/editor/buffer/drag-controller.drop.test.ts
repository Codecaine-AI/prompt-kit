// What a block drop commits, with the drag loop mounted on happy-dom rows. A
// row's box is read from its index: 20px each.
import { Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { assert, beforeAll, describe, it, vi } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import type { PromptBlockNode } from "../../../document/nodes/types";
import { PromptDocument } from "../../domain/PromptDocument";
import { derivePrompt } from "./derive";
import { DragFact, DragRequest, TrackDrag, type DropCommit } from "./drag-controller";
import { paragraph, promptOf } from "./testing";

const ROW_HEIGHT = 20;
const facts: Array<DragFact> = [];

const Message = UiSchema.TaggedEnum({
	ClickedStart: {},
	TrackedDrag: { fact: DragFact },
});

/** Rows of `prompt` and a button that starts `spec` as an immediate drag. */
const DropHost = Html.component({
	name: "DropHost",
	props: Schema.Struct({ prompt: PromptDocument, spec: DragRequest.fields.spec }),
	model: Schema.Struct({ request: Schema.NullOr(DragRequest) }),
	message: Message,
}).make({
	init: () => ({ request: null }),
	update: {
		ClickedStart: ($) => $.evolve({ request: { id: 1, x: 0, y: 0, immediate: true, spec: $.props.spec } }),
		TrackedDrag: ($, { fact }) => {
			facts.push(fact);
			return $.model;
		},
	},
	view: (h, model) =>
		h.section
			.onMount(TrackDrag({ request: model.request, prompt: h.props.prompt }).pipe(Mount.map((fact) => Message.TrackedDrag({ fact }))))
			.children(
				h.button.on("click", Message.ClickedStart()),
				h.div
					.attr("data-prompt-flow-rows", "")
					.children(derivePrompt(h.props.prompt).lines.map((_, row) => h.div.key(String(row)).attr("data-row-index", String(row)))),
			),
});

/** Lifts `spec` and releases it at `y`: the commit the loop reports. */
const dropAt = (nodes: ReadonlyArray<PromptBlockNode>, spec: DragRequest["spec"], y: number) =>
	Effect.gen(function* () {
		facts.length = 0;
		const root = document.createElement("div");
		document.body.append(root);
		yield* Layer.launch(BrowserHost.mount(DropHost, { prompt: promptOf(...nodes), spec }, root)).pipe(Effect.forkScoped);
		const started = () => vi.waitFor(() => assert.isTrue(facts.some((fact) => fact._tag === "Lifted")));
		yield* Effect.promise(() => vi.waitFor(() => assert.isNotNull(root.querySelector("button"))));
		root.querySelector("button")!.click();
		yield* Effect.promise(started);
		window.dispatchEvent(new PointerEvent("pointermove", { clientX: 0, clientY: y, buttons: 1 }));
		window.dispatchEvent(new PointerEvent("pointerup", { clientX: 0, clientY: y }));
		const dropped = yield* Effect.promise(() =>
			vi.waitFor(() => {
				const fact = facts.find((candidate) => candidate._tag === "Dropped");
				if (fact?._tag !== "Dropped") throw new Error("No drop yet");
				return fact;
			}),
		);
		root.remove();
		return dropped.commit;
	});

/** Rows: p 0, gap 1, q 2, gap 3, the outer item 4, the nested item 5. */
const nestedListLast: ReadonlyArray<PromptBlockNode> = [
	paragraph("p", "First"),
	paragraph("q", "Second"),
	{
		type: "bulletList",
		id: "outer",
		items: [
			{
				type: "listItem",
				id: "one",
				content: ["one"],
				children: [{ type: "bulletList", id: "inner", items: [{ type: "listItem", id: "deep", content: ["deep"] }] }],
			},
		],
	},
];

beforeAll(() => {
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
		return new DOMRect(0, Number(this.dataset["rowIndex"] ?? 0) * ROW_HEIGHT, 500, ROW_HEIGHT);
	});
	return () => vi.restoreAllMocks();
});

describe("a block drop", () => {
	it.live("after a last sibling that holds a nested list lands after the outer list", () =>
		Effect.gen(function* () {
			const commit = yield* dropAt(nestedListLast, { kind: "block", nodeId: "p" }, 6 * ROW_HEIGHT);
			assert.deepStrictEqual(commit, { kind: "block", sourceId: "p", targetId: "outer", side: "after" } satisfies DropCommit);
		}));

	it.live("of a run grabbed by a nested row aims between the run's own siblings", () =>
		Effect.gen(function* () {
			// Rows: x 0, gap 1, the field 2, its child 3, gap 4, w 5.
			const nodes: ReadonlyArray<PromptBlockNode> = [
				paragraph("x", "Xray"),
				{ type: "field", id: "f", label: "Tone", value: ["plain"], children: [paragraph("child", "note")] },
				paragraph("w", "Whiskey"),
			];
			const commit = yield* dropAt(
				nodes,
				{ kind: "blockRun", parentId: null, fromIndex: 0, count: 2, blockIds: ["x", "f"], grabbedId: "child" },
				6 * ROW_HEIGHT,
			);
			assert.deepStrictEqual(commit, { kind: "blockRun", parentId: null, fromIndex: 0, count: 2, toSlot: 3 } satisfies DropCommit);
		}));
});
