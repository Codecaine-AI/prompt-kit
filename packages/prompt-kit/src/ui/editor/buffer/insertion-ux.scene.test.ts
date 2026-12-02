import { HtmlLocator } from "@effect/ui/html/testing";
import { Locator, Scene } from "@effect/ui/testing";
import { assert, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import type { PromptBlockNode, PromptDocument, SectionNode } from "../../../document/nodes/types";
import type { PromptStep } from "../domain";
import { revertSteps } from "../transactions";
import { promptEditorModelFor } from "./derive";
import { PromptFlowXmlMessage, ResolveScrollerClick, type PromptFlowXmlEvents } from "./index";
import { SlashMenu, SlashMenuEvents } from "./SlashMenu";
import {
	click,
	clickRow,
	editor,
	editorScene,
	editorValue,
	pressKey,
	prompt,
	settle,
	slashMenuEmits,
	typeText,
	type EditorScene,
} from "./testing";

const paragraph = (id: string): PromptBlockNode => ({ type: "paragraph", id, content: [id] });
const section = (id: string, children: PromptBlockNode[] = [paragraph(`${id}-body`)]): SectionNode => ({
	type: "section",
	id,
	tag: id,
	children,
});

/** The scene of React's `setup`: the parent keeps every change's steps, in order. */
const setup = (nodes: PromptBlockNode[], options: { readonly targeting?: boolean } = {}) =>
	Effect.map(
		editorScene(
			promptEditorModelFor({ kind: "prompt", schemaVersion: "prompt-kit/v1", id: "insertion-ux", nodes }).prompt,
			options,
		),
		(s) => ({ s, changes: [] as Array<ReadonlyArray<PromptStep>> }),
	);

type View = Effect.Success<ReturnType<typeof setup>>;

/** Keeps the steps of each `RequestedPromptChange` the step emitted, as React's `onPromptChange` did. */
const record = (view: View, events: ReadonlyArray<PromptFlowXmlEvents>): void => {
	for (const event of events) if (event._tag === "RequestedPromptChange") view.changes.push(event.steps ?? []);
};

/** The `index`-th match of `locator`, in document order. */
const nth = (locator: Locator.Locator, index: number): Locator.Locator =>
	Locator.make(`${locator.description} #${index}`, (root) => {
		const all = locator.all(root);
		const found = all[index < 0 ? all.length + index : index];
		return found === undefined ? [] : [found];
	});

const gap = Locator.attr("data-prompt-row-role", "gap");
const insertHere = HtmlLocator.role("button", { name: "Insert text here" });
const insertAt = (boundary: "start" | "end") => HtmlLocator.role("button", { name: `Insert text at ${boundary}` });

const clickOn = (view: View, locator: Locator.Locator): void => record(view, click(view.s, locator));

/** A click on the scroller below the last row (`clientY: 1000` in React). */
const clickBelow = (view: View): void => {
	view.s.click(Locator.attr("data-prompt-flow-scroll", "xml"));
	if (view.s.pending.some((pending) => pending.command.name === ResolveScrollerClick.name)) {
		view.s.resolve(ResolveScrollerClick, PromptFlowXmlMessage.CompletedResolveScrollerClick({ below: true }));
	}
	record(view, settle(view.s));
};

/** React clicked the `<section>`: the surface's own click, which ends the edit. */
const clickSurface = (view: View): void => clickOn(view, Locator.tag("section"));

/**
 * React's `typeIntoFocusedParagraph`: the editor is open and holds the focus
 * (its element carries `SeatEditor`, which focuses it on mount), then the value changes.
 */
const typeIntoFocusedParagraph = (view: View, value: string): void => {
	assertFocusedEditor(view.s);
	record(view, typeText(view.s, value));
};

const assertFocusedEditor = (s: EditorScene): void => {
	const node = s.query(editor) as (Locator.Node & { readonly mount?: { readonly name: string } }) | undefined;
	assert.isDefined(node, "an editor is open");
	assert.strictEqual(node?.mount?.name, "SeatEditor");
};

const siblingsOf = (doc: PromptDocument, nested: boolean): ReadonlyArray<PromptBlockNode> =>
	nested ? (doc.nodes[0] as SectionNode).children : doc.nodes;

describe("insertion at visible document boundaries", () => {
	for (const [kind, nested] of [
		["paragraph", false],
		["section", false],
		["section", true],
	] as const) {
		it.effect(`scene: clicking between ${nested ? "nested " : ""}sibling ${kind}s starts a paragraph at that boundary`, () =>
			Effect.gen(function* () {
				const nodes = kind === "paragraph" ? [paragraph("first"), paragraph("last")] : [section("first"), section("last")];
				const view = yield* setup(nested ? [section("parent", nodes)] : nodes);
				clickOn(view, gap);
				typeIntoFocusedParagraph(view, "Between");
				expect(prompt(view.s).nodes).toHaveLength(nested ? 1 : 3);
				const siblings = siblingsOf(prompt(view.s), nested);
				expect(siblings.map((node) => node.type)).toEqual([kind, "paragraph", kind]);
				expect(siblings[0]).toEqual(nodes[0]);
				expect(siblings[2]).toEqual(nodes[1]);
				expect(siblings[1]).toMatchObject({ content: ["Between"] });
			}),
		);
	}

	it.effect("scene: Enter in an empty section starts its body instead of editing the following section", () =>
		Effect.gen(function* () {
			const next = section("next");
			const view = yield* setup([section("empty", []), next]);
			// React clicked the first row content of "empty": its open tag's name.
			record(view, clickRow(view.s, "empty", { role: "open" }));
			assert.isDefined(editorValue(view.s));
			record(view, pressKey(view.s, "Enter"));
			typeIntoFocusedParagraph(view, "New body");
			expect((prompt(view.s).nodes[0] as SectionNode).children).toMatchObject([{ type: "paragraph", content: ["New body"] }]);
			expect(prompt(view.s).nodes[1]).toEqual(next);
		}),
	);
});

it.effect("scene: adding the first text block immediately gives typing focus", () =>
	Effect.gen(function* () {
		const view = yield* setup([]);
		clickOn(view, HtmlLocator.role("button", { name: /^Text$/ }));
		typeIntoFocusedParagraph(view, "First words");
		expect(prompt(view.s).nodes).toMatchObject([{ type: "paragraph", content: ["First words"] }]);
	}),
);

for (const boundary of ["start", "end"] as const) {
	it.effect(`scene: clicking the ${boundary} boundary starts typing outside the existing sections`, () =>
		Effect.gen(function* () {
			const original = section("existing");
			const view = yield* setup([original]);
			clickOn(view, insertAt(boundary));
			typeIntoFocusedParagraph(view, "Outside");
			const insertedIndex = boundary === "start" ? 0 : 1;
			expect(prompt(view.s).nodes[insertedIndex]).toMatchObject({ type: "paragraph", content: ["Outside"] });
			expect(prompt(view.s).nodes[1 - insertedIndex]).toEqual(original);
		}),
	);
}

it.effect("scene: clicking a gap in annotation mode does not insert content", () =>
	Effect.gen(function* () {
		const nodes = [section("first"), section("last")];
		// React marked the host with data-annotation-targeting; the port takes the `targeting` prop.
		const view = yield* setup(nodes, { targeting: true });
		const before = prompt(view.s);
		clickOn(view, gap);
		expect(prompt(view.s).nodes).toEqual(nodes);
		assert.strictEqual(prompt(view.s), before);
		view.s.expect(editor).toBeAbsent();
	}),
);

for (const boundary of ["start", "end", "below"] as const) {
	it.effect(`scene: repeated ${boundary} clicks reuse the empty paragraph, then insert after typing`, () =>
		Effect.gen(function* () {
			const original = section("existing");
			const view = yield* setup([original]);
			const clickBoundary = () => (boundary === "below" ? clickBelow(view) : clickOn(view, insertAt(boundary)));
			clickBoundary();
			const afterInsert = prompt(view.s);
			clickBoundary();
			clickBoundary();
			assert.strictEqual(prompt(view.s), afterInsert);
			typeIntoFocusedParagraph(view, "Written");
			const insertedIndex = boundary === "start" ? 0 : 1;
			expect(prompt(view.s).nodes[insertedIndex]).toMatchObject({ type: "paragraph", content: ["Written"] });
			expect(prompt(view.s).nodes[1 - insertedIndex]).toEqual(original);
			clickBoundary();
			expect(prompt(view.s).nodes).toHaveLength(2);
			assertFocusedEditor(view.s);
		}),
	);
}

for (const nested of [false, true]) {
	it.effect(`scene: reuses either side of an empty paragraph at ${nested ? "nested" : "root"} gaps`, () =>
		Effect.gen(function* () {
			const original = [section("first"), section("last")];
			const view = yield* setup(nested ? [section("parent", original)] : original);
			const clickGap = (index: number) => clickOn(view, nth(gap, index));
			clickGap(0);
			const afterInsert = prompt(view.s);
			clickGap(0);
			clickGap(1);
			clickGap(1);
			assert.strictEqual(prompt(view.s), afterInsert);
			typeIntoFocusedParagraph(view, "Between");
			const siblings = siblingsOf(prompt(view.s), nested);
			expect(siblings).toHaveLength(3);
			expect(siblings[0]).toEqual(original[0]);
			expect(siblings[2]).toEqual(original[1]);
			clickGap(1);
			expect(siblingsOf(prompt(view.s), nested)).toHaveLength(3);
		}),
	);
}

it.effect("scene: does not reuse a blank paragraph inside the neighboring section", () =>
	Effect.gen(function* () {
		const original = section("first", [{ type: "paragraph", id: "inside", content: [""] }]);
		const view = yield* setup([original, section("last")]);
		clickOn(view, insertHere);
		typeIntoFocusedParagraph(view, "Outside");
		expect(prompt(view.s).nodes).toHaveLength(3);
		expect(prompt(view.s).nodes[0]).toEqual(original);
		expect(prompt(view.s).nodes[1]).toMatchObject({ type: "paragraph", content: ["Outside"] });
	}),
);

it.effect("scene: abandons an untouched writing position without document changes or undo entries", () =>
	Effect.gen(function* () {
		const view = yield* setup([section("first"), section("last")]);
		const original = prompt(view.s);
		clickOn(view, insertHere);
		view.s.expect(editor).toExist();
		clickSurface(view);
		view.s.expect(editor).toBeAbsent();
		assert.strictEqual(prompt(view.s), original);
		expect(view.changes).toHaveLength(0);
	}),
);

it.effect("scene: moves an untouched writing position to another gap and commits only the new location", () =>
	Effect.gen(function* () {
		const originals = [section("first"), section("middle"), section("last")];
		const view = yield* setup(originals);
		clickOn(view, nth(insertHere, 0));
		clickOn(view, nth(insertHere, -1));
		expect(view.changes).toHaveLength(0);
		typeIntoFocusedParagraph(view, "New location");
		expect(prompt(view.s).nodes.map((node) => node.id)).toEqual(["first", "middle", expect.any(String), "last"]);
		expect(view.changes).toHaveLength(1);
		expect(revertSteps(prompt(view.s), view.changes[0] ?? []).nodes).toEqual(originals);
	}),
);

it.effect("scene: keeps a paragraph once the user typed, even after deleting all text", () =>
	Effect.gen(function* () {
		const view = yield* setup([section("first"), section("last")]);
		clickOn(view, insertHere);
		typeIntoFocusedParagraph(view, "Typed");
		typeIntoFocusedParagraph(view, "");
		clickSurface(view);
		expect(prompt(view.s).nodes).toHaveLength(3);
		expect(prompt(view.s).nodes[1]).toMatchObject({ type: "paragraph", content: [""] });
	}),
);

it.effect("scene: preserves a preexisting empty paragraph when it is focused and abandoned", () =>
	Effect.gen(function* () {
		const originals: PromptBlockNode[] = [
			section("first"),
			{ type: "paragraph", id: "existing-empty", content: [""] },
			section("last"),
		];
		const view = yield* setup(originals);
		clickOn(view, nth(insertHere, 0));
		clickSurface(view);
		expect(prompt(view.s).nodes).toEqual(originals);
		expect(view.changes).toHaveLength(0);
	}),
);

it.effect("scene: commits slash typing and keeps the chosen block when focus leaves", () =>
	Effect.gen(function* () {
		const view = yield* setup([section("first"), section("last")]);
		clickOn(view, insertHere);
		typeIntoFocusedParagraph(view, "/");
		// The listbox is the slash menu child (a leaf in a scene): it is declared once.
		const [menu] = Scene.children(view.s.view, SlashMenu);
		assert.isDefined(menu);
		// React clicked the option "Bullets Unordered list": the menu picks the `bullets` command.
		record(view, slashMenuEmits(view.s, menu?.key ?? "", SlashMenuEvents.Picked({ commandId: "bullets" })));
		clickSurface(view);
		expect(prompt(view.s).nodes.map((node) => node.type)).toEqual(["section", "bulletList", "section"]);
	}),
);
