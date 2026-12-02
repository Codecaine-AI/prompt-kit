// The editor's shared pieces: the insert vocabulary and its icons, the
// empty-flow view function, and the block changes as pure builders.
import type { Html } from "@effect/ui/html";
import { samePath } from "../../document/path";
import type { PromptBlockNode, PromptDocument } from "../../index";
import { Icon, type IconName } from "../icons";
import {
	type PromptBlockNodeType,
	type PromptEditorTreeEntry,
} from "./model";
import {
	duplicatePromptBlockNodeByIdWithStep,
	movePromptBlockNodeByIdWithStep,
	removePromptBlockNodeByIdWithStep,
	updatePromptBlockNodeByIdWithStep,
	type PromptStep,
} from "./transactions";
import type { PromptFlowChangeHandler } from "./types";

export type DropSide = "before" | "after";

/** An icon an insert option can show. */
export type InsertOptionIconName = IconName;

export type InsertOption = {
	readonly type: PromptBlockNodeType;
	readonly label: string;
	readonly icon: InsertOptionIconName;
};

/**
 * The insertable vocabulary: everything a prompt is authored from, and nothing
 * else. Prompt-kit still models `field`, `contextUsage`, `example`, and `raw` —
 * documents containing them keep rendering and editing — but they are not
 * offered as new blocks.
 *
 * Icons are chosen for an XML surface, not a Markdown one: no heading ranks, no
 * chat bubbles. `Braces` gives Section an open/close wrapper glyph (a section is
 * a `<tag>…</tag>` around children), `Type` says "plain text" without implying a
 * message, and `SquareCode` reads "a block of code" — the bare `</>` it replaces
 * reads as a tag on this surface, which is the Section idea, not the Code one.
 */
export const INSERT_OPTIONS: readonly InsertOption[] = [
	{ type: "paragraph", label: "Text", icon: "Type" },
	{ type: "section", label: "Section", icon: "Braces" },
	{ type: "bulletList", label: "Bullets", icon: "List" },
	{ type: "orderedList", label: "Steps", icon: "ListOrdered" },
	{ type: "codeBlock", label: "Code", icon: "SquareCode" },
];

/** Icon for an insertable block type, for surfaces that render their own rows. */
function insertOptionIcon(type: PromptBlockNodeType): InsertOptionIconName | undefined {
	return INSERT_OPTIONS.find((option) => option.type === type)?.icon;
}

/**
 * Draws an insert option's icon, given the option or its block type, with
 * `Icon` from `icons.ts`. Null for a type no option offers.
 */
export const InsertOptionIcon = <M>(
	h: Html.H<M>,
	of: PromptBlockNodeType | InsertOption,
	options: { readonly size?: number; readonly className?: string | undefined } = {},
) => {
	const name = typeof of === "string" ? insertOptionIcon(of) : of.icon;
	return name === undefined ? null : Icon(h, name, options);
};

/** One edit of the document: the next document, the node to select, and its steps. */
export interface PromptChange {
	readonly prompt: PromptDocument;
	readonly selectedNodeId: string | undefined;
	readonly steps: PromptStep[];
}

/** Removes `entry` and selects its next sibling, else its previous one, else its parent. */
export function removeBlockChange(
	prompt: PromptDocument,
	tree: readonly PromptEditorTreeEntry[],
	entry: PromptEditorTreeEntry,
): PromptChange | undefined {
	const result = removePromptBlockNodeByIdWithStep(prompt, entry.id);
	if (!result.step) return undefined;
	return { prompt: result.prompt, selectedNodeId: nextSelectionAfterRemove(tree, entry), steps: [result.step] };
}

/** Duplicates block `id` and selects the copy. */
export function duplicateBlockChange(prompt: PromptDocument, id: string): PromptChange | undefined {
	const result = duplicatePromptBlockNodeByIdWithStep(prompt, id);
	if (!result.step) return undefined;
	const insertedId = result.step.op === "insert" ? result.step.node.id : id;
	return { prompt: result.prompt, selectedNodeId: insertedId, steps: [result.step] };
}

/** Moves `sourceId` beside its sibling `targetId`, one step per position crossed. */
export function moveNearChange(
	prompt: PromptDocument,
	tree: readonly PromptEditorTreeEntry[],
	sourceId: string,
	targetId: string,
	side: DropSide,
): PromptChange | undefined {
	const source = tree.find((entry) => entry.id === sourceId);
	const target = tree.find((entry) => entry.id === targetId);
	if (!source || !target || source.id === target.id) return undefined;
	if (!samePath(source.parentPath, target.parentPath)) return undefined;

	const desiredIndex = target.index + (side === "after" ? 1 : 0);
	let nextPrompt = prompt;
	let currentIndex = source.index;
	let targetIndex = desiredIndex;
	const steps: PromptStep[] = [];

	if (source.index < desiredIndex) targetIndex -= 1;

	while (currentIndex < targetIndex) {
		const result = movePromptBlockNodeByIdWithStep(nextPrompt, source.id, "down");
		nextPrompt = result.prompt;
		if (result.step) steps.push(result.step);
		currentIndex += 1;
	}
	while (currentIndex > targetIndex) {
		const result = movePromptBlockNodeByIdWithStep(nextPrompt, source.id, "up");
		nextPrompt = result.prompt;
		if (result.step) steps.push(result.step);
		currentIndex -= 1;
	}

	return steps.length > 0 ? { prompt: nextPrompt, selectedNodeId: source.id, steps } : undefined;
}

/** Rewrites the node of `entry` with `updater`, and keeps it selected. */
function updateNodeChange(
	prompt: PromptDocument,
	entry: PromptEditorTreeEntry,
	updater: (node: PromptBlockNode) => PromptBlockNode,
): PromptChange | undefined {
	const result = updatePromptBlockNodeByIdWithStep(prompt, entry.id, updater);
	if (!result.step) return undefined;
	return { prompt: result.prompt, selectedNodeId: entry.id, steps: [result.step] };
}

/** `updateNodeChange`, handed to a change callback (the step producers' recorder). */
export function updateNode(
	prompt: PromptDocument,
	entry: PromptEditorTreeEntry,
	onPromptChange: PromptFlowChangeHandler,
	updater: (node: PromptBlockNode) => PromptBlockNode,
): void {
	const change = updateNodeChange(prompt, entry, updater);
	if (change) onPromptChange(change.prompt, change.selectedNodeId, change.steps);
}

const PaletteButton = <M>(h: Html.H<M>, option: InsertOption, onClick: M) =>
	h.button
		.attr("type", "button")
		.on("click", onClick)
		.class(
			"flex h-7 items-center gap-1.5 rounded-[var(--ds-radius-base)] px-2 text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground hover:bg-muted/50 hover:text-foreground",
		)
		.children(InsertOptionIcon(h, option, { size: 13 }), option.label);

const PALETTE_HEADING =
	"mr-1 text-[length:var(--ds-font-size-micro)] uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-muted-foreground";

/** The insert buttons: "Add" after the block, and "Inside" it when it takes children. */
const InsertPalette = <M>(
	h: Html.H<M>,
	{
		canInsertChild,
		onInsert,
		onInsertChild,
	}: {
		readonly canInsertChild: boolean;
		readonly onInsert: (type: PromptBlockNodeType) => M;
		readonly onInsertChild: (type: PromptBlockNodeType) => M;
	},
) =>
	h.div
		.class("w-fit max-w-full rounded-[var(--ds-radius-base)] border border-border bg-card p-2 shadow-[shadow:var(--ds-shadow-glass)]")
		.children(
			h.div
				.class("flex flex-wrap items-center gap-1")
				.children(
					h.span.class(PALETTE_HEADING).children("Add"),
					...INSERT_OPTIONS.map((option) => PaletteButton(h, option, onInsert(option.type)).key(option.type)),
				),
			canInsertChild &&
				h.div
					.class("mt-1.5 flex flex-wrap items-center gap-1 border-t border-border/70 pt-1.5")
					.children(
						h.span.class(PALETTE_HEADING).children("Inside"),
						...INSERT_OPTIONS.map((option) => PaletteButton(h, option, onInsertChild(option.type)).key(option.type)),
					),
		);

/** The empty document: a prompt to start, and the palette. */
export const EmptyFlow = <M>(h: Html.H<M>, { onInsert }: { readonly onInsert: (type: PromptBlockNodeType) => M }) =>
	h.div
		.class("rounded-[var(--ds-radius-base)] border border-dashed border-border bg-card/70 p-5")
		.children(
			h.p.class("mb-3 text-[length:var(--ds-font-size-ui-sm)] text-muted-foreground").children("Start with a block."),
			InsertPalette(h, { canInsertChild: false, onInsert, onInsertChild: onInsert }),
		);

export function canHaveChildren(node: PromptBlockNode): boolean {
	return (
		node.type === "section" ||
		node.type === "example" ||
		node.type === "contextUsage" ||
		node.type === "field"
	);
}

function nextSelectionAfterRemove(
	tree: readonly PromptEditorTreeEntry[],
	entry: PromptEditorTreeEntry,
): string | undefined {
	const nextSibling = tree.find(
		(candidate) => samePath(candidate.parentPath, entry.parentPath) && candidate.index === entry.index + 1,
	);
	if (nextSibling) return nextSibling.id;

	const previousSibling = tree.find(
		(candidate) => samePath(candidate.parentPath, entry.parentPath) && candidate.index === entry.index - 1,
	);
	if (previousSibling) return previousSibling.id;

	const parentEntry = tree.find((candidate) => samePath(candidate.path, entry.parentPath.slice(0, -1)));
	return parentEntry?.id;
}
