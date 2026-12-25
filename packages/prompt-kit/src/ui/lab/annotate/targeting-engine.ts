// Slice: the imperative half of annotate-mode targeting — the DOM listeners,
// target resolution and ring geometry that the PromptTargeting component's
// TrackTargets mount runs on its container. Ported from the annotations
// package's `useTargeting` (hover ring + chip, Cmd/Ctrl-drag range, selected
// ring, scroll/resize re-measure) plus the prompt-specific wiring the lab
// shell put around it (row → node resolution, range → prompt-range mapping,
// the click-capture pin with its release-click swallow and sticky pin, and
// Escape clearing the pin). No framework import: it reports plain signals.

import type { PromptAnnotationTarget, PromptRangeTarget } from "../../../annotations/schema";
import type { PromptDocument } from "../../../document/nodes/types";
import { buildXmlLineModel, type XmlLine } from "../../../document/render/line-model";
import { promptBlockLabel } from "../../editor/model";
import {
	annotationRowElements,
	buildAnnotationParentMap,
	closestPromptRow,
	mapDomRangeToPromptRange,
	promptRangeRowElements,
	rowDisplayRegions,
} from "./annotation-targeting";

/** A box in the container's content coordinates (scroll offsets included). */
interface OverlayRect {
	readonly top: number;
	readonly left: number;
	readonly width: number;
	readonly height: number;
}

/** What the engine reports. Each geometry signal is sent only when it changes. */
export type TargetingSignal =
	| { readonly _tag: "Hovered"; readonly hover: { readonly rect: OverlayRect; readonly label: string } | null }
	| { readonly _tag: "Dragged"; readonly rect: OverlayRect | null }
	| { readonly _tag: "Selected"; readonly rect: OverlayRect | null }
	| { readonly _tag: "PickedNode"; readonly nodeId: string }
	| { readonly _tag: "PickedRange"; readonly target: PromptRangeTarget }
	| { readonly _tag: "PressedEscape" };

export interface TargetingInput {
	readonly active: boolean;
	readonly prompt: PromptDocument;
	readonly pinned: PromptAnnotationTarget | null;
}

/** Elements that are never targetable: controls and the annotation UI itself. */
const DEFAULT_SKIP_SELECTOR = [
	"button",
	"textarea",
	"input",
	"select",
	'[contenteditable="true"]',
	"[data-annotation-ui]",
].join(", ");

interface Derived {
	readonly lines: readonly XmlLine[];
	readonly labels: ReadonlyMap<string, string>;
	readonly parents: ReadonlyMap<string, string>;
}

const derivedCache = new WeakMap<PromptDocument, Derived>();

/**
 * The line model, the chip labels and the parent links for one prompt,
 * cached by the prompt's identity. Labels name nodes the way the details
 * zone does; item ids label as "List item".
 */
function targetingDerived(prompt: PromptDocument): Derived {
	const cached = derivedCache.get(prompt);
	if (cached) return cached;
	const { lines } = buildXmlLineModel(prompt, { variables: undefined });
	const labels = new Map<string, string>();
	for (const line of lines) {
		if (line.role === "gap") continue;
		if (!labels.has(line.nodeId)) labels.set(line.nodeId, promptBlockLabel(line.node));
		if (line.itemId && !labels.has(line.itemId)) labels.set(line.itemId, "List item");
	}
	const derived = { lines, labels, parents: buildAnnotationParentMap(prompt) };
	derivedCache.set(prompt, derived);
	return derived;
}

function rectsEqual(a: OverlayRect | null, b: OverlayRect | null): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

function sameElementList(a: readonly HTMLElement[] | null, b: readonly HTMLElement[] | null): boolean {
	if (a === b) return true;
	if (!a || !b || a.length !== b.length) return false;
	return a.every((element, index) => element === b[index]);
}

/** Union bounding rect of `elements` in `container`'s content coordinates. */
function measureUnionRect(elements: readonly HTMLElement[], container: HTMLElement): OverlayRect | null {
	let top = Infinity;
	let left = Infinity;
	let right = -Infinity;
	let bottom = -Infinity;
	let any = false;
	for (const element of elements) {
		if (!element.isConnected) continue;
		const rect = element.getBoundingClientRect();
		top = Math.min(top, rect.top);
		left = Math.min(left, rect.left);
		right = Math.max(right, rect.right);
		bottom = Math.max(bottom, rect.bottom);
		any = true;
	}
	if (!any) return null;
	const containerRect = container.getBoundingClientRect();
	return {
		top: top - containerRect.top + container.scrollTop,
		left: left - containerRect.left + container.scrollLeft,
		width: right - left,
		height: bottom - top,
	};
}

/** Bounding rect of the live selection in `container`'s content coordinates. */
function measureSelectionRect(selection: Selection | null, container: HTMLElement): OverlayRect | null {
	if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
	const range = selection.getRangeAt(0);
	if (!container.contains(range.startContainer) && !container.contains(range.endContainer)) return null;
	const rects: Array<Pick<DOMRect, "top" | "left" | "right" | "bottom">> = [];
	if (typeof range.getClientRects === "function") {
		for (const rect of Array.from(range.getClientRects())) {
			if (rect.width > 0 || rect.height > 0) rects.push(rect);
		}
	}
	if (rects.length === 0 && typeof range.getBoundingClientRect === "function") {
		const rect = range.getBoundingClientRect();
		if (rect.width > 0 || rect.height > 0) rects.push(rect);
	}
	if (rects.length === 0) return null;
	let top = Infinity;
	let left = Infinity;
	let right = -Infinity;
	let bottom = -Infinity;
	for (const rect of rects) {
		top = Math.min(top, rect.top);
		left = Math.min(left, rect.left);
		right = Math.max(right, rect.right);
		bottom = Math.max(bottom, rect.bottom);
	}
	const containerRect = container.getBoundingClientRect();
	return {
		top: top - containerRect.top + container.scrollTop,
		left: left - containerRect.left + container.scrollLeft,
		width: right - left,
		height: bottom - top,
	};
}

/** The container plus every scrolling ancestor. */
function scrollListenTargets(container: HTMLElement): HTMLElement[] {
	const targets: HTMLElement[] = [container];
	const view = container.ownerDocument.defaultView;
	let node = container.parentElement;
	while (node) {
		if (view) {
			const style = view.getComputedStyle(node);
			if (/(auto|scroll|overlay)/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) targets.push(node);
		}
		node = node.parentElement;
	}
	return targets;
}

function nodeInsideSkip(node: Node, container: HTMLElement): boolean {
	const element = node instanceof HTMLElement ? node : node.parentElement;
	const hit = element?.closest(DEFAULT_SKIP_SELECTOR);
	return !!hit && container.contains(hit);
}

/** The range modifier is Cmd on macOS and Ctrl elsewhere; either counts. */
const modifierHeld = (event: { metaKey: boolean; ctrlKey: boolean }) => event.metaKey || event.ctrlKey;

/**
 * Starts targeting on `container`. `update` takes each new input (the mount's
 * args); `stop` removes every listener. Signals report through `emit`.
 */
export function startTargeting(
	container: HTMLElement,
	initial: TargetingInput,
	emit: (signal: TargetingSignal) => void,
): { readonly update: (input: TargetingInput) => void; readonly stop: () => void } {
	const doc = container.ownerDocument;
	const view = doc.defaultView;
	let input = initial;
	let hover: { elements: HTMLElement[]; label: string } | null = null;
	let selectedElements: HTMLElement[] | null = null;
	let drag: { modifier: boolean } | null = null;
	// The click that RELEASES a range drag must not re-pin anything.
	let swallowReleaseClick = false;
	let hoverSent: { rect: OverlayRect; label: string } | null = null;
	let selectedSent: OverlayRect | null = null;
	let dragSent: OverlayRect | null = null;
	let frame = 0;
	let scrollTargets: HTMLElement[] = [];

	const suppressHover = () => input.pinned !== null;

	const sendHover = (next: { rect: OverlayRect; label: string } | null) => {
		if (next === hoverSent || (next && hoverSent && next.label === hoverSent.label && rectsEqual(next.rect, hoverSent.rect))) return;
		hoverSent = next;
		emit({ _tag: "Hovered", hover: next });
	};
	const sendDrag = (next: OverlayRect | null) => {
		if (rectsEqual(next, dragSent)) return;
		dragSent = next;
		emit({ _tag: "Dragged", rect: next });
	};
	const sendSelected = (next: OverlayRect | null) => {
		if (rectsEqual(next, selectedSent)) return;
		selectedSent = next;
		emit({ _tag: "Selected", rect: next });
	};

	const measure = () => {
		const hoverRect = hover ? measureUnionRect(hover.elements, container) : null;
		sendHover(hover && hoverRect ? { rect: hoverRect, label: hover.label } : null);
		sendSelected(selectedElements && selectedElements.length > 0 ? measureUnionRect(selectedElements, container) : null);
	};
	const schedule = () => {
		if (!view) return;
		view.cancelAnimationFrame(frame);
		frame = view.requestAnimationFrame(measure);
	};
	// Measure now, then once more on the next frame to catch late layout.
	const measureNow = () => {
		measure();
		schedule();
	};

	const setHover = (next: { elements: HTMLElement[]; label: string } | null) => {
		hover = next;
		measureNow();
	};

	/** Element → the row's own node: its text regions and its chip label. */
	const resolveTarget = (element: HTMLElement): { nodeId: string; elements: HTMLElement[]; label: string } | null => {
		const row = closestPromptRow(element);
		if (!row) return null;
		const nodeId = row.getAttribute("data-prompt-node-id");
		if (!nodeId) return null;
		const { labels, lines } = targetingDerived(input.prompt);
		const rows = annotationRowElements(container, nodeId, lines);
		if (rows.length === 0) return null;
		return { nodeId, elements: rowDisplayRegions(rows), label: labels.get(nodeId) ?? `Node ${nodeId}` };
	};

	const resolveSelected = () => {
		const pinned = input.pinned;
		let next: HTMLElement[] | null = null;
		if (input.active && pinned) {
			const rows =
				pinned.kind === "prompt-range"
					? promptRangeRowElements(container, targetingDerived(input.prompt).lines, pinned)
					: annotationRowElements(container, pinned.nodeId, targetingDerived(input.prompt).lines);
			next = rows.length > 0 ? rowDisplayRegions(rows) : null;
		}
		if (!sameElementList(selectedElements, next)) selectedElements = next;
	};

	const emitRangeSelection = () => {
		if (!input.active || !view) return;
		const selection = view.getSelection();
		if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
		const range = selection.getRangeAt(0);
		if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return;
		if (nodeInsideSkip(range.startContainer, container) || nodeInsideSkip(range.endContainer, container)) return;
		const { lines, parents } = targetingDerived(input.prompt);
		const target = mapDomRangeToPromptRange({ container, range, lines, docId: input.prompt.id, parents });
		if (target) {
			swallowReleaseClick = true;
			emit({ _tag: "PickedRange", target });
		}
		// Annotate mode annotates: the native selection has served its purpose.
		if (typeof selection.removeAllRanges === "function") selection.removeAllRanges();
	};

	const onMouseDownCapture = () => {
		// A fresh press disarms the release-click swallow.
		swallowReleaseClick = false;
	};
	const onMouseDown = (event: MouseEvent) => {
		if (!input.active || event.button !== 0) return;
		if (!(event.target instanceof Node) || !container.contains(event.target)) return;
		drag = { modifier: modifierHeld(event) };
		sendDrag(null);
	};
	const onMouseMove = (event: MouseEvent) => {
		if (!input.active || !view) return;
		if (drag) {
			if (!drag.modifier) drag.modifier = modifierHeld(event);
			if (drag.modifier) {
				const rect = measureSelectionRect(view.getSelection(), container);
				if (rect) {
					sendDrag(rect);
					if (hover) setHover(null);
					return;
				}
				sendDrag(null);
			}
		}
		if (suppressHover()) return;
		const raw = event.target;
		if (!(raw instanceof HTMLElement) || !container.contains(raw)) return;
		if (raw.closest(DEFAULT_SKIP_SELECTOR)) {
			if (hover) setHover(null);
			return;
		}
		const resolved = resolveTarget(raw);
		if (!resolved || resolved.elements.length === 0) {
			if (hover) setHover(null);
			return;
		}
		if (hover && hover.label === resolved.label && sameElementList(hover.elements, resolved.elements)) return;
		setHover({ elements: [...resolved.elements], label: resolved.label });
	};
	const onMouseLeave = () => {
		if (hover) setHover(null);
	};
	/**
	 * Annotate-mode clicks pick targets instead of editing. Skip elements keep
	 * their own clicks; the release click of a range drag is swallowed; while
	 * a target is pinned every document click is consumed (sticky pin); a
	 * click on a row picks that row's node.
	 */
	const onClickCapture = (event: MouseEvent) => {
		if (!input.active || !view) return;
		const raw = event.target;
		if (!(raw instanceof HTMLElement)) return;
		if (raw.closest(DEFAULT_SKIP_SELECTOR)) return;
		if (swallowReleaseClick) {
			swallowReleaseClick = false;
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (input.pinned) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		const resolved = resolveTarget(raw);
		if (!resolved) return;
		event.preventDefault();
		event.stopPropagation();
		const selection = view.getSelection();
		if (selection && !selection.isCollapsed) return;
		emit({ _tag: "PickedNode", nodeId: resolved.nodeId });
	};
	const onMouseUp = (event: MouseEvent) => {
		const current = drag;
		drag = null;
		sendDrag(null);
		if (!input.active) return;
		if (!current?.modifier && !modifierHeld(event)) return;
		emitRangeSelection();
	};
	const onKeyUp = (event: KeyboardEvent) => {
		if (!input.active || !modifierHeld(event)) return;
		emitRangeSelection();
	};
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key !== "Escape" || !input.pinned) return;
		// The pinned target owns Escape: the lab's document handler stands down.
		event.preventDefault();
		event.stopPropagation();
		emit({ _tag: "PressedEscape" });
	};
	// A drag that releases outside the container still completes.
	const onDocumentMouseUp = (event: MouseEvent) => {
		const current = drag;
		if (!current) return;
		drag = null;
		sendDrag(null);
		if (!input.active) return;
		if (!current.modifier && !modifierHeld(event)) return;
		emitRangeSelection();
	};

	const watchScroll = (on: boolean) => {
		if (!view) return;
		if (on) {
			scrollTargets = scrollListenTargets(container);
			view.addEventListener("resize", schedule);
			view.addEventListener("scroll", schedule, { passive: true });
			container.addEventListener("scroll", schedule, { capture: true, passive: true });
			for (const target of scrollTargets) target.addEventListener("scroll", schedule, { passive: true });
		} else {
			view.removeEventListener("resize", schedule);
			view.removeEventListener("scroll", schedule);
			container.removeEventListener("scroll", schedule, { capture: true });
			for (const target of scrollTargets) target.removeEventListener("scroll", schedule);
			scrollTargets = [];
		}
	};

	container.addEventListener("mousedown", onMouseDownCapture, true);
	container.addEventListener("mousedown", onMouseDown);
	container.addEventListener("mousemove", onMouseMove);
	container.addEventListener("mouseleave", onMouseLeave);
	container.addEventListener("click", onClickCapture, true);
	container.addEventListener("mouseup", onMouseUp);
	container.addEventListener("keyup", onKeyUp);
	container.addEventListener("keydown", onKeyDown);
	doc.addEventListener("mouseup", onDocumentMouseUp);

	const apply = (next: TargetingInput, previous: TargetingInput | null) => {
		input = next;
		if (next.active !== previous?.active) watchScroll(next.active);
		if (!next.active) {
			hover = null;
			selectedElements = null;
			drag = null;
			swallowReleaseClick = false;
			sendDrag(null);
			measure();
			return;
		}
		// A pinned target (the composer is open) stands the hover affordance down.
		if (next.pinned !== null) hover = null;
		resolveSelected();
		measureNow();
	};
	apply(initial, null);

	return {
		update: (next) => apply(next, input),
		stop: () => {
			view?.cancelAnimationFrame(frame);
			watchScroll(false);
			container.removeEventListener("mousedown", onMouseDownCapture, true);
			container.removeEventListener("mousedown", onMouseDown);
			container.removeEventListener("mousemove", onMouseMove);
			container.removeEventListener("mouseleave", onMouseLeave);
			container.removeEventListener("click", onClickCapture, true);
			container.removeEventListener("mouseup", onMouseUp);
			container.removeEventListener("keyup", onKeyUp);
			container.removeEventListener("keydown", onKeyDown);
			doc.removeEventListener("mouseup", onDocumentMouseUp);
		},
	};
}
