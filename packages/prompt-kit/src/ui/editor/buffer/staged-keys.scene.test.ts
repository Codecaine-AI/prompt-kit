import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptBlockNode } from "../../../document/nodes/types";
import { PromptFlowXmlMessage } from "./index";
import { bullets, clickRow, editorScene, editorValue, paragraph, pressKey, promptOf, settle, type EditorScene } from "./testing";

/** The editor with a staged proposal on the saved rows `rowStart` to `rowEnd`: the diff is drawn in their place. */
const staged = (rowStart: number, rowEnd: number, ...nodes: ReadonlyArray<PromptBlockNode>) =>
	editorScene(promptOf(...nodes), {
		stagedRegions: [{ key: "r1", rowStart, rowEnd, delLines: ["old"], addLines: ["new"] }],
	});
const nodesOf = (s: EditorScene) => s.current.props.prompt.nodes;

it.effect("Delete at the end of a paragraph leaves the staged paragraph below it alone", () =>
	Effect.gen(function* () {
		const nodes = [paragraph("p0", "Alpha"), paragraph("p1", "Beta")];
		const s = yield* staged(2, 2, ...nodes);
		clickRow(s, "p0", { offset: 5 });
		pressKey(s, "Delete", { start: 5 });
		expect(nodesOf(s)).toEqual(nodes);
		expect(editorValue(s)).toBe("Alpha");
	}));

it.effect("Delete at the end of a list item leaves the staged item below it alone, and still joins items with no proposal", () =>
	Effect.gen(function* () {
		const nodes = [bullets("l0", ["One", "Two", "Three"])];
		const s = yield* staged(2, 2, ...nodes);
		clickRow(s, "l0-i1", { offset: 3 });
		pressKey(s, "Delete", { start: 3 });
		expect(nodesOf(s)).toEqual(nodes);
		clickRow(s, "l0-i0", { offset: 3 });
		pressKey(s, "Delete", { start: 3 });
		expect(nodesOf(s)).toMatchObject([{ items: [{ content: ["OneTwo"] }, { content: ["Three"] }] }]);
	}));

it.effect("Backspace below a staged block keeps both texts and moves the caret to the row above the proposal", () =>
	Effect.gen(function* () {
		const nodes = [paragraph("p0", "Alpha"), paragraph("p1", "Beta"), paragraph("p2", "Gamma")];
		const s = yield* staged(2, 2, ...nodes);
		clickRow(s, "p2", { offset: 0 });
		pressKey(s, "Backspace", { start: 0 });
		expect(nodesOf(s)).toEqual(nodes);
		expect(editorValue(s)).toBe("Alpha");
	}));

it.effect("Backspace below a staged list item does not write into that item", () =>
	Effect.gen(function* () {
		const nodes = [bullets("l0", ["One", "Two"]), paragraph("p0", "Beta")];
		const s = yield* staged(1, 1, ...nodes);
		clickRow(s, "p0", { offset: 0 });
		pressKey(s, "Backspace", { start: 0 });
		expect(nodesOf(s)).toEqual(nodes);
		expect(editorValue(s)).toBe("One");
	}));

it.effect("Backspace still removes an empty paragraph below a staged block", () =>
	Effect.gen(function* () {
		const s = yield* staged(2, 2, paragraph("p0", "Alpha"), paragraph("p1", "Beta"), paragraph("p2", ""));
		clickRow(s, "p2", { offset: 0 });
		pressKey(s, "Backspace", { start: 0 });
		expect(nodesOf(s).map((node) => node.id)).toEqual(["p0", "p1"]);
		expect(editorValue(s)).toBe("Alpha");
	}));

it.effect("the arrows step over a staged block", () =>
	Effect.gen(function* () {
		const s = yield* staged(2, 2, paragraph("p0", "Alpha"), paragraph("p1", "Beta"), paragraph("p2", "Gamma"));
		clickRow(s, "p0", { offset: 5 });
		pressKey(s, "ArrowRight", { start: 5 });
		expect(editorValue(s)).toBe("Gamma");
		pressKey(s, "ArrowUp", { start: 0 });
		expect(editorValue(s)).toBe("Alpha");
	}));

it.effect("an undo that removes the open block does not put the caret on a staged block", () =>
	Effect.gen(function* () {
		const s = yield* staged(0, 0, paragraph("p0", "Alpha"), paragraph("p1", "Beta"), paragraph("p2", "Gamma"));
		clickRow(s, "p2");
		s.props({ ...s.current.props, prompt: promptOf(paragraph("p0", "Alpha"), paragraph("p1", "Beta")) });
		const key = s.subscriptions.find((candidate) => candidate.startsWith("recover-edit")) ?? "";
		s.subscription(key, PromptFlowXmlMessage.LostEditTarget());
		settle(s);
		expect(editorValue(s)).toBe("Beta");
	}));
