/**
 * PromptTargeting: the annotate-mode targeting container. Hover a row and a
 * dotted ring glides to its node with a label chip; click a row to pick its
 * node; hold Cmd (Ctrl off macOS) and drag to pick a text range; the pinned
 * target keeps a selected ring. Ported from the annotations package's
 * `useTargeting` plus the lab shell's prompt-specific wiring.
 *
 * API
 * - Props
 *   - `active: boolean`: annotate mode. Off, nothing listens and no overlay renders.
 *   - `prompt: PromptDocument`: the document the surface renders. Rows map to
 *     its line model (`buildXmlLineModel(prompt, { variables: undefined })`),
 *     chip labels come from `promptBlockLabel` ("List item" for items).
 *   - `pinned: PromptAnnotationTarget | null`: the pinned target. It draws the
 *     selected ring, stands the hover ring down, makes every click inside a
 *     no-op (sticky pin) and arms Escape.
 *   - `className?: string`: the container's classes. The container must be
 *     positioned (the lab passes `relative flex min-h-0 min-w-0 flex-1 overflow-hidden`).
 * - Slot `content`: the surface (PromptFlowXml, the inline composer, thread
 *   bars). Its rows must carry the editor stamps `data-prompt-node-id`,
 *   `data-prompt-parent-node-id`, `data-prompt-row-role` and a
 *   `[data-prompt-row-text]` region.
 * - Events
 *   - `PickedNode({ nodeId })`: a row click while nothing is pinned (the
 *     row's own node; item rows give the item id).
 *   - `PickedRange({ target })`: a modified drag released inside the
 *     container, mapped to a prompt-range target (cross-node drags widen to
 *     the nearest common ancestor, or the document).
 *   - `RequestedClearPin`: Escape inside the container while a target is
 *     pinned. The key's default is cancelled and its propagation stopped, so
 *     a document Escape handler that checks `defaultPrevented` stands down.
 *
 * The overlays render after the slot: a hidden `span[data-annotation-ui="style"]`
 * that attaches the TARGETING_CSS sheet to the document head
 * (`style[data-lab-style="annotation-targeting"]`), then the hover ring and chip, the live drag ring and the selected ring.
 *
 * The editor must ignore its own row clicks while targeting is active (it
 * checks `closest('[data-annotation-targeting="true"]')` today, which needs a
 * prop in Effect UI): the host dispatches element handlers from its root's
 * capture listener, before the container's native click capture runs, so this
 * container cannot stop them.
 */
import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { PromptAnnotationTarget, PromptRangeTarget } from "../../../annotations/schema";
import { PromptDocument } from "../../domain/PromptDocument";
import { AttachStyleSheet } from "./AmbientWash";
import { startTargeting, type TargetingSignal } from "./targeting-engine";

/** How far the ring extends past the target's union rect on every side. */
const RING_INSET = 3;
/** How far above the ring the label chip sits. */
const CHIP_LIFT = 24;

/**
 * The stylesheet for the overlays, copied from the annotations package so the
 * rings work without the host's Tailwind build. Hosts may override any
 * `--annotation-*` custom property.
 */
export const TARGETING_CSS = `
  [data-annotation-ring],
  [data-annotation-ring-selected],
  [data-annotation-chip],
  [data-annotation-composer] {
    --_annotation-accent: var(--annotation-accent, #6366f1);
    --_annotation-surface: var(--annotation-surface, #ffffff);
    --_annotation-text: var(--annotation-text, #18181b);
    --_annotation-muted: var(--annotation-muted, #71717a);
    --_annotation-border: var(--annotation-border, rgba(0, 0, 0, 0.15));
    --_annotation-danger: var(--annotation-danger, #dc2626);
  }
  @media (prefers-color-scheme: dark) {
    [data-annotation-ring],
    [data-annotation-ring-selected],
    [data-annotation-chip],
    [data-annotation-composer] {
      --_annotation-surface: var(--annotation-surface, #1c1c20);
      --_annotation-text: var(--annotation-text, #e4e4e7);
      --_annotation-muted: var(--annotation-muted, #a1a1aa);
      --_annotation-border: var(--annotation-border, rgba(255, 255, 255, 0.14));
      --_annotation-danger: var(--annotation-danger, #f87171);
    }
  }

  [data-annotation-ui="hover-ring"],
  [data-annotation-ui="hover-chip"],
  [data-annotation-ui="selected-ring"] {
    transition:
      top 120ms ease-out,
      left 120ms ease-out,
      width 120ms ease-out,
      height 120ms ease-out;
  }

  /* Annotate mode annotates — it never shows the native text highlight. The
     selection still EXISTS (the range math depends on it); the dotted drag
     ring is the only visible feedback. */
  [data-annotation-targeting="true"] ::selection {
    background: transparent;
  }
  [data-annotation-targeting="true"]::selection {
    background: transparent;
  }

  /* Rings — below chip below popover. The dotted border is the ENTIRE
     affordance: every ring (hover, live drag, selected) is fill-free, so the
     targeted content is never washed out or tinted. */
  [data-annotation-ring],
  [data-annotation-ring-selected] {
    position: absolute;
    pointer-events: none;
    box-sizing: border-box;
    z-index: 20;
    background: transparent;
    border: 2px dotted var(--_annotation-accent);
    border-style: dotted;
    border-radius: var(--radius, 6px);
  }

  /* Label chip. */
  [data-annotation-chip] {
    position: absolute;
    pointer-events: none;
    z-index: 30;
  }
  [data-annotation-chip] > span {
    display: inline-block;
    max-width: 280px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    background: var(--_annotation-surface);
    color: var(--_annotation-text);
    border: 1px solid var(--_annotation-border);
    border-radius: 6px;
    padding: 2px 6px;
    font-size: 11px;
    line-height: 1.5;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
  }
`;

const OverlayRect = Schema.Struct({
	top: Schema.Number,
	left: Schema.Number,
	width: Schema.Number,
	height: Schema.Number,
});
type OverlayRect = typeof OverlayRect.Type;

const HoverRing = Schema.Struct({ rect: OverlayRect, label: Schema.String });

const PromptTargetingProps = Schema.Struct({
	active: Schema.Boolean,
	prompt: PromptDocument,
	pinned: Schema.NullOr(PromptAnnotationTarget),
	className: Schema.optionalKey(Schema.String),
});

const PromptTargetingModel = Schema.Struct({
	hover: Schema.NullOr(HoverRing),
	drag: Schema.NullOr(OverlayRect),
	selected: Schema.NullOr(OverlayRect),
});
type PromptTargetingModel = typeof PromptTargetingModel.Type;

export const PromptTargetingMessage = UiSchema.TaggedEnum({
	HoveredTarget: { hover: Schema.NullOr(HoverRing) },
	MovedDrag: { rect: Schema.NullOr(OverlayRect) },
	MeasuredSelection: { rect: Schema.NullOr(OverlayRect) },
	ClickedRow: { nodeId: Schema.String },
	ReleasedRange: { target: PromptRangeTarget },
	PressedEscape: {},
});
export type PromptTargetingMessage = typeof PromptTargetingMessage.Type;

export const PromptTargetingEvents = UiSchema.TaggedEnum({
	PickedNode: { nodeId: Schema.String },
	PickedRange: { target: PromptRangeTarget },
	RequestedClearPin: {},
});
export type PromptTargetingEvents = typeof PromptTargetingEvents.Type;

/**
 * Runs the targeting engine on the container for as long as it lives, and
 * reports hover, drag and selection geometry and the picks it sees.
 */
export const TrackTargets = Mount.makeStream(
	"TrackTargets",
	{ args: { active: Schema.Boolean, prompt: PromptDocument, pinned: Schema.NullOr(PromptAnnotationTarget) } },
	(node: HTMLDivElement, first, changes) =>
		Stream.callback<TargetingSignal>((queue) =>
			Effect.gen(function* () {
				const engine = startTargeting(node, first, (signal) => Queue.offerUnsafe(queue, signal));
				yield* Effect.addFinalizer(() => Effect.sync(() => engine.stop()));
				yield* Stream.runForEach(changes, (args) => Effect.sync(() => engine.update(args))).pipe(Effect.forkScoped);
			}),
		),
);

const toMessage = (signal: TargetingSignal): PromptTargetingMessage => {
	switch (signal._tag) {
		case "Hovered":
			return PromptTargetingMessage.HoveredTarget({ hover: signal.hover });
		case "Dragged":
			return PromptTargetingMessage.MovedDrag({ rect: signal.rect });
		case "Selected":
			return PromptTargetingMessage.MeasuredSelection({ rect: signal.rect });
		case "PickedNode":
			return PromptTargetingMessage.ClickedRow({ nodeId: signal.nodeId });
		case "PickedRange":
			return PromptTargetingMessage.ReleasedRange({ target: signal.target });
		case "PressedEscape":
			return PromptTargetingMessage.PressedEscape();
	}
};

const PromptTargetingDef = Html.component({
	name: "PromptTargeting",
	props: PromptTargetingProps,
	model: PromptTargetingModel,
	message: PromptTargetingMessage,
	events: PromptTargetingEvents,
	slots: ["content"],
});

const ringStyle = (rect: OverlayRect): Html.Style => ({
	top: `${rect.top - RING_INSET}px`,
	left: `${rect.left - RING_INSET}px`,
	width: `${rect.width + RING_INSET * 2}px`,
	height: `${rect.height + RING_INSET * 2}px`,
	borderStyle: "dotted",
});

const RING_CLASS = "pointer-events-none absolute z-20 border-2 border-dotted border-primary";

const promptTargetingView = PromptTargetingDef.view((h, model) => {
	const { active, prompt, pinned, className } = h.props;
	const suppressHover = pinned !== null;
	const hover = active && !suppressHover && !model.drag ? model.hover : null;
	// Chip placement: above the ring, or inside its top-left when that would
	// clamp past the container top.
	const ringTop = hover ? hover.rect.top - RING_INSET : 0;
	const ringLeft = hover ? hover.rect.left - RING_INSET : 0;
	const chipInside = hover ? ringTop - CHIP_LIFT < 0 : false;
	const chipTop = chipInside ? ringTop + 4 : hover ? hover.rect.top - CHIP_LIFT : 0;
	const chipLeft = chipInside ? ringLeft + 4 : Math.max(0, ringLeft);
	return h.div
		.attr("data-annotation-targeting", active ? "true" : "false")
		.class(className)
		.onMount(TrackTargets({ active, prompt, pinned }).pipe(Mount.map(toMessage)))
		.children(
			h.slots.content,
			// Effect UI renders no <style> element: a hidden marker attaches the
			// sheet to the document head while targeting is active.
			active &&
				h.span
					.attr("hidden", "")
					.attr("data-annotation-ui", "style")
					.onMount(AttachStyleSheet({ name: "annotation-targeting", css: TARGETING_CSS })),
			hover &&
				h.div
					.attr("data-annotation-ui", "hover-ring")
					.attr("data-annotation-ring", "")
					.class(RING_CLASS)
					.style(ringStyle(hover.rect)),
			hover &&
				h.div
					.attr("data-annotation-ui", "hover-chip")
					.attr("data-annotation-chip", "")
					.attr("data-annotation-chip-placement", chipInside ? "inside" : "above")
					.class("pointer-events-none absolute z-30")
					.style({ top: `${chipTop}px`, left: `${chipLeft}px` })
					.children(
						h.span
							.class("inline-block max-w-[280px] overflow-hidden text-ellipsis whitespace-nowrap rounded-sm border bg-popover px-1.5 py-0.5 text-xs text-popover-foreground shadow-sm")
							.children(hover.label),
					),
			active &&
				model.drag &&
				h.div
					.attr("data-annotation-ui", "drag-ring")
					.attr("data-annotation-ring-selected", "")
					.class(RING_CLASS)
					.style(ringStyle(model.drag)),
			active &&
				model.selected &&
				h.div
					.attr("data-annotation-ui", "selected-ring")
					.attr("data-annotation-ring-selected", "")
					.class(RING_CLASS)
					.style(ringStyle(model.selected)),
		);
});

export const PromptTargeting = PromptTargetingDef.make({
	init: () => ({ hover: null, drag: null, selected: null }),
	update: {
		HoveredTarget: ($, { hover }) => $.evolve({ hover }),
		MovedDrag: ($, { rect }) => $.evolve({ drag: rect }),
		MeasuredSelection: ($, { rect }) => $.evolve({ selected: rect }),
		ClickedRow: ($, { nodeId }) => $.emit(PromptTargetingEvents.PickedNode({ nodeId })),
		ReleasedRange: ($, { target }) => $.emit(PromptTargetingEvents.PickedRange({ target })),
		PressedEscape: ($) => ($.props.pinned === null ? $.model : $.emit(PromptTargetingEvents.RequestedClearPin())),
	},
	view: promptTargetingView,
});
