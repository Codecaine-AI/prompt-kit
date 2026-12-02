// generated from src/ui/editor/buffer/drag-controller.tsx@e1c312f4e949de0550d109cecb6309cecfedcfdb267eba3e8be4479ae77d7162
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { EDITOR_COLORS, EDITOR_METRICS, PROMPT_EDITOR_ROOT_CLASS, editorTypeStyle } from "../../surface/editor-surface"
import { highlightXmlLine } from "../../surface/xml-highlight"
import { promptFlowIndentForDepth } from "./node-geometry"
import { type ItemDropCommand } from "./drop-targeting"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// React's style rule: a number gets px, except on a unitless property, and an empty value is left out.
const unitless = new Set(["animationIterationCount","aspectRatio","borderImageOutset","borderImageSlice","borderImageWidth","boxFlex","boxFlexGroup","boxOrdinalGroup","columnCount","columns","flex","flexGrow","flexPositive","flexShrink","flexNegative","flexOrder","gridArea","gridRow","gridRowEnd","gridRowSpan","gridRowStart","gridColumn","gridColumnEnd","gridColumnSpan","gridColumnStart","fontWeight","lineClamp","lineHeight","opacity","order","orphans","scale","tabSize","widows","zIndex","zoom","fillOpacity","floodOpacity","stopOpacity","strokeDasharray","strokeDashoffset","strokeMiterlimit","strokeOpacity","strokeWidth"])
const viewStyle = (style: object | null | undefined): Html.Style => {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(style ?? {})) {
    if (value === null || value === undefined || typeof value === "boolean" || value === "") continue
    out[name] = typeof value === "number" && value !== 0 && !unitless.has(name) && !name.startsWith("--")
      ? `${value}px`
      : String(value).trim()
  }
  return out as Html.Style
}

interface DragState {
	/**
	 * What the drag moves: a whole BLOCK (gutter grip) or one LIST ITEM (the
	 * inline handle at the item's marker). The two share the ghost, the
	 * insertion line, and the pointer loop; only targeting and commit differ.
	 */
	kind: "block" | "item";
	/** Node being dragged — the block's id, or the GRABBED item's own id. */
	nodeId: string;
	/** Item drags only: the containing list and the dragged run's START index. */
	listId?: string;
	itemIndex?: number;
	/**
	 * Item drags only: how many contiguous items the drag carries. 1 for a
	 * plain item drag; >1 when the grabbed item was part of the current
	 * multi-item selection, which then moves as ONE object.
	 */
	itemCount?: number;
	/** Item drags only: the ids of every carried item, in list order. */
	groupItemIds?: string[];
	/**
	 * Block drags only: set when the drag carries a structural BLOCK RUN — a
	 * contiguous run of siblings under one parent (null = top level), lifted
	 * as one object. Targeting excludes the run's interior boundaries and the
	 * commit routes through `moveBlocks` instead of `moveNear`.
	 */
	blockRun?: {
		parentId: string | null;
		fromIndex: number;
		count: number;
		blockIds: string[];
	};
	/**
	 * Rows (in `lines`) the dragged unit spans at lift-off — a group drag's
	 * union of item extents. Drives dimming, so every carried row reads as
	 * lifted out.
	 */
	rowRange: { start: number; end: number };
	/**
	 * Every rendered line of the block, so the floating ghost shows the WHOLE
	 * block ("you can see the overview"), react-beautiful-dnd style — not just
	 * the first few lines.
	 */
	ghostLines: string[];
	/** Total line count of the dragged block, for the "N lines" badge. */
	lineCount: number;
	/** Pixel width of the grabbed row, so the ghost matches the source width. */
	width: number;
	/** Computed runtime line height captured from the grabbed row. */
	lineHeight: number;
	/** Current pointer position (viewport coords). */
	x: number;
	y: number;
	/** Pointer offset within the grabbed row, so the ghost tracks naturally. */
	offsetX: number;
	offsetY: number;
}

interface DropTargetState {
	/** Row index (in `lines`) the insertion line snaps above. */
	rowIndex: number;
	/** y position (viewport) of the insertion line. */
	y: number;
	/** Indent depth of the drop target, so into-a-section vs between-sections differ. */
	depth: number;
	/** Horizontal content bounds, needed when content-width constrains the rows. */
	x: number;
	width: number;
	/**
	 * Item drags only: what release commits — an insertion slot in a (possibly
	 * different) list's ORIGINAL indexing, or a nest-under-item drop that
	 * creates depth. Blocks re-derive their target from `rowIndex` instead.
	 */
	itemTarget?: ItemDropCommand;
	/**
	 * Block drags: the insertion slot in the SIBLING indexing of the dragged
	 * block's parent (`k` = before sibling k; sibling count = after the last).
	 * Block-run commits speak this directly; single blocks keep the
	 * `rowIndex` → moveNear resolution.
	 */
	blockSlot?: number;
}

export interface XmlDragApi<M> {
	draggingId: string | null;
	drag: DragState | null;
	dropTarget: DropTargetState | null;
	/**
	 * Ids to flash after a committed drop: the moved block, or every item of
	 * the moved run — the flash covers the whole object that landed.
	 */
	flashIds: readonly string[] | null;
	startDrag: (
		event: unknown,
		nodeId: string,
		options?: DragStartOptions,
	) => M;
	startItemDrag: (
		event: unknown,
		item: ItemDragSpec,
		options?: DragStartOptions,
	) => M;
	/** Lifts a structural block run (contiguous siblings) as one object. */
	startBlockRunDrag: (
		event: unknown,
		run: BlockRunDragSpec,
		options?: DragStartOptions,
	) => M;
}

export interface DragStartOptions {
	/** The caller already thresholded the gesture (body-move): lift NOW instead
	 * of arming the controller's own travel threshold. */
	immediate?: boolean;
}

export interface BlockRunDragSpec {
	/** Parent of the run's siblings; null = the document's top level. */
	parentId: string | null;
	/** Start index of the run in the parent's children. */
	fromIndex: number;
	/** Contiguous run length. */
	count: number;
	/** Ids of every carried block, in sibling order. */
	blockIds: readonly string[];
	/** The block whose handle was grabbed (the pointer's anchor row). */
	grabbedId: string;
}

export interface ItemDragSpec {
	listId: string;
	/** The item whose handle was grabbed (the pointer's anchor row). */
	itemId: string;
	/** Start index of the dragged run — the grabbed item's for a single drag. */
	itemIndex: number;
	/** Contiguous run length; omitted / 1 = plain single-item drag. */
	count?: number;
	/** Ids of every carried item, in list order. Defaults to `[itemId]`. */
	itemIds?: readonly string[];
}

export const DragGhost = <M>(h: Html.H<M>, { drag }: { drag: XmlDragApi<M> }) => {
  if (!drag.drag) return null;
  const state = drag.drag;
  const firstLine =
		state.ghostLines.find((text) => text.trim().length > 0) ??
		state.ghostLines[0] ??
		"";
  const moreCount = state.lineCount - 1;
  return (
		h.div.class(`${PROMPT_EDITOR_ROOT_CLASS} pointer-events-none fixed z-50 origin-top-left font-mono`).style(viewStyle({
				...editorTypeStyle,
				lineHeight: `${state.lineHeight}px`,
				left: state.x - state.offsetX,
				top: state.y - state.offsetY,
				maxWidth: Math.min(state.width, 480),
				transform: "scale(0.9)",
				opacity: "var(--prompt-editor-drag-ghost-opacity, 0.8)",
			})).children(h.div.class("flex items-baseline gap-2 overflow-hidden rounded-[var(--ds-radius-base)] border py-1 pl-3 pr-3 shadow-[shadow:var(--ds-shadow-glass)]").style(viewStyle({
					background: EDITOR_COLORS.bg,
					color: EDITOR_COLORS.fg,
					borderColor: EDITOR_COLORS.guide,
				})).children(h.div.class("min-w-0 overflow-hidden text-ellipsis whitespace-pre").children(viewChild(highlightXmlLine(firstLine.trim()))), viewChild(moreCount > 0 && (
					h.span.class("shrink-0 whitespace-nowrap text-[length:var(--ds-font-size-micro)]").style(viewStyle({ color: EDITOR_COLORS.lineNumber ?? EDITOR_COLORS.fg, opacity: 0.7 })).children("+", viewChild(moreCount), " more")
				))))
	);
}

export const DropIndicator = <M>(h: Html.H<M>, {
	drag,
	gutterWidth,
}: {
	drag: XmlDragApi<M>;
	gutterWidth: string;
}) => {
  const target = drag.dropTarget;
  if (!drag.drag || !target) return null;
  return (
		h.div.attr("data-prompt-drop-indicator", "").class("pointer-events-none fixed z-[var(--ds-z-overlay)] flex items-center").style(viewStyle({
				left: target.x,
				width: target.width,
				top: `calc(${target.y}px - (${EDITOR_METRICS.dropLineWidth} / 2))`,
			})).children(h.div.class("flex-1").style(viewStyle({
					height: EDITOR_METRICS.dropLineWidth,
					// Same column math as the indent guides: gutter + body padding +
					// the target depth's text indent, so the line starts exactly at
					// the text column it would insert into.
					marginLeft: `calc(${gutterWidth} + var(--ds-space-3) + ${promptFlowIndentForDepth(
						target.depth,
					)})`,
					background: EDITOR_COLORS.dropLine,
					opacity: "var(--prompt-editor-drop-line-opacity, 0.95)",
				})))
	);
}
