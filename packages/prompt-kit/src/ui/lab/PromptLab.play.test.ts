import { HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptDocument } from "../../document/nodes/types";
import { PROMPT_STYLE_DEFAULTS } from "../style/prompt-style-settings";
import type { PromptLabProps } from "./lab-model";
import { PromptLabStandalone } from "./PromptLab";
import type { PromptEditRequest } from "./session/prompt-edit-session";

const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "doc",
	nodes: ["first", "second"].map((id) => ({ type: "paragraph", id, content: [`The ${id} line.`] })),
};
const request = (alias: string, nodeId: string, status: PromptEditRequest["status"]): PromptEditRequest => ({
	alias,
	annotationId: `annotation-${nodeId}`,
	author: "you",
	status,
	body: `note on ${nodeId}`,
	target: { kind: "prompt-node", docId: "doc", nodeId },
});
const propsOf = (requests: ReadonlyArray<PromptEditRequest>, sessionEpoch: number): PromptLabProps => ({
	prompt,
	styleSettings: PROMPT_STYLE_DEFAULTS,
	session: { requests, proposals: [], canFileRequest: true, canDismissRequest: true, canReplyToRequest: true, sessionEpoch },
});
const composer = Locator.attr("placeholder", "What should change here?");

it.layer(TestHost.layer(), { buildPerTest: true })("the prompt lab, mounted", (it) => {
	it.effect.each([
		{ change: "appears above it", before: "open", after: "waiting" },
		{ change: "above it goes away", before: "waiting", after: "open" },
	] as const)("text in the open composer stays when a waiting row $change", ({ before, after }) =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(PromptLabStandalone, propsOf([request("R1", "first", before), request("R2", "second", "open")], 0));
			yield* play.click(Locator.attr("data-lab-panel-tab", "ai"));
			yield* play.click(Locator.text("note on second"));
			yield* play.click(Locator.attr("data-lab-panel-tab", "ai"));
			yield* play.click(Locator.attr("data-lab-panel-tab", "ai"));
			yield* play.type(composer, "Half a comment");
			play.root.setProps(propsOf([request("R1", "first", after), request("R2", "second", "open")], 1));
			yield* play.expect(composer).toHaveValue("Half a comment");
			// Cancelling ends it: the next composer starts empty.
			yield* play.click(Locator.attr("aria-label", "Cancel"));
			yield* play.expect(composer).toBeAbsent();
			yield* play.click(Locator.text("note on second"));
			yield* play.click(Locator.attr("data-lab-panel-tab", "ai"));
			yield* play.click(Locator.attr("data-lab-panel-tab", "ai"));
			yield* play.expect(composer).toHaveValue("");
			assert.isDefined(play.root.query(composer));
		}),
	);
});
