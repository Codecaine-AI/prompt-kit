// Slice: the values the editing surface derives from one document, cached by
// the document's identity. React memoized these by prompt identity; here one
// WeakMap entry per document serves `update`, `view`, the Mounts and the host,
// so a keystroke builds the line model and the editor model once.
import type { PromptDocument } from "../../../document/nodes/types";
import { buildXmlLineModel, type XmlLine } from "../../../document/render/line-model";
import {
	createPromptEditorModel,
	createPromptEditorTree,
	type PromptEditorModel,
	type PromptEditorTreeEntry,
} from "../model";
import { registerNestedLists } from "../steps/node-mutations";
import {
	computeGuides,
	computeItemRanges,
	computeLandmarks,
	computeNodeRanges,
	type Guide,
	type NodeRange,
} from "./node-geometry";
import { outlineSectionLabel, type OutlineSection } from "./SectionOutline";

/** The editor model of each document a host asked for, by the document and by the model's normalized document. */
const modelByPrompt = new WeakMap<PromptDocument, PromptEditorModel>();

/**
 * Everything the surface derives from one document. Each field is computed on
 * first read and kept for the life of the document object.
 */
export class PromptDerived {
	readonly prompt: PromptDocument;
	#tree: PromptEditorTreeEntry[] | undefined;
	#lines: readonly XmlLine[] | undefined;
	#entriesById: Map<string, PromptEditorTreeEntry> | undefined;
	#nodeRanges: Map<string, NodeRange> | undefined;
	#itemRanges: Map<string, NodeRange> | undefined;
	#rowItemIds: ReadonlyArray<string | undefined> | undefined;
	#guides: Guide[] | undefined;
	#landmarkRows: Set<number> | undefined;
	#sections: OutlineSection[] | undefined;

	constructor(prompt: PromptDocument) {
		this.prompt = prompt;
	}

	/**
	 * The block tree. The document must carry node ids, as the editor model's
	 * does. A host that already built the editor model of this document
	 * (`promptEditorModelFor`) shares its tree: the walk runs once.
	 */
	get tree(): PromptEditorTreeEntry[] {
		return (this.#tree ??= modelByPrompt.get(this.prompt)?.tree ?? createPromptEditorTree(this.prompt));
	}

	/** The XML line model's rows: one per rendered line. */
	get lines(): readonly XmlLine[] {
		return (this.#lines ??= buildXmlLineModel(this.prompt, { variables: undefined }).lines);
	}

	/**
	 * Tree entries by id, plus lightweight entries for lists nested in list
	 * items: the tree does not walk them, but the line model renders their rows.
	 */
	get entriesById(): ReadonlyMap<string, PromptEditorTreeEntry> {
		if (this.#entriesById === undefined) {
			const map = new Map<string, PromptEditorTreeEntry>();
			for (const entry of this.tree) map.set(entry.id, entry);
			for (const entry of this.tree) registerNestedLists(entry, map);
			this.#entriesById = map;
		}
		return this.#entriesById;
	}

	/** The start and end row of each node. */
	get nodeRanges(): Map<string, NodeRange> {
		return (this.#nodeRanges ??= computeNodeRanges(this.lines));
	}

	/** The start and end row of each list item: its marker row and nested child rows. */
	get itemRanges(): Map<string, NodeRange> {
		return (this.#itemRanges ??= computeItemRanges(this.lines));
	}

	/** The innermost list item that owns each row, or undefined. */
	get rowItemIds(): ReadonlyArray<string | undefined> {
		if (this.#rowItemIds === undefined) {
			const lineCount = this.lines.length;
			const owners: Array<string | undefined> = new Array(lineCount);
			const starts: number[] = new Array(lineCount).fill(-1);
			for (const [itemId, range] of this.itemRanges) {
				for (let index = range.start; index <= range.end; index += 1) {
					// Innermost wins: the latest-starting containing extent.
					if (range.start >= (starts[index] ?? -1)) {
						starts[index] = range.start;
						owners[index] = itemId;
					}
				}
			}
			this.#rowItemIds = owners;
		}
		return this.#rowItemIds;
	}

	/** Bracket-style indent guides: one per container, from its open row to its close row. */
	get guides(): Guide[] {
		return (this.#guides ??= computeGuides(this.lines, this.nodeRanges));
	}

	/** Rows that open a top-level section. */
	get landmarkRows(): Set<number> {
		return (this.#landmarkRows ??= computeLandmarks(this.lines));
	}

	/** The outline: one entry per top-level open tag and per depth-1 container. */
	get sections(): OutlineSection[] {
		if (this.#sections === undefined) {
			const result: OutlineSection[] = [];
			const seen = new Set<string>();
			this.lines.forEach((line, index) => {
				if (line.role !== "open" || line.depth > 1) return;
				if (seen.has(line.nodeId)) return;
				seen.add(line.nodeId);
				result.push({ row: index, nodeId: line.nodeId, label: outlineSectionLabel(line), depth: line.depth });
			});
			this.#sections = result;
		}
		return this.#sections;
	}
}

const derivedByPrompt = new WeakMap<PromptDocument, PromptDerived>();

/** The derived values of `prompt`, built once per document object. */
export function derivePrompt(prompt: PromptDocument): PromptDerived {
	let derived = derivedByPrompt.get(prompt);
	if (derived === undefined) {
		derived = new PromptDerived(prompt);
		derivedByPrompt.set(prompt, derived);
	}
	return derived;
}

/**
 * The editor model of `prompt` (tree, rendering, validation), built once per
 * document object. Hosts that need the full model read it here, so the model
 * is not rebuilt for each consumer on a keystroke.
 */
export function promptEditorModelFor(prompt: PromptDocument): PromptEditorModel {
	let model = modelByPrompt.get(prompt);
	if (model === undefined) {
		model = createPromptEditorModel(prompt);
		modelByPrompt.set(prompt, model);
		// The model's own document is the normalized one: it maps to the same model.
		if (model.prompt !== prompt) modelByPrompt.set(model.prompt, model);
	}
	return model;
}
