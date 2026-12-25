import { HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptBlockNode, PromptDocument } from "../../document/nodes/types";
import { PROMPT_STYLE_DEFAULTS } from "../style/prompt-style-settings";
import type { PromptLabProps } from "./lab-model";
import { PromptLabStandalone } from "./PromptLab";

const paragraph = (id: string, text: string): PromptBlockNode => ({ type: "paragraph", id, content: [text] });
const list = (...items: ReadonlyArray<string>): PromptBlockNode => ({
	type: "bulletList",
	id: "list",
	items: items.map((text) => ({ type: "listItem", id: text.toLowerCase(), content: [text] })),
});
const propsOf = (...nodes: ReadonlyArray<PromptBlockNode>): PromptLabProps => ({
	prompt: { kind: "prompt", schemaVersion: "prompt-kit/v1", id: "doc", nodes: [...nodes] } satisfies PromptDocument,
	styleSettings: PROMPT_STYLE_DEFAULTS,
});
const field = Locator.tag("textarea");
/** The text column of a node's row: a click on it opens the editor at the end of the row. */
const rowBody = (nodeId: string) =>
	Locator.attr("data-prompt-row-text", "").pipe(Locator.inside(Locator.attr("data-prompt-node-id", nodeId)));

it.layer(TestHost.layer(), { buildPerTest: true })("the prompt lab, when the host hands over a new version", (it) => {
	it.effect("closes an open paragraph that the new version does not have, and moves the caret nowhere", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(PromptLabStandalone, propsOf(paragraph("intro", "Old intro.")));
			yield* play.click(Locator.attr("aria-label", "Insert text at end"));
			yield* play.type(field, "My new paragraph");
			play.root.setProps(propsOf(paragraph("intro", "New intro.")));
			yield* play.expect(Locator.text("New intro.")).toExist();
			yield* play.expect(field).toBeAbsent();
		}),
	);

	it.effect("closes an open list item when another item took its place", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(PromptLabStandalone, propsOf(list("One", "Two")));
			yield* play.click(rowBody("two"));
			yield* play.expect(field).toHaveValue("Two");
			play.root.setProps(propsOf(list("Zero", "One", "Two")));
			yield* play.expect(Locator.text("Zero")).toExist();
			yield* play.expect(field).toBeAbsent();
		}),
	);

	it.effect("keeps the open paragraph when the version is the draft on the screen", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(PromptLabStandalone, propsOf(paragraph("intro", "Intro.")));
			yield* play.click(rowBody("intro"));
			yield* play.type(field, "Intro, edited.");
			play.root.setProps(propsOf(paragraph("intro", "Intro, edited.")));
			yield* play.expect(field).toHaveValue("Intro, edited.");
			assert.isDefined(play.root.query(field));
		}),
	);
});
