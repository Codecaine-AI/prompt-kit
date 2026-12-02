/**
 * The resizable STYLE sidebar around PromptStyleRail — extracted from the
 * canvas viewer (2026-08-04 audit) so every lab host (canvas viewer,
 * observatory) mounts the same panel instead of growing its own. Docked mode
 * sits in the host's flex row; floating mode overlays from the right with a
 * scrim and Escape-to-close. The host owns the settings and the width: the
 * sidebar asks for each change through its events.
 */
import { Mount, UiSchema, View } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

import { PromptStyleSettingsSchema } from "./domain";
import { PromptStyleRail } from "./PromptStyleRail";

export const PROMPT_STYLE_SIDEBAR_DEFAULT_WIDTH = 340;
export const PROMPT_STYLE_SIDEBAR_MIN_WIDTH = 280;
export const PROMPT_STYLE_SIDEBAR_MAX_WIDTH = 520;

export function clampPromptStyleSidebarWidth(width: number) {
	return Math.min(PROMPT_STYLE_SIDEBAR_MAX_WIDTH, Math.max(PROMPT_STYLE_SIDEBAR_MIN_WIDTH, width));
}

export const PromptStyleSidebarProps = Schema.Struct({
	docked: Schema.Boolean,
	open: Schema.Boolean,
	settings: PromptStyleSettingsSchema,
	width: Schema.Number,
});
export type PromptStyleSidebarProps = typeof PromptStyleSidebarProps.Type;

export const PromptStyleSidebarMessage = UiSchema.TaggedEnum({
	RequestedSettingsRail: { settings: PromptStyleSettingsSchema },
	RequestedResetRail: {},
	RequestedCloseRail: {},
	ClickedScrim: {},
	PressedEscape: {},
	PressedResizeKey: { key: Schema.Literals(["ArrowLeft", "ArrowRight"]) },
	DoubleClickedResizeHandle: {},
	DraggedResizeHandle: { width: Schema.Number },
});
export type PromptStyleSidebarMessage = typeof PromptStyleSidebarMessage.Type;

export const PromptStyleSidebarEvents = UiSchema.TaggedEnum({
	RequestedSettings: { settings: PromptStyleSettingsSchema },
	RequestedReset: {},
	RequestedClose: {},
	RequestedWidth: { width: Schema.Number },
});
export type PromptStyleSidebarEvents = typeof PromptStyleSidebarEvents.Type;

/**
 * Drags the sidebar's left edge: a press on the handle captures the pointer,
 * and each move reports the clamped width the drag asks for. A drag grows the
 * sidebar leftward, so the width is the start width plus the distance moved
 * left. The current width comes in as args, so a drag starts from what the
 * host shows.
 */
export const TrackResizeDrag = Mount.makeStream(
	"TrackResizeDrag",
	{ args: { width: Schema.Number } },
	(node: HTMLElement, args, changes) =>
		Stream.callback<number>((queue) =>
			Effect.gen(function* () {
				let width = args.width;
				let drag: { readonly pointerId: number; readonly pointerX: number; readonly width: number } | null = null;

				const down = (event: PointerEvent) => {
					event.preventDefault();
					node.setPointerCapture(event.pointerId);
					drag = { pointerId: event.pointerId, pointerX: event.clientX, width };
				};
				const move = (event: PointerEvent) => {
					if (drag === null || drag.pointerId !== event.pointerId) return;
					Queue.offerUnsafe(queue, clampPromptStyleSidebarWidth(drag.width + drag.pointerX - event.clientX));
				};
				const end = (event: PointerEvent) => {
					if (drag?.pointerId !== event.pointerId) return;
					drag = null;
					if (node.hasPointerCapture(event.pointerId)) node.releasePointerCapture(event.pointerId);
				};
				const listeners = [
					["pointerdown", down],
					["pointermove", move],
					["pointerup", end],
					["pointercancel", end],
				] as const;

				yield* Effect.acquireRelease(
					Effect.sync(() => {
						for (const [type, listener] of listeners) node.addEventListener(type, listener);
					}),
					() =>
						Effect.sync(() => {
							for (const [type, listener] of listeners) node.removeEventListener(type, listener);
						}),
				);
				yield* Stream.runForEach(changes, (next) =>
					Effect.sync(() => {
						width = next.width;
					}),
				).pipe(Effect.forkScoped);
			}),
		),
);

const PromptStyleSidebarDef = Html.component({
	name: "PromptStyleSidebar",
	props: PromptStyleSidebarProps,
	model: Schema.Null,
	message: PromptStyleSidebarMessage,
	events: PromptStyleSidebarEvents,
});

export const PromptStyleSidebar = PromptStyleSidebarDef.make({
	init: () => null,
	update: {
		RequestedSettingsRail: ($, { settings }) => $.emit(PromptStyleSidebarEvents.RequestedSettings({ settings })),
		RequestedResetRail: ($) => $.emit(PromptStyleSidebarEvents.RequestedReset()),
		RequestedCloseRail: ($) => $.emit(PromptStyleSidebarEvents.RequestedClose()),
		ClickedScrim: ($) => $.emit(PromptStyleSidebarEvents.RequestedClose()),
		PressedEscape: ($) => $.emit(PromptStyleSidebarEvents.RequestedClose()),
		PressedResizeKey: ($, { key }) =>
			$.emit(
				PromptStyleSidebarEvents.RequestedWidth({
					width: clampPromptStyleSidebarWidth($.props.width + (key === "ArrowLeft" ? 10 : -10)),
				}),
			),
		DoubleClickedResizeHandle: ($) =>
			$.emit(PromptStyleSidebarEvents.RequestedWidth({ width: PROMPT_STYLE_SIDEBAR_DEFAULT_WIDTH })),
		DraggedResizeHandle: ($, { width }) => $.emit(PromptStyleSidebarEvents.RequestedWidth({ width })),
	},
	subscriptions: ({ props }) => [
		props.open &&
			!props.docked &&
			HtmlSubscription.onDocument(
				"keydown",
				({ key }) => (key === "Escape" ? PromptStyleSidebarMessage.PressedEscape() : undefined),
				{ preventDefault: true },
			),
	],
	view: (h) => {
		const { docked, open, settings, width } = h.props;
		if (!open) return View.text("");

		const aside = h.aside
			.attr("aria-label", "Prompt style settings")
			.class(
				docked
					? "relative h-full shrink-0 border-l border-border bg-card"
					: "fixed inset-y-0 right-0 z-[var(--ds-z-popover)] border-l border-border bg-card shadow-[shadow:var(--ds-shadow-dialog)]",
			)
			.style({ width: docked ? `${width}px` : `min(${width}px, 90vw)` })
			.children(
				h.div
					.attr("aria-label", "Resize style sidebar")
					.attr("aria-orientation", "vertical")
					.attr("aria-valuemax", String(PROMPT_STYLE_SIDEBAR_MAX_WIDTH))
					.attr("aria-valuemin", String(PROMPT_STYLE_SIDEBAR_MIN_WIDTH))
					.attr("aria-valuenow", String(width))
					.class("absolute inset-y-0 left-0 z-10 -translate-x-1/2 cursor-col-resize touch-none")
					// 5px hit strip: kept geometry (no equal token).
					.style({ width: "5px" })
					.attr("role", "separator")
					.attr("tabindex", "0")
					.on("dblclick", PromptStyleSidebarMessage.DoubleClickedResizeHandle())
					.on(
						"keydown",
						({ key }) =>
							key === "ArrowLeft" || key === "ArrowRight"
								? PromptStyleSidebarMessage.PressedResizeKey({ key })
								: undefined,
						{ preventDefault: true },
					)
					.onMount(
						TrackResizeDrag({ width }).pipe(
							Mount.map((next) => PromptStyleSidebarMessage.DraggedResizeHandle({ width: next })),
						),
					),
				PromptStyleRail(h, {
					props: { settings, className: "h-full" },
					onEmit: {
						RequestedSettings: ({ settings }) => PromptStyleSidebarMessage.RequestedSettingsRail({ settings }),
						RequestedReset: () => PromptStyleSidebarMessage.RequestedResetRail(),
						RequestedClose: () => PromptStyleSidebarMessage.RequestedCloseRail(),
					},
				}),
			);

		if (docked) return aside;

		// Effect UI has no fragment: a display:contents wrapper holds the scrim
		// and the panel without a box of its own.
		return h.div.class("contents").children(
			h.button
				.attr("aria-label", "Close style sidebar")
				.class(
					"fixed inset-0 z-[var(--ds-z-overlay)] cursor-default bg-[color:var(--ds-color-backdrop)]",
				)
				.on("click", PromptStyleSidebarMessage.ClickedScrim())
				.attr("type", "button"),
			aside,
		);
	},
});
