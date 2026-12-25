import { HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptBlockNode, PromptDocument } from "../../../document/nodes/types";
import { createPromptEditorModel } from "../model";
import { PromptFlowInspector, type PromptFlowInspectorProps } from "./index";

/** The panel on `node`, the one block of a document at `documentVersion`. */
const panel = (node: PromptBlockNode, documentVersion: number): PromptFlowInspectorProps => {
	const prompt: PromptDocument = { kind: "prompt", schemaVersion: "prompt-kit/v1", id: "doc", nodes: [node] };
	const model = createPromptEditorModel(prompt, { selectedNodeId: "it" });
	return { prompt, model, selectedEntry: model.selectedEntry, documentVersion };
};

const nth = (locator: Locator.Locator, index: number) =>
	Locator.make(`${locator.description} #${index}`, (root) => locator.all(root).slice(index, index + 1));
const input = Locator.tag("input");
const nameField = Locator.attr("placeholder", "name");
const valueField = Locator.attr("placeholder", "value");

const section = (tag: string, attrs?: Record<string, string>): PromptBlockNode =>
	({ type: "section", id: "it", tag, children: [], ...(attrs === undefined ? {} : { attrs }) });
const context = (contextId: string, tag: string): PromptBlockNode =>
	({ type: "contextUsage", id: "it", contextId, tag, instructions: [] });
const list = (start: number): PromptBlockNode =>
	({ type: "orderedList", id: "it", start, items: [{ type: "listItem", id: "a", content: ["A"] }] });

/** Each control of the panel: its block before and in the new version, and the typed value (none for a click). */
const controls = [
	{ control: "a section name", before: section("old"), after: section("new"), at: nth(input, 0), typed: "older" },
	{ control: "a field label", before: { type: "field", id: "it", label: "Old", value: [] }, after: { type: "field", id: "it", label: "New", value: [] }, at: input, typed: "Older" },
	{ control: "a code language", before: { type: "codeBlock", id: "it", code: "x", language: "js" }, after: { type: "codeBlock", id: "it", code: "x", language: "py" }, at: input, typed: "json" },
	{ control: "an example title", before: { type: "example", id: "it", title: "Old", children: [] }, after: { type: "example", id: "it", title: "New", children: [] }, at: input, typed: "Older" },
	{ control: "a list start", before: list(1), after: list(5), at: input, typed: "12" },
	{ control: "a context id", before: context("old", "t"), after: context("new", "t"), at: nth(input, 0), typed: "older" },
	{ control: "a context name", before: context("c", "old"), after: context("c", "new"), at: nth(input, 1), typed: "older" },
	{ control: "an attribute name", before: section("s", { old: "1" }), after: section("s", { new: "2" }), at: nameField, typed: "older" },
	{ control: "an attribute value", before: section("s", { a: "old" }), after: section("s", { a: "new" }), at: valueField, typed: "older" },
	{ control: "a removed attribute", before: section("s", { a: "1", b: "old" }), after: section("s", { a: "1", b: "new" }), at: nth(Locator.attr("aria-label", "Remove attribute"), 0), typed: undefined },
	{ control: "an added attribute", before: section("s", { a: "old" }), after: section("s", { a: "new" }), at: Locator.text("Add attribute"), typed: undefined },
] as const satisfies ReadonlyArray<{ control: string; before: PromptBlockNode; after: PromptBlockNode; at: Locator.Locator; typed: string | undefined }>;

const orders = [
	{ order: "before the new version", version: 0 },
	{ order: "after the new version, before the panel shows it", version: undefined },
	{ order: "after the panel shows the new version", version: 1 },
] as const;

it.layer(TestHost.layer(), { buildPerTest: true })("the details panel, when a new version comes", (it) => {
	it.effect.each(controls.flatMap((control) => orders.map((order) => ({ ...control, ...order }))))(
		"$control, used $order",
		({ before, after, at, typed, order, version }) =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(PromptFlowInspector, panel(before, 0));
				const use = () => {
					const node = play.root.get(at);
					// A click on a label reaches the button around it, as in the browser.
					if (typed === undefined) Locator.fire(node, "click", { x: 0, y: 0, shift: false });
					else Locator.fire(node, "input", { value: typed });
				};
				if (order === "before the new version") use();
				play.root.setProps(panel(after, 1));
				if (order === "after the new version, before the panel shows it") use();
				yield* play.expect(input).toExist();
				yield* Effect.yieldNow;
				if (order === "after the panel shows the new version") use();
				yield* play.expect(input).toExist();
				const changes = play.root.emitted;
				if (version === undefined) {
					assert.deepStrictEqual(changes, []);
				} else {
					// An edit is made of the version that the field showed.
					const base = version === 0 ? before : after;
					for (const { steps } of changes) {
						for (const step of steps) {
							if (step.op !== "update") assert.fail("the panel only updates");
							for (const [key, value] of Object.entries(step.before)) {
								assert.deepStrictEqual(value, (base as unknown as Record<string, unknown>)[key]);
							}
						}
					}
					if (typed !== undefined) assert.lengthOf(changes, 1);
				}
			}),
	);

	it.effect.each([
		{ control: "an attribute name", at: nameField, typed: "older" },
		{ control: "an attribute value", at: valueField, typed: "older" },
		{ control: "a removed attribute", at: Locator.attr("aria-label", "Remove attribute"), typed: undefined },
	])("$control, used after a second new version, before the panel shows it, changes nothing", ({ at, typed }) =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(PromptFlowInspector, panel(section("s", { a: "one" }), 0));
			play.root.setProps(panel(section("s", { a: "two" }), 1));
			yield* play.expect(valueField).toHaveValue("two");
			const node = play.root.get(at);
			play.root.setProps(panel(section("s", { a: "three" }), 2));
			if (typed === undefined) Locator.fire(node, "click", { x: 0, y: 0, shift: false });
			else Locator.fire(node, "input", { value: typed });
			yield* play.expect(valueField).toHaveValue("three");
			assert.deepStrictEqual(play.root.emitted, []);
			// The next key lands on the version that is shown.
			yield* play.type(valueField, "mine");
			assert.lengthOf(play.root.emitted, 1);
			assert.deepStrictEqual(play.root.emitted[0]?.prompt.nodes, [section("s", { a: "mine" })]);
		}),
	);

	it.effect("a row with no name yet stays when a new version leaves the attributes alone", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(PromptFlowInspector, panel(section("old", { a: "one" }), 0));
			yield* play.click(Locator.text("Add attribute"));
			yield* play.expect(nameField).toHaveCount(2);
			play.root.setProps(panel(section("new", { a: "one" }), 1));
			yield* play.expect(nth(input, 0)).toHaveValue("new");
			yield* play.expect(nameField).toHaveCount(2);
		}),
	);

	it.effect("a refused key leaves the field, and the next key lands", () =>
		Effect.gen(function* () {
			const node = (value: string): PromptBlockNode => ({ type: "field", id: "it", label: "Goal", value: [value] });
			const play = yield* HtmlPlay.make(PromptFlowInspector, panel(node("Old"), 0));
			const field = play.root.get(input);
			play.root.setProps(panel(node("New"), 1));
			Locator.fire(field, "input", { value: "Goal!" });
			yield* play.expect(input).toHaveValue("Goal");
			yield* play.type(input, "Goals");
			assert.lengthOf(play.root.emitted, 1);
			assert.deepStrictEqual(play.root.emitted[0]?.prompt.nodes, [{ type: "field", id: "it", label: "Goals", value: ["New"] }]);
		}),
	);
});
