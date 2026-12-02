/**
 * A rail button with a hover and focus tooltip. The tooltip opens 400ms after
 * the pointer enters or the button takes focus, and closes 100ms after the
 * pointer leaves the button and the tooltip. A click, blur, Escape, a window
 * resize or any scroll closes it at once. It is a manual popover in the top
 * layer, so the glass panel's clipping edge and backdrop filter cannot clip
 * it. The parent passes the button's content (the icon) in the `content` slot.
 */
import { Command, Mount, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Duration, Effect, Queue, Schema, Stream } from "effect";

const TooltipPosition = Schema.Struct({
	/** Distance from the viewport's left edge (when `right`) or right edge. */
	x: Schema.Number,
	/** The button's vertical centre, clamped 44px inside the viewport. */
	y: Schema.Number,
	/** The tooltip sits to the button's right (the button is near the left edge). */
	right: Schema.Boolean,
	/** The button's computed font family, so the tooltip matches it. */
	font: Schema.String,
});
type TooltipPosition = typeof TooltipPosition.Type;

const TooltipPhase = Schema.Literals(["Hidden", "Placing", "Shown"]);

const RailButtonProps = Schema.Struct({
	tip: Schema.String,
	/** The button's `aria-label`. Without one the content names it. */
	label: Schema.optionalKey(Schema.String),
	pressed: Schema.optionalKey(Schema.Boolean),
	expanded: Schema.optionalKey(Schema.Boolean),
	controls: Schema.optionalKey(Schema.String),
	className: Schema.optionalKey(Schema.String),
	/** Inline style declarations, by camelCase name. */
	style: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
	/** `data-*` attributes, by full name, such as `{ "data-lab-view": "context" }`. */
	data: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});

export const RailButtonModel = Schema.Struct({
	phase: TooltipPhase,
	/** The pending delay: open after 400ms, or close after 100ms. */
	timer: Schema.NullOr(Schema.Literals(["Show", "Hide"])),
	position: Schema.NullOr(TooltipPosition),
});
export type RailButtonModel = typeof RailButtonModel.Type;

export const RailButtonMessage = UiSchema.TaggedEnum({
	EnteredButton: {},
	LeftButton: {},
	FocusedButton: {},
	BlurredButton: {},
	PressedEscape: {},
	ClickedButton: {},
	EnteredTooltip: {},
	LeftTooltip: {},
	CompletedWaitBeforeToggle: {},
	CompletedPlaceTooltip: { position: TooltipPosition },
	MovedViewport: {},
});
export type RailButtonMessage = typeof RailButtonMessage.Type;

export const RailButtonEvents = UiSchema.TaggedEnum({
	/** The button was clicked. */
	Pressed: {},
});
export type RailButtonEvents = typeof RailButtonEvents.Type;

const SHOW_DELAY_MS = 400;
const HIDE_DELAY_MS = 100;

/** One pending delay; a new one replaces the one before it. */
export const WaitBeforeToggle = Command.make(
	"WaitBeforeToggle",
	{ args: { millis: Schema.Number }, mode: "switch" },
	({ millis }) =>
		Effect.sleep(Duration.millis(millis)).pipe(Effect.as(RailButtonMessage.CompletedWaitBeforeToggle())),
);

type PlaceTooltipResult =
	| { readonly _tag: "Placed"; readonly position: TooltipPosition }
	| { readonly _tag: "Moved" };

/**
 * Measures the button when the phase turns to Placing, and reports a window
 * resize or any scroll while the tooltip is pending or shown.
 */
export const PlaceTooltip = Mount.makeStream(
	"PlaceTooltip",
	{ args: { phase: TooltipPhase, watching: Schema.Boolean } },
	(node: HTMLButtonElement, _first, changes) =>
		Stream.callback<PlaceTooltipResult>((queue) =>
			Effect.gen(function* () {
				const view = node.ownerDocument.defaultView;
				const moved = () => Queue.offerUnsafe(queue, { _tag: "Moved" });
				let watching = false;
				const watch = (next: boolean) => {
					if (view === null || next === watching) return;
					watching = next;
					if (next) {
						view.addEventListener("resize", moved);
						view.addEventListener("scroll", moved, true);
					} else {
						view.removeEventListener("resize", moved);
						view.removeEventListener("scroll", moved, true);
					}
				};
				yield* Effect.addFinalizer(() => Effect.sync(() => watch(false)));
				yield* Stream.runForEach(changes, ({ phase, watching: next }) =>
					Effect.sync(() => {
						watch(next);
						if (phase !== "Placing" || view === null) return;
						const rect = node.getBoundingClientRect();
						const right = rect.left < 232;
						Queue.offerUnsafe(queue, {
							_tag: "Placed",
							position: {
								x: right ? rect.right + 10 : view.innerWidth - rect.left + 10,
								y: Math.max(44, Math.min(view.innerHeight - 44, rect.top + rect.height / 2)),
								right,
								font: view.getComputedStyle(node).fontFamily,
							},
						});
					}),
				).pipe(Effect.forkScoped);
			}),
		),
);

const RailButtonDef = Html.component({
	name: "RailButton",
	props: RailButtonProps,
	model: RailButtonModel,
	message: RailButtonMessage,
	events: RailButtonEvents,
	slots: ["content"],
});

const closed: RailButtonModel = { phase: "Hidden", timer: null, position: null };

const tooltipStyle = (position: TooltipPosition): Html.Style => ({
	// The popover's UA styles centre it in the viewport: undo them.
	inset: "auto",
	margin: "0",
	position: "fixed",
	zIndex: "var(--ds-z-overlay)",
	...(position.right ? { left: `${position.x}px` } : { right: `${position.x}px` }),
	top: `${position.y}px`,
	transform: "translateY(-50%)",
	width: "max-content",
	maxWidth: "min(220px, calc(100vw - var(--ds-space-5)))",
	padding: "5px var(--ds-space-2)",
	borderRadius: "var(--ds-radius-base)",
	background: "var(--ds-color-text-ink)",
	color: "var(--ds-color-surface-page)",
	border: "var(--ds-border-width-hairline) solid transparent",
	boxShadow: "var(--ds-shadow-glass)",
	fontFamily: position.font,
	fontSize: "var(--ds-font-size-ui-xs)",
	lineHeight: "var(--ds-line-height-ui)",
});

const ariaBool = (value: boolean | undefined): "true" | "false" | undefined =>
	value === undefined ? undefined : value ? "true" : "false";

export const RailButton = RailButtonDef.make({
	init: () => closed,
	update: {
		EnteredButton: ($) => $.evolve({ timer: "Show" }).run(WaitBeforeToggle.make({ millis: SHOW_DELAY_MS })),
		FocusedButton: ($) => $.evolve({ timer: "Show" }).run(WaitBeforeToggle.make({ millis: SHOW_DELAY_MS })),
		LeftButton: ($) => $.evolve({ timer: "Hide" }).run(WaitBeforeToggle.make({ millis: HIDE_DELAY_MS })),
		LeftTooltip: ($) => $.evolve({ timer: "Hide" }).run(WaitBeforeToggle.make({ millis: HIDE_DELAY_MS })),
		EnteredTooltip: ($) => $.evolve({ timer: null }),
		BlurredButton: () => closed,
		PressedEscape: () => closed,
		MovedViewport: () => closed,
		ClickedButton: ($) => $.set(closed).emit(RailButtonEvents.Pressed()),
		CompletedWaitBeforeToggle: ($) =>
			$.model.timer === "Show"
				? $.evolve({ timer: null, phase: $.model.phase === "Shown" ? "Shown" : "Placing" })
				: $.model.timer === "Hide"
					? closed
					: $.model,
		CompletedPlaceTooltip: ($, { position }) =>
			$.model.phase === "Placing" ? $.evolve({ phase: "Shown", position }) : $.model,
	},
	subscriptions: ({ model }) => [
		model.phase === "Shown" &&
			HtmlSubscription.onDocument(
				"keydown",
				({ key }) => (key === "Escape" ? RailButtonMessage.PressedEscape() : undefined),
				{ capture: true, preventDefault: true },
			),
	],
	view: (h, model) => {
		const props = h.props;
		const tooltipId = h.id("tooltip");
		const shown = model.phase === "Shown" ? model.position : null;
		return h.span.style({ display: "contents" }).children(
			h.button
				.attrs(props.data ?? {})
				.attr("type", "button")
				.attr("aria-label", props.label)
				.attr("aria-pressed", ariaBool(props.pressed))
				.attr("aria-expanded", ariaBool(props.expanded))
				.attr("aria-controls", props.controls)
				.attr("aria-describedby", shown ? tooltipId : undefined)
				.class(props.className)
				.style(props.style ?? {})
				.on("pointerenter", RailButtonMessage.EnteredButton())
				.on("pointerleave", RailButtonMessage.LeftButton())
				.on("focus", RailButtonMessage.FocusedButton())
				.on("blur", RailButtonMessage.BlurredButton())
				.on("keydown", ({ key }) => (key === "Escape" ? RailButtonMessage.PressedEscape() : undefined))
				.on("click", RailButtonMessage.ClickedButton())
				.onMount(
					PlaceTooltip({ phase: model.phase, watching: model.phase !== "Hidden" || model.timer !== null }).pipe(
						Mount.map((result) =>
							result._tag === "Placed"
								? RailButtonMessage.CompletedPlaceTooltip({ position: result.position })
								: RailButtonMessage.MovedViewport(),
						),
					),
				)
				.children(h.slots.content),
			shown &&
				h.div
					.id(tooltipId)
					.attr("role", "tooltip")
					.attr("data-lab-rail-tooltip", "")
					.popover("manual", true)
					.on("pointerenter", RailButtonMessage.EnteredTooltip())
					.on("pointerleave", RailButtonMessage.LeftTooltip())
					.style(tooltipStyle(shown))
					.children(h.div.style({ fontWeight: "var(--ds-font-weight-medium)" }).children(props.tip)),
		);
	},
});

