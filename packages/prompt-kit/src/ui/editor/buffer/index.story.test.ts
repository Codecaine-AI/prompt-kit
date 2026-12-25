import { Story } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptDocument } from "../../../document/nodes/types";
import { derivePrompt } from "./derive";
import {
	PromptFlowXml,
	PromptFlowXmlEvents,
	LocateRowCaret,
	PromptFlowXmlMessage as Message,
	WaitBeforeFlashEnd,
	type PromptFlowXmlProps,
} from "./index";
import { bullets, paragraph, parentProps, promptOf, section } from "./testing";

const twoParagraphs = () => promptOf(paragraph("p0", "Alpha"), paragraph("p1", "Beta"));
// 0 p0 "" | 1 gap | 2-4 l0 items | 5 gap | 6 <context> | 7 p2 | 8 </context>
const mixed = () =>
	promptOf(paragraph("p0", ""), bullets("l0", ["One", "Two", "Three"]), section("s0", "context", [paragraph("p2", "Inside")]));

type StoryOf = Story.Steps<typeof PromptFlowXml>;

/** Plays the parent: acknowledges the emitted events and writes back what they request. */
const parent = (s: StoryOf): ReadonlyArray<PromptFlowXmlEvents> => {
	const events = [...s.current.emitted];
	const [first, ...rest] = events;
	if (first === undefined) return events;
	s.emitted(first, ...rest);
	s.props(parentProps(s.current.props, events));
	return events;
};

const rowOf = (prompt: PromptDocument, nodeId: string): number =>
	derivePrompt(prompt).lines.findIndex((line) => line.nodeId === nodeId && line.editable);

const texts = (prompt: PromptDocument): ReadonlyArray<string> =>
	derivePrompt(prompt).lines.map((line) => line.text);

const changeOf = (events: ReadonlyArray<PromptFlowXmlEvents>) => {
	const change = events.find((event) => event._tag === "RequestedPromptChange");
	assert.isDefined(change);
	assert.strictEqual(change._tag, "RequestedPromptChange");
	return change as Extract<PromptFlowXmlEvents, { _tag: "RequestedPromptChange" }>;
};

const open = (props: PromptFlowXmlProps) => Story.make(PromptFlowXml, props);

describe("PromptFlowXml update", () => {
	it.effect("focusEdit clears the block selection and reports the edit target", () =>
		Effect.gen(function* () {
			const prompt = twoParagraphs();
			const s = yield* open({ prompt, selectedNodeId: "p0" });
			s.send(Message.ClickedRowBody({ row: rowOf(prompt, "p1"), shift: false }));
			s.emitted(
				PromptFlowXmlEvents.RequestedSelectNode({ nodeId: undefined }),
				PromptFlowXmlEvents.ChangedEditTarget({ nodeId: "p1" }),
			);
			assert.deepStrictEqual(s.model.editTarget, { nodeId: "p1", itemIndex: undefined, caret: "end", seq: 1 });
			// Without a selection, a caret move reports only the new target.
			s.props({ prompt, selectedNodeId: undefined });
			s.send(Message.ClickedRowBody({ row: rowOf(prompt, "p0"), shift: false }));
			s.emitted(PromptFlowXmlEvents.ChangedEditTarget({ nodeId: "p0" }));
		}));

	it.effect("commits keep their selection echo only outside a caret session", () =>
		Effect.gen(function* () {
			const prompt = twoParagraphs();
			const s = yield* open({ prompt });
			// Outside a session: the block menu's duplicate selects the copy.
			s.send(Message.RequestedDuplicateBlockMenu({ row: rowOf(prompt, "p0") }));
			const duplicated = changeOf(parent(s));
			assert.isString(duplicated.selectedNodeId);
			assert.notStrictEqual(duplicated.selectedNodeId, "p0");
			// Inside a session: typing never echoes a selection.
			const current = s.current.props.prompt;
			s.send(Message.ClickedRowBody({ row: rowOf(current, "p1"), shift: false }));
			parent(s);
			s.send(Message.UpdatedEditorText({ value: "Betas", selectionStart: 5, selectionEnd: 5 }));
			const typed = changeOf(parent(s));
			assert.strictEqual(typed.selectedNodeId, undefined);
			assert.strictEqual(typed.steps?.length, 1);
		}));

	it.effect("a clicked writing position stays local until its first edit, then commits with it", () =>
		Effect.gen(function* () {
			const prompt = twoParagraphs();
			const s = yield* open({ prompt });
			s.send(Message.ClickedInsertAtEnd());
			const [moved] = parent(s);
			assert.strictEqual(moved?._tag, "ChangedEditTarget");
			const pending = s.model.pendingInsertion;
			assert.isNotNull(pending);
			assert.strictEqual(pending?.base, prompt);
			// The document is unchanged: the parent saw no edit.
			assert.strictEqual(s.current.props.prompt, prompt);
			s.send(Message.UpdatedEditorText({ value: "Gamma", selectionStart: 5, selectionEnd: 5 }));
			const change = changeOf(parent(s));
			assert.deepStrictEqual(
				change.steps?.map((step) => step.op),
				["insert", "update"],
			);
			assert.deepStrictEqual(texts(s.current.props.prompt).filter((text) => text !== ""), ["Alpha", "Beta", "Gamma"]);
			assert.isNull(s.model.pendingInsertion);
		}));

	it.effect("leaving a clicked writing position drops it with no edit", () =>
		Effect.gen(function* () {
			const prompt = twoParagraphs();
			const s = yield* open({ prompt });
			s.send(Message.ClickedInsertAtEnd());
			parent(s);
			const seq = s.model.editTarget?.seq ?? -1;
			s.send(Message.BlurredEditor({ seq }));
			s.emitted(PromptFlowXmlEvents.ChangedEditTarget({ nodeId: undefined }));
			assert.isNull(s.model.pendingInsertion);
			assert.isNull(s.model.editTarget);
		}));

	it.effect("a stale blur from a replaced editor does not end the session", () =>
		Effect.gen(function* () {
			const prompt = twoParagraphs();
			const s = yield* open({ prompt });
			s.send(Message.ClickedRowBody({ row: rowOf(prompt, "p0"), shift: false }));
			parent(s);
			s.send(Message.ClickedRowBody({ row: rowOf(prompt, "p1"), shift: false }));
			parent(s);
			s.send(Message.BlurredEditor({ seq: 1 }));
			assert.strictEqual(s.model.editTarget?.nodeId, "p1");
		}));

	it.effect("`/` on an empty paragraph opens the slash session, its keys move and pick", () =>
		Effect.gen(function* () {
			const prompt = mixed();
			const s = yield* open({ prompt });
			s.send(Message.ClickedRowBody({ row: rowOf(prompt, "p0"), shift: false }));
			parent(s);
			s.send(Message.UpdatedEditorText({ value: "/", selectionStart: 1, selectionEnd: 1 }));
			parent(s);
			assert.deepStrictEqual(s.model.slash, { nodeId: "p0", itemIndex: undefined, query: "", selectedIndex: 0 });
			s.send(Message.UpdatedEditorText({ value: "/s", selectionStart: 2, selectionEnd: 2 }));
			parent(s);
			assert.strictEqual(s.model.slash?.query, "s");
			const keys = { shift: false, ctrl: false, alt: false, meta: false, selectionStart: 2, selectionEnd: 2 };
			s.send(Message.PressedEditorKey({ key: "ArrowDown", ...keys }));
			assert.strictEqual(s.model.slash?.selectedIndex, 1);
			s.send(Message.PressedEditorKey({ key: "Escape", ...keys }));
			assert.isNull(s.model.slash);
			// The editor stays open: Escape closed only the menu.
			assert.strictEqual(s.model.editTarget?.nodeId, "p0");
		}));

	it.effect("Enter in the slash session turns the paragraph into the chosen block", () =>
		Effect.gen(function* () {
			const prompt = mixed();
			const s = yield* open({ prompt });
			s.send(Message.ClickedRowBody({ row: rowOf(prompt, "p0"), shift: false }));
			parent(s);
			s.send(Message.UpdatedEditorText({ value: "/bul", selectionStart: 4, selectionEnd: 4 }));
			parent(s);
			assert.strictEqual(s.model.slash?.query, "bul");
			s.send(Message.PressedEditorKey({ key: "Enter", shift: false, ctrl: false, alt: false, meta: false, selectionStart: 4, selectionEnd: 4 }));
			const change = changeOf(parent(s));
			assert.strictEqual(change.selectedNodeId, undefined);
			assert.strictEqual(s.current.props.prompt.nodes[0]?.type, "bulletList");
			assert.isNull(s.model.slash);
			assert.deepStrictEqual(
				{ nodeId: s.model.editTarget?.nodeId, itemIndex: s.model.editTarget?.itemIndex },
				{ nodeId: "p0", itemIndex: 0 },
			);
		}));

	it.effect("Backspace right after a markdown conversion gives the marker back", () =>
		Effect.gen(function* () {
			const prompt = mixed();
			const s = yield* open({ prompt });
			s.send(Message.ClickedRowBody({ row: rowOf(prompt, "p0"), shift: false }));
			parent(s);
			s.send(Message.UpdatedEditorText({ value: "- ", selectionStart: 2, selectionEnd: 2 }));
			parent(s);
			assert.strictEqual(s.current.props.prompt.nodes[0]?.type, "bulletList");
			assert.strictEqual(s.model.undoMarker?.literal, "- ");
			s.send(Message.PressedEditorKey({ key: "Backspace", shift: false, ctrl: false, alt: false, meta: false, selectionStart: 0, selectionEnd: 0 }));
			changeOf(parent(s));
			const restored = s.current.props.prompt.nodes[0];
			assert.strictEqual(restored?.type, "paragraph");
			assert.deepStrictEqual(restored?.type === "paragraph" ? restored.content : [], ["- "]);
			assert.isNull(s.model.undoMarker);
		}));

	it.effect("a plain drag across two blocks selects the run, and Backspace removes it as one transaction", () =>
		Effect.gen(function* () {
			const prompt = twoParagraphs();
			const s = yield* open({ prompt });
			s.send(Message.PressedSurface({ row: 0, x: 10, y: 10 }));
			// Within the anchor unit the browser's own selection is the gesture.
			s.send(Message.MovedPress({ row: 0, clampedRow: 0, x: 20, y: 12 }));
			assert.deepStrictEqual(s.model.press, { _tag: "Select", anchorRow: 0, anchorUnitKey: "p0", active: false });
			s.send(Message.MovedPress({ row: 2, clampedRow: 2, x: 20, y: 60 }));
			s.emitted(PromptFlowXmlEvents.RequestedSelectNode({ nodeId: undefined }));
			assert.deepStrictEqual(s.model.structuralSelection, { parentId: null, kind: "blocks", start: 0, end: 1 });
			s.send(Message.ReleasedPress({ selection: null }));
			// The release click is swallowed: the run survives it.
			s.send(Message.ClickedSurface());
			assert.isNotNull(s.model.structuralSelection);
			assert.isFalse(s.model.suppressClick);
			assert.isTrue(s.subscriptions.some((key) => key.includes("keydown")));
			s.send(Message.PressedDocumentKey({ key: "Backspace", shift: false, ctrl: false, alt: false, meta: false, editable: false }));
			const change = changeOf(parent(s));
			assert.strictEqual(change.selectedNodeId, undefined);
			assert.deepStrictEqual(s.current.props.prompt.nodes, []);
			assert.isNull(s.model.structuralSelection);
		}));

	it.effect("shift-click on items extends an item range from the anchor", () =>
		Effect.gen(function* () {
			const prompt = mixed();
			const s = yield* open({ prompt });
			s.send(Message.ClickedRowEdge({ row: 2, edge: "start", shift: false }));
			parent(s);
			s.send(Message.ClickedRowText({ row: 4, x: 0, y: 0, shift: true }));
			parent(s);
			assert.deepStrictEqual(s.model.structuralSelection, { parentId: "l0", kind: "items", start: 0, end: 2 });
			assert.isNull(s.model.editTarget);
			// Escape on the document clears the run.
			s.send(Message.PressedDocumentKey({ key: "Escape", shift: false, ctrl: false, alt: false, meta: false, editable: false }));
			assert.isNull(s.model.structuralSelection);
		}));

	it.effect("typing on a selected block appends the key and opens the editor", () =>
		Effect.gen(function* () {
			const prompt = twoParagraphs();
			const s = yield* open({ prompt, selectedNodeId: "p1" });
			s.send(Message.PressedDocumentKey({ key: "x", shift: false, ctrl: false, alt: false, meta: false, editable: false }));
			const events = parent(s);
			assert.deepStrictEqual(
				events.map((event) => event._tag),
				["RequestedSelectNode", "RequestedPromptChange", "ChangedEditTarget"],
			);
			assert.strictEqual(changeOf(events).selectedNodeId, undefined);
			assert.deepStrictEqual(s.model.editTarget, { nodeId: "p1", itemIndex: undefined, caret: 5, seq: 1 });
			assert.include(texts(s.current.props.prompt), "Betax");
		}));

	it.effect("an edit target the document lost recovers to the last surviving caret", () =>
		Effect.gen(function* () {
			const prompt = twoParagraphs();
			const s = yield* open({ prompt });
			s.send(Message.ClickedRowBody({ row: rowOf(prompt, "p0"), shift: false }));
			parent(s);
			s.send(Message.UpdatedEditorText({ value: "Alph", selectionStart: 4, selectionEnd: 4 }));
			parent(s);
			s.send(Message.ClickedRowBody({ row: rowOf(s.current.props.prompt, "p1"), shift: false }));
			parent(s);
			// A host undo removes p1.
			s.props({ prompt: promptOf(paragraph("p0", "Alph")) });
			const key = s.subscriptions.find((candidate) => candidate.startsWith("recover-edit"));
			assert.isDefined(key);
			s.subscription(key ?? "", Message.LostEditTarget());
			s.emitted(PromptFlowXmlEvents.ChangedEditTarget({ nodeId: "p0" }));
			assert.deepStrictEqual(
				{ nodeId: s.model.editTarget?.nodeId, caret: s.model.editTarget?.caret },
				{ nodeId: "p0", caret: 4 },
			);
			assert.isFalse(s.subscriptions.some((candidate) => candidate.startsWith("recover-edit")));
		}));

	it.effect("the blur of an editor that a host undo removed leaves the caret to the recovery", () =>
		Effect.gen(function* () {
			const prompt = twoParagraphs();
			const s = yield* open({ prompt });
			s.send(Message.ClickedRowBody({ row: rowOf(prompt, "p0"), shift: false }));
			parent(s);
			s.send(Message.ClickedRowBody({ row: rowOf(prompt, "p1"), shift: false }));
			parent(s);
			const seq = s.model.editTarget?.seq ?? -1;
			// A host undo removes p1: the browser blurs the textarea as the patch removes it.
			s.props({ prompt: promptOf(paragraph("p0", "Alpha")) });
			s.send(Message.BlurredEditor({ seq }));
			assert.strictEqual(s.model.editTarget?.nodeId, "p1");
			const key = s.subscriptions.find((candidate) => candidate.startsWith("recover-edit"));
			s.subscription(key ?? "", Message.LostEditTarget());
			s.emitted(PromptFlowXmlEvents.ChangedEditTarget({ nodeId: "p0" }));
			assert.strictEqual(s.model.editTarget?.nodeId, "p0");
		}));

	it.effect.each([
		{ input: "text", message: Message.UpdatedEditorText({ value: "Alpha!", selectionStart: 6, selectionEnd: 6 }) },
		{ input: "Enter", message: Message.PressedEditorKey({ key: "Enter", shift: false, ctrl: false, alt: false, meta: false, selectionStart: 5, selectionEnd: 5 }) },
		{ input: "a paste", message: Message.CompletedReadEditorSelection({ text: "- One\n- Two", editor: { value: "Alpha", start: 5, end: 5 } }) },
		{ input: "a slash command", message: Message.PickedSlashCommand({ commandId: "section" }) },
	])("$input that comes after a new document, before its edit session ends, changes nothing", ({ input, message }) =>
		Effect.gen(function* () {
			const prompt = promptOf(paragraph("p0", input === "a slash command" ? "" : "Alpha"));
			const s = yield* open({ prompt, documentVersion: 0 });
			s.send(Message.ClickedRowBody({ row: 0, shift: false }));
			parent(s);
			if (input === "a slash command") {
				s.send(Message.UpdatedEditorText({ value: "/", selectionStart: 1, selectionEnd: 1 }));
				parent(s);
			}
			s.props({ prompt: promptOf(paragraph("p0", input === "a slash command" ? "/" : "A new text")), documentVersion: 1 });
			s.send(message);
			s.emitted(PromptFlowXmlEvents.ChangedEditTarget({ nodeId: undefined }));
			assert.isNull(s.model.editTarget);
			assert.isFalse(s.subscriptions.includes("replaced-document"));
		}));

	it.effect("an item drop that nests commits every step as ONE change, then flashes", () =>
		Effect.gen(function* () {
			const prompt = mixed();
			const s = yield* open({ prompt });
			s.send(
				Message.DroppedDrag({
					commit: { kind: "items", fromListId: "l0", fromIndex: 2, count: 1, target: { type: "nest", listId: "l0", parentItemIndex: 0 } },
					flashIds: ["l0-i2"],
				}),
			);
			const events = parent(s);
			assert.strictEqual(events.length, 1);
			const change = changeOf(events);
			assert.strictEqual(change.selectedNodeId, "l0");
			assert.isAbove(change.steps?.length ?? 0, 1);
			assert.deepStrictEqual(s.model.flashIds, ["l0-i2"]);
			s.expectExact(WaitBeforeFlashEnd);
			s.resolve(WaitBeforeFlashEnd, Message.CompletedWaitBeforeFlashEnd());
			assert.isNull(s.model.flashIds);
		}));

	it.effect("a block drop moves the block beside its target", () =>
		Effect.gen(function* () {
			const prompt = twoParagraphs();
			const s = yield* open({ prompt });
			s.send(Message.DroppedDrag({ commit: { kind: "block", sourceId: "p0", targetId: "p1", side: "after" }, flashIds: ["p0"] }));
			const change = changeOf(parent(s));
			assert.strictEqual(change.selectedNodeId, "p0");
			assert.deepStrictEqual(
				s.current.props.prompt.nodes.map((node) => node.id),
				["p1", "p0"],
			);
			s.resolve(WaitBeforeFlashEnd, Message.CompletedWaitBeforeFlashEnd());
		}));

	it.effect("a host undo of Enter puts the caret back where Enter was pressed", () =>
		Effect.gen(function* () {
			const before = promptOf(paragraph("p0", "AlphaBeta"));
			const s = yield* open({ prompt: before });
			s.send(Message.ClickedRowText({ row: 0, x: 0, y: 0, shift: false }));
			s.resolve(LocateRowCaret, Message.CompletedLocateRowCaret({ row: 0, offset: 5, selecting: false }));
			parent(s);
			s.send(Message.PressedEditorKey({ key: "Enter", shift: false, ctrl: false, alt: false, meta: false, selectionStart: 5, selectionEnd: 5 }));
			parent(s);
			assert.notStrictEqual(s.model.editTarget?.nodeId, "p0");
			s.props({ prompt: before });
			const key = s.subscriptions.find((candidate) => candidate.startsWith("recover-edit"));
			s.subscription(key ?? "", Message.LostEditTarget());
			parent(s);
			assert.deepStrictEqual(
				{ nodeId: s.model.editTarget?.nodeId, caret: s.model.editTarget?.caret },
				{ nodeId: "p0", caret: 5 },
			);
		}));

	it.effect("turning a block into a list from its menu places the caret and selects nothing", () =>
		Effect.gen(function* () {
			const prompt = twoParagraphs();
			const s = yield* open({ prompt });
			s.send(Message.RequestedConvertBlockMenu({ row: rowOf(prompt, "p0"), type: "bulletList" }));
			parent(s);
			assert.strictEqual(s.model.editTarget?.nodeId, "p0");
			assert.isUndefined(s.current.props.selectedNodeId);
		}));

	for (const order of ["press, then blur", "blur, then press"]) {
		it.effect(`a drag from a block selects from that block when the press drops an untouched paragraph (${order})`, () =>
			Effect.gen(function* () {
				const prompt = promptOf(paragraph("a", "A"), paragraph("b", "B"), paragraph("c", "C"));
				const s = yield* open({ prompt });
				s.send(Message.ClickedGap({ row: 2 }));
				parent(s);
				const lines = derivePrompt(s.model.pendingInsertion?.prompt as PromptDocument).lines;
				const row = lines.findIndex((line) => line.nodeId === "b" && line.editable);
				assert.strictEqual(row, 4);
				const steps = [
					() => s.send(Message.PressedSurface({ row, line: { nodeId: "b", itemId: undefined, role: "content" }, x: 0, y: 0 })),
					() => {
						s.send(Message.BlurredEditor({ seq: s.model.editTarget?.seq ?? -1 }));
						parent(s);
					},
				];
				for (const step of order === "press, then blur" ? steps : steps.reverse()) step();
				s.send(Message.MovedPress({ row: 0, clampedRow: 0, x: 0, y: 0 }));
				parent(s);
				assert.deepStrictEqual(s.model.structuralSelection, { parentId: null, kind: "blocks", start: 0, end: 1 });
			}));
	}
});
