// Slice: the lab's undoable draft as plain data, for the lab's Model. It is
// createPromptLabHistory (./prompt-lab-history) without the object: the same
// two edit channels on one undo stack (block steps, and title/description
// patches), the same save baseline that undo survives. Each function returns
// the next history, or the same one when nothing changed.
import { Schema } from "effect";
import { canonicalizePrompt } from "../../../document/canonical";
import { ensurePromptNodeIds } from "../../../document/nodes/ids";
import type { ListItemNode, PromptBlockNode, PromptDocument as PromptDocumentType } from "../../../document/nodes/types";
import { PromptDocument } from "../../domain/PromptDocument";
import { PromptSteps } from "../../editor/domain";
import { applySteps, revertSteps, type PromptStep } from "../../editor/transactions";

const DraftMeta = Schema.Struct({
	title: Schema.optional(Schema.String),
	description: Schema.optional(Schema.String),
});
type DraftMeta = typeof DraftMeta.Type;

const DraftEntry = Schema.Union([
	Schema.TaggedStruct("Steps", { steps: PromptSteps }),
	Schema.TaggedStruct("Meta", { before: DraftMeta, after: DraftMeta }),
]);
type DraftEntry = typeof DraftEntry.Type;

export const DraftHistory = Schema.Struct({
	/** The current draft. Every node has an id. */
	present: PromptDocument,
	undo: Schema.Array(DraftEntry),
	redo: Schema.Array(DraftEntry),
	/** The canonical text of the saved baseline. */
	savedCanonical: Schema.String,
});
export type DraftHistory = typeof DraftHistory.Type;

const canonicalByDocument = new WeakMap<PromptDocumentType, string>();

/** The canonical text of a document, computed once per document object. */
const canonicalOf = (prompt: PromptDocumentType): string => {
	let text = canonicalByDocument.get(prompt);
	if (text === undefined) {
		text = canonicalizePrompt(prompt);
		canonicalByDocument.set(prompt, text);
	}
	return text;
};

const itemHasIds = (item: ListItemNode): boolean =>
	item.id !== undefined && (item.children === undefined || item.children.every(blockHasIds));

const blockHasIds = (node: PromptBlockNode): boolean => {
	if (node.id === undefined) return false;
	switch (node.type) {
		case "section":
		case "example":
			return node.children.every(blockHasIds);
		case "bulletList":
		case "orderedList":
			return node.items.every(itemHasIds);
		case "field":
			return node.children === undefined || node.children.every(blockHasIds);
		case "contextUsage":
			return node.instructions.every(blockHasIds);
		default:
			return true;
	}
};

/** `prompt` with an id on every node: the same object when none is missing. */
export const withNodeIds = (prompt: PromptDocumentType): PromptDocumentType =>
	prompt.nodes.every(blockHasIds) ? prompt : ensurePromptNodeIds(prompt);

const metaOf = (prompt: PromptDocumentType): DraftMeta => ({ title: prompt.title, description: prompt.description });

const withMeta = (prompt: PromptDocumentType, meta: DraftMeta): PromptDocumentType => {
	const next = { ...prompt } as PromptDocumentType & Record<string, unknown>;
	if (meta.title === undefined) delete next["title"];
	else next.title = meta.title;
	if (meta.description === undefined) delete next["description"];
	else next.description = meta.description;
	return next;
};

/** A clean history of `base`: nothing to undo, and `base` is the saved baseline. */
export const startDraftHistory = (base: PromptDocumentType): DraftHistory => {
	const present = ensurePromptNodeIds(base);
	return { present, undo: [], redo: [], savedCanonical: canonicalOf(present) };
};

/**
 * Commits block-edit steps. `next` is the document the editor made with them:
 * the history takes it as the draft, so the editor's own derived values for
 * that document are reused. Without it the steps are applied here.
 */
export const commitDraftSteps = (
	history: DraftHistory,
	steps: ReadonlyArray<PromptStep>,
	next?: PromptDocumentType,
): DraftHistory => {
	if (steps.length === 0) return history;
	const present = withNodeIds(next ?? applySteps(history.present, [...steps]));
	return { ...history, present, undo: [...history.undo, { _tag: "Steps", steps }], redo: [] };
};

/** Commits a title or description change. */
export const commitDraftMeta = (
	history: DraftHistory,
	patch: { readonly title?: string | undefined; readonly description?: string | undefined },
): DraftHistory => {
	const before = metaOf(history.present);
	const after: DraftMeta = { ...before, ...patch };
	if (before.title === after.title && before.description === after.description) return history;
	return {
		...history,
		present: withMeta(history.present, after),
		undo: [...history.undo, { _tag: "Meta", before, after }],
		redo: [],
	};
};

export const undoDraft = (history: DraftHistory): DraftHistory => {
	const entry = history.undo[history.undo.length - 1];
	if (entry === undefined) return history;
	const present =
		entry._tag === "Steps" ? revertSteps(history.present, [...entry.steps]) : withMeta(history.present, entry.before);
	return { ...history, present, undo: history.undo.slice(0, -1), redo: [...history.redo, entry] };
};

export const redoDraft = (history: DraftHistory): DraftHistory => {
	const entry = history.redo[history.redo.length - 1];
	if (entry === undefined) return history;
	// The steps hold the edit before ids were given out: the same document gets the same ids again.
	const present =
		entry._tag === "Steps" ? withNodeIds(applySteps(history.present, [...entry.steps])) : withMeta(history.present, entry.after);
	return { ...history, present, undo: [...history.undo, entry], redo: history.redo.slice(0, -1) };
};

/** True when the draft differs from the saved baseline. */
export const isDraftDirty = (history: DraftHistory): boolean => canonicalOf(history.present) !== history.savedCanonical;

/** True when two documents have the same canonical text. */
export const sameDraft = (a: PromptDocumentType, b: PromptDocumentType): boolean => canonicalOf(a) === canonicalOf(b);

/** True when `prompt` is the saved baseline. */
export const isSavedBaseline = (history: DraftHistory, prompt: PromptDocumentType): boolean =>
	canonicalOf(prompt) === history.savedCanonical;

/** Moves the saved baseline to `saved`, by default the current draft. Undo history survives. */
export const markDraftSaved = (history: DraftHistory, saved: PromptDocumentType = history.present): DraftHistory => {
	const savedCanonical = canonicalOf(saved);
	return savedCanonical === history.savedCanonical ? history : { ...history, savedCanonical };
};
