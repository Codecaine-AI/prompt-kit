// Structural-selection interaction on the buffer surface — the Notion
// plain-drag model. A plain drag WITHIN one unit's text is the browser's own
// selection (its single-row release maps into the inline editor with the range
// pre-selected); a plain drag CROSSING unit boundaries becomes a live OBJECT
// selection (the structural ring), kept on release. Cmd+click is a plain
// click. The press is `TrackPress`'s facts here (rows by index); the DOM half
// of each gesture (modifier guards, native selection, real pointer travel) is
// in structural-selection-interaction.browser.test.ts.
import { Locator } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptBlockNode, PromptDocument, SectionNode } from "../../../document/nodes/types";
import { canonicalizePrompt } from "../../../index";
import { applySteps, revertSteps } from "../transactions";
import { DragFact, TrackDrag } from "./drag-controller";
import { SeatEditor } from "./GrowTextArea";
import { PromptFlowXmlEvents, TrackPress } from "./index";
import {
	cancelPress,
	clickRow,
	clickWith,
	dragFact,
	editor,
	editorScene,
	editorValue,
	endFlash,
	hoverRow,
	movePress,
	pressBlockGrip,
	pressDocumentKey,
	pressSurface,
	prompt,
	promptOf,
	releasePress,
	rowOf,
	selectedRows,
	type EditorScene,
} from "./testing";

/** Four top-level paragraphs. Rows: para-x 0, gap 1, para-y 2, gap 3, para-z 4, gap 5, para-w 6. */
const flatNodes: ReadonlyArray<PromptBlockNode> = [
	{ type: "paragraph", id: "para-x", content: ["Xray"] },
	{ type: "paragraph", id: "para-y", content: ["Yankee"] },
	{ type: "paragraph", id: "para-z", content: ["Zulu"] },
	{ type: "paragraph", id: "para-w", content: ["Whiskey"] },
];
const ROW = { "para-x": 0, "para-y": 2, "para-z": 4, "para-w": 6 } as const;

/** A section-nested list plus a sibling. Rows: <steps> 0, item-a..item-e 1-5, gap 6, para-tail 7, </steps> 8. */
const listNodes: ReadonlyArray<PromptBlockNode> = [
	{
		type: "section",
		tag: "steps",
		id: "sec-1",
		children: [
			{
				type: "orderedList",
				id: "list-1",
				items: [
					{ type: "listItem", id: "item-a", content: ["Alpha"] },
					{ type: "listItem", id: "item-b", content: ["Bravo"] },
					{ type: "listItem", id: "item-c", content: ["Charlie"] },
					{ type: "listItem", id: "item-d", content: ["Delta"] },
					{ type: "listItem", id: "item-e", content: ["Echo"] },
				],
			},
			{ type: "paragraph", id: "para-tail", content: ["Not a list"] },
		],
	},
];
const ITEM_ROW = { "item-a": 1, "item-b": 2, "item-c": 3, "item-d": 4, "item-e": 5, "para-tail": 7 } as const;

/** A drag that presses `from`, travels through `path` and, unless told otherwise, releases. */
const dragThrough = (s: EditorScene, from: number, path: ReadonlyArray<number>, release = true) => {
	pressSurface(s, from);
	for (const row of path) movePress(s, row);
	if (release) releasePress(s);
};

/** Rings exactly one unit: cross into `via` and come back to `row` (the anchor-return rule). */
const ringSingle = (s: EditorScene, row: number, via: number) => dragThrough(s, row, [via, row]);

const ring = Locator.attr("data-prompt-selection-ring");
const rowsContainer = Locator.attr("data-prompt-flow-rows");
const textOf = (id: string) => Locator.inside(rowOf(id), Locator.attr("data-prompt-row-content"));

/** The commits the parent received: the RequestedPromptChange events. */
const commitsOf = (events: ReadonlyArray<PromptFlowXmlEvents>) =>
	events.filter(
		(event): event is Extract<PromptFlowXmlEvents, { _tag: "RequestedPromptChange" }> =>
			event._tag === "RequestedPromptChange",
	);

/** Every commit the parent received in a scene, from the first step on. */
const recordCommits = (s: EditorScene) => {
	const commits: Array<Extract<PromptFlowXmlEvents, { _tag: "RequestedPromptChange" }>> = [];
	const check = () => {
		for (const commit of commitsOf(s.current.emitted)) commits.push(commit);
	};
	return { commits, check };
};

const ids = (doc: PromptDocument) => doc.nodes.map((node) => node.id);

describe("PromptFlowXml plain-drag object selection", () => {
	it.effect("scene: a drag CROSSING unit boundaries selects the covered run LIVE and keeps it on release", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			// Press in para-x, drag into para-y: the band resolves ON THE MOVE…
			dragThrough(s, ROW["para-x"], [ROW["para-y"]], false);
			assert.deepStrictEqual(selectedRows(s), ["para-x", "para-y"]);
			// …no rectangle overlay exists (the marquee stays retired)…
			s.expect(Locator.attr("data-prompt-marquee")).toBeAbsent();
			// …and keeps resolving as the pointer travels…
			movePress(s, ROW["para-z"]);
			assert.deepStrictEqual(selectedRows(s), ["para-x", "para-y", "para-z"]);
			// …then the release KEEPS the run.
			releasePress(s);
			assert.deepStrictEqual(selectedRows(s), ["para-x", "para-y", "para-z"]);
			s.expect(ring).toHaveAttribute("data-prompt-selection-ring", "0-4");

			// A gesture that ends back on its anchor unit rings JUST that unit.
			pressDocumentKey(s, "Escape");
			ringSingle(s, ROW["para-y"], ROW["para-z"]);
			assert.deepStrictEqual(selectedRows(s), ["para-y"]);
			s.expect(ring).toHaveAttribute("data-prompt-selection-ring", "2-2");
		}));

	it.effect("scene: a drag WITHIN one unit never creates a run and never suppresses native selection", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			// At rest: no user-select suppression on the container.
			s.expect(rowsContainer).toHaveStyle({ userSelect: false });
			// Travel inside para-x's own row (and into the adjacent gap).
			dragThrough(s, ROW["para-x"], [0, 1], false);
			assert.deepStrictEqual(selectedRows(s), []);
			s.expect(rowsContainer).toHaveStyle({ userSelect: false });
			s.expect(ring).toBeAbsent();
			releasePress(s);
			assert.deepStrictEqual(selectedRows(s), []);
		}));

	it.effect("scene: crossing a boundary clears native selection and suppresses user-select ONLY while the gesture lives", () =>
		Effect.gen(function* () {
			// The native-selection clearing is TrackPress's own DOM work: the browser check counts it.
			const s = yield* editorScene(promptOf(...flatNodes));
			dragThrough(s, ROW["para-x"], [0], false);
			s.expect(rowsContainer).toHaveStyle({ userSelect: false });
			movePress(s, ROW["para-y"]);
			// Structural phase: user-select off, and TrackPress is told to clear the native selection…
			s.expect(rowsContainer).toHaveStyle({ userSelect: "none" });
			s.expectMount(TrackPress({ prompt: prompt(s), structural: true, targeting: false }));
			releasePress(s);
			s.expectMount(TrackPress({ prompt: prompt(s), structural: false, targeting: false }));
			// …and released with the gesture.
			s.expect(rowsContainer).toHaveStyle({ userSelect: false });
			assert.deepStrictEqual(selectedRows(s), ["para-x", "para-y"]);
		}));

	it.effect("scene: the release click is swallowed once; the NEXT plain click clears", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			dragThrough(s, ROW["para-x"], [ROW["para-y"]]);
			assert.deepStrictEqual(selectedRows(s), ["para-x", "para-y"]);
			// The click the release itself produced must not clear the selection…
			clickWith(s, Locator.tag("section"), {});
			assert.deepStrictEqual(selectedRows(s), ["para-x", "para-y"]);
			// …but a genuine follow-up click does.
			clickWith(s, Locator.tag("section"), {});
			assert.deepStrictEqual(selectedRows(s), []);
		}));

	it.effect("scene: Escape MID-GESTURE abandons the band; further travel selects nothing", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			dragThrough(s, ROW["para-x"], [ROW["para-y"]], false);
			assert.deepStrictEqual(selectedRows(s), ["para-x", "para-y"]);
			cancelPress(s);
			assert.deepStrictEqual(selectedRows(s), []);
			s.expect(rowsContainer).toHaveStyle({ userSelect: false });
			movePress(s, ROW["para-z"]);
			assert.deepStrictEqual(selectedRows(s), []);
			releasePress(s);
			assert.deepStrictEqual(selectedRows(s), []);
		}));

	it.effect("scene: Cmd+click behaves as a PLAIN click (no ring), and Cmd+drag as a plain drag", () =>
		Effect.gen(function* () {
			// TrackPress treats a Cmd press as a plain one (the browser check presses Meta for real).
			const s = yield* editorScene(promptOf(...flatNodes));
			pressSurface(s, ROW["para-x"]);
			releasePress(s);
			assert.deepStrictEqual(selectedRows(s), []);
			// …and the follow-up Cmd+click on text enters edit exactly like plain.
			clickWith(s, textOf("para-x"), { meta: true });
			s.expect(editor).toExist();
			// React's window Escape here reached no listener: the editor owns its keys.
			// Cmd+drag across a boundary selects the run — same as modifier-free.
			dragThrough(s, ROW["para-z"], [ROW["para-w"]]);
			assert.deepStrictEqual(selectedRows(s), ["para-z", "para-w"]);
		}));

	it.effect("scene: a sub-threshold plain release stays a plain click: no selection, click-to-edit intact", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			pressSurface(s, ROW["para-x"], { x: 0, y: 0 });
			movePress(s, ROW["para-x"], { x: 1, y: 1 });
			releasePress(s);
			assert.deepStrictEqual(selectedRows(s), []);
			// The follow-up click still enters edit mode exactly as before.
			clickRow(s, "para-x");
			s.expect(editor).toExist();
		}));

	it.effect("scene: a drag within one LIST selects the covered item run", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...listNodes));
			dragThrough(s, ITEM_ROW["item-b"], [ITEM_ROW["item-d"]]);
			assert.deepStrictEqual(selectedRows(s), ["item-b", "item-c", "item-d"]);
		}));

	it.effect("scene: crossing a list boundary PROMOTES to the block run at the common parent", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...listNodes));
			// item-e → para-tail: the partial list promotes to the WHOLE list plus the sibling paragraph.
			dragThrough(s, ITEM_ROW["item-e"], [ITEM_ROW["para-tail"]]);
			assert.deepStrictEqual(selectedRows(s), ["item-a", "item-b", "item-c", "item-d", "item-e", "para-tail"]);
		}));

	it.effect("scene: selection SURVIVES a host re-render with same content, clears on genuine invalidation", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			ringSingle(s, ROW["para-w"], ROW["para-z"]);
			assert.deepStrictEqual(selectedRows(s), ["para-w"]);
			// Hosts rebuild the prompt's IDENTITY every render — same content.
			const clone = promptOf(...(JSON.parse(JSON.stringify(flatNodes)) as ReadonlyArray<PromptBlockNode>));
			assert.notStrictEqual(clone, prompt(s));
			s.props({ prompt: clone });
			assert.deepStrictEqual(selectedRows(s), ["para-w"]);
			// A document that can no longer hold the run retires it.
			s.props({ prompt: promptOf(...flatNodes.slice(0, 2)) });
			assert.deepStrictEqual(selectedRows(s), []);
		}));
});

describe("PromptFlowXml structural delete (Backspace / Delete as one object)", () => {
	it.effect("scene: Backspace removes the drag-selected BLOCK RUN as one transaction; undo restores", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			const before = prompt(s);
			dragThrough(s, ROW["para-x"], [ROW["para-y"]]);
			assert.deepStrictEqual(selectedRows(s), ["para-x", "para-y"]);
			const commits = commitsOf(pressDocumentKey(s, "Backspace"));
			assert.strictEqual(commits.length, 1);
			const { prompt: next, steps = [] } = commits[0]!;
			assert.deepStrictEqual(ids(next), ["para-z", "para-w"]);
			assert.isTrue(steps.every((step) => step.op === "remove"));
			// One transaction: replay reproduces, revert restores everything.
			assert.strictEqual(canonicalizePrompt(applySteps(before, [...steps])), canonicalizePrompt(next));
			assert.strictEqual(canonicalizePrompt(revertSteps(next, [...steps])), canonicalizePrompt(before));
			// The selection is spent.
			assert.deepStrictEqual(selectedRows(s), []);
		}));

	it.effect("scene: Delete removes a single drag-ringed block", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			const before = prompt(s);
			ringSingle(s, ROW["para-y"], ROW["para-z"]);
			assert.deepStrictEqual(selectedRows(s), ["para-y"]);
			const commits = commitsOf(pressDocumentKey(s, "Delete"));
			assert.strictEqual(commits.length, 1);
			const { prompt: next, steps = [] } = commits[0]!;
			assert.deepStrictEqual(ids(next), ["para-x", "para-z", "para-w"]);
			assert.strictEqual(canonicalizePrompt(revertSteps(next, [...steps])), canonicalizePrompt(before));
		}));

	it.effect("scene: Backspace removes a drag-selected ITEM run as ONE invertible update step", () =>
		Effect.gen(function* () {
			// The same item run, selected by drag and by the shift-click range
			// (anchor on item-b's text, shift-click on item-d's row).
			const selectItemRun: ReadonlyArray<(s: EditorScene) => void> = [
				(s) => dragThrough(s, ITEM_ROW["item-b"], [ITEM_ROW["item-d"]]),
				(s) => {
					clickRow(s, "item-b");
					clickWith(s, rowOf("item-d"), { shift: true });
				},
			];
			for (const select of selectItemRun) {
				const s = yield* editorScene(promptOf(...listNodes));
				const before = prompt(s);
				select(s);
				assert.deepStrictEqual(selectedRows(s), ["item-b", "item-c", "item-d"]);
				const commits = commitsOf(pressDocumentKey(s, "Backspace"));
				const commit = commits[commits.length - 1]!;
				const section = commit.prompt.nodes[0] as SectionNode;
				const list = section.children[0] as Extract<SectionNode["children"][number], { type: "orderedList" }>;
				assert.deepStrictEqual(
					list.items.map((item) => item.id),
					["item-a", "item-e"],
				);
				assert.strictEqual(commit.steps?.length, 1);
				assert.strictEqual(commit.steps?.[0]?.op, "update");
				assert.strictEqual(canonicalizePrompt(revertSteps(commit.prompt, [...(commit.steps ?? [])])), canonicalizePrompt(before));
			}
		}));

	it.effect("scene: removing ALL items removes the list itself (the keymap's empty-list rule)", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...listNodes));
			const before = prompt(s);
			clickRow(s, "item-a");
			clickWith(s, rowOf("item-e"), { shift: true });
			const commits = commitsOf(pressDocumentKey(s, "Backspace"));
			const commit = commits[commits.length - 1]!;
			const section = commit.prompt.nodes[0] as SectionNode;
			assert.deepStrictEqual(
				section.children.map((child) => child.id),
				["para-tail"],
			);
			assert.strictEqual(commit.steps?.length, 1);
			assert.strictEqual(commit.steps?.[0]?.op, "remove");
			assert.strictEqual(canonicalizePrompt(revertSteps(commit.prompt, [...(commit.steps ?? [])])), canonicalizePrompt(before));
		}));

	it.effect("scene: Backspace with an inline editor open is untouched (no structural delete fires)", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			const { commits, check } = recordCommits(s);
			clickRow(s, "para-x");
			s.expect(editor).toExist();
			// With an editor open nothing listens for the document's keys: a
			// Backspace there reaches no structural delete.
			check();
			assert.isFalse(s.subscriptions.some((key) => key.includes("keydown")));
			assert.strictEqual(commits.length, 0);
		}));
});

describe("PromptFlowXml selected-run drag (body-move + handle interplay)", () => {
	it.effect("scene: a plain drag from ANY row inside the ring lifts the WHOLE run and commits ONE transaction", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			const before = prompt(s);
			dragThrough(s, ROW["para-y"], [ROW["para-z"]]);
			assert.deepStrictEqual(selectedRows(s), ["para-y", "para-z"]);
			// Plain press INSIDE the ring — on the run's SECOND unit — arms the body move…
			pressSurface(s, ROW["para-z"], { x: 5, y: 85 });
			// …sub-threshold travel keeps everything at rest…
			movePress(s, ROW["para-z"], { x: 6, y: 86 });
			s.expect(rowOf("para-y")).toHaveStyle({ opacity: false });
			// …and crossing the threshold lifts the ENTIRE run through the drag loop.
			movePress(s, 7, { x: 5, y: 200 });
			const spec = {
				kind: "blockRun" as const,
				parentId: null,
				fromIndex: 1,
				count: 2,
				blockIds: ["para-y", "para-z"],
				grabbedId: "para-z",
			};
			s.expectMount(TrackDrag({ request: { id: 1, x: 5, y: 200, immediate: true, spec }, prompt: before }));
			dragFact(
				s,
				DragFact.Lifted({
					drag: {
						kind: "block",
						nodeId: "para-z",
						blockRun: { parentId: null, fromIndex: 1, count: 2, blockIds: ["para-y", "para-z"] },
						rowRange: { start: 2, end: 4 },
						ghostLines: ["Yankee", "", "Zulu"],
						lineCount: 3,
						width: 400,
						lineHeight: 26,
						x: 5,
						y: 200,
						offsetX: 0,
						offsetY: 0,
					},
				}),
			);
			s.expect(rowOf("para-y")).toHaveStyle({ opacity: /var\(--prompt-editor-drag-opacity/ });
			s.expect(rowOf("para-z")).toHaveStyle({ opacity: /var\(--prompt-editor-drag-opacity/ });
			s.expect(rowOf("para-x")).toHaveStyle({ opacity: false });
			// The nearest legal boundary is slot 0 (before para-x).
			const commits = commitsOf(
				dragFact(
					s,
					DragFact.Dropped({
						commit: { kind: "blockRun", parentId: null, fromIndex: 1, count: 2, toSlot: 0 },
						flashIds: ["para-y", "para-z"],
					}),
				),
			);
			assert.strictEqual(commits.length, 1);
			const { prompt: next, steps = [] } = commits[0]!;
			assert.deepStrictEqual(ids(next), ["para-y", "para-z", "para-x", "para-w"]);
			// One replayable, invertible transaction; undo restores the original.
			assert.strictEqual(canonicalizePrompt(applySteps(before, [...steps])), canonicalizePrompt(next));
			assert.strictEqual(canonicalizePrompt(revertSteps(next, [...steps])), canonicalizePrompt(before));
			endFlash(s);
		}));

	it.effect("scene: a sub-threshold press on the ring stays a plain click: click-to-edit clears the zone", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			ringSingle(s, ROW["para-y"], ROW["para-z"]);
			assert.deepStrictEqual(selectedRows(s), ["para-y"]);
			pressSurface(s, ROW["para-y"], { x: 5, y: 50 });
			movePress(s, ROW["para-y"], { x: 6, y: 51 });
			releasePress(s);
			// The release stayed a click: it opens the editor and retires the selection.
			clickRow(s, "para-y");
			s.expect(editor).toExist();
			assert.deepStrictEqual(selectedRows(s), []);
		}));

	it.effect("scene: a within-unit drag OUTSIDE the ring keeps the zone; a cross-boundary drag REPLACES it", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			const { commits, check } = recordCommits(s);
			dragThrough(s, ROW["para-y"], [ROW["para-z"]]);
			assert.deepStrictEqual(selectedRows(s), ["para-y", "para-z"]);
			// Within para-w's own row: native-selection territory, zone untouched.
			dragThrough(s, ROW["para-w"], [ROW["para-w"]]);
			check();
			assert.strictEqual(commits.length, 0);
			assert.deepStrictEqual(selectedRows(s), ["para-y", "para-z"]);
			// Crossing from para-w up into para-z: a NEW band replaces the old.
			dragThrough(s, ROW["para-w"], [ROW["para-z"]]);
			assert.deepStrictEqual(selectedRows(s), ["para-z", "para-w"]);
			check();
			assert.strictEqual(commits.length, 0);
		}));

	it.effect("scene: grabbing a handle OUTSIDE the run retires the selection and drags just that block", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			const before = prompt(s);
			ringSingle(s, ROW["para-y"], ROW["para-z"]);
			assert.deepStrictEqual(selectedRows(s), ["para-y"]);
			pressBlockGrip(s, "para-w", { x: 5, y: 125 });
			assert.deepStrictEqual(selectedRows(s), []);
			s.expectMount(
				TrackDrag({ request: { id: 1, x: 5, y: 125, immediate: false, spec: { kind: "block", nodeId: "para-w" } }, prompt: before }),
			);
			dragFact(
				s,
				DragFact.Lifted({
					drag: {
						kind: "block",
						nodeId: "para-w",
						rowRange: { start: 6, end: 6 },
						ghostLines: ["Whiskey"],
						lineCount: 1,
						width: 400,
						lineHeight: 26,
						x: 5,
						y: 0,
						offsetX: 0,
						offsetY: 0,
					},
				}),
			);
			const commits = commitsOf(
				dragFact(
					s,
					DragFact.Dropped({ commit: { kind: "block", sourceId: "para-w", targetId: "para-x", side: "before" }, flashIds: ["para-w"] }),
				),
			);
			assert.strictEqual(commits.length, 1);
			assert.deepStrictEqual(ids(commits[0]!.prompt), ["para-w", "para-x", "para-y", "para-z"]);
			endFlash(s);
		}));
});

describe("PromptFlowXml structural selection paints as ONE object", () => {
	it.effect("scene: a single ring overlay spans the selected unit; per-row washes and bars are gone", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			ringSingle(s, ROW["para-y"], ROW["para-z"]);
			assert.deepStrictEqual(selectedRows(s), ["para-y"]);
			// Exactly ONE overlay, stamped with the unit's row extent (row 2).
			s.expect(ring).toHaveCount(1);
			s.expect(ring).toHaveAttribute("data-prompt-selection-ring", "2-2");
			// The member row keeps the machine stamp but paints NO per-row wash and
			// no accent bar — the ring is the paint — and invites dragging.
			s.expect(rowOf("para-y")).toHaveAttribute("data-prompt-row-selected", "");
			s.expect(Locator.inside(rowOf("para-y"), Locator.className("inset-0"))).toBeAbsent();
			s.expect(Locator.inside(rowOf("para-y"), Locator.className("w-0.5"))).toBeAbsent();
			s.expect(rowOf("para-y")).toHaveAttribute("class", /cursor-grab/);
			// Rows outside the zone carry no grab affordance.
			s.expect(rowOf("para-w")).toHaveAttribute("class", /^(?!.*cursor-grab)/);
			// Hovering INSIDE the zone stacks no second wash on the object…
			hoverRow(s, "para-y");
			s.expect(Locator.inside(rowOf("para-y"), Locator.className("inset-0"))).toBeAbsent();
			// …while hover outside still washes as usual.
			hoverRow(s, "para-w");
			s.expect(Locator.inside(rowOf("para-w"), Locator.className("inset-0"))).toExist();
		}));

	it.effect.each([
		[
			"a nested list",
			{
				type: "bulletList",
				id: "unit",
				items: [
					{
						type: "listItem",
						id: "one",
						content: ["one"],
						children: [{ type: "bulletList", id: "inner", items: [{ type: "listItem", id: "deep", content: ["deep"] }] }],
					},
				],
			},
		],
		[
			"a field's children",
			{ type: "field", id: "unit", label: "Tone", value: ["plain"], children: [{ type: "paragraph", id: "deep", content: ["deep"] }] },
		],
	] as ReadonlyArray<readonly [string, PromptBlockNode]>)("scene: the ring takes in %s at the end of the run", ([, unit]) =>
		Effect.gen(function* () {
			// Rows: para-x 0, gap 1, the unit 2, its nested row 3.
			const s = yield* editorScene(promptOf(flatNodes[0]!, unit));
			dragThrough(s, 0, [2]);
			s.expect(ring).toHaveAttribute("data-prompt-selection-ring", "0-3");
			// The nested row grabs the run.
			s.expect(rowOf("deep")).toHaveAttribute("class", /cursor-grab/);
		}));

	it.effect("scene: the ring retires with the selection", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			ringSingle(s, ROW["para-y"], ROW["para-z"]);
			s.expect(ring).toExist();
			pressDocumentKey(s, "Escape");
			s.expect(ring).toBeAbsent();
			// Escape after release clears the kept selection itself, not only the ring.
			assert.deepStrictEqual(selectedRows(s), []);
		}));
});

describe("PromptFlowXml within-unit drag release opens the editor over the range", () => {
	it.effect("scene: a single-row highlight maps into the inline editor with the range selected", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			// A within-unit drag: press on the row, travel inside it, release with
			// "ray" highlighted (display offsets 1..4 of "Xray"), as TrackPress maps it.
			pressSurface(s, ROW["para-x"], { x: 5, y: 5 });
			movePress(s, ROW["para-x"], { x: 30, y: 10 });
			releasePress(s, { row: ROW["para-x"], from: 1, to: 4 });
			// The editor opened over the row with the DRAGGED range selected.
			assert.strictEqual(editorValue(s), "Xray");
			s.expectMount(SeatEditor({ caret: [1, 4], value: "Xray" }));
			// No structural run came out of the within-unit gesture.
			assert.deepStrictEqual(selectedRows(s), []);
		}));

	it.effect("scene: an unmappable highlight (element-boundary endpoints) stays native: no editor opens", () =>
		Effect.gen(function* () {
			const s = yield* editorScene(promptOf(...flatNodes));
			pressSurface(s, ROW["para-x"], { x: 5, y: 5 });
			movePress(s, ROW["para-x"], { x: 30, y: 10 });
			// TrackPress could not map the highlight: the release carries none.
			releasePress(s, null);
			s.expect(editor).toBeAbsent();
			// …and the release click's RowText guard keeps it that way: LocateRowCaret sees the live selection.
			clickRow(s, "para-x", { selecting: true });
			s.expect(editor).toBeAbsent();
		}));
});

