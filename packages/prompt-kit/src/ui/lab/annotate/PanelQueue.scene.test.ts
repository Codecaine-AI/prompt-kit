import { checkPlaceIds, type PlaceTestElement } from "@codecaine-ai/design-system/place";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptEditRequest } from "../session/prompt-edit-session";
import { buildRequestQueue } from "../session/request-queue";
import { PanelQueue, PanelQueueEvents } from "./PanelQueue";

const node = (nodeId: string) => ({ kind: "prompt-node" as const, docId: "doc", nodeId });
const request = (alias: string, overrides: Partial<PromptEditRequest> = {}): PromptEditRequest => ({
	alias,
	annotationId: `ann-${alias}`,
	author: "you",
	status: "open",
	body: `Note ${alias}`,
	target: node("para-1"),
	...overrides,
});

const queueOf = (requests: PromptEditRequest[], applying = false) =>
	buildRequestQueue({ requests, proposals: [], applying });

const card = (alias: string) => Locator.attr("data-prompt-session-card", alias);
const apply = HtmlLocator.role("button", { name: "Apply queue" });

describe("PanelQueue", () => {
	it.effect("an empty queue says where notes come from, and Apply is off", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PanelQueue, { queue: queueOf([]), applying: false });
			s.expect(Locator.text("Nothing queued — Enter in a composer files here.")).toExist()
				.expect(Locator.text("Document")).toBeAbsent()
				.expect(apply).toBeDisabled()
				.expect(apply).toHaveAttribute("title", "Nothing queued")
				.expect(apply).toHaveText("Apply");
		}));

	it.effect("target and document notes sit in their own sections, labelled by target", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PanelQueue, {
				queue: queueOf([request("R1"), request("R2", { target: null, disposition: "global" }), request("R3", { target: node("list-1") })]),
				applying: false,
				targetLabels: { "para-1": "Intro" },
			});
			s.expect(Locator.attr("data-prompt-card-target", "R1")).toHaveText("Intro")
				.expect(Locator.attr("data-prompt-card-target", "R1")).toHaveAttribute("title", "para-1")
				.expect(Locator.attr("data-prompt-card-target", "R3")).toHaveText("list-1")
				.expect(Locator.attr("data-prompt-card-target", "R2")).toHaveText("document")
				.expect(Locator.text("Document")).toExist()
				.expect(apply).toBeDisabled(false)
				.expect(apply).toHaveAttribute("title", "Run the queued notes")
				.click(apply)
				.emitted(PanelQueueEvents.RequestedApply());
		}));

	it.effect("a running queue says so on Apply and marks the processing card", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PanelQueue, { queue: queueOf([request("R1")], true), applying: true });
			s.expect(apply).toHaveText("running…")
				.expect(apply).toHaveAttribute("title", "The queue is running")
				.expect(Locator.attr("data-prompt-card-state", "R1")).toHaveText("processing");
		}));

	it.effect("hovering a card lights its target, leaving clears it, and a click focuses it", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PanelQueue, { queue: queueOf([request("R1")]), applying: false });
			s.fire(card("R1"), "pointerenter", {})
				.emitted(PanelQueueEvents.RequestedHighlight({ nodeId: "para-1" }))
				.fire(card("R1"), "pointerleave", {})
				.emitted(PanelQueueEvents.RequestedHighlight({ nodeId: null }))
				.click(card("R1"))
				.emitted(PanelQueueEvents.RequestedFocusTarget({ nodeId: "para-1" }));
		}));

	it.effect("dismiss shows only when the session can dismiss, and reports the run id", () =>
		Effect.gen(function* () {
			const dismiss = HtmlLocator.role("button", { name: "Dismiss R1" });
			const without = yield* HtmlScene.make(PanelQueue, { queue: queueOf([request("R1")]), applying: false });
			without.expect(dismiss).toBeAbsent();
			const s = yield* HtmlScene.make(PanelQueue, { queue: queueOf([request("R1")]), applying: false, canDismiss: true });
			s.click(dismiss).emitted(PanelQueueEvents.RequestedDismiss({ runId: "ann-R1" }));
		}));

	it.effect("a waiting card shows its thread and sends a reply", () =>
		Effect.gen(function* () {
			const reply = HtmlLocator.role("textbox", { name: "Reply to unblock R1" });
			const s = yield* HtmlScene.make(PanelQueue, {
				queue: queueOf([request("R1", { status: "waiting", thread: [{ author: "agent", body: "Which tone?" }] })]),
				applying: false,
				canReply: true,
			});
			s.expect(Locator.attr("data-prompt-card-state", "R1")).toHaveText("waiting on you")
				.expect(Locator.text("agent · ")).toExist()
				.expect(Locator.text("Which tone?")).toExist()
				.type(reply, " Warmer ")
				.keydown(reply, "Enter")
				.emitted(PanelQueueEvents.RequestedReply({ alias: "R1", body: "Warmer" }))
				.expect(reply).toHaveValue("")
				.type(reply, "Again")
				.click(HtmlLocator.role("button", { name: "Rail reply to R1" }))
				.emitted(PanelQueueEvents.RequestedReply({ alias: "R1", body: "Again" }));
		}));

	it.effect("the document input files a global note and clears", () =>
		Effect.gen(function* () {
			const input = HtmlLocator.role("textbox", { name: "Message the whole prompt" });
			const s = yield* HtmlScene.make(PanelQueue, { queue: queueOf([]), applying: false, canFileGlobal: true });
			s.expect(Locator.text("Document")).toExist()
				.keydown(input, "Enter")
				.type(input, "Shorter")
				.keydown(input, "Enter")
				.emitted(PanelQueueEvents.RequestedFileGlobal({ body: "Shorter" }))
				.expect(input).toHaveValue("");
		}));

	it.effect("closed loops are records; only the most recent applied one can undo", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PanelQueue, {
				queue: queueOf([request("R1", { status: "applied" }), request("R2", { status: "applied" }), request("R3", { status: "declined" })]),
				applying: false,
				canUndo: true,
				undoableAlias: "R2",
			});
			const undoR1 = HtmlLocator.role("button", { name: "Undo R1" });
			s.expect(Locator.attr("data-prompt-session-record", "R1")).toHaveAttribute("data-prompt-record-state", "resolved")
				.expect(Locator.attr("data-prompt-session-record", "R3")).toHaveAttribute("data-prompt-record-state", "discarded")
				.expect(undoR1).toBeDisabled()
				.expect(undoR1).toHaveAttribute("title", "Undo R2 first — only the most recent applied change can be undone.")
				.click(HtmlLocator.role("button", { name: "Undo R2" }))
				.emitted(PanelQueueEvents.RequestedUndo({ alias: "R2" }))
				.click(Locator.attr("data-prompt-session-record", "R3"))
				.emitted(PanelQueueEvents.RequestedFocusTarget({ nodeId: "para-1" }));
		}));

	it.effect("each note row and closed record carries its annotation's place id; a note with no annotation has none", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PanelQueue, {
				queue: queueOf([
					request("R1"),
					request("A1", { annotationId: undefined, author: "agent" }),
					request("R2", { status: "applied" }),
				]),
				applying: false,
			});
			s.expect(card("R1")).toHaveAttribute("id", "annotation:ann-R1")
				.expect(card("A1")).toHaveAttributes({ id: false })
				.expect(Locator.attr("data-prompt-session-record", "R2")).toHaveAttribute("id", "annotation:ann-R2");
			assert.deepStrictEqual(checkPlaceIds(s.root as PlaceTestElement), []);
		}));

	it.effect("a reply typed for a request of one session does not show at the same alias of the next", () =>
		Effect.gen(function* () {
			const waiting = { queue: queueOf([request("R1", { status: "waiting" })]), applying: false, canReply: true, canFileGlobal: true };
			const reply = Locator.attr("aria-label", "Reply to unblock R1");
			const note = Locator.attr("aria-label", "Message the whole prompt");
			const s = yield* HtmlScene.make(PanelQueue, { ...waiting, sessionEpoch: 0 });
			s.type(reply, "For the first session").type(note, "A note for the document");
			s.props({ ...waiting, sessionEpoch: 1 });
			s.expect(reply).toHaveValue("").expect(note).toHaveValue("A note for the document");
			s.type(reply, "For the second").keydown(reply, "Enter");
			s.emitted(PanelQueueEvents.RequestedReply({ alias: "R1", body: "For the second" }));
		}));
});
