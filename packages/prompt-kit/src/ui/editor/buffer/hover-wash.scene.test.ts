import { HtmlLocator } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import type { PromptDocument } from "../../../index";
import { BlockMenuEvents } from "./BlockMenu";
import { promptEditorModelFor } from "./derive";
import "./index";
import {
	blockMenuEmits,
	clickBlockGrip,
	editorScene,
	hoverRow,
	settle,
	slideRowUnderPointer,
	type EditorScene,
} from "./testing";

/**
 * Unit-scoped hover wash (2026-08-05): hovering a unit washes only the rows
 * that unit owns, never the whole start..end interval of a container's range —
 * a section tag hover must not flood the body rows its children own, and a
 * bullet hover must not wash its sibling bullets.
 */
const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "hover-wash-doc",
	nodes: [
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
	],
};

const renderFlow = () => editorScene(promptEditorModelFor(prompt).prompt);

const WASH_CLASSES = ["pointer-events-none", "absolute", "inset-0", "transition-colors"];

/**
 * Rows currently carrying the hover/selection wash div: the one full-row
 * overlay with `transition-colors` (the landmark tint shares `absolute
 * inset-0` but not that class), read structurally.
 */
const washedRows = (s: EditorScene): Array<{ nodeId: string | null; role: string | null }> =>
	s
		.all(Locator.attr("data-row-index"))
		.filter((row) =>
			(row.children ?? []).some((child) => {
				const classes = (child.attrs?.["class"] ?? "").split(/\s+/);
				return WASH_CLASSES.every((name) => classes.includes(name));
			}),
		)
		.map((row) => ({
			nodeId: row.attrs?.["data-prompt-node-id"] ?? null,
			role: row.attrs?.["data-prompt-row-role"] ?? null,
		}));

describe("PromptFlowXml unit-scoped hover wash", () => {
	it.effect("scene: hovering a section's tag washes its open/close rows only — never the body", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			hoverRow(s, "sec-1", "open");
			expect(washedRows(s)).toEqual([
				{ nodeId: "sec-1", role: "open" },
				{ nodeId: "sec-1", role: "close" },
			]);
			// A paragraph washes exactly its own row.
			hoverRow(s, "para-1");
			expect(washedRows(s)).toEqual([{ nodeId: "para-1", role: "content" }]);
		}),
	);

	it.effect("scene: hovering a bullet washes that ITEM's rows only — its multi-row extent, no sibling", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			// The multi-row item: marker row PLUS its nested child row wash as one unit.
			hoverRow(s, "item-1", "item");
			expect(washedRows(s)).toEqual([
				{ nodeId: "item-1", role: "item" },
				{ nodeId: "para-nested", role: "content" },
			]);
			// The single-row sibling washes exactly its own marker row.
			hoverRow(s, "item-2", "item");
			expect(washedRows(s)).toEqual([{ nodeId: "item-2", role: "item" }]);
		}),
	);

	it.effect("scene: scrolling clears the hover so no stale wash rides under a stationary pointer", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			// An ITEM hover, so the scroll clear is exercised for the item scope too.
			hoverRow(s, "item-1", "item");
			expect(washedRows(s)).toHaveLength(2);
			s.fire(Locator.attr("data-prompt-flow-scroll", "xml"), "scroll", { top: 0, left: 0 });
			settle(s);
			expect(washedRows(s)).toEqual([]);
		}),
	);

	it.effect("scene: a row that slides under a still pointer does not take the hover or the handle", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			const blockGrip = HtmlLocator.role("button", { name: "Block handle and menu" });
			const itemGrip = HtmlLocator.role("button", { name: "Item handle and menu" });
			// The paragraph's menu turns it into a list: the row under the pointer is replaced.
			clickBlockGrip(s, "para-1");
			blockMenuEmits(s, "para-1", BlockMenuEvents.RequestedConvert({ type: "bulletList" }));
			s.expect(blockGrip).toBeAbsent().expect(itemGrip).toExist();
			// The browser hit-tests the still pointer again and reports the row that
			// moved under it. No row reported a leave: the handle stays on the new item.
			slideRowUnderPointer(s, "sec-1", "close");
			s.expect(blockGrip).toBeAbsent().expect(itemGrip).toExist();
			// A move onto that row (its leave, then the enter) takes the handle to the section.
			hoverRow(s, "sec-1", "close");
			s.expect(itemGrip).toBeAbsent().expect(blockGrip).toExist();
		}),
	);
});
