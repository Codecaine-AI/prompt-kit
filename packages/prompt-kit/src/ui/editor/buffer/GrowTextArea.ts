// Slice: auto-growing inline-edit textarea shared by the item + block editors.
import { Component, Mount } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";

import {
	EDITOR_COLORS,
	EDITOR_METRICS,
	PROMPT_EDITOR_ROOT_CLASS,
	editorTypeStyle,
} from "../../surface/editor-surface";
import { EditCaret } from "../domain";

/** Screen-reader wiring for a listbox the host opens over the caret. */
export interface EditorAriaAttributes {
	role: "combobox";
	"aria-expanded": boolean;
	"aria-controls": string;
	"aria-activedescendant"?: string;
	"aria-autocomplete": "list";
}

/** What the editing surface hears from the textarea. Each handler returns the surface's message. */
export interface EditorHandlers<M> {
	/** `input`: the value the user left, and the selection after the edit. */
	readonly updatedText: (payload: {
		value: string;
		selectionStart: number | null;
		selectionEnd: number | null;
	}) => M;
	/** `keydown`. Returns a message only for a key the surface claims: the default is then cancelled. */
	readonly pressedKey: (payload: Html.KeyPayload) => M | undefined;
	readonly blurred: M;
	/** `paste`. Returns a message only when the surface takes the paste over. */
	readonly pasted: (text: string) => M | undefined;
}

/** Moves the selection to `caret`: an offset (clamped), the end, or a `[start, end]` range. */
const seatCaret = (node: HTMLTextAreaElement, caret: EditCaret) => {
	const clamp = (offset: number) => Math.max(0, Math.min(offset, node.value.length));
	if (typeof caret === "object") {
		node.setSelectionRange(clamp(caret[0]), clamp(caret[1]));
		return;
	}
	const offset = caret === "end" ? node.value.length : clamp(caret);
	node.setSelectionRange(offset, offset);
};

/** Sets the textarea's height to its content, so it never scrolls. */
const fitHeight = (node: HTMLTextAreaElement) => {
	node.style.height = "auto";
	node.style.height = `${node.scrollHeight}px`;
};

/**
 * Keeps the textarea's text content (its default value) equal to its value.
 * React did this for a controlled textarea, and the accessibility tree reads
 * that text: a combobox editor's snapshot is its value twice. The content
 * never changes what the user sees, because the value is already set.
 */
const syncContent = (node: HTMLTextAreaElement, value: string) => {
	if (node.defaultValue !== value) node.defaultValue = value;
};

/**
 * Focuses the textarea, seats the caret once, and keeps the auto-grow height
 * and the text content current. The caret applies on mount only: splits, merges and row-to-row
 * moves remount the editor (a new edit key), so mount-time placement is
 * exactly "where the edit landed". The height follows each new `value`, a
 * `style` or `class` change on the closest `.prompt-editor-surface` (the
 * style rail changes the metrics without changing the text) and a resize of
 * the parent element.
 */
export const SeatEditor = Mount.make(
	"SeatEditor",
	{ args: { caret: Schema.optional(EditCaret), value: Schema.String } },
	(node: HTMLTextAreaElement, { caret, value }, changes) =>
		Effect.gen(function* () {
			const resize = () => fitHeight(node);
			syncContent(node, value);
			resize();
			const surface = node.closest(`.${PROMPT_EDITOR_ROOT_CLASS}`);
			const parent = node.parentElement;
			const mutationObserver = new MutationObserver(resize);
			if (surface !== null) mutationObserver.observe(surface, { attributes: true, attributeFilter: ["style", "class"] });
			const resizeObserver = new ResizeObserver(resize);
			if (parent !== null) resizeObserver.observe(parent);
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					mutationObserver.disconnect();
					resizeObserver.disconnect();
				}),
			);
			// The edit target may move between rows within one commit (split,
			// merge, arrow navigation): focusing on mount keeps the caret alive
			// without a click.
			if (node.ownerDocument.activeElement !== node) node.focus();
			if (caret !== undefined) seatCaret(node, caret);
			// Each render's new value re-fits the height (the first is the mount's own).
			yield* Stream.runForEach(changes, (next) =>
				Effect.sync(() => {
					syncContent(node, next.value);
					resize();
				}),
			);
			return Component.noop;
		}),
);

const TEXTAREA_CLASS =
	"m-0 min-h-4 w-full resize-none overflow-hidden border-0 bg-transparent p-0 font-mono outline-none";

/** The combobox wiring as attributes, `aria-activedescendant` left out when unset. */
const ariaAttributes = (aria: EditorAriaAttributes | undefined): Readonly<Record<string, string | undefined>> =>
	aria === undefined
		? {}
		: {
				role: aria.role,
				"aria-expanded": String(aria["aria-expanded"]),
				"aria-controls": aria["aria-controls"],
				"aria-activedescendant": aria["aria-activedescendant"],
				"aria-autocomplete": aria["aria-autocomplete"],
			};

/**
 * Auto-growing textarea matching the row's runtime mono metrics exactly, with
 * no padding, so inline editing keeps the surface flush. The surface decides
 * every key (the IME guard, Escape, the Enter guard and the slash menu's keys
 * included) through `on.pressedKey`.
 */
export const GrowTextArea = <M>(
	h: Html.H<M>,
	options: {
		readonly value: string;
		readonly caret: EditCaret | undefined;
		/**
		 * Combobox wiring for an overlay the host controls (the slash menu),
		 * written verbatim so the host owns the whole relationship.
		 */
		readonly aria?: EditorAriaAttributes | undefined;
		/**
		 * Ink for the edited text. Defaults to the surface foreground; a row whose
		 * resting text is syntax-colored passes that color so opening the editor
		 * does not repaint the line.
		 */
		readonly color?: string | undefined;
		readonly on: EditorHandlers<M>;
	},
) => {
	const { on } = options;
	return h.textarea
		.value(options.value)
		.attr("rows", "1")
		.attr("spellcheck", "false")
		.attrs(ariaAttributes(options.aria))
		.class(TEXTAREA_CLASS)
		.style({
			...editorTypeStyle,
			// The row body owns the font size (landmark open tags scale theirs
			// up); everywhere else the inherited size IS the metric, so the
			// editor never changes glyph size when the caret arrives.
			fontSize: "inherit",
			fontWeight: "inherit",
			minHeight: EDITOR_METRICS.lineHeight,
			color: options.color ?? EDITOR_COLORS.fg,
		})
		.onMount(SeatEditor({ caret: options.caret, value: options.value }))
		// A click inside the editor is the editor's: it never reaches the row.
		.on("click", () => undefined)
		.on("input", ({ value, selectionStart, selectionEnd }) => on.updatedText({ value, selectionStart, selectionEnd }))
		.on("keydown", (payload) => on.pressedKey(payload), { preventDefault: true })
		.on("blur", on.blurred)
		.on("paste", ({ text }) => on.pasted(text), { preventDefault: true });
};
