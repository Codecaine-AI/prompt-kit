import { HtmlLocator } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import type { BulletListNode, PromptDocument } from "../../../index";
import { canonicalizePrompt } from "../../../index";
import type { PromptStep } from "../domain";
import { applyStep, invertStep } from "../transactions";
import { promptEditorModelFor } from "./derive";
import { DragFact } from "./drag-controller";
import "./index";
import type { PromptFlowXmlEvents } from "./index";
import { clickItemMenuEntry, dragFact, editorScene, hoverRow, pressDocumentKey, rowOf, settle, type EditorScene } from "./testing";

/**
 * A top-level list (so Outdent is impossible from it) whose middle item nests a
 * child list (so Outdent IS possible from the nested item), plus a trailing
 * plain item. Covers every disabled/enabled combination the menu shows.
 */
const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "item-menu-doc",
	nodes: [
		{
			type: "bulletList",
			id: "list-1",
			items: [
				{ type: "listItem", id: "item-a", content: ["Alpha"] },
				{
					type: "listItem",
					id: "item-b",
					content: ["Bravo"],
					children: [{ type: "bulletList", id: "list-nested", items: [{ type: "listItem", id: "item-n", content: ["Nested"] }] }],
				},
				{ type: "listItem", id: "item-c", content: ["Charlie"] },
			],
		},
	],
};

const renderFlow = () => editorScene(promptEditorModelFor(prompt).prompt);

/** The grip inside the item row of `itemId` (the open menu's buttons share its handle). */
const gripOf = (itemId: string): Locator.Locator =>
	Locator.inside(rowOf(itemId, "item"), HtmlLocator.role("button", { name: "Item handle and menu" }));

/** Reveals the item's handle (hover resolves it), then clicks the grip. */
const openMenuOn = (s: EditorScene, itemId: string): ReadonlyArray<PromptFlowXmlEvents> => {
	hoverRow(s, itemId, "item");
	s.click(gripOf(itemId));
	return settle(s);
};

const menuButton = (label: string) => HtmlLocator.role("button", { name: label });

/** The first change the steps emitted: its document and steps. */
const committed = (events: ReadonlyArray<PromptFlowXmlEvents>): { prompt: PromptDocument; steps: ReadonlyArray<PromptStep> | undefined } => {
	const change = events.find((event) => event._tag === "RequestedPromptChange");
	if (change?._tag !== "RequestedPromptChange") throw new Error("no change was committed");
	return { prompt: change.prompt, steps: change.steps };
};

/** The one step of a change. */
const onlyStep = (steps: ReadonlyArray<PromptStep> | undefined): PromptStep => {
	const [step] = steps ?? [];
	if (step === undefined) throw new Error("no step");
	return step;
};

const firstList = (next: PromptDocument): BulletListNode => next.nodes[0] as BulletListNode;

describe("PromptFlowXml item menu (item grip click)", () => {
	it.effect("scene: a motionless click on the item grip opens the menu with all four entries", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			// The press ARMS a drag (pointerdown) but never travels: the release
			// cancels it, and the click stays a click — the menu opener.
			openMenuOn(s, "item-b");
			dragFact(s, DragFact.Cancelled());
			for (const label of ["Duplicate", "Indent", "Outdent", "Delete"]) {
				s.expect(menuButton(label)).toExist();
			}
			// The handle's affordance names the second gesture.
			s.expect(gripOf("item-b")).toHaveAttribute("title", "Drag, or click for item menu");
		}),
	);

	it.effect("scene: Delete removes the item (subtree included) as ONE invertible step", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			openMenuOn(s, "item-b");
			const { prompt: next, steps } = committed(clickItemMenuEntry(s, "Delete"));
			expect(firstList(next).items.map((item) => item.id)).toEqual(["item-a", "item-c"]);
			expect(steps).toHaveLength(1);
			const step = onlyStep(steps);
			expect(step.op).toBe("update");
			expect(canonicalizePrompt(applyStep(next, invertStep(step)))).toBe(canonicalizePrompt(prompt));
			// The menu closed with the action.
			s.expect(menuButton("Delete")).toBeAbsent();
		}),
	);

	it.effect("scene: Duplicate inserts a copy right after the item, with a fresh id", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			openMenuOn(s, "item-a");
			const items = firstList(committed(clickItemMenuEntry(s, "Duplicate")).prompt).items;
			expect(items.map((item) => item.content)).toEqual([["Alpha"], ["Alpha"], ["Bravo"], ["Charlie"]]);
			expect(items[1]?.id).toBeDefined();
			expect(items[1]?.id).not.toBe("item-a");
		}),
	);

	it.effect("scene: Indent is disabled on a list's first item; Outdent is disabled in a top-level list", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			openMenuOn(s, "item-a");
			s.expect(menuButton("Indent")).toBeDisabled(true);
			s.expect(menuButton("Outdent")).toBeDisabled(true);
			// Disabled entries commit nothing when clicked.
			s.expect(menuButton("Duplicate")).toBeDisabled(false);
		}),
	);

	it.effect("scene: Indent is enabled with a previous sibling; Outdent is enabled from a nested list", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			openMenuOn(s, "item-c");
			s.expect(menuButton("Indent")).toBeDisabled(false);
			s.expect(menuButton("Outdent")).toBeDisabled(true);

			// Escape closes this menu before opening the next.
			pressDocumentKey(s, "Escape");
			s.expect(menuButton("Indent")).toBeAbsent();

			openMenuOn(s, "item-n");
			s.expect(menuButton("Outdent")).toBeDisabled(false);
			s.expect(menuButton("Indent")).toBeDisabled(true);
		}),
	);

	it.effect("scene: Indent nests the item under its previous sibling through the keymap's step", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			openMenuOn(s, "item-c");
			const items = firstList(committed(clickItemMenuEntry(s, "Indent")).prompt).items;
			expect(items.map((item) => item.id)).toEqual(["item-a", "item-b"]);
			// item-c joined item-b's existing trailing child list.
			const nested = items[1]?.children?.[0] as BulletListNode;
			expect(nested.items.map((item) => item.id)).toEqual(["item-n", "item-c"]);
		}),
	);

	it.effect("scene: Outdent hoists a nested item back into the outer list", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			openMenuOn(s, "item-n");
			const items = firstList(committed(clickItemMenuEntry(s, "Outdent")).prompt).items;
			// item-n lands right after its former parent; the emptied nested list
			// is dropped with it.
			expect(items.map((item) => item.id)).toEqual(["item-a", "item-b", "item-n", "item-c"]);
			expect(items[1]?.children).toBeUndefined();
		}),
	);
});
