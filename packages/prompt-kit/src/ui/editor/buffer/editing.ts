// Slice: the editing surface's transitions, pure. Each one runs against a
// `Transition`: the Model of one `update` call as a draft, the surface derived
// from the Model and props the call started with, and the events and Commands
// the call issues, as data. React's handlers read render-time values (the
// document, the lines) and live refs (the pending insertion, whether an edit
// session is live); a transition reads the first from its `surface` and the
// second from its draft, so the rules port one to one.
import type { PromptDocument } from "../../../document/nodes/types";
import type { PromptBlockNode } from "../../../index";
import { samePath } from "../../../document/path";
import type { XmlLine } from "../../../document/render/line-model";
import type { EditCaret, EditTarget } from "../domain";
import { createPromptBlockTemplate, editableTextToInline, type PromptBlockNodeType } from "../model";
import { duplicateBlockChange, moveNearChange, removeBlockChange, type PromptChange } from "../shared";
import { moveBlocksStep, removeBlocksStep } from "../steps/block-run-steps";
import {
	duplicateListItemStep,
	getListById,
	moveListItemsAcrossStep,
	nestListItemStep,
	pasteListItemsStep,
	removeListItemStep,
	removeListItemsStep,
	removeListWithStep,
	unnestListItemStep,
} from "../steps/list-item-steps";
import { commitEdit, editorValueForLine, findUnnestLocation, retagSection } from "../steps/node-mutations";
import {
	convertBlockToParagraphStep,
	convertParagraphToStep,
	type ConvertParagraphTarget,
	type StructureStepResult,
} from "../steps/structure-steps";
import { autoformatParagraphLine, pasteParagraphLines } from "../steps/writing-steps";
import { resolveMarqueeSelection, sameIds, structuralSelectionRun } from "../structural-selection";
import { insertPromptBlockNodeWithStep, type PromptStep } from "../transactions";
import { resolveAutoformat, resolveLineAutoformat } from "./autoformat";
import { caretForLineClick, lineIndentLength } from "./click-caret";
import type { DropCommit } from "./drag-controller";
import { handleEditorKey, type EditorKeyContext, type EditorKeyEvent } from "./editor-keymap";
import { SLASH_COMMANDS, type SlashCommand, type SlashCommandId } from "./slash-commands";
import { advanceSlashSession, moveSlashSelection, selectedSlashCommand, shouldOpenSlash } from "./slash-session";
import { Surface, unitKeyOf, type PendingInsertion } from "./surface";
import type { PressedLine, PromptFlowXmlEvents, PromptFlowXmlModel, PromptFlowXmlProps } from "./index";

/** Pointer travel (px) past which a press on the structural selection becomes a body move. */
const CLICK_DRAG_THRESHOLD_PX = 4;
/** How long a dropped unit flashes. */
const DROP_FLASH_MILLIS = 220;
/** How many carets the edit-target recovery remembers. */
const CARET_RECOVERY_LIMIT = 100;

/** A Command the transition issues, as data: `index.ts` turns each into its definition. */
export type CommandRequest =
	| { readonly _tag: "LocateRowCaret"; readonly row: number; readonly x: number; readonly y: number }
	| { readonly _tag: "ResolveScrollerClick"; readonly y: number }
	| { readonly _tag: "ReadEditorSelection"; readonly text: string }
	| { readonly _tag: "ScrollBufferTo"; readonly top: number }
	| { readonly _tag: "WaitBeforeFlashEnd"; readonly millis: number };

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The key facts the textarea and the document report. */
interface KeyFacts {
	readonly key: string;
	readonly shift: boolean;
	readonly ctrl: boolean;
	readonly alt: boolean;
	readonly meta: boolean;
}

/** The selection a release mapped into one editable row: final carets in the row's value. */
export interface ReleasedSelection {
	readonly row: number;
	readonly from: number;
	readonly to: number;
}

/**
 * One `update` call as a draft. The surface is fixed at the call's start (React
 * read render-time values); `model` is the draft every transition writes.
 */
export class Transition {
	readonly start: PromptFlowXmlModel;
	readonly props: PromptFlowXmlProps;
	readonly surface: Surface;
	readonly model: Mutable<PromptFlowXmlModel>;
	readonly events: Array<PromptFlowXmlEvents> = [];
	readonly commands: Array<CommandRequest> = [];
	/** React's pendingInsertionRef: the valid pending insertion, set and cleared within the call. */
	pending: PendingInsertion | null;
	/** `focusEdit` ran in this call: a commit after it counts as in-session. */
	#focused = false;
	#clearedSelection = false;

	constructor(model: PromptFlowXmlModel, props: PromptFlowXmlProps) {
		this.start = model;
		this.props = props;
		this.surface = new Surface(model, props);
		this.model = { ...model };
		this.pending = this.surface.pending;
		// React's [prompt] effect: a selection the document no longer supports retires.
		this.model.structuralSelection = this.surface.structuralSelection;
	}

	get prompt(): PromptDocument {
		return this.surface.prompt;
	}

	get lines(): ReadonlyArray<XmlLine> {
		return this.surface.lines;
	}

	/**
	 * React's onPromptChange wrapper: the pending insertion rides in front of
	 * the first real edit, and the selection echo is suppressed while an edit
	 * session is live (caret-first).
	 */
	commit(prompt: PromptDocument, selectedNodeId: string | undefined, steps: ReadonlyArray<PromptStep> | undefined): void {
		const insertion = this.pending;
		this.pending = null;
		const live = this.start.editTarget !== null || this.#focused;
		this.events.push({
			_tag: "RequestedPromptChange",
			prompt,
			selectedNodeId: live ? undefined : selectedNodeId,
			steps: insertion && steps ? [insertion.step, ...steps] : steps,
		});
	}

	/** `commit` for a change builder's result, when it made one. */
	commitChange(change: PromptChange | undefined): void {
		if (change) this.commit(change.prompt, change.selectedNodeId, change.steps);
	}

	/** The change callback the step producers take. */
	readonly onPromptChange = (prompt: PromptDocument, selectedNodeId?: string, steps?: PromptStep[]): void =>
		this.commit(prompt, selectedNodeId, steps);

	/** React's onSelectNode. Called with no id it clears the selection, once per call. */
	selectNode(nodeId: string | undefined): void {
		if (nodeId === undefined) {
			if (this.#clearedSelection) return;
			this.#clearedSelection = true;
		}
		this.events.push({ _tag: "RequestedSelectNode", nodeId });
	}

	/** Issues a Command. */
	run(command: CommandRequest): void {
		this.commands.push(command);
	}

	/**
	 * The single entry point for putting the caret somewhere. CARET-FIRST: it
	 * never selects the block it lands in; it clears an existing block
	 * selection instead, retires the menus and the slash menu, and an item
	 * caret becomes the anchor the next shift-click extends from.
	 */
	focusEdit(target: EditTarget): void {
		const current = this.start.editTarget;
		if (current !== null && !this.#focused) {
			const recovery = [
				...this.model.caretRecovery,
				{ nodeId: current.nodeId, itemIndex: current.itemIndex, caret: this.#liveCaret() },
			];
			this.model.caretRecovery = recovery.length > CARET_RECOVERY_LIMIT ? recovery.slice(1) : recovery;
		}
		this.#focused = true;
		const seq = this.model.editSeq + 1;
		this.model.editSeq = seq;
		this.model.editTarget = { nodeId: target.nodeId, itemIndex: target.itemIndex, caret: target.caret, seq };
		this.model.lastCaret = null;
		this.model.menuNodeId = null;
		this.model.itemMenu = null;
		this.model.slash = null;
		this.model.structuralSelection = null;
		if (target.itemIndex !== undefined) this.model.itemAnchor = { listId: target.nodeId, index: target.itemIndex };
		if (this.props.selectedNodeId !== undefined) this.selectNode(undefined);
	}

	/** Where the caret of the current editor is: the last one an edit or a key reported, else the seated one. */
	#liveCaret(): number {
		if (this.model.lastCaret !== null) return this.model.lastCaret;
		const caret = this.start.editTarget?.caret;
		if (caret === undefined) return 0;
		if (typeof caret === "number") return caret;
		if (caret === "end") {
			const editing = this.surface.editingRow;
			return editing ? editorValueForLine(editing.line.node, editing.line).length : 0;
		}
		return caret[0];
	}

	/** Leaves editing (the keymap's `endEdit`). */
	endEdit(): void {
		this.model.editTarget = null;
	}

	/** The ids of the selected units, in the document the selection was made in. The same array while they stay the same. */
	#selectedUnitIds(): ReadonlyArray<string> {
		const selection = this.model.structuralSelection;
		const ids = selection === null ? [] : (structuralSelectionRun(this.prompt, selection)?.unitIds ?? []);
		return sameIds(ids, this.model.structuralUnitIds) ? this.model.structuralUnitIds : ids;
	}

	/**
	 * Finishes the call: a pending insertion the caret left is dropped (it never
	 * became an edit), and a change of the node holding the caret is reported.
	 */
	finish(): { readonly model: PromptFlowXmlModel; readonly events: ReadonlyArray<PromptFlowXmlEvents>; readonly commands: ReadonlyArray<CommandRequest> } {
		const pending = this.pending;
		const target = this.model.editTarget;
		this.model.pendingInsertion =
			pending !== null && target?.nodeId === pending.step.node.id ? pending : null;
		const { press } = this.model;
		if (pending !== null && this.model.pendingInsertion === null && press?._tag === "Select") {
			// The rows of the dropped insertion go away: the anchor keeps its line.
			this.model.press = { ...press, anchorRow: this.surface.savedRowAt(press.anchorRow) };
		}
		this.model.structuralUnitIds = this.#selectedUnitIds();
		const before = this.start.editTarget?.nodeId;
		const after = target?.nodeId;
		if (before !== after) this.events.push({ _tag: "ChangedEditTarget", nodeId: after });
		return { model: this.model, events: this.events, commands: this.commands };
	}
}

// ---------------------------------------------------------------------------
// Shared building blocks
// ---------------------------------------------------------------------------

/** Clears the selection, the caret, the menus and the structural run (a surface click). */
export function clearSurface(t: Transition): void {
	t.selectNode(undefined);
	t.model.editTarget = null;
	t.model.menuNodeId = null;
	t.model.itemMenu = null;
	t.model.structuralSelection = null;
}

/** Selects the block of a row that has no caret to give (React's onSelect). */
function selectRow(t: Transition, line: XmlLine): void {
	t.selectNode(line.nodeId);
	t.model.editTarget = null;
	t.model.menuNodeId = null;
	t.model.itemMenu = null;
	t.model.structuralSelection = null;
}

/** Opens the editor on an editable row (React's onStartEdit). */
function startEdit(t: Transition, line: XmlLine, caret: EditCaret): void {
	if (!line.editable) return;
	t.focusEdit({ nodeId: line.nodeId, itemIndex: line.itemIndex, caret });
}

/**
 * The release click of a gesture that just made a selection must not read as
 * a click: swallowed exactly once. Returns true when this click was swallowed.
 */
export function swallowedClick(t: Transition): boolean {
	if (!t.model.suppressClick) return false;
	t.model.suppressClick = false;
	return true;
}

/**
 * Shift-click on an item row: extend the item-range selection from the anchor
 * (the last item interacted with) to the clicked item. An anchor in another
 * list starts a fresh single-item range here. The range replaces the caret and
 * the single-node selection.
 */
function itemShiftClick(t: Transition, line: XmlLine): void {
	if (line.itemIndex === undefined) return;
	const anchor = t.model.itemAnchor;
	const anchorIndex = anchor && anchor.listId === line.nodeId ? anchor.index : line.itemIndex;
	t.model.itemAnchor = { listId: line.nodeId, index: anchorIndex };
	t.model.structuralSelection = {
		parentId: line.nodeId,
		kind: "items",
		start: Math.min(anchorIndex, line.itemIndex),
		end: Math.max(anchorIndex, line.itemIndex),
	};
	t.model.editTarget = null;
	t.model.menuNodeId = null;
	t.model.itemMenu = null;
	t.selectNode(undefined);
}

/** A just-converted section's tag, for pre-selecting the placeholder name. */
function sectionTagOf(nodes: ReadonlyArray<PromptBlockNode>, nodeId: string): string | undefined {
	for (const node of nodes) {
		if (node.id === nodeId && node.type === "section") return node.tag;
		const children =
			node.type === "section" || node.type === "example"
				? node.children
				: node.type === "field"
					? (node.children ?? [])
					: node.type === "contextUsage"
						? node.instructions
						: undefined;
		if (!children) continue;
		const found = sectionTagOf(children, nodeId);
		if (found !== undefined) return found;
	}
	return undefined;
}

/**
 * Commits a structural conversion (slash menu, markdown autoformat) and lands
 * the caret inside what it produced. A section the user just asked for is
 * unnamed, so the caret goes to its TAG with the placeholder name selected.
 */
function convertBlock(t: Transition, nodeId: string, target: ConvertParagraphTarget, text: string, language?: string): boolean {
	const result = convertParagraphToStep(t.prompt, nodeId, target, {
		content: editableTextToInline(text),
		...(language ? { language } : {}),
	});
	if (!result) return false;
	t.commit(result.prompt, result.focusNodeId, result.steps);
	if (target === "section") {
		const tag = sectionTagOf(result.prompt.nodes, nodeId) ?? "";
		t.focusEdit({ nodeId, caret: [0, tag.length] });
		return true;
	}
	t.focusEdit({ nodeId: result.focusNodeId ?? nodeId, itemIndex: result.focusItemIndex, caret: result.caretOffset ?? 0 });
	return true;
}

function applyWritingResult(t: Transition, result: StructureStepResult | null): boolean {
	if (!result?.steps.length || !result.focusNodeId) return false;
	// The caret goes into the block: the commit never selects it.
	t.commit(result.prompt, undefined, result.steps);
	t.focusEdit({ nodeId: result.focusNodeId, itemIndex: result.focusItemIndex, caret: result.caretOffset ?? 0 });
	return true;
}

/**
 * Puts a fresh block at `targetId` and the caret in it. A paragraph beside an
 * empty visible paragraph reuses it; a new paragraph is a pending insertion,
 * local until its first edit; any other block commits at once.
 */
export function insertAndEdit(
	t: Transition,
	type: PromptBlockNodeType,
	targetId: string | null,
	position: "before" | "after" | "child" = "after",
): void {
	const { surface } = t;
	// Reuse only a visible empty paragraph beside this sibling boundary. Never
	// search descendants: a blank section body is a different location.
	if (type === "paragraph" && position !== "child" && targetId) {
		const target = surface.entriesById.get(targetId);
		if (target) {
			const boundary = target.index + (position === "after" ? 1 : 0);
			const siblings = surface.derived.tree.filter((entry) => samePath(entry.parentPath, target.parentPath));
			const candidates = [boundary, boundary - 1].map((index) => siblings.find((entry) => entry.index === index));
			const empty = candidates.find(
				(entry) =>
					entry !== undefined &&
					entry.node.type === "paragraph" &&
					entry.node.content.every((part) => typeof part === "string" && part.length === 0) &&
					surface.lines.some((line, row) => line.nodeId === entry.id && line.editable && !surface.isReplacedRow(row)),
			);
			if (empty) {
				t.focusEdit({ nodeId: empty.id, caret: 0 });
				return;
			}
		}
	}
	const insertionPrompt = t.pending?.base ?? t.prompt;
	const node = createPromptBlockTemplate(type, insertionPrompt);
	if (node.type === "paragraph") node.content = [""];
	if (node.type === "section") node.children = [{ type: "paragraph", content: [""] }];
	if (node.type === "bulletList" || node.type === "orderedList") node.items = [{ type: "listItem", content: [""] }];
	const result = insertPromptBlockNodeWithStep(insertionPrompt, targetId, node, position);
	if (result.step?.op !== "insert" || !result.step.node.id) return;
	const inserted = result.step.node;
	const insertedId = result.step.node.id;
	t.focusEdit({
		nodeId: insertedId,
		...(inserted.type === "bulletList" || inserted.type === "orderedList" ? { itemIndex: 0 } : {}),
		caret: inserted.type === "section" ? [0, inserted.tag.length] : 0,
	});
	if (type === "paragraph" && position !== "child") {
		t.pending = { base: insertionPrompt, prompt: result.prompt, step: result.step };
	} else {
		t.pending = null;
		t.commit(result.prompt, insertedId, [result.step]);
	}
}

// ---------------------------------------------------------------------------
// Typing
// ---------------------------------------------------------------------------

/**
 * Every keystroke's resulting text, before it becomes a text commit. It feeds
 * an open slash menu, opens one, or names a markdown marker that turns the
 * block into something else. Anything else is ordinary typing.
 */
function changeEditorText(t: Transition, line: XmlLine, next: string, selectionStart: number | null): void {
	const entry = t.surface.entriesById.get(line.nodeId);
	if (!entry) return;
	// Typing anything retires a pending "take my marker back" offer.
	t.model.undoMarker = null;
	const previous = editorValueForLine(line.node, line);
	const commit = () => commitEdit(t.prompt, entry, line, next, t.onPromptChange);
	const slash = t.start.slash;

	if (slash !== null && slash.nodeId === line.nodeId && slash.itemIndex === line.itemIndex) {
		const session = advanceSlashSession(slash, next);
		// A retired menu leaves the text exactly as typed.
		t.model.slash = session
			? { nodeId: session.nodeId, itemIndex: session.itemIndex, query: session.query, selectedIndex: session.selectedIndex }
			: null;
		commit();
		return;
	}

	if (line.node.type === "paragraph" && shouldOpenSlash(previous, next)) {
		commit();
		t.model.slash = { nodeId: line.nodeId, itemIndex: undefined, query: next.slice(1), selectedIndex: 0 };
		return;
	}

	if (line.node.type === "paragraph" && line.role === "content") {
		const logical = resolveLineAutoformat(previous, next, selectionStart ?? next.length);
		if (logical && applyWritingResult(t, autoformatParagraphLine(t.prompt, line.nodeId, next, logical.start, logical.end))) {
			if (logical.start === 0 && logical.end === next.length) {
				t.model.undoMarker = { nodeId: line.nodeId, literal: next, seq: t.model.editSeq };
			}
			return;
		}
		const marker = resolveAutoformat(previous, next);
		if (marker && convertBlock(t, line.nodeId, marker.target, marker.rest, marker.language)) {
			t.model.undoMarker = { nodeId: line.nodeId, literal: next, seq: t.model.editSeq };
			return;
		}
	}

	commit();
}

/** `input` on the open editor. */
export function updatedEditorText(t: Transition, value: string, selectionStart: number | null): void {
	const editing = t.surface.editingRow;
	if (editing === null) return;
	t.model.lastCaret = selectionStart;
	changeEditorText(t, editing.line, value, selectionStart);
}

/**
 * Runs a chosen command on the block the `/` was typed in. The literal
 * `/query` text is dropped and the caret lands inside what the command made.
 */
function chooseSlashCommand(t: Transition, command: SlashCommand): void {
	const session = t.surface.slash;
	if (session === null) return;
	t.model.slash = null;
	const line = t.lines.find((candidate) => candidate.editable && candidate.nodeId === session.nodeId);
	const entry = t.surface.entriesById.get(session.nodeId);
	if (!line || !entry) return;
	if (command.type === "paragraph") {
		commitEdit(t.prompt, entry, line, "", t.onPromptChange);
		t.focusEdit({ nodeId: session.nodeId, caret: 0 });
		return;
	}
	convertBlock(t, session.nodeId, command.type as ConvertParagraphTarget, "");
}

/** The slash menu's `Picked`. */
export function pickedSlashCommand(t: Transition, commandId: SlashCommandId): void {
	const command = SLASH_COMMANDS.find((candidate) => candidate.id === commandId);
	if (command) chooseSlashCommand(t, command);
}

/**
 * Keys the slash menu owns while it is open: everything it claims is taken
 * before the editing keymap sees it, so Enter chooses a command rather than
 * splitting the line.
 */
function slashKey(t: Transition, event: EditorKeyEvent, line: XmlLine): boolean {
	const slash = t.surface.slash;
	if (slash === null || slash.nodeId !== line.nodeId) return false;
	if (slash.itemIndex !== line.itemIndex) return false;
	if (event.metaKey || event.ctrlKey || event.altKey) return false;
	switch (event.key) {
		case "ArrowDown":
		case "ArrowUp": {
			event.preventDefault();
			t.model.slash = { ...slash, selectedIndex: moveSlashSelection(slash, event.key === "ArrowDown" ? 1 : -1) };
			return true;
		}
		case "Enter":
		case "Tab": {
			event.preventDefault();
			const command = selectedSlashCommand(slash);
			if (command) chooseSlashCommand(t, command);
			else t.model.slash = null;
			return true;
		}
		case "Escape": {
			event.preventDefault();
			t.model.slash = null;
			return true;
		}
		default:
			return false;
	}
}

/**
 * Backspace on the caret a markdown conversion just placed puts the literal
 * marker back, instead of deleting the block the marker created.
 */
function markerUndo(t: Transition, event: EditorKeyEvent, line: XmlLine): boolean {
	const pending = t.start.undoMarker;
	if (!pending || event.key !== "Backspace") return false;
	if (event.metaKey || event.ctrlKey || event.altKey) return false;
	if (pending.nodeId !== line.nodeId || pending.seq !== t.start.editTarget?.seq) return false;
	if (event.currentTarget.value.length > 0 || event.currentTarget.selectionStart !== 0) return false;
	const result = convertBlockToParagraphStep(t.prompt, pending.nodeId, pending.literal);
	if (!result) return false;
	event.preventDefault();
	t.model.undoMarker = null;
	t.commit(result.prompt, pending.nodeId, result.steps);
	t.focusEdit({ nodeId: pending.nodeId, caret: result.caretOffset ?? "end" });
	return true;
}

/** The textarea's `keydown`, as its payload reports it. */
export interface EditorKeyFacts extends KeyFacts {
	readonly composing: boolean;
	readonly selectionStart: number | null;
	readonly selectionEnd: number | null;
}

/**
 * The textarea's whole key chain: the IME guard, the slash menu's keys, the
 * marker undo, the keymap, Escape (ends the session) and the Enter guard.
 * Returns whether the surface claims the key (its default is cancelled).
 */
export function pressEditorKey(t: Transition, facts: EditorKeyFacts): boolean {
	// Composition keys belong to the IME, including Enter confirming a candidate.
	if (facts.composing) return false;
	const editing = t.surface.editingRow;
	if (editing === null) return false;
	const { line, row } = editing;
	const metric = t.surface.metric(row);
	let claimed = false;
	const event: EditorKeyEvent = {
		key: facts.key,
		shiftKey: facts.shift,
		metaKey: facts.meta,
		ctrlKey: facts.ctrl,
		altKey: facts.alt,
		currentTarget: {
			value: editorValueForLine(line.node, line),
			selectionStart: facts.selectionStart,
			selectionEnd: facts.selectionEnd,
		},
		preventDefault: () => {
			claimed = true;
		},
		singleVisualLine: metric !== undefined && metric.lineHeight > 0 && metric.height <= metric.lineHeight * 1.5,
	};
	if (facts.selectionStart !== null) t.model.lastCaret = facts.selectionStart;
	if (slashKey(t, event, line)) return true;
	if (markerUndo(t, event, line)) return true;
	const context: EditorKeyContext = {
		lines: t.lines,
		entriesById: t.surface.entriesById,
		prompt: t.prompt,
		onPromptChange: t.onPromptChange,
		isReplacedRow: (row) => t.surface.isReplacedRow(row),
		moveEdit: (target) => t.focusEdit(target),
		endEdit: () => t.endEdit(),
	};
	handleEditorKey(event, line, context);
	if (claimed) return true;
	if (facts.key === "Escape") {
		// React blurred the editor and the blur ended the session.
		t.model.editTarget = null;
		t.model.slash = null;
		return true;
	}
	// Single-line rows swallow a bare Enter so it never injects a newline the model can't represent.
	const multiline = line.node.type === "raw" || line.node.type === "codeBlock";
	return facts.key === "Enter" && !multiline && !facts.shift;
}

/**
 * Only the editor that is still current may end the session on blur. A blur
 * that fires because a host update (undo) removed the editor's row is not the
 * user leaving: the edit-target recovery lands the caret, as React's layout
 * effect did before the blur's update applied.
 */
export function blurredEditor(t: Transition, seq: number): void {
	if (lostEditTarget(t.surface)) return;
	if (t.model.editTarget !== null && t.model.editTarget.seq === seq) t.model.editTarget = null;
	t.model.slash = null;
}

/** Whether the surface takes a paste into the open editor over: a multi-line or list paste into prose or an item. */
export function claimsPaste(surface: Surface, text: string): boolean {
	const editing = surface.editingRow;
	if (editing === null) return false;
	const { line } = editing;
	if (line.node.type !== "paragraph" && line.role !== "item") return false;
	const pasted = text.replace(/\r\n?/g, "\n");
	return pasted.includes("\n") || /^\s*(?:[-*+•] |\d+[.)] )/.test(pasted);
}

/**
 * Applies a claimed paste once the editor's value and selection are known:
 * items take a list paste, prose splits into paragraphs and lists. When React
 * would have left the paste to the browser (no step), the text goes in at the
 * selection as a plain edit.
 */
export function pasteIntoEditor(t: Transition, value: string, start: number, end: number, text: string): void {
	const editing = t.surface.editingRow;
	if (editing === null) return;
	const { line } = editing;
	const pasted = text.replace(/\r\n?/g, "\n");
	const before = value.slice(0, start);
	const after = value.slice(end);
	if (line.role === "item") {
		const result = pasteListItemsStep(t.prompt, line.nodeId, line.itemIndex ?? 0, before, pasted, after);
		if (result.step) {
			applyWritingResult(t, { ...result, steps: [result.step], focusNodeId: result.focusListId ?? line.nodeId });
			return;
		}
	} else if (line.node.type === "paragraph") {
		const lead = after ? pasted : pasted.replace(/\n$/, "");
		const result = pasteParagraphLines(t.prompt, line.nodeId, before + lead + after, before.length + lead.length);
		if (result && applyWritingResult(t, result)) return;
	}
	const next = before + pasted + after;
	const caret = before.length + pasted.length;
	changeEditorText(t, line, next, caret);
	if (t.model.editTarget !== null && t.model.editTarget.seq === t.start.editTarget?.seq) {
		// The browser would have left the caret after the pasted text.
		t.focusEdit({ nodeId: line.nodeId, itemIndex: line.itemIndex, caret });
	}
}

// ---------------------------------------------------------------------------
// Pointer: clicks on rows
// ---------------------------------------------------------------------------

/** RowText's click, once `LocateRowCaret` measured it. */
export function locatedRowCaret(t: Transition, row: number, offset: number | null, selecting: boolean): void {
	const line = t.lines[row];
	// A drag-release that left a native highlight is not a caret click.
	if (!line || selecting) return;
	if (!line.editable) {
		selectRow(t, line);
		return;
	}
	const sectionTag = line.role === "open" && line.node.type === "section";
	const prefix = line.role === "item" || sectionTag ? 0 : lineIndentLength(line);
	startEdit(t, line, offset === null ? "end" : caretForLineClick(line, offset, prefix));
}

/** A click on a row's text: a shift-click on an item extends the item range, anything else is measured first. */
export function clickedRowText(t: Transition, row: number, x: number, y: number, shift: boolean): void {
	const line = t.lines[row];
	if (!line) return;
	if (shift && line.role === "item") {
		itemShiftClick(t, line);
		return;
	}
	t.run({ _tag: "LocateRowCaret", row, x, y });
}

/** A bare hit on the body column's padding: past the end of the line. */
export function clickedRowBody(t: Transition, row: number, shift: boolean): void {
	const line = t.lines[row];
	if (!line) return;
	if (shift && line.role === "item") {
		itemShiftClick(t, line);
		return;
	}
	if (line.editable) startEdit(t, line, "end");
	else selectRow(t, line);
}

/** The item marker or `<` (start), `>` or the tag row's padding (end): a click at that edge of the value. */
export function clickedRowEdge(t: Transition, row: number, edge: "start" | "end", shift: boolean): void {
	const line = t.lines[row];
	if (!line) return;
	if (shift && line.role === "item") {
		itemShiftClick(t, line);
		return;
	}
	const editing = t.surface.editingRow;
	if (editing !== null && editing.row === row) return;
	startEdit(t, line, edge === "start" ? 0 : "end");
}

/**
 * A click on an item row outside its text, marker and grip (the gutter, bare
 * padding): a shift-click extends the item range, any other click is a
 * surface click (React's row capture handler, then the section's click).
 */
export function clickedItemRow(t: Transition, row: number, shift: boolean): void {
	const line = t.lines[row];
	if (shift && line?.role === "item") itemShiftClick(t, line);
	else clearSurface(t);
}

/** A gap row (or its insertion slot): write a paragraph before the block below. */
export function clickedGap(t: Transition, row: number): void {
	const line = t.lines[row];
	if (!line) return;
	insertAndEdit(t, "paragraph", line.nodeId, "before");
}

// ---------------------------------------------------------------------------
// Pointer: the press gesture (TrackPress facts)
// ---------------------------------------------------------------------------

/** The row that shows the pressed line now: `row` itself, unless rows above it went away since the press. */
function rowOfPressedLine(lines: ReadonlyArray<XmlLine>, row: number | null, hit: PressedLine): number | null {
	const isHit = (line: XmlLine | undefined) =>
		line !== undefined && line.nodeId === hit.nodeId && line.itemId === hit.itemId && line.role === hit.role;
	if (row === null || isHit(lines[row])) return row;
	const now = lines.findIndex(isHit);
	return now === -1 ? null : now;
}

/**
 * A plain press on the rows. On the structural selection's own rows it arms
 * the body move; anywhere else it arms the plain-drag object selection, which
 * stays inert until the pointer crosses a unit boundary.
 */
export function pressedSurface(
	t: Transition,
	shownRow: number | null,
	x: number,
	y: number,
	hit?: PressedLine | undefined,
): void {
	// A fresh press disarms a stale release-click swallow.
	t.model.suppressClick = false;
	const row = hit === undefined ? shownRow : rowOfPressedLine(t.lines, shownRow, hit);
	if (row === null || t.props.targeting === true) {
		t.model.press = null;
		return;
	}
	const range = t.surface.groupRowRange;
	if (range && row >= range.start && row <= range.end) {
		t.model.press = { _tag: "Move", startX: x, startY: y, row };
		return;
	}
	t.model.press = { _tag: "Select", anchorRow: row, anchorUnitKey: unitKeyOf(t.lines[row]), active: false };
}

/** The pointer moved while a press is down. */
export function movedPress(t: Transition, row: number, clampedRow: number, x: number, y: number): void {
	const press = t.model.press;
	if (press === null) return;
	if (press._tag === "Move") {
		if (Math.hypot(x - press.startX, y - press.startY) < CLICK_DRAG_THRESHOLD_PX) return;
		t.model.press = null;
		// The release click after a body drag must not clear the selection or land a caret.
		t.model.suppressClick = true;
		liftSelection(t, press.row, x, y);
		return;
	}
	// Once structural, travel past the document's ends clamps to the first or
	// last row; before that only a real row under the pointer can cross.
	const target = press.active ? clampedRow : row;
	if (target < 0) return;
	if (!press.active) {
		const unitKey = unitKeyOf(t.lines[target]);
		// Same unit (or no unit yet): the browser's own text selection is the live gesture.
		if (unitKey === null || unitKey === press.anchorUnitKey) return;
		// CROSSING a unit boundary turns the drag into an OBJECT selection: it
		// retires the caret and the menus and takes selection from the browser.
		t.model.press = { ...press, active: true };
		t.model.editTarget = null;
		t.model.menuNodeId = null;
		t.model.itemMenu = null;
		t.model.slash = null;
		// Its release click is swallowed so the surface click cannot clear the run.
		t.model.suppressClick = true;
		t.selectNode(undefined);
	}
	t.model.structuralSelection = resolveMarqueeSelection(t.prompt, t.lines, press.anchorRow, target);
}

/** The body move crossed its threshold: lift the selected run through the drag a handle grab uses. */
function liftSelection(t: Transition, row: number, x: number, y: number): void {
	const { blockGroup, itemGroup, derived } = t.surface;
	if (blockGroup) {
		const line = t.lines[row];
		const grabbedId = line && derived.nodeRanges.has(line.nodeId) ? line.nodeId : (blockGroup.blockIds[0] ?? "");
		requestDrag(t, x, y, true, {
			kind: "blockRun",
			parentId: blockGroup.parentId,
			fromIndex: blockGroup.fromIndex,
			count: blockGroup.count,
			blockIds: blockGroup.blockIds,
			grabbedId,
		});
		return;
	}
	if (itemGroup) {
		requestDrag(t, x, y, true, {
			kind: "item",
			listId: itemGroup.listId,
			itemId: derived.rowItemIds[row] ?? itemGroup.itemIds[0] ?? "",
			itemIndex: itemGroup.fromIndex,
			count: itemGroup.count,
			itemIds: itemGroup.itemIds,
		});
	}
}

/** The press ended. A structural run stays selected; a highlight in one row opens the editor on it. */
export function releasedPress(t: Transition, selection: ReleasedSelection | null): void {
	const press = t.model.press;
	t.model.press = null;
	if (press === null || press._tag === "Move" || press.active) return;
	if (selection === null) return;
	const line = t.lines[selection.row];
	if (!line?.editable) return;
	// The textarea owns the range now. `TrackPress` swallowed the release click
	// itself: it reaches the page before this message reaches `update`.
	t.focusEdit({ nodeId: line.nodeId, itemIndex: line.itemIndex, caret: [selection.from, selection.to] });
}

/** Escape mid-gesture abandons the band it painted so far. */
export function cancelledPress(t: Transition): void {
	const press = t.model.press;
	if (press === null || press._tag === "Move") return;
	t.model.press = null;
	if (press.active) {
		t.model.structuralSelection = null;
		t.model.suppressClick = false;
	}
}

// ---------------------------------------------------------------------------
// Handles, drags and drops
// ---------------------------------------------------------------------------

type DragSpec = NonNullable<PromptFlowXmlModel["dragRequest"]>["spec"];

function requestDrag(t: Transition, x: number, y: number, immediate: boolean, spec: DragSpec): void {
	const id = t.model.dragSeq + 1;
	t.model.dragSeq = id;
	t.model.dragRequest = { id, x, y, immediate, spec };
}

/**
 * A press on a block grip. Grabbing the handle of ANY unit inside the selected
 * run drags the whole run as one object (membership is positional); grabbing
 * an outside block retires the selection and drags just that block.
 */
export function pressedBlockHandle(t: Transition, row: number, x: number, y: number, button: number): void {
	const line = t.lines[row];
	if (!line || !t.surface.entriesById.has(line.nodeId)) return;
	const group = t.surface.blockGroup;
	if (group && row >= group.rowRange.start && row <= group.rowRange.end) {
		if (button === 0) {
			requestDrag(t, x, y, false, {
				kind: "blockRun",
				parentId: group.parentId,
				fromIndex: group.fromIndex,
				count: group.count,
				blockIds: group.blockIds,
				grabbedId: line.nodeId,
			});
		}
		return;
	}
	if (group) t.model.structuralSelection = null;
	if (button === 0) requestDrag(t, x, y, false, { kind: "block", nodeId: line.nodeId });
}

/**
 * A press on an item grip. Inside a selected block run it lifts the run;
 * grabbing a SELECTED item carries the whole item group; any other item
 * retires the group and drags just itself.
 */
export function pressedItemHandle(t: Transition, row: number, x: number, y: number, button: number): void {
	const line = t.lines[row];
	if (!line || line.itemId === undefined || line.itemIndex === undefined) return;
	const blockGroup = t.surface.blockGroup;
	if (blockGroup && row >= blockGroup.rowRange.start && row <= blockGroup.rowRange.end) {
		if (button === 0) {
			requestDrag(t, x, y, false, {
				kind: "blockRun",
				parentId: blockGroup.parentId,
				fromIndex: blockGroup.fromIndex,
				count: blockGroup.count,
				blockIds: blockGroup.blockIds,
				grabbedId: line.nodeId,
			});
		}
		return;
	}
	if (blockGroup) t.model.structuralSelection = null;
	const itemGroup = t.surface.itemGroup;
	if (
		itemGroup &&
		itemGroup.count > 1 &&
		itemGroup.listId === line.nodeId &&
		line.itemIndex >= itemGroup.fromIndex &&
		line.itemIndex < itemGroup.fromIndex + itemGroup.count
	) {
		if (button === 0) {
			requestDrag(t, x, y, false, {
				kind: "item",
				listId: itemGroup.listId,
				itemId: line.itemId,
				itemIndex: itemGroup.fromIndex,
				count: itemGroup.count,
				itemIds: itemGroup.itemIds,
			});
		}
		return;
	}
	t.model.structuralSelection = null;
	if (button === 0) {
		requestDrag(t, x, y, false, { kind: "item", listId: line.nodeId, itemId: line.itemId, itemIndex: line.itemIndex });
	}
}

/**
 * Commits a drop as ONE transaction. Item drops (same list, cross list, and
 * nest drops) collect their steps and commit once: the run lands, nest drops
 * then indent it, and a source list a cross-list move drained goes away.
 */
export function droppedDrag(t: Transition, commit: DropCommit | null, flashIds: ReadonlyArray<string>): void {
	t.model.drag = null;
	t.model.dropTarget = null;
	if (commit !== null) {
		switch (commit.kind) {
			case "block":
				t.commitChange(moveNearChange(t.prompt, t.surface.derived.tree, commit.sourceId, commit.targetId, commit.side));
				break;
			case "blockRun": {
				const result = moveBlocksStep(t.prompt, commit.parentId, commit.fromIndex, commit.count, commit.toSlot);
				if (result.steps.length > 0) t.commit(result.prompt, result.runIds[0], result.steps);
				break;
			}
			case "items":
				moveItems(t, commit.fromListId, commit.fromIndex, commit.count, commit.target);
				break;
		}
	}
	if (flashIds.length > 0) {
		t.model.flashIds = flashIds;
		t.run({ _tag: "WaitBeforeFlashEnd", millis: DROP_FLASH_MILLIS });
	}
}

function moveItems(
	t: Transition,
	fromListId: string,
	fromIndex: number,
	count: number,
	target: Extract<DropCommit, { kind: "items" }>["target"],
): void {
	const steps: Array<PromptStep> = [];
	// A nest drop first LANDS the run directly after its parent-to-be, then indents it.
	const toSlot = target.type === "slot" ? target.slot : target.parentItemIndex + 1;
	const moved = moveListItemsAcrossStep(t.prompt, fromListId, fromIndex, count, target.listId, toSlot);
	let doc = moved.prompt;
	steps.push(...moved.steps);
	if (target.type === "nest") {
		// Indent the landed run one item at a time: the first nest creates the
		// parent's child list, the rest append to it.
		const runStart = moved.focusItemIndex ?? toSlot;
		for (let offset = 0; offset < count; offset += 1) {
			const nested = nestListItemStep(doc, target.listId, runStart);
			if (!nested.step) break;
			doc = nested.prompt;
			steps.push(nested.step);
		}
	}
	// A source list drained by a cross-list move does not linger as an empty shell.
	if (steps.length > 0 && fromListId !== target.listId && getListById(doc, fromListId)?.items.length === 0) {
		const removal = removeListWithStep(doc, fromListId);
		if (removal.step) {
			doc = removal.prompt;
			steps.push(removal.step);
		}
	}
	if (steps.length > 0) t.commit(doc, target.listId, steps);
}

// ---------------------------------------------------------------------------
// Menus
// ---------------------------------------------------------------------------

/** The block menu's actions, by the row that opened it. */
export function blockMenuDuplicated(t: Transition, row: number): void {
	const line = t.lines[row];
	if (line) t.commitChange(duplicateBlockChange(t.prompt, line.nodeId));
}

export function blockMenuRemoved(t: Transition, row: number): void {
	const line = t.lines[row];
	const entry = line && t.surface.entriesById.get(line.nodeId);
	if (entry) t.commitChange(removeBlockChange(t.prompt, t.surface.derived.tree, entry));
}

export function blockMenuRetagged(t: Transition, row: number, tag: string): void {
	const line = t.lines[row];
	const entry = line && t.surface.entriesById.get(line.nodeId);
	if (entry) retagSection(t.prompt, entry, tag, t.onPromptChange);
}

export function blockMenuConverted(t: Transition, row: number, type: "bulletList" | "orderedList"): void {
	const line = t.lines[row];
	if (line) applyWritingResult(t, convertParagraphToStep(t.prompt, line.nodeId, type));
}

/** The item menu's actions: the same step producers the keymap uses, each closing the menu. */
export function itemMenuAction(t: Transition, row: number, action: "duplicate" | "indent" | "outdent" | "remove"): void {
	t.model.itemMenu = null;
	const line = t.lines[row];
	if (!line || line.itemIndex === undefined) return;
	const itemIndex = line.itemIndex;
	switch (action) {
		case "duplicate": {
			const result = duplicateListItemStep(t.prompt, line.nodeId, itemIndex);
			if (result.step) t.commit(result.prompt, line.nodeId, [result.step]);
			return;
		}
		case "indent": {
			if (itemIndex <= 0) return;
			const result = nestListItemStep(t.prompt, line.nodeId, itemIndex);
			if (result.step) t.commit(result.prompt, line.nodeId, [result.step]);
			return;
		}
		case "outdent": {
			const location = findUnnestLocation(t.prompt, line.nodeId, itemIndex);
			if (!location) return;
			const result = unnestListItemStep(
				t.prompt,
				location.outerListId,
				location.parentItemIndex,
				itemIndex,
				line.nodeId,
			);
			if (result.step) t.commit(result.prompt, location.outerListId, [result.step]);
			return;
		}
		case "remove": {
			// The keymap's empty-list rule: deleting a list's LAST item removes the list.
			const list = line.node;
			if ((list.type === "bulletList" || list.type === "orderedList") && list.items.length <= 1) {
				const removed = removeListWithStep(t.prompt, line.nodeId);
				if (removed.step) t.commit(removed.prompt, undefined, [removed.step]);
				return;
			}
			const result = removeListItemStep(t.prompt, line.nodeId, itemIndex);
			if (result.step) t.commit(result.prompt, line.nodeId, [result.step]);
			return;
		}
	}
}

/** Whether the item menu on `row` can indent: the item has a previous sibling. */
export const canItemIndent = (line: XmlLine): boolean => (line.itemIndex ?? 0) > 0;

/** Whether the item menu on `row` can outdent: the item's list is nested inside an item. */
export const canItemOutdent = (prompt: PromptDocument, line: XmlLine): boolean =>
	findUnnestLocation(prompt, line.nodeId, line.itemIndex ?? 0) !== undefined;

// ---------------------------------------------------------------------------
// The document's keys
// ---------------------------------------------------------------------------

/** The document key facts, with whether focus is in an editable control. */
export interface DocumentKeyFacts extends KeyFacts {
	readonly editable: boolean;
}

/** Typing on a selected block (with no editor open) drops into the editor with the key applied. */
function typedOnSelection(surface: Surface, facts: DocumentKeyFacts): XmlLine | undefined {
	const activeId = surface.props.selectedNodeId;
	if (activeId === undefined || surface.model.editTarget !== null) return undefined;
	if (facts.meta || facts.ctrl || facts.alt || facts.key.length !== 1 || facts.editable) return undefined;
	const line = surface.lines.find((candidate) => candidate.editable && candidate.nodeId === activeId);
	return line && surface.entriesById.has(line.nodeId) ? line : undefined;
}

/** The structural selection's keys: Escape clears it, Backspace or Delete removes the run. */
function selectionKey(surface: Surface, facts: DocumentKeyFacts): "clear" | "delete" | undefined {
	if (surface.structuralSelection === null || surface.model.editTarget !== null) return undefined;
	if (facts.meta || facts.ctrl || facts.alt) return undefined;
	if (facts.key === "Escape") return "clear";
	if ((facts.key === "Backspace" || facts.key === "Delete") && !facts.editable) return "delete";
	return undefined;
}

/** Whether the document listener claims a key: one of its three uses applies. */
export function claimsDocumentKey(surface: Surface, facts: DocumentKeyFacts): boolean {
	return (
		(surface.model.itemMenu !== null && facts.key === "Escape") ||
		selectionKey(surface, facts) !== undefined ||
		typedOnSelection(surface, facts) !== undefined
	);
}

/** Whether the document listener is needed at all. */
export function listensForDocumentKeys(surface: Surface): boolean {
	const noEditor = surface.model.editTarget === null;
	return (
		surface.model.itemMenu !== null ||
		(noEditor && surface.structuralSelection !== null) ||
		(noEditor && surface.props.selectedNodeId !== undefined)
	);
}

/**
 * Deletes the selected run as ONE transaction: an item run removes those items
 * (all of them removes the list), a block run removes the blocks.
 */
function deleteStructuralSelection(t: Transition): void {
	const selection = t.surface.structuralSelection;
	if (!selection) return;
	const run = structuralSelectionRun(t.prompt, selection);
	if (!run) return;
	if (run.kind === "items" && run.parentId !== null) {
		if (run.count >= run.unitTotal) {
			const removed = removeListWithStep(t.prompt, run.parentId);
			if (!removed.step) return;
			t.commit(removed.prompt, undefined, [removed.step]);
		} else {
			const result = removeListItemsStep(t.prompt, run.parentId, run.fromIndex, run.count);
			if (!result.step) return;
			t.commit(result.prompt, run.parentId, [result.step]);
		}
	} else {
		const result = removeBlocksStep(t.prompt, run.parentId, run.fromIndex, run.count);
		if (result.steps.length === 0) return;
		t.commit(result.prompt, undefined, result.steps);
	}
	t.model.structuralSelection = null;
	t.selectNode(undefined);
}

/** A key the document listener claimed. */
export function pressedDocumentKey(t: Transition, facts: DocumentKeyFacts): void {
	const surface = t.surface;
	if (surface.model.itemMenu !== null && facts.key === "Escape") t.model.itemMenu = null;
	const selection = selectionKey(surface, facts);
	if (selection === "clear") t.model.structuralSelection = null;
	if (selection === "delete") deleteStructuralSelection(t);
	const line = typedOnSelection(surface, facts);
	if (line === undefined) return;
	// The character is APPENDED: a stray key must never silently destroy a
	// block's text. The caret goes first, so the commit counts as in-session.
	const next = editorValueForLine(line.node, line) + facts.key;
	t.focusEdit({ nodeId: line.nodeId, itemIndex: line.itemIndex, caret: next.length });
	changeEditorText(t, line, next, null);
}

// ---------------------------------------------------------------------------
// Edit-target recovery
// ---------------------------------------------------------------------------

/** The rows a recovered caret can go to: a row behind a staged proposal draws no editor. */
const drawnLines = (surface: Surface): ReadonlyArray<XmlLine> => surface.lines.filter((_, row) => !surface.isReplacedRow(row));

/** Whether a caret target names an editable row of `lines`. */
function targetExists(lines: ReadonlyArray<XmlLine>, target: { readonly nodeId: string; readonly itemIndex?: number | undefined }): boolean {
	return lines.some(
		(line) =>
			line.nodeId === target.nodeId &&
			line.editable &&
			(target.itemIndex === undefined ? line.role !== "item" : line.role === "item" && line.itemIndex === target.itemIndex),
	);
}

/** Whether the edit target names no editable row: undo or a new document removed it. */
export function lostEditTarget(surface: Surface): boolean {
	const target = surface.model.editTarget;
	return target !== null && !targetExists(surface.lines, target);
}

/** The parent replaced the document: the edit session ends, and no caret of the old document is remembered. */
export function replacedDocument(t: Transition): void {
	t.model.documentVersion = t.props.documentVersion;
	t.endEdit();
	t.model.caretRecovery = [];
	t.model.slash = null;
	t.model.undoMarker = null;
}

/**
 * Restores the most recent surviving caret, else the first editable row, else
 * ends the session.
 */
export function recoverEditTarget(t: Transition): void {
	if (!lostEditTarget(t.surface)) return;
	const lines = drawnLines(t.surface);
	const recovered = [...t.model.caretRecovery].reverse().find((target) => targetExists(lines, target));
	if (recovered) {
		t.focusEdit(recovered);
		return;
	}
	const first = lines.find((line) => line.editable);
	if (first) t.focusEdit({ nodeId: first.nodeId, itemIndex: first.itemIndex, caret: 0 });
	else t.model.editTarget = null;
}
