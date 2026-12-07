import { checkPlaceIds, type PlaceTestElement } from "@codecaine-ai/design-system/place";
import { HtmlCommand } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";

import { targetForNode } from "../../../annotations/schema";
import { createAnnotationStore, type PromptAnnotationStore } from "../../../annotations/store";
import { PROMPT_KIT_SCHEMA_VERSION, type PromptDocument } from "../../../document/nodes/types";
import {
	AnnotationAgent,
	AnnotationAgentError,
	PromptAnnotationsPaneEvents,
	PromptAnnotationsPaneMessage,
	PromptAnnotationsPaneNoDeps,
	RunAnnotationAgent,
	UndoAnnotationPatch,
} from "./PromptAnnotationsPane";

function prompt(nodeIds: ReadonlyArray<string> = ["n1", "n2"]): PromptDocument {
	return {
		kind: "prompt",
		schemaVersion: PROMPT_KIT_SCHEMA_VERSION,
		id: "doc-1",
		nodes: nodeIds.map((id) => ({ type: "paragraph", id, content: [`Paragraph ${id}`] })),
	};
}

const storeWith = (doc: PromptDocument, body: string, intent: "note" | "agent-request", nodeId = "n1") => {
	const store = createAnnotationStore();
	const added = store.add({ target: targetForNode(doc, nodeId), body, intent, author: "ford" });
	return { store, added };
};

const props = (doc: PromptDocument, store: PromptAnnotationStore, canRunAgent = false) => ({
	prompt: doc,
	annotations: store.document(),
	canRunAgent,
	canUndoPatch: false,
});

const button = (name: string) => HtmlLocator.role("button", { name });

describe("PromptAnnotationsPane", () => {
	it.effect("renders the annotation list from the store", () =>
		Effect.gen(function* () {
			const doc = prompt();
			const { store, added } = storeWith(doc, "Tighten this paragraph.", "note");
			const s = yield* HtmlScene.make(PromptAnnotationsPaneNoDeps, props(doc, store));
			s.expect(Locator.text("Tighten this paragraph.")).toExist()
				.expect(button("Node n1")).toExist()
				.expect(Locator.text("1 open", { exact: true })).toExist()
				.expect(Locator.attr("data-plannotator-target", "prompt-node:doc-1:n1")).toExist()
				// The card names the stored annotation it shows.
				.expect(Locator.attr("data-plannotator-annotation-id", added.id)).toHaveAttribute("id", `annotation:${added.id}`);
			assert.deepStrictEqual(checkPlaceIds(s.root as PlaceTestElement), []);
		}));

	it.effect("is list-only: no composer, no intent picker, a popover-directed empty state", () =>
		Effect.gen(function* () {
			const doc = prompt();
			const s = yield* HtmlScene.make(PromptAnnotationsPaneNoDeps, props(doc, createAnnotationStore()));
			s.expect(Locator.attr("data-plannotator", "composer")).toBeAbsent()
				.expect(Locator.tag("textarea")).toBeAbsent()
				.expect(Locator.text("Note", { exact: true })).toBeAbsent()
				.expect(
					Locator.text("No annotations yet. Click a node or select text in the prompt to request a change.", { exact: true }),
				).toExist();
		}));

	it.effect("resolve asks the store, and the resolved status shows once it lands", () =>
		Effect.gen(function* () {
			const doc = prompt();
			const { store, added } = storeWith(doc, "Fix the tone.", "note");
			const s = yield* HtmlScene.make(PromptAnnotationsPaneNoDeps, props(doc, store));
			s.click(button("Resolve")).emitted(PromptAnnotationsPaneEvents.RequestedResolve({ annotationId: added.id }));
			store.resolve(added.id);
			s.props(props(doc, store))
				.expect(Locator.text("Resolved", { exact: true })).toExist()
				.expect(Locator.attr("data-plannotator-annotation-status", "resolved")).toExist()
				.expect(button("Resolve")).toBeAbsent();
		}));

	it.effect("shows a dangling badge when the target node is removed from the prompt", () =>
		Effect.gen(function* () {
			const { store } = storeWith(prompt(["n1", "n2"]), "About a node that will disappear.", "note", "n2");
			const s = yield* HtmlScene.make(PromptAnnotationsPaneNoDeps, props(prompt(["n1"]), store));
			s.expect(Locator.text("Target removed", { exact: true })).toExist()
				.expect(Locator.attr("data-plannotator-dangling-reason")).toHaveText(/"n2" no longer exists/)
				.expect(button("Node n2")).toBeDisabled();
		}));

	it.effect("renders Run agent for agent requests and runs the agent with the annotation id", () =>
		Effect.gen(function* () {
			const doc = prompt();
			const { store, added } = storeWith(doc, "Make this stricter.", "agent-request");
			const s = yield* HtmlScene.make(PromptAnnotationsPaneNoDeps, props(doc, store, true));
			s.click(button("Run agent"))
				.expectExact(RunAnnotationAgent)
				.expect(button("Running...")).toBeDisabled();
			assert.deepStrictEqual(s.pending[0]?.command.args, { annotationId: added.id });
			s.resolve(RunAnnotationAgent, PromptAnnotationsPaneMessage.FailedRunAnnotationAgent({ annotationId: added.id, reason: "No runner." }))
				.expect(Locator.attr("data-plannotator-agent-error")).toHaveText("No runner.")
				.expect(button("Run agent")).toBeDisabled(false);
		}));

	it.effect("hides Run agent when the host has no agent", () =>
		Effect.gen(function* () {
			const doc = prompt();
			const { store } = storeWith(doc, "Make this stricter.", "agent-request");
			const s = yield* HtmlScene.make(PromptAnnotationsPaneNoDeps, props(doc, store));
			s.expect(button("Run agent")).toBeAbsent();
		}));

	it.effect("submitting a reply asks the store with the pane's author, and the landed reply renders", () =>
		Effect.gen(function* () {
			const doc = prompt();
			const { store, added } = storeWith(doc, "Make this stricter.", "agent-request");
			const s = yield* HtmlScene.make(PromptAnnotationsPaneNoDeps, props(doc, store));
			const field = Locator.inside(Locator.attr("data-plannotator-reply-composer"), Locator.tag("textarea"));
			s.click(button("Reply"))
				.resolve(HtmlCommand.Focus, { found: true })
				.expect(field).toExist()
				.type(field, "Also shorten it.")
				.click(Locator.attr("data-plannotator-reply-submit"))
				.emitted(PromptAnnotationsPaneEvents.RequestedReply({ annotationId: added.id, author: "you", body: "Also shorten it." }))
				.expect(field).toBeAbsent();
			store.addReply(added.id, { author: "you", body: "Also shorten it." });
			s.props(props(doc, store)).expect(Locator.text("Also shorten it.", { exact: true })).toExist();
		}));

	it.effect("focuses the target node when the group label is clicked", () =>
		Effect.gen(function* () {
			const doc = prompt();
			const { store } = storeWith(doc, "Look here.", "note");
			const s = yield* HtmlScene.make(PromptAnnotationsPaneNoDeps, props(doc, store));
			s.click(button("Node n1")).emitted(PromptAnnotationsPaneEvents.RequestedSelectNode({ nodeId: "n1" }));
		}));

	it.effect("story: undo tracks the run and marks the annotation undone", () =>
		Effect.gen(function* () {
			const doc = prompt();
			const s = yield* Story.make(PromptAnnotationsPaneNoDeps, { ...props(doc, createAnnotationStore()), canUndoPatch: true });
			s.send(PromptAnnotationsPaneMessage.ClickedUndo({ annotationId: "a1", patchId: "p1", changedIds: ["n1"] }))
				.expectExact(UndoAnnotationPatch);
			assert.deepStrictEqual(s.model.undoingIds, ["a1"]);
			s.resolve(UndoAnnotationPatch, PromptAnnotationsPaneMessage.SucceededUndoAnnotationPatch({ annotationId: "a1" }));
			assert.deepStrictEqual(s.model.undoingIds, []);
			assert.deepStrictEqual(s.model.undoneIds, ["a1"]);
		}));
});

const fakeAgent = Layer.succeed(AnnotationAgent, {
	run: (annotationId) =>
		annotationId === "boom"
			? Effect.fail(new AnnotationAgentError({ cause: new Error("Runner offline") }))
			: Effect.succeed(
					annotationId === "ok"
						? { ok: true as const, summary: "Done", patchId: "p1", changedIds: ["n1"] }
						: { ok: false as const, detail: "Nothing to change" },
				),
	undo: () => Effect.fail(new AnnotationAgentError({ cause: "not an Error" })),
});

it.layer(Layer.merge(RunAnnotationAgent.layer, UndoAnnotationPatch.layer).pipe(Layer.provide(fakeAgent)))(
	"the agent Commands",
	(it) => {
		it.effect("turn each host result and failure into a message", () =>
			Effect.gen(function* () {
				assert.deepStrictEqual(
					yield* RunAnnotationAgent.make({ annotationId: "ok" }).effect,
					PromptAnnotationsPaneMessage.SucceededRunAnnotationAgent({ annotationId: "ok" }),
				);
				assert.deepStrictEqual(
					yield* RunAnnotationAgent.make({ annotationId: "no" }).effect,
					PromptAnnotationsPaneMessage.FailedRunAnnotationAgent({ annotationId: "no", reason: "Nothing to change" }),
				);
				assert.deepStrictEqual(
					yield* RunAnnotationAgent.make({ annotationId: "boom" }).effect,
					PromptAnnotationsPaneMessage.FailedRunAnnotationAgent({ annotationId: "boom", reason: "Runner offline" }),
				);
				assert.deepStrictEqual(
					yield* UndoAnnotationPatch.make({ annotationId: "a1", patchId: "p1" }).effect,
					PromptAnnotationsPaneMessage.FailedUndoAnnotationPatch({ annotationId: "a1", reason: "Failed to undo patch." }),
				);
			}));
	},
);
