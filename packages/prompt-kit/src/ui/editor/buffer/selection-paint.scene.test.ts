// Selection paint doctrine: "flood never, rail for extent", extended
// caret-first. The selection FILL (selection wash + gutter tint) is
// unit-scoped like the hover wash: only rows the selected node itself owns.
// The node's full start..end interval keeps a thin left accent rail
// (`data-prompt-selection-rail`, one bar per row) and the machine stamp
// `data-prompt-row-selected`. A selected LIST paints rail only, and clicking
// text places a caret with no selection chrome at all.
import { Locator } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptBlockNode } from "../../../document/nodes/types";
import { PromptFlowXmlEvents } from "./index";
import { click, editorScene, promptOf, railRows, stampedRows, washedRows, type EditorScene } from "./testing";

/**
 * Rows: 0 <context>, 1 para-1, 2 gap, 3 item-1, 4 para-nested, 5 item-2,
 * 6 </context>.
 */
const nodes: ReadonlyArray<PromptBlockNode> = [
	{
		type: "section",
		tag: "context",
		id: "sec-1",
		children: [
			{ type: "paragraph", id: "para-1", content: ["Hello world"] },
			{
				type: "bulletList",
				id: "list-1",
				items: [
					{
						type: "listItem",
						id: "item-1",
						content: ["First"],
						children: [{ type: "paragraph", id: "para-nested", content: ["First detail"] }],
					},
					{ type: "listItem", id: "item-2", content: ["Second"] },
				],
			},
		],
	},
];

const flow = (selectedNodeId?: string) => editorScene(promptOf(...nodes), selectedNodeId === undefined ? {} : { selectedNodeId });

/** The wash rows as React's test listed them: node id and role. */
const filled = (s: EditorScene) => washedRows(s).map(({ nodeId, role }) => ({ nodeId, role }));

/** The row at `index`, as id and role. */
const rowAt = (s: EditorScene, index: number) => {
	const row = s.get(Locator.attr("data-row-index", String(index)));
	return { nodeId: row.attrs?.["data-prompt-node-id"], role: row.attrs?.["data-prompt-row-role"] };
};

const contiguous = (rows: ReadonlyArray<number>) => {
	const first = rows[0] ?? 0;
	const last = rows[rows.length - 1] ?? -1;
	return Array.from({ length: last - first + 1 }, (_, index) => first + index);
};

/** Clicks the text column of the row that renders `id` (React clicked `[data-prompt-row-text]` itself). */
const clickTextColumn = (s: EditorScene, id: string) =>
	click(s, Locator.inside(Locator.attr("data-prompt-node-id", id), Locator.attr("data-prompt-row-text")));

describe("PromptFlowXml selection paint — flood never, rail for extent", () => {
	it.effect("scene: selecting a section fills its open/close tag rows only — never the body", () =>
		Effect.gen(function* () {
			const s = yield* flow("sec-1");
			assert.deepStrictEqual(filled(s), [
				{ nodeId: "sec-1", role: "open" },
				{ nodeId: "sec-1", role: "close" },
			]);
		}));

	it.effect("scene: the accent rail spans the section's FULL interval, open tag through close tag", () =>
		Effect.gen(function* () {
			const s = yield* flow("sec-1");
			const rail = railRows(s);
			assert.isAbove(rail.length, 2);
			// Contiguous: every row of the interval carries the rail, body rows and separators included.
			assert.deepStrictEqual(rail, contiguous(rail));
			// The interval's endpoints are the section's own tag rows…
			assert.deepStrictEqual(rowAt(s, rail[0]!), { nodeId: "sec-1", role: "open" });
			assert.deepStrictEqual(rowAt(s, rail[rail.length - 1]!), { nodeId: "sec-1", role: "close" });
			// …and the body rows in between carry the rail WITHOUT the fill.
			const body = washedRows(s).find((row) => row.nodeId === "para-1");
			assert.isUndefined(body);
			const bodyRow = Number(s.get(Locator.attr("data-prompt-node-id", "para-1")).attrs?.["data-row-index"]);
			assert.include(rail, bodyRow);
			// The machine-readable stamp names the same extent as the rail.
			assert.deepStrictEqual(stampedRows(s), rail);
		}));

	it.effect("scene: selecting a paragraph fills and rails exactly its own row", () =>
		Effect.gen(function* () {
			const s = yield* flow("para-1");
			assert.deepStrictEqual(filled(s), [{ nodeId: "para-1", role: "content" }]);
			const rail = railRows(s);
			assert.strictEqual(rail.length, 1);
			assert.strictEqual(rowAt(s, rail[0]!).nodeId, "para-1");
		}));

	it.effect("scene: selecting a list paints rail only — zero filled rows (containers never stripe)", () =>
		Effect.gen(function* () {
			const s = yield* flow("list-1");
			// Item rows carry the LIST's node id, so unit fill would stripe every bullet.
			assert.deepStrictEqual(filled(s), []);
			// The full-extent rail alone marks the selection, nested child row included.
			const rail = railRows(s);
			assert.isAbove(rail.length, 2);
			assert.deepStrictEqual(rail, contiguous(rail));
			for (const id of ["item-1", "item-2", "para-nested"]) {
				const row = Number(s.get(Locator.attr("data-prompt-node-id", id)).attrs?.["data-row-index"]);
				assert.include(rail, row);
			}
			assert.deepStrictEqual(stampedRows(s), rail);
		}));
});

describe("PromptFlowXml caret-first clicks — caret and edit wash only, no selection", () => {
	it.effect("scene: clicking a bullet's text paints no selection fill and no rail", () =>
		Effect.gen(function* () {
			const s = yield* flow();
			const events = clickTextColumn(s, "item-1");
			// The caret landed: the bullet's inline editor is open.
			s.expect(Locator.inside(Locator.attr("data-prompt-row-text"), Locator.tag("textarea"))).toExist();
			// No selection was made: no selection request, no rail, no stamps.
			assert.isFalse(events.some((event) => event._tag === "RequestedSelectNode"));
			assert.deepStrictEqual(railRows(s), []);
			assert.deepStrictEqual(stampedRows(s), []);
			// The unit-scoped EDIT wash is the one treatment: the edited item's extent.
			assert.deepStrictEqual(filled(s), [
				{ nodeId: "item-1", role: "item" },
				{ nodeId: "para-nested", role: "content" },
			]);
		}));

	it.effect("scene: clicking a paragraph's text opens its editor without selecting it", () =>
		Effect.gen(function* () {
			const s = yield* flow();
			const events = clickTextColumn(s, "para-1");
			s.expect(Locator.inside(Locator.attr("data-prompt-row-text"), Locator.tag("textarea"))).toExist();
			assert.isFalse(events.some((event) => event._tag === "RequestedSelectNode"));
			assert.deepStrictEqual(railRows(s), []);
		}));

	it.effect("scene: placing the caret while a block is selected clears the selection instead of retargeting it", () =>
		Effect.gen(function* () {
			const s = yield* flow("para-1");
			const events = clickTextColumn(s, "item-1");
			// Caret-first: the stale selection is CLEARED, never moved to the clicked node.
			assert.deepStrictEqual(
				events.filter((event) => event._tag === "RequestedSelectNode"),
				[PromptFlowXmlEvents.RequestedSelectNode({ nodeId: undefined })],
			);
		}));
});
