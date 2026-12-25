import type {
	BulletListNode,
	ListItemNode,
	OrderedListNode,
	PromptBlockNode,
	PromptDocument,
	PromptInline,
} from "../../../index";
import {
	getPromptBlockNodeById,
	editableTextToInline,
	ensurePromptNodeIds,
	inlineToEditableText,
	keepInlineDetails,
	reparseInline,
} from "../model";
import {
	assignListItemIds,
	collectPromptIds,
	nextPromptNodeId,
} from "../../../document/nodes/ids";
import { duplicateListItem } from "../duplicate-node";
import {
	removePromptBlockNodeByIdWithStep,
	updatePromptBlockNodeByIdWithStep,
	type PromptStep,
} from "../transactions";

/**
 * List-item operations compose as UPDATE steps on the *containing list node*,
 * routed through `updatePromptBlockNodeByIdWithStep`. That wrapper diffs the
 * whole node before/after and emits a single invertible `update` step keyed by
 * the list's id, so add / remove / nest / un-nest all undo and redo as one
 * logical action and keep flowing through the same transaction log as every
 * other editor mutation.
 *
 * None of these helpers touch the document directly — they hand a pure updater
 * to the step wrapper and return its `{ prompt, step }` result. A caller with a
 * multi-step logical action (e.g. Notion "Enter": commit text + insert item)
 * collects the returned steps and commits them together as one transaction.
 */

type ListNode = BulletListNode | OrderedListNode;

function isListNode(node: PromptBlockNode): node is ListNode {
	return node.type === "bulletList" || node.type === "orderedList";
}

/** Empty inline content for a freshly created item. */
export function emptyInline(): PromptInline[] {
	return [""];
}

/**
 * Joins two inline runs, coalescing the plain text on either side of the seam.
 * Without this a merge would leave `["hello ", "world"]` where typing the same
 * characters yields `["hello world"]` — identical once rendered, but a
 * different canonical document (and so a different hash), which would make
 * split-then-merge a lossy round trip.
 */
export function concatInline(
	a: readonly PromptInline[],
	b: readonly PromptInline[],
): PromptInline[] {
	const result: PromptInline[] = [...a];
	for (const part of b) {
		const last = result[result.length - 1];
		if (typeof last === "string" && typeof part === "string") {
			result[result.length - 1] = last + part;
			continue;
		}
		result.push(part);
	}
	return result;
}

function withItems(node: ListNode, items: ListItemNode[]): ListNode {
	return { ...node, items } as ListNode;
}

export interface ListItemStepResult {
	prompt: PromptDocument;
	step?: PromptStep | undefined;
	/** Index the caller should focus after the edit (when meaningful). */
	focusItemIndex?: number | undefined;
	/** Caret position (in editable text) the caller should land on. */
	caretOffset?: number | undefined;
	/**
	 * List that holds the focused item, when the edit MOVED it into a different
	 * list node than the one addressed (nesting). Absent means "the same list".
	 */
	focusListId?: string | undefined;
}

/**
 * Lists nested inside list items are NOT reachable by prompt-kit's id walkers
 * (the editor tree does not descend into item children), so a mutation
 * addressed at a nested list must be expressed as an update of its nearest
 * tree-addressable ancestor list. `resolveListRootId` finds that ancestor
 * (the list itself when it is directly addressable); `updateListByIdWithStep`
 * routes the updater through it. Either way the emitted step is one
 * invertible update on an addressable node, so undo/redo always works.
 */
function resolveListRootId(
	prompt: PromptDocument,
	listId: string,
): string | undefined {
	const walkBlocks = (
		nodes: readonly PromptBlockNode[],
	): string | undefined => {
		for (const node of nodes) {
			if (isListNode(node)) {
				if (node.id === listId) return listId;
				if (node.id && listContainsNested(node, listId)) return node.id;
				continue;
			}
			if (node.type === "section" || node.type === "example") {
				const found = walkBlocks(node.children);
				if (found) return found;
			} else if (node.type === "field") {
				const found = walkBlocks(node.children ?? []);
				if (found) return found;
			} else if (node.type === "contextUsage") {
				const found = walkBlocks(node.instructions);
				if (found) return found;
			}
		}
		return undefined;
	};
	return walkBlocks(prompt.nodes);
}

function listContainsNested(list: ListNode, listId: string): boolean {
	for (const item of list.items) {
		for (const child of item.children ?? []) {
			if (!isListNode(child)) continue;
			if (child.id === listId || listContainsNested(child, listId)) {
				return true;
			}
		}
	}
	return false;
}

/** Applies `updater` to the (possibly nested) list `listId` within `node`. */
function replaceListDeep(
	node: PromptBlockNode,
	listId: string,
	updater: (list: ListNode) => ListNode,
): PromptBlockNode {
	if (!isListNode(node)) return node;
	if (node.id === listId) return updater(node);
	let changed = false;
	const items = node.items.map((item) => {
		const children = item.children;
		if (!children || children.length === 0) return item;
		let childChanged = false;
		const nextChildren = children.map((child) => {
			const next = replaceListDeep(child, listId, updater);
			if (next !== child) childChanged = true;
			return next;
		});
		if (!childChanged) return item;
		changed = true;
		return { ...item, children: nextChildren };
	});
	return changed ? withItems(node, items) : node;
}

function updateListByIdWithStep(
	prompt: PromptDocument,
	listId: string,
	updater: (list: ListNode) => ListNode,
): { prompt: PromptDocument; step?: PromptStep | undefined } {
	const rootId = resolveListRootId(prompt, listId) ?? listId;
	return updatePromptBlockNodeByIdWithStep(prompt, rootId, (node) =>
		replaceListDeep(node, listId, updater),
	);
}

/**
 * Sets the text content of one item. Kept here (rather than inline in the view)
 * so text-commit and the structural ops below share one update path and one
 * inline-parsing rule.
 */
export function setListItemContentStep(
	prompt: PromptDocument,
	listId: string,
	itemIndex: number,
	text: string,
): ListItemStepResult {
	const result = updateListByIdWithStep(prompt, listId, (node) => {
		const items = node.items.map((item, index) =>
			index === itemIndex
				? { ...item, content: reparseInline(item.content, text) }
				: item,
		);
		return withItems(node, items);
	});
	return { prompt: result.prompt, step: result.step };
}

/**
 * Inserts a new item at `atIndex` (clamped). `content` defaults to a single
 * empty string so the new row is immediately editable. Returns the index of the
 * inserted item so the caller can focus it.
 */
export function insertListItemStep(
	prompt: PromptDocument,
	listId: string,
	atIndex: number,
	content: PromptInline[] = emptyInline(),
): ListItemStepResult {
	let inserted = atIndex;
	const result = updateListByIdWithStep(prompt, listId, (node) => {
		const items = [...node.items];
		inserted = Math.min(Math.max(atIndex, 0), items.length);
		const newItem: ListItemNode = { type: "listItem", content };
		items.splice(inserted, 0, newItem);
		return withItems(node, items);
	});
	return { prompt: result.prompt, step: result.step, focusItemIndex: inserted };
}

/**
 * Removes the item at `itemIndex`. If it was the only item the list node is
 * left empty (`items: []`); callers that want the whole list gone on last-item
 * removal should special-case that before calling. Returns the index of a
 * sensible neighbour to focus (previous item, else the new item at that slot).
 */
export function removeListItemStep(
	prompt: PromptDocument,
	listId: string,
	itemIndex: number,
): ListItemStepResult {
	let focus = itemIndex;
	const result = updateListByIdWithStep(prompt, listId, (node) => {
		const items = node.items.filter((_, index) => index !== itemIndex);
		focus = Math.max(0, Math.min(itemIndex - 1, items.length - 1));
		return withItems(node, items);
	});
	return { prompt: result.prompt, step: result.step, focusItemIndex: focus };
}

/**
 * Duplicates the item at `itemIndex`, inserting the copy directly after it —
 * the item menu's Duplicate. The copy is the whole item subtree (inline
 * content plus any nested child blocks and lists). The copy gets fresh ids
 * for its blocks, list items, and inline nodes with explicit ids. One
 * invertible update step on the containing list removes the copy on undo.
 */
export function duplicateListItemStep(
	prompt: PromptDocument,
	listId: string,
	itemIndex: number,
): ListItemStepResult {
	const result = updateListByIdWithStep(prompt, listId, (node) => {
		const source = node.items[itemIndex];
		if (!source) return node;
		const copy = duplicateListItem(source, prompt);
		const items = [...node.items];
		items.splice(itemIndex + 1, 0, copy);
		return withItems(node, items);
	});
	return {
		prompt: result.prompt,
		step: result.step,
		focusItemIndex: itemIndex + 1,
	};
}

/**
 * Removes the CONTIGUOUS run of `count` items starting at `fromIndex` — the
 * structural-selection delete for an item run, as ONE invertible update step
 * on the containing list. Like `removeListItemStep`, removing every item
 * leaves the list node empty; callers wanting the whole list gone on an
 * all-items removal special-case that with `removeListWithStep` first (the
 * same empty-list rule the keymap applies).
 */
export function removeListItemsStep(
	prompt: PromptDocument,
	listId: string,
	fromIndex: number,
	count: number,
): ListItemStepResult {
	let focus = fromIndex;
	const result = updateListByIdWithStep(prompt, listId, (node) => {
		if (count <= 0) return node;
		if (fromIndex < 0 || fromIndex + count > node.items.length) return node;
		const items = [...node.items];
		items.splice(fromIndex, count);
		focus = Math.max(0, Math.min(fromIndex - 1, items.length - 1));
		return withItems(node, items);
	});
	return { prompt: result.prompt, step: result.step, focusItemIndex: focus };
}

/**
 * Moves the item at `fromIndex` to the insertion slot `toSlot`, both in the
 * list's ORIGINAL indexing: slot `k` means "immediately before the item that
 * currently sits at index k", and slot `items.length` means "after the last
 * item". This matches how the drag layer names drop boundaries, so the caller
 * never has to pre-adjust for the removal shifting later indices.
 *
 * The whole reorder is one update to the containing list node — a single
 * invertible step, so a drag-drop undoes in one action exactly like a block
 * move. The item's nested children ride along untouched (items move as whole
 * subtrees), which is what makes a multi-line item drag as a unit.
 */
export function moveListItemStep(
	prompt: PromptDocument,
	listId: string,
	fromIndex: number,
	toSlot: number,
): ListItemStepResult {
	return moveListItemsStep(prompt, listId, fromIndex, 1, toSlot);
}

/**
 * Moves the CONTIGUOUS run of `count` items starting at `fromIndex` to the
 * insertion slot `toSlot`, preserving their order — the group-drag seam.
 * `toSlot` speaks the same "slot in the list's ORIGINAL indexing" language as
 * `moveListItemStep`; a slot strictly inside the moved run (`fromIndex <
 * toSlot < fromIndex + count`) is not a place the group can land, so it is a
 * no-op (the drag layer never offers those slots).
 *
 * Like the single-item move, the whole reorder is one update to the containing
 * list node — a single invertible step, so a six-bullet drag undoes in one
 * action. Each item's nested children ride along untouched.
 */
export function moveListItemsStep(
	prompt: PromptDocument,
	listId: string,
	fromIndex: number,
	count: number,
	toSlot: number,
): ListItemStepResult {
	let focus = fromIndex;
	const result = updateListByIdWithStep(prompt, listId, (node) => {
		if (count <= 0) return node;
		if (fromIndex < 0 || fromIndex + count > node.items.length) return node;
		let insert = Math.max(0, Math.min(toSlot, node.items.length));
		if (insert > fromIndex) {
			// A slot inside the run has no meaning once the run is lifted out.
			if (insert < fromIndex + count) return node;
			// Removing the run first shifts every later slot left by its length.
			insert -= count;
		}
		if (insert === fromIndex) return node;
		const items = [...node.items];
		const moving = items.splice(fromIndex, count);
		items.splice(insert, 0, ...moving);
		focus = insert;
		return withItems(node, items);
	});
	return {
		prompt: result.prompt,
		step: result.step,
		focusItemIndex: focus,
	};
}

/**
 * Result of a cross-list move: potentially TWO update steps (one per
 * addressable list root) that the caller commits together as one transaction
 * — the same single-undo-entry mechanism every multi-step keymap gesture
 * uses. When both lists resolve to the same root the move is one step.
 */
export interface ListItemsAcrossResult {
	prompt: PromptDocument;
	steps: PromptStep[];
	/** List that holds the moved run after the edit. */
	focusListId?: string | undefined;
	/** Post-move index of the run's FIRST item in `focusListId`. */
	focusItemIndex?: number | undefined;
}

/** Finds a list node by id anywhere in the document (nested lists included). */
export function getListById(
	prompt: PromptDocument,
	listId: string,
): ListNode | undefined {
	return findListDeep(prompt.nodes, listId);
}

/**
 * Moves the CONTIGUOUS run of `count` items starting at `fromIndex` of
 * `fromListId` to the insertion slot `toSlot` (clamped) of `toListId` — the
 * cross-list drag seam. Bullet ↔ ordered is legal (ListItemNode is shared),
 * and the run moves as WHOLE subtrees carrying their ids: a move, not a
 * re-creation, so annotations addressed at the items survive.
 *
 * Addressing follows `updateListByIdWithStep`: each touched list resolves to
 * its nearest tree-addressable root. Sharing a root (nesting/un-nesting under
 * the same outer list — the common depth-change drag) yields ONE invertible
 * update step; distinct roots yield one step per root, applied in order
 * (remove, then insert) and inverted in reverse by the transaction log — the
 * inverse moves the run back either way.
 *
 * Same-list input delegates to `moveListItemsStep`, so its slot semantics
 * (original indexing, in-run slots no-op) hold unchanged. Degenerate input —
 * bad range, unknown lists, or a destination carried INSIDE the moved run —
 * is a no-op with empty `steps`. Like `removeListItemsStep`, a source list
 * emptied by the move is left in place; callers wanting it gone compose
 * `removeListWithStep` into the same transaction.
 */
export function moveListItemsAcrossStep(
	prompt: PromptDocument,
	fromListId: string,
	fromIndex: number,
	count: number,
	toListId: string,
	toSlot: number,
): ListItemsAcrossResult {
	if (fromListId === toListId) {
		const same = moveListItemsStep(prompt, fromListId, fromIndex, count, toSlot);
		return {
			prompt: same.prompt,
			steps: same.step ? [same.step] : [],
			focusListId: fromListId,
			focusItemIndex: same.focusItemIndex,
		};
	}
	const noop: ListItemsAcrossResult = { prompt, steps: [] };
	if (count <= 0) return noop;
	const fromList = findListDeep(prompt.nodes, fromListId);
	const toList = findListDeep(prompt.nodes, toListId);
	if (!fromList || !toList) return noop;
	if (fromIndex < 0 || fromIndex + count > fromList.items.length) return noop;
	const moving = fromList.items.slice(fromIndex, fromIndex + count);
	// The destination cannot live inside the run being moved — such a drop
	// would detach the target along with the payload.
	for (const item of moving) {
		for (const child of item.children ?? []) {
			if (!isListNode(child)) continue;
			if (child.id === toListId || listContainsNested(child, toListId)) {
				return noop;
			}
		}
	}
	const insert = Math.max(0, Math.min(toSlot, toList.items.length));
	const fromRootId = resolveListRootId(prompt, fromListId);
	const toRootId = resolveListRootId(prompt, toListId);
	if (!fromRootId || !toRootId) return noop;

	const removeRun = (list: ListNode): ListNode =>
		withItems(
			list,
			list.items.filter(
				(_, index) => index < fromIndex || index >= fromIndex + count,
			),
		);
	const insertRun = (list: ListNode): ListNode => {
		const items = [...list.items];
		items.splice(insert, 0, ...moving);
		return withItems(list, items);
	};

	if (fromRootId === toRootId) {
		const result = updatePromptBlockNodeByIdWithStep(prompt, fromRootId, (node) =>
			replaceListDeep(
				replaceListDeep(node, fromListId, removeRun),
				toListId,
				insertRun,
			),
		);
		return {
			prompt: result.prompt,
			steps: result.step ? [result.step] : [],
			focusListId: toListId,
			focusItemIndex: insert,
		};
	}

	const removal = updatePromptBlockNodeByIdWithStep(prompt, fromRootId, (node) =>
		replaceListDeep(node, fromListId, removeRun),
	);
	const insertion = updatePromptBlockNodeByIdWithStep(
		removal.prompt,
		toRootId,
		(node) => replaceListDeep(node, toListId, insertRun),
	);
	const steps: PromptStep[] = [];
	if (removal.step) steps.push(removal.step);
	if (insertion.step) steps.push(insertion.step);
	return {
		prompt: insertion.prompt,
		steps,
		focusListId: toListId,
		focusItemIndex: insert,
	};
}

/**
 * Nests the item at `itemIndex` under the previous sibling item, moving it into
 * a child list of the *same list type*. If the previous item already has a
 * trailing child list of that type, the item is appended to it; otherwise a new
 * child list is created. The item cannot be nested when it is the first item
 * (no previous sibling) — that returns a no-op result.
 *
 * The whole reparent is expressed as a single update to the containing list
 * node, so it is one invertible step.
 *
 * The item lands in a DIFFERENT list node than the one addressed, so the result
 * names it: `focusListId` + `focusItemIndex` are where the caret has to follow.
 * A freshly created child list has no id yet, so the ids are settled here with
 * the same generator the editor model uses — running it on this document yields
 * exactly the ids the surface is about to render, which is what lets Tab keep
 * the caret in the item instead of dropping the edit.
 */
export function nestListItemStep(
	prompt: PromptDocument,
	listId: string,
	itemIndex: number,
): ListItemStepResult {
	const result = updateListByIdWithStep(prompt, listId, (node) =>
		nestWithin(node, itemIndex),
	);
	if (!result.step) return { prompt: result.prompt };
	const landing = findNestLanding(
		ensurePromptNodeIds(result.prompt),
		listId,
		itemIndex - 1,
	);
	return {
		prompt: result.prompt,
		step: result.step,
		...(landing ?? {}),
	};
}

/**
 * Where a nested item ended up: the LAST list child of the parent item, and its
 * last position in it — exactly the slot `nestWithin` appends to.
 */
function findNestLanding(
	prompt: PromptDocument,
	listId: string,
	parentItemIndex: number,
): { focusListId: string; focusItemIndex: number } | undefined {
	const list = findListDeep(prompt.nodes, listId);
	const parent = list?.items[parentItemIndex];
	if (!parent) return undefined;
	const children = parent.children ?? [];
	for (let index = children.length - 1; index >= 0; index -= 1) {
		const child = children[index];
		if (!child || !isListNode(child) || !child.id) continue;
		return { focusListId: child.id, focusItemIndex: child.items.length - 1 };
	}
	return undefined;
}

/** Finds a list by id anywhere, including lists nested inside list items. */
function findListDeep(
	nodes: readonly PromptBlockNode[],
	listId: string,
): ListNode | undefined {
	for (const node of nodes) {
		if (isListNode(node)) {
			if (node.id === listId) return node;
			for (const item of node.items) {
				const found = findListDeep(item.children ?? [], listId);
				if (found) return found;
			}
			continue;
		}
		if (node.type === "section" || node.type === "example") {
			const found = findListDeep(node.children, listId);
			if (found) return found;
		} else if (node.type === "field") {
			const found = findListDeep(node.children ?? [], listId);
			if (found) return found;
		} else if (node.type === "contextUsage") {
			const found = findListDeep(node.instructions, listId);
			if (found) return found;
		}
	}
	return undefined;
}

/**
 * Splits the item at `itemIndex` at a caret: the item keeps `beforeText` (and
 * its nested children), and a NEW item carrying `afterText` lands where the
 * next line visually sits:
 *
 * - Item WITHOUT a nested child list: the new item is inserted directly after
 *   it in the same list (Enter-at-end degenerates to a clean "add next item").
 * - Item WITH a nested child list: splicing at `itemIndex + 1` would drop the
 *   new item BELOW the whole nested subtree, so instead it becomes the FIRST
 *   item of the item's first child list — the row immediately under the caret.
 *   The children stay with the original item; the result carries
 *   `focusListId` (that child list) + `focusItemIndex: 0` so the caller can
 *   follow the caret into the list it landed in.
 *
 * Either way it is one invertible update step; the caller focuses the new
 * item at caret 0.
 */
export function splitListItemStep(
	prompt: PromptDocument,
	listId: string,
	itemIndex: number,
	beforeText: string,
	afterText: string,
): ListItemStepResult {
	const sourceList = getListById(prompt, listId);
	const sourceItem = sourceList?.items[itemIndex];
	const childList = (sourceItem?.children ?? []).find(isListNode);

	const result = updateListByIdWithStep(prompt, listId, (node) => {
		if (itemIndex < 0 || itemIndex >= node.items.length) return node;
		const items = [...node.items];
		const current = items[itemIndex];
		if (!current) return node;
		const [before, after] = keepInlineDetails(current.content, [
			editableTextToInline(beforeText),
			editableTextToInline(afterText),
		]) as [PromptInline[], PromptInline[]];
		const newItem: ListItemNode = { type: "listItem", content: after };
		if (childList) {
			// Prepend the new item to the FIRST child list, leaving the child
			// blocks (and every later sibling) exactly where they are.
			const children = (current.children ?? []).map((child) =>
				child === childList ||
				(childList.id !== undefined &&
					isListNode(child) &&
					child.id === childList.id)
					? withItems(child as ListNode, [newItem, ...(child as ListNode).items])
					: child,
			);
			items[itemIndex] = {
				...current,
				content: before,
				children,
			};
			return withItems(node, items);
		}
		items[itemIndex] = {
			...current,
			content: before,
		};
		items.splice(itemIndex + 1, 0, newItem);
		return withItems(node, items);
	});
	if (childList && result.step) {
		// The child list predates the split, so its id is settled — but raw
		// fixtures may carry none, in which case the ensured document names the
		// id the surface is about to render (nestListItemStep's exact pattern).
		const focusListId =
			childList.id ??
			(() => {
				const ensured = ensurePromptNodeIds(result.prompt);
				const item = getListById(ensured, listId)?.items[itemIndex];
				return (item?.children ?? []).find(isListNode)?.id;
			})();
		return {
			prompt: result.prompt,
			step: result.step,
			...(focusListId ? { focusListId } : {}),
			focusItemIndex: 0,
			caretOffset: 0,
		};
	}
	return {
		prompt: result.prompt,
		step: result.step,
		focusItemIndex: itemIndex + 1,
		caretOffset: 0,
	};
}

/**
 * Merges the item at `itemIndex` into the previous item of the same list:
 * inline content concatenates (structured inline survives), nested children
 * of both items are preserved in order, and the caret lands at the join
 * point (end of the previous item's original text). No-op for the first item.
 */
export function mergeListItemsStep(
	prompt: PromptDocument,
	listId: string,
	itemIndex: number,
): ListItemStepResult {
	let caret = 0;
	const result = updateListByIdWithStep(prompt, listId, (node) => {
		if (itemIndex <= 0 || itemIndex >= node.items.length) return node;
		const items = [...node.items];
		const previous = items[itemIndex - 1];
		const current = items[itemIndex];
		if (!previous || !current) return node;
		caret = inlineToEditableText(previous.content).length;
		const children = [
			...(previous.children ?? []),
			...(current.children ?? []),
		];
		items[itemIndex - 1] = {
			...previous,
			content: concatInline(previous.content, current.content),
			...(children.length > 0 ? { children } : {}),
		};
		items.splice(itemIndex, 1);
		return withItems(node, items);
	});
	return {
		prompt: result.prompt,
		step: result.step,
		focusItemIndex: itemIndex - 1,
		caretOffset: caret,
	};
}

/**
 * Nests item `itemIndex` under its previous sibling within `list` (one level of
 * items). Pure — returns a new list node, or the original when nesting is not
 * possible (first item / out of range).
 */
function nestWithin(list: ListNode, itemIndex: number): ListNode {
	if (itemIndex <= 0 || itemIndex >= list.items.length) return list;
	const items = [...list.items];
	const moving = items[itemIndex];
	const prev = items[itemIndex - 1];
	if (!moving || !prev) return list;

	const childListType = list.type;
	const prevChildren = prev.children ?? [];
	const lastChild = prevChildren[prevChildren.length - 1];

	let nextChildren: PromptBlockNode[];
	if (
		lastChild &&
		(lastChild.type === "bulletList" || lastChild.type === "orderedList") &&
		lastChild.type === childListType
	) {
		// Append to the existing trailing child list of the same kind.
		const merged = {
			...lastChild,
			items: [...lastChild.items, moving],
		} as ListNode;
		nextChildren = [...prevChildren.slice(0, -1), merged];
	} else {
		const childList = { type: childListType, items: [moving] } as ListNode;
		nextChildren = [...prevChildren, childList];
	}

	items[itemIndex - 1] = { ...prev, children: nextChildren };
	items.splice(itemIndex, 1);
	return withItems(list, items);
}

/**
 * Un-nests the item at `childIndex` of the child list embedded in item
 * `parentItemIndex` of `listId`, hoisting it to sit immediately after that
 * parent item in the outer list — standard outliner Shift+Tab semantics:
 *
 * - The item's OWN nested children ride along with it (items move as whole
 *   subtrees, exactly like the move steps above).
 * - TRAILING former siblings (nested items after `childIndex`) become the
 *   hoisted item's children — appended to its trailing child list of the same
 *   kind, or into a fresh child list when it has none — so they keep their
 *   visual position under the row that just left them. Without the carry the
 *   hoisted item would jump BELOW its former siblings' context.
 * - PRECEDING siblings stay nested under the parent item, untouched.
 *
 * The whole reparent is a single update to the addressable list root, so it
 * is one invertible step.
 *
 * `listId` addresses the OUTER list; `parentItemIndex` is the outer item whose
 * `children` hold the nested list; `childIndex` is the position within that
 * nested list. `nestedListId` names WHICH child list to hoist from — a parent
 * item can hold several — and defaults to the LAST list child (the historical
 * behavior) when omitted.
 */
export function unnestListItemStep(
	prompt: PromptDocument,
	listId: string,
	parentItemIndex: number,
	childIndex: number,
	nestedListId?: string,
): ListItemStepResult {
	const result = updateListByIdWithStep(prompt, listId, (node) => {
		if (parentItemIndex < 0 || parentItemIndex >= node.items.length) return node;
		const items = [...node.items];
		const parent = items[parentItemIndex];
		if (!parent) return node;

		const children = parent.children ?? [];
		const listChildIndex =
			nestedListId !== undefined
				? children.findIndex(
						(child) => isListNode(child) && child.id === nestedListId,
					)
				: findLastListChildIndex(children);
		if (listChildIndex < 0) return node;
		const childList = children[listChildIndex] as ListNode;
		if (childIndex < 0 || childIndex >= childList.items.length) return node;

		const nestedItems = childList.items;
		const moving = nestedItems[childIndex];
		if (!moving) return node;
		const preceding = nestedItems.slice(0, childIndex);
		const trailing = nestedItems.slice(childIndex + 1);

		// Trailing former siblings become the hoisted item's children, AFTER its
		// own existing subtree (they sat below it before; they still do).
		let hoisted = moving;
		if (trailing.length > 0) {
			const movingChildren = moving.children ?? [];
			const lastChild = movingChildren[movingChildren.length - 1];
			if (
				lastChild &&
				isListNode(lastChild) &&
				lastChild.type === childList.type
			) {
				hoisted = {
					...moving,
					children: [
						...movingChildren.slice(0, -1),
						withItems(lastChild, [...lastChild.items, ...trailing]),
					],
				};
			} else {
				hoisted = {
					...moving,
					children: [
						...movingChildren,
						{ type: childList.type, items: trailing } as ListNode,
					],
				};
			}
		}

		// Rebuild the parent's children: keep the preceding siblings (or drop the
		// child list entirely when none remain).
		const nextChildren = [...children];
		if (preceding.length === 0) {
			nextChildren.splice(listChildIndex, 1);
		} else {
			nextChildren[listChildIndex] = withItems(childList, preceding);
		}
		items[parentItemIndex] = {
			...parent,
			children: nextChildren.length > 0 ? nextChildren : undefined,
		};
		// Hoist the item to just after its former parent in the outer list.
		items.splice(parentItemIndex + 1, 0, hoisted);
		return withItems(node, items);
	});
	// The item lands in the OUTER list, one slot past its former parent.
	return {
		prompt: result.prompt,
		step: result.step,
		focusListId: listId,
		focusItemIndex: parentItemIndex + 1,
	};
}

/**
 * Removes a whole list node. Top-level (tree-addressable) lists are removed
 * with a remove step; a NESTED list is removed by updating its addressable
 * ancestor — the nested list is deleted from whichever item's children hold
 * it, and an emptied children array is dropped entirely.
 */
export function removeListWithStep(
	prompt: PromptDocument,
	listId: string,
): { prompt: PromptDocument; step?: PromptStep | undefined } {
	const rootId = resolveListRootId(prompt, listId);
	if (!rootId || rootId === listId) {
		// Directly addressable (or unknown — then this is a no-op anyway).
		const result = removePromptBlockNodeByIdWithStep(prompt, listId);
		return { prompt: result.prompt, step: result.step };
	}
	return updatePromptBlockNodeByIdWithStep(prompt, rootId, (node) =>
		removeNestedListDeep(node, listId),
	);
}

function removeNestedListDeep(
	node: PromptBlockNode,
	listId: string,
): PromptBlockNode {
	if (!isListNode(node)) return node;
	let changed = false;
	const items = node.items.map((item) => {
		const children = item.children;
		if (!children || children.length === 0) return item;
		const nextChildren = children
			.filter((child) => !(isListNode(child) && child.id === listId))
			.map((child) => {
				const next = removeNestedListDeep(child, listId);
				return next;
			});
		const removedHere = nextChildren.length !== children.length;
		const rewrittenHere = nextChildren.some(
			(child, index) => child !== children[index],
		);
		if (!removedHere && !rewrittenHere) return item;
		changed = true;
		if (nextChildren.length === 0) {
			const { children: _dropped, ...rest } = item;
			return rest as ListItemNode;
		}
		return { ...item, children: nextChildren };
	});
	return changed ? withItems(node, items) : node;
}

function findLastListChildIndex(children: readonly PromptBlockNode[]): number {
	for (let i = children.length - 1; i >= 0; i--) {
		const child = children[i];
		if (child && (child.type === "bulletList" || child.type === "orderedList")) {
			return i;
		}
	}
	return -1;
}

/** Split text lines without flattening variables or references into strings. */
export function splitInlineLines(content: readonly PromptInline[]): PromptInline[][] {
	const lines: PromptInline[][] = [[]];
	for (const part of content) {
		if (typeof part !== "string") { lines.at(-1)!.push(part); continue; }
		const pieces = part.split(/\r\n?|\n/);
		pieces.forEach((piece, index) => {
			if (index > 0) lines.push([]);
			lines.at(-1)!.push(piece);
		});
	}
	return lines;
}


export function pastedListMarker(text: string) {
	const match = /^([ \t]*)(?:([-*+•]) |(\d+)[.)] )/.exec(text);
	if (!match) return null;
	return {
		indent: match[1]!.replace(/\t/g, "    ").length,
		length: match[0].length,
		type: match[3] ? "orderedList" as const : "bulletList" as const,
		start: match[3] ? Number(match[3]) : undefined,
	};
}

export type PastedListStack = Array<{indent: number; list: ListNode}>;

/** Build only marked list nesting; unmarked lines remain the caller's decision. */
export function appendPastedListItem(
	blocks: PromptBlockNode[], stack: PastedListStack,
	marker: NonNullable<ReturnType<typeof pastedListMarker>>,
	content: PromptInline[], used: Set<string>, fixedRoot = false,
): {list: ListNode; itemIndex: number} {
	while (stack.length > 1 && marker.indent < stack.at(-1)!.indent) stack.pop();
	let current = stack.at(-1);
	let siblings = blocks;
	if (current && marker.indent > current.indent && current.list.items.length) {
		const parent = current.list.items.at(-1)!;
		siblings = parent.children ??= [];
		current = undefined;
	} else if (stack.length > 1) {
		siblings = stack[stack.length - 2]!.list.items.at(-1)!.children!;
	}
	if (!current || (current.list.type !== marker.type && !(fixedRoot && stack.length === 1))) {
		if (current) stack.pop();
		const id = nextPromptNodeId(marker.type, used);
		used.add(id);
		const list: ListNode = marker.type === "orderedList"
			? {type: "orderedList", id, start: marker.start, items: []}
			: {type: "bulletList", id, items: []};
		siblings.push(list);
		current = {indent: marker.indent, list};
		stack.push(current);
	}
	current.list.items.push({type: "listItem", content});
	return {list: current.list, itemIndex: current.list.items.length - 1};
}

/** A multiline paste inserts sibling or nested items in one reversible update. */
export function pasteListItemsStep(
	prompt: PromptDocument, listId: string, itemIndex: number,
	before: string, pasted: string, after: string,
): ListItemStepResult {
	const normalized = pasted.replace(/\r\n?/g, "\n");
	const lines = (after ? normalized : normalized.replace(/\n$/, "")).split("\n");
	const used = collectPromptIds(prompt);
	let focusListId = listId;
	let focusItemIndex = itemIndex;
	let caretOffset = 0;
	const result = updateListByIdWithStep(prompt, listId, (list) => {
		const source = list.items[itemIndex];
		if (!source) return list;
		const root = withItems(list, []);
		const baseIndent = pastedListMarker(lines[0]!)?.indent ?? 0;
		const stack: PastedListStack = [{indent: baseIndent, list: root}];
		const markers = lines.map(pastedListMarker);
		const texts = lines.map((line, index) => (index === 0 ? before : "") + line.slice(markers[index]?.length ?? 0));
		const contents = keepInlineDetails(source.content, texts.map((text, index) =>
			editableTextToInline(text + (index === lines.length - 1 ? after : ""))));
		texts.forEach((text, index) => {
			const marker = markers[index];
			if (!marker) stack.splice(1);
			const target = appendPastedListItem([], stack, marker ?? {
				indent: baseIndent, length: 0, type: list.type, start: undefined,
			}, contents[index]!, used, true);
			if (index === 0) {
				target.list.items[target.itemIndex] = {...source, children: source.children ? [...source.children] : undefined, content: target.list.items[target.itemIndex]!.content};
			}
			focusListId = target.list.id!;
			focusItemIndex = target.itemIndex + (target.list === root ? itemIndex : 0);
			caretOffset = text.length;
		});
		const inserted = root.items.map((item) => assignListItemIds(item, used));
		return withItems(list, [...list.items.slice(0, itemIndex), ...inserted, ...list.items.slice(itemIndex + 1)]);
	});
	return {...result, focusListId, focusItemIndex, caretOffset};
}

/** Join a following sibling paragraph into the preceding visible list item. */
export function mergeParagraphIntoListSteps(
	prompt: PromptDocument, listId: string, itemIndex: number, paragraphId: string,
): { prompt: PromptDocument; steps: PromptStep[]; focusNodeId?: string; focusItemIndex?: number; caretOffset?: number } | null {
	const rootId = resolveListRootId(prompt, listId);
	const root = rootId ? getPromptBlockNodeById(prompt, rootId) : undefined;
	const paragraph = getPromptBlockNodeById(prompt, paragraphId);
	const item = getListById(prompt, listId)?.items[itemIndex];
	if (!root || !paragraph || !item || paragraph.node.type !== "paragraph") return null;
	if (root.index + 1 !== paragraph.index ||
		JSON.stringify(root.parentPath) !== JSON.stringify(paragraph.parentPath)) return null;
	const content = concatInline(item.content, paragraph.node.content);
	const updated = updateListByIdWithStep(prompt, listId, (list) => ({
		...list, items: list.items.map((existing, index) => index === itemIndex ? { ...existing, content } : existing),
	}));
	const removed = removePromptBlockNodeByIdWithStep(updated.prompt, paragraphId);
	if (!removed.step) return null;
	return {
		prompt: removed.prompt, steps: [...(updated.step ? [updated.step] : []), removed.step],
		focusNodeId: listId, focusItemIndex: itemIndex, caretOffset: inlineToEditableText(item.content).length,
	};
}
