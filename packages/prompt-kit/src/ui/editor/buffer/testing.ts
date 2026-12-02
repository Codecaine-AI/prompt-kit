/**
 * Scene helpers for the editing surface. A test plays the parent of
 * `PromptFlowXml`: the helpers own `prompt` and `selectedNodeId`, feed every
 * `RequestedPromptChange` and `RequestedSelectNode` back as props (as the lab
 * does), acknowledge every event and every new Mount, and give user-level
 * steps (click a row, type, press a key, grab a grip) and readers.
 *
 * ```ts
 * const s = yield* editorScene(promptOf(paragraph("p0", "Alpha")))
 * clickRow(s, "p0", { offset: 5 })
 * pressKey(s, "Enter")
 * assert.deepStrictEqual(paragraphTexts(s), ["Alpha", ""])
 * ```
 */
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import type { PromptBlockNode, PromptDocument } from "../../../document/nodes/types";
import { buildXmlLineModel, type XmlLine } from "../../../document/render/line-model";
import type { INLINE_INSERT_SLOTS, STAGED_BAR_SLOTS } from "../domain";
import { BlockMenu, type BlockMenuEvents } from "./BlockMenu";
import { promptEditorModelFor } from "./derive";
import { TrackDrag, type DragFact } from "./drag-controller";
import {
	LocateRowCaret,
	PressFact,
	PromptFlowXml,
	PromptFlowXmlMessage,
	ReadEditorSelection,
	TrackPress,
	WaitBeforeFlashEnd,
	type PromptFlowXmlEvents,
	type PromptFlowXmlProps,
} from "./index";
import { SlashMenu, type SlashMenuEvents } from "./SlashMenu";

/** A scene of the surface. */
export type EditorScene = HtmlScene.Steps<typeof PromptFlowXml>;

type XmlLineRole = XmlLine["role"];

type SlotName = "lead" | "rail" | (typeof INLINE_INSERT_SLOTS)[number] | (typeof STAGED_BAR_SLOTS)[number];

/** What `editorScene` takes besides the document: the other props, and the parent's slot content. */
export interface EditorSceneOptions extends Omit<PromptFlowXmlProps, "prompt"> {
	readonly slots?: ((h: Html.Tags<never>) => { readonly [K in SlotName]?: View.Input<never, any> }) | undefined;
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

/** A document of `nodes`, normalized as the editor model normalizes it (every node gets an id). */
export const promptOf = (...nodes: ReadonlyArray<PromptBlockNode>): PromptDocument =>
	promptEditorModelFor({ kind: "prompt", schemaVersion: "prompt-kit/v1", id: "editor-test", nodes: [...nodes] }).prompt;

/** A paragraph block with an id. */
export const paragraph = (id: string, text: string): PromptBlockNode => ({ type: "paragraph", id, content: [text] });

/** A section block with an id. */
export const section = (id: string, tag: string, children: ReadonlyArray<PromptBlockNode>): PromptBlockNode => ({
	type: "section",
	id,
	tag,
	children: [...children],
});

/** A bullet list with an id; each item gets the id `${id}-i${index}`. */
export const bullets = (id: string, items: ReadonlyArray<string>): PromptBlockNode => ({
	type: "bulletList",
	id,
	items: items.map((text, index) => ({ type: "listItem", id: `${id}-i${index}`, content: [text] })),
});

// ---------------------------------------------------------------------------
// The scene and the parent
// ---------------------------------------------------------------------------

const lastEvents = new WeakMap<EditorScene, ReadonlyArray<PromptFlowXmlEvents>>();

/** Every Mount in the view the scene's component runs (outlets hold the parent's content: skipped). */
const mountsOf = (node: View.Node<any, any>, out: Array<View.Mount<any>>): Array<View.Mount<any>> => {
	if (node._tag !== "Element") return out;
	if (node.mount !== undefined) out.push(node.mount);
	for (const child of node.children) mountsOf(child, out);
	return out;
};

/** Acknowledges every Mount the current view runs: a new editor's `SeatEditor`, `MeasureRows`, `TrackPress`, `TrackDrag`. */
export const acknowledgeMounts = (s: EditorScene): EditorScene => {
	for (const mount of mountsOf(s.view, [])) s.expectMount(mount);
	return s;
};

/** Acknowledges the last step when it was an interaction no handler turned into a message. */
const acknowledgeIgnored = (s: EditorScene): void => {
	try {
		s.expectIgnored();
	} catch {
		// The last step was handled, or was no interaction: nothing to acknowledge.
	}
};

/** The props a parent writes back for the events the surface emitted. */
export const parentProps = (props: PromptFlowXmlProps, events: ReadonlyArray<PromptFlowXmlEvents>): PromptFlowXmlProps => {
	let next = props;
	for (const event of events) {
		if (event._tag === "RequestedPromptChange") {
			next = { ...next, prompt: promptEditorModelFor(event.prompt).prompt, selectedNodeId: event.selectedNodeId };
		} else if (event._tag === "RequestedSelectNode") {
			next = { ...next, selectedNodeId: event.nodeId };
		}
	}
	return next;
};

/**
 * Plays the parent after a step: acknowledges a quiet interaction, every
 * emitted event (writing `RequestedPromptChange` and `RequestedSelectNode`
 * back as props) and every Mount of the new view. Returns the events.
 */
export const settle = (s: EditorScene): ReadonlyArray<PromptFlowXmlEvents> => {
	acknowledgeIgnored(s);
	// The step's own view first: the props below may remove an editor it mounted.
	acknowledgeMounts(s);
	const events = [...s.current.emitted];
	const [first, ...rest] = events;
	if (first !== undefined) {
		s.emitted(first, ...rest);
		const next = parentProps(s.current.props, events);
		if (next !== s.current.props) s.props(next);
	}
	acknowledgeMounts(s);
	lastEvents.set(s, events);
	return events;
};

/** A scene of `PromptFlowXml` on `prompt` (and the other props and slots), with its Mounts acknowledged. */
export const editorScene = (
	prompt: PromptDocument,
	options: EditorSceneOptions = {},
): Effect.Effect<EditorScene, never, Scope.Scope> => {
	const { slots, ...rest } = options;
	const props: PromptFlowXmlProps = { prompt, ...rest };
	const scene = slots === undefined ? HtmlScene.make(PromptFlowXml, props) : HtmlScene.make(PromptFlowXml, props, { slots });
	return Effect.map(scene, acknowledgeMounts);
};

// ---------------------------------------------------------------------------
// Locators
// ---------------------------------------------------------------------------

/** The row that renders `nodeId` (an item row carries its item's id), optionally of one role. */
export const rowOf = (nodeId: string, role?: XmlLineRole): Locator.Locator =>
	role === undefined
		? Locator.attr("data-prompt-node-id", nodeId)
		: Locator.and(Locator.attr("data-prompt-node-id", nodeId), Locator.attr("data-prompt-row-role", role));

/** The open editor. */
export const editor: Locator.Locator = Locator.tag("textarea");

// ---------------------------------------------------------------------------
// User steps
// ---------------------------------------------------------------------------

/**
 * Clicks the text of the row that renders `nodeId`, as `LocateRowCaret`
 * measures it: `offset` is the character under the click (null, the default:
 * past the end), `selecting` a live native selection.
 */
export const clickRow = (
	s: EditorScene,
	nodeId: string,
	options: { readonly offset?: number | null; readonly selecting?: boolean; readonly role?: XmlLineRole } = {},
): ReadonlyArray<PromptFlowXmlEvents> => {
	s.click(Locator.inside(rowOf(nodeId, options.role), Locator.attr("data-prompt-row-content")));
	const locate = s.pending.find((pending) => pending.command.name === LocateRowCaret.name);
	if (locate !== undefined) {
		const { row } = locate.command.args as { readonly row: number };
		s.resolve(
			LocateRowCaret,
			PromptFlowXmlMessage.CompletedLocateRowCaret({
				row,
				offset: options.offset ?? null,
				selecting: options.selecting ?? false,
			}),
		);
	}
	return settle(s);
};

/** Clicks `locator` and plays the parent. */
export const click = (s: EditorScene, locator: Locator.Locator): ReadonlyArray<PromptFlowXmlEvents> => {
	s.click(locator);
	return settle(s);
};

/**
 * Moves the pointer onto the row that renders `nodeId`: the `pointerleave` of
 * the row it was in (every row reports the same leave, and a pointer that was
 * in no row reports one that changes nothing), then this row's `pointerenter`.
 * An enter with no leave is `slideRowUnderPointer`.
 */
export const hoverRow = (s: EditorScene, nodeId: string, role?: XmlLineRole): ReadonlyArray<PromptFlowXmlEvents> => {
	s.fire(rowOf(nodeId, role), "pointerleave", {});
	s.fire(rowOf(nodeId, role), "pointerenter", {});
	return settle(s);
};

/**
 * The browser's `pointerenter` on the row of `nodeId` while the pointer stays
 * still: a render replaced the row under it, so no row reported a leave.
 */
export const slideRowUnderPointer = (s: EditorScene, nodeId: string, role?: XmlLineRole): ReadonlyArray<PromptFlowXmlEvents> => {
	s.fire(rowOf(nodeId, role), "pointerenter", {});
	return settle(s);
};

/** The open editor's value, or undefined when no editor is open. */
export const editorValue = (s: EditorScene): string | undefined => {
	const node = s.query(editor);
	return node === undefined ? undefined : HtmlLocator.value(node);
};

/**
 * Types into the open editor: its value becomes `value`, with the caret at
 * `caret` (the end by default).
 */
export const typeText = (s: EditorScene, value: string, caret: number = value.length): ReadonlyArray<PromptFlowXmlEvents> => {
	s.type(editor, value, { selectionStart: caret, selectionEnd: caret });
	return settle(s);
};

/**
 * Presses `key` in the open editor with the selection at `[start, end]` (the
 * end of the value by default) and the given modifiers.
 */
export const pressKey = (
	s: EditorScene,
	key: string,
	options: {
		readonly start?: number;
		readonly end?: number;
		readonly shift?: boolean;
		readonly meta?: boolean;
		readonly ctrl?: boolean;
		readonly alt?: boolean;
		readonly composing?: boolean;
	} = {},
): ReadonlyArray<PromptFlowXmlEvents> => {
	const length = editorValue(s)?.length ?? 0;
	const start = options.start ?? length;
	s.keydown(editor, key, {
		selectionStart: start,
		selectionEnd: options.end ?? start,
		shift: options.shift ?? false,
		meta: options.meta ?? false,
		ctrl: options.ctrl ?? false,
		alt: options.alt ?? false,
		composing: options.composing ?? false,
	});
	return settle(s);
};

/** Pastes `text` into the open editor with its value and selection as the browser reads them. */
export const pasteText = (
	s: EditorScene,
	text: string,
	selection: { readonly start?: number; readonly end?: number } = {},
): ReadonlyArray<PromptFlowXmlEvents> => {
	const value = editorValue(s) ?? "";
	s.fire(editor, "paste", { text, files: [] });
	if (s.pending.some((pending) => pending.command.name === ReadEditorSelection.name)) {
		const start = selection.start ?? value.length;
		s.resolve(
			ReadEditorSelection,
			PromptFlowXmlMessage.CompletedReadEditorSelection({ text, editor: { value, start, end: selection.end ?? start } }),
		);
	}
	return settle(s);
};

/** Presses `key` on the document (focus outside any field unless `editable`). */
export const pressDocumentKey = (
	s: EditorScene,
	key: string,
	options: { readonly editable?: boolean; readonly meta?: boolean; readonly ctrl?: boolean; readonly alt?: boolean; readonly shift?: boolean } = {},
): ReadonlyArray<PromptFlowXmlEvents> => {
	s.fireDocument("keydown", {
		key,
		editable: options.editable ?? false,
		meta: options.meta ?? false,
		ctrl: options.ctrl ?? false,
		alt: options.alt ?? false,
		shift: options.shift ?? false,
	});
	return settle(s);
};

/** A mouse pointer payload at `(x, y)` with the given modifier keys. */
const pointer = (options: {
	readonly x?: number;
	readonly y?: number;
	readonly button?: number;
	readonly shift?: boolean;
	readonly meta?: boolean;
	readonly ctrl?: boolean;
	readonly alt?: boolean;
}) => ({
	button: options.button ?? 0,
	x: options.x ?? 0,
	y: options.y ?? 0,
	shift: options.shift ?? false,
	ctrl: options.ctrl ?? false,
	alt: options.alt ?? false,
	meta: options.meta ?? false,
	pointerId: 1,
	pointerType: "mouse" as const,
});

/** Sends one `click` to `locator` with modifier keys (`click` sends none), resolves a `LocateRowCaret` it starts as "past the end", and plays the parent. */
export const clickWith = (
	s: EditorScene,
	locator: Locator.Locator,
	modifiers: { readonly shift?: boolean; readonly meta?: boolean; readonly ctrl?: boolean; readonly alt?: boolean },
): ReadonlyArray<PromptFlowXmlEvents> => {
	s.fire(locator, "click", pointer(modifiers));
	const locate = s.pending.find((pending) => pending.command.name === LocateRowCaret.name);
	if (locate !== undefined) {
		const { row } = locate.command.args as { readonly row: number };
		s.resolve(LocateRowCaret, PromptFlowXmlMessage.CompletedLocateRowCaret({ row, offset: null, selecting: false }));
	}
	return settle(s);
};

/** Hovers the block row of `nodeId` and presses its grip without releasing (arms a drag: `TrackDrag` gets the request). */
export const pressBlockGrip = (
	s: EditorScene,
	nodeId: string,
	point: { readonly x?: number; readonly y?: number } = {},
): ReadonlyArray<PromptFlowXmlEvents> => {
	hoverRow(s, nodeId);
	s.fire(HtmlLocator.role("button", { name: "Block handle and menu" }), "pointerdown", pointer(point));
	return settle(s);
};

/** Hovers the block row of `nodeId` and clicks its grip (a motionless press: the block menu toggles). */
export const clickBlockGrip = (s: EditorScene, nodeId: string, role?: XmlLineRole): ReadonlyArray<PromptFlowXmlEvents> => {
	hoverRow(s, nodeId, role);
	s.click(HtmlLocator.role("button", { name: "Block handle and menu" }));
	return settle(s);
};

/** Hovers the item row of `itemId` and clicks its grip (the item menu toggles). */
export const clickItemGrip = (s: EditorScene, itemId: string): ReadonlyArray<PromptFlowXmlEvents> => {
	hoverRow(s, itemId);
	s.click(HtmlLocator.role("button", { name: "Item handle and menu" }));
	return settle(s);
};

/** Sends what the block menu of `nodeId` emits (the menu is a child component: a scene stands in for it). */
export const blockMenuEmits = (s: EditorScene, nodeId: string, event: BlockMenuEvents): ReadonlyArray<PromptFlowXmlEvents> => {
	s.childEmit(BlockMenu, nodeId, event);
	return settle(s);
};

/** Clicks the item menu entry named `label` ("Duplicate", "Indent", "Outdent", "Delete"). */
export const clickItemMenuEntry = (s: EditorScene, label: string): ReadonlyArray<PromptFlowXmlEvents> =>
	click(s, HtmlLocator.role("button", { name: label }));

/** Sends what the slash menu on `nodeId` emits. */
export const slashMenuEmits = (s: EditorScene, nodeId: string, event: typeof SlashMenuEvents.Type): ReadonlyArray<PromptFlowXmlEvents> => {
	s.childEmit(SlashMenu, nodeId, event);
	return settle(s);
};

/** A press on the rows, as `TrackPress` reports it: `row` null arms nothing. */
export const pressSurface = (
	s: EditorScene,
	row: number | null,
	point: { readonly x: number; readonly y: number } = { x: 0, y: 0 },
): ReadonlyArray<PromptFlowXmlEvents> => {
	s.mounted(TrackPress, PressFact.Pressed({ row, x: point.x, y: point.y }));
	return settle(s);
};

/** The pointer moved over `row` while the press is down (`clampedRow` defaults to `row`). */
export const movePress = (
	s: EditorScene,
	row: number,
	options: { readonly clampedRow?: number; readonly x?: number; readonly y?: number } = {},
): ReadonlyArray<PromptFlowXmlEvents> => {
	s.mounted(
		TrackPress,
		PressFact.Moved({ row, clampedRow: options.clampedRow ?? row, x: options.x ?? 0, y: options.y ?? 0 }),
	);
	return settle(s);
};

/** The press ended; `selection` is a native highlight `TrackPress` mapped into one editable row. */
export const releasePress = (
	s: EditorScene,
	selection: { readonly row: number; readonly from: number; readonly to: number } | null = null,
): ReadonlyArray<PromptFlowXmlEvents> => {
	s.mounted(TrackPress, PressFact.Released({ selection }));
	return settle(s);
};

/** Escape while the press is down. */
export const cancelPress = (s: EditorScene): ReadonlyArray<PromptFlowXmlEvents> => {
	s.mounted(TrackPress, PressFact.Cancelled());
	return settle(s);
};

/** A fact of the drag loop (`Lifted`, `Moved`, `Dropped`, `Cancelled`), as `TrackDrag` reports it. */
export const dragFact = (s: EditorScene, fact: DragFact): ReadonlyArray<PromptFlowXmlEvents> => {
	s.mounted(TrackDrag, fact);
	return settle(s);
};

/** Ends the drop flash (resolves `WaitBeforeFlashEnd`). */
export const endFlash = (s: EditorScene): ReadonlyArray<PromptFlowXmlEvents> => {
	s.resolve(WaitBeforeFlashEnd, PromptFlowXmlMessage.CompletedWaitBeforeFlashEnd());
	return settle(s);
};

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

/** The document the parent holds now. */
export const prompt = (s: EditorScene): PromptDocument => s.current.props.prompt;

/** The selection the parent holds now. */
export const selectedNodeId = (s: EditorScene): string | undefined => s.current.props.selectedNodeId;

/** The document as Raw renders it, one line per row. */
export const documentText = (s: EditorScene): string =>
	buildXmlLineModel(prompt(s))
		.lines.map((line) => line.text)
		.join("\n");

/** The text of each top-level paragraph, in order (other blocks are left out). */
export const paragraphTexts = (s: EditorScene): ReadonlyArray<string> =>
	prompt(s).nodes.flatMap((node) =>
		node.type === "paragraph" ? [node.content.map((part) => (typeof part === "string" ? part : "")).join("")] : [],
	);

/** The node ids of the rows stamped selected (`data-prompt-row-selected`), in document order; gap rows carry none. */
export const selectedRows = (s: EditorScene): ReadonlyArray<string> =>
	s.all(Locator.attr("data-prompt-row-selected")).flatMap((node) => {
		const id = node.attrs?.["data-prompt-node-id"];
		return id === undefined ? [] : [id];
	});

/** Each row as the paint checks read it: index, node id, role. */
interface RowPaint {
	readonly row: number;
	readonly nodeId: string | null;
	readonly role: string | null;
}

const rowsWith = (s: EditorScene, inside: Locator.Locator | undefined): ReadonlyArray<RowPaint> =>
	s
		.all(Locator.attr("data-row-index"))
		.filter((row) => inside === undefined || Locator.all(row, inside).some((node) => node !== row))
		.map((row) => ({
			row: Number(row.attrs?.["data-row-index"]),
			nodeId: row.attrs?.["data-prompt-node-id"] ?? null,
			role: row.attrs?.["data-prompt-row-role"] ?? null,
		}));

/** The rows that carry the unit wash (hover, edit or selection fill: the `transition-colors` overlay), in order. */
export const washedRows = (s: EditorScene): ReadonlyArray<RowPaint> => rowsWith(s, Locator.className("transition-colors"));

/** The indices of the rows that carry the selection rail (`data-prompt-selection-rail`). */
export const railRows = (s: EditorScene): ReadonlyArray<number> =>
	rowsWith(s, Locator.attr("data-prompt-selection-rail")).map((paint) => paint.row);

/** The indices of the rows stamped `data-prompt-row-selected`, gap rows included. */
export const stampedRows = (s: EditorScene): ReadonlyArray<number> =>
	s.all(Locator.attr("data-prompt-row-selected")).map((row) => Number(row.attrs?.["data-row-index"]));

/** The events the last helper step emitted, in order. */
export const emittedByLastStep = (s: EditorScene): ReadonlyArray<PromptFlowXmlEvents> => lastEvents.get(s) ?? [];
