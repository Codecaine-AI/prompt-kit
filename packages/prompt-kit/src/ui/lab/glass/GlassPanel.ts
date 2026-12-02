// A persistent 44px rail; the outline and AI expand left over the document.
// View controls keep the same position in all three states.
//
// The panel is controlled: `tab`, `expanded` and `activeView` are props, and
// every control emits a request. The panel's body is the parent's, passed in
// the `content` slot. The panel measures the region it floats in (its parent
// element) to cap its height, fades a new view into place, and moves focus
// out of content that becomes hidden.
import { Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

import { Icon } from "../../icons";
import { EDITOR_COLORS } from "../../surface/editor-surface";
import { ANNOTATE_COLORS, AttachStyleSheet } from "../annotate/AmbientWash";
import { FadeInView } from "./FadeInView";
import { RailButton } from "./RailButton";
import { ContextIcon, StateIcon } from "./RailIcons";
import { LabView, PanelViewEntry } from "./zones";

export const LabPanelTab = Schema.Literals(["edit", "ai"]);
export type LabPanelTab = typeof LabPanelTab.Type;

const PANEL_GEOMETRY = {
	rail: { width: 44 },
	edit: { width: 252, height: 480 },
	ai: { width: 520, heightFraction: 0.8 },
} as const;
const PANEL_TOP_INSET = 12;
const PANEL_BOTTOM_GAP = 12;
const PANEL_HEADER_HEIGHT = 40;
/** Only the rail reserves document space, including while AI is open. */
export const DOCK_DEFAULT_WIDTH: number = PANEL_GEOMETRY.rail.width;

const VIEW_LABELS: Record<LabView, string> = {
	system: "Prompt",
	context: "Context",
	state: "State",
	tools: "Tools",
};

export const GlassPanelProps = Schema.Struct({
	tab: LabPanelTab,
	expanded: Schema.Boolean,
	views: Schema.Array(PanelViewEntry),
	activeView: LabView,
	/** An exceptional save state remains discoverable when collapsed. */
	promptStatus: Schema.optionalKey(Schema.String),
	busy: Schema.optionalKey(Schema.Boolean),
	topInset: Schema.optionalKey(Schema.Number),
});
export type GlassPanelProps = typeof GlassPanelProps.Type;

const GlassPanelModel = Schema.Struct({
	regionHeight: Schema.NullOr(Schema.Number),
	regionWidth: Schema.NullOr(Schema.Number),
});

export const GlassPanelMessage = UiSchema.TaggedEnum({
	ResizedRegion: { height: Schema.Number, width: Schema.Number },
	PressedToggle: {},
	PressedView: { view: LabView },
	PressedEditTab: {},
	PressedAiTab: {},
});
export type GlassPanelMessage = typeof GlassPanelMessage.Type;

export const GlassPanelEvents = UiSchema.TaggedEnum({
	RequestedTab: { tab: LabPanelTab },
	RequestedExpanded: { expanded: Schema.Boolean },
	RequestedView: { view: LabView },
});
export type GlassPanelEvents = typeof GlassPanelEvents.Type;

/** Reports the size of the region the panel floats in (its parent element), now and on every resize. */
export const MeasureRegion = Mount.makeStream("MeasureRegion", {}, (node: HTMLElement) =>
	Stream.callback<{ readonly height: number; readonly width: number }>((queue) =>
		Effect.gen(function* () {
			const region = node.parentElement;
			const view = node.ownerDocument.defaultView;
			if (region === null || view === null || typeof view.ResizeObserver === "undefined") return;
			const measure = () => {
				const bounds = region.getBoundingClientRect();
				Queue.offerUnsafe(queue, { height: bounds.height, width: bounds.width });
			};
			measure();
			const observer = new view.ResizeObserver(measure);
			observer.observe(region);
			yield* Effect.addFinalizer(() => Effect.sync(() => observer.disconnect()));
		}),
	),
);

/**
 * Moves focus out of content that becomes hidden (Escape from AI included):
 * when `open` turns false while focus is inside the content, the rail's
 * toggle takes it.
 */
export const ReturnFocusToToggle = Mount.make(
	"ReturnFocusToToggle",
	{ args: { open: Schema.Boolean } },
	(node: HTMLElement, _first, changes) =>
		Stream.runForEach(changes, ({ open }) =>
			Effect.sync(() => {
				if (open || !node.contains(node.ownerDocument.activeElement)) return;
				node.parentElement?.querySelector<HTMLElement>("[data-lab-rail-toggle]")?.focus();
			}),
		).pipe(Effect.as(Component.noop)),
);

const GlassPanelDef = Html.component({
	name: "GlassPanel",
	props: GlassPanelProps,
	model: GlassPanelModel,
	message: GlassPanelMessage,
	events: GlassPanelEvents,
	slots: ["content"],
});

const PANEL_CSS = `
        [data-lab-persistent-rail], [data-lab-panel-scroll] { scrollbar-width:none; }
        [data-lab-persistent-rail]::-webkit-scrollbar, [data-lab-panel-scroll]::-webkit-scrollbar { display:none; }
        [data-lab-dock] .lab-rail-button { display:flex; align-items:center; justify-content:center; width:var(--ds-space-8); height:var(--ds-space-8); flex-shrink:0; border-radius:var(--ds-radius-base); color:var(--prompt-editor-muted, #989FA9); transition:background-color 160ms ease, color 160ms ease; }
        [data-lab-dock] .lab-rail-button:hover { background:var(--prompt-editor-hover-bg, rgb(255 255 255 / 0.04)); }
        [data-lab-dock] button:focus-visible { outline:var(--ds-border-width-focus) solid var(--prompt-editor-selection-accent, #6E9ECF); outline-offset:calc(var(--ds-border-width-focus) * -1); }
        @media (prefers-reduced-motion: reduce) { [data-lab-dock], [data-lab-dock] * { transition:none !important; } }
      `;

const ViewIcon = <M>(h: Html.H<M>, view: LabView) =>
	view === "system"
		? Icon(h, "FileText", { size: 16 })
		: view === "context"
			? ContextIcon(h, { size: 16 })
			: view === "state"
				? StateIcon(h, { size: 16 })
				: Icon(h, "Wrench", { size: 16 });

export const GlassPanel = GlassPanelDef.make({
	init: () => ({ regionHeight: null, regionWidth: null }),
	update: {
		ResizedRegion: ($, { height, width }) => $.evolve({ regionHeight: height, regionWidth: width }),
		PressedToggle: ($) => {
			const ai = $.props.tab === "ai";
			if (!(ai || $.props.expanded)) return $.emit(GlassPanelEvents.RequestedExpanded({ expanded: true }));
			const collapsed = $.emit(GlassPanelEvents.RequestedExpanded({ expanded: false }));
			return ai ? collapsed.emit(GlassPanelEvents.RequestedTab({ tab: "edit" })) : collapsed;
		},
		PressedView: ($, { view }) =>
			$.emit(GlassPanelEvents.RequestedView({ view })).emit(GlassPanelEvents.RequestedExpanded({ expanded: true })),
		PressedEditTab: ($) => $.emit(GlassPanelEvents.RequestedTab({ tab: "edit" })),
		PressedAiTab: ($) => $.emit(GlassPanelEvents.RequestedTab({ tab: $.props.tab === "ai" ? "edit" : "ai" })),
	},
	view: (h, model) => {
		const { tab, expanded, views, activeView, promptStatus } = h.props;
		const busy = h.props.busy === true;
		const topInset = h.props.topInset ?? PANEL_TOP_INSET;
		const contentId = h.id("content");
		const ai = tab === "ai";
		const open = ai || expanded;
		const state = ai ? "ai" : expanded ? "tree" : "rail";
		const active = views.find((entry) => entry.id === activeView);
		// Shared header, 32px buttons, 4px gaps, one 9px separator, padding, border.
		const railHeight = PANEL_HEADER_HEIGHT + views.length * 36 + 59;
		const width = ai ? PANEL_GEOMETRY.ai.width : expanded ? PANEL_GEOMETRY.edit.width : DOCK_DEFAULT_WIDTH;
		const contentWidth = (ai ? PANEL_GEOMETRY.ai.width : PANEL_GEOMETRY.edit.width) - DOCK_DEFAULT_WIDTH;
		const { regionHeight, regionWidth } = model;
		const cap = regionHeight === null ? null : Math.max(0, regionHeight - topInset - PANEL_BOTTOM_GAP);
		const naturalHeight = ai
			? regionHeight === null
				? 480
				: Math.round(regionHeight * PANEL_GEOMETRY.ai.heightFraction)
			: expanded
				? PANEL_GEOMETRY.edit.height
				: railHeight;

		return h.div
			.attr("data-lab-dock", "")
			.attr("data-lab-panel-state", state)
			.attr("data-lab-float-mode", ai ? "annotate" : "dock")
			.attr("data-lab-annotate-panel", ai ? "" : undefined)
			.attr("role", "complementary")
			.attr("aria-label", ai ? "AI workspace" : "Prompt navigation")
			.class("absolute z-[var(--ds-z-panel)] flex overflow-hidden rounded-[var(--ds-radius-base)] border")
			.style({
				top: `${topInset}px`,
				right: "var(--prompt-editor-panel-right, 24px)",
				width: `${width}px`,
				height: `${cap === null ? naturalHeight : Math.min(naturalHeight, cap)}px`,
				maxWidth: "calc(100% - var(--prompt-editor-panel-right, 24px) - var(--ds-space-2))",
				maxHeight: `calc(100% - ${topInset + PANEL_BOTTOM_GAP}px)`,
				transition: "width 340ms cubic-bezier(0.2, 0.7, 0.2, 1), height 340ms cubic-bezier(0.2, 0.7, 0.2, 1)",
				background: `color-mix(in srgb, var(--prompt-editor-glass-bg, ${EDITOR_COLORS.bg}) 88%, transparent)`,
				backdropFilter: "blur(var(--ds-blur-glass)) saturate(1.3)",
				// Safari still reads the prefixed name; Style has no vendor-prefixed keys.
				...({ WebkitBackdropFilter: "blur(var(--ds-blur-glass)) saturate(1.3)" } as Html.Style),
				borderColor: ai ? ANNOTATE_COLORS.line : "var(--prompt-editor-panel-border, rgb(128 128 128 / 0.22))",
				boxShadow:
					"var(--prompt-editor-panel-shadow, 0 8px 28px rgb(0 0 0 / 0.24), 0 2px 6px rgb(0 0 0 / 0.12), inset 0 1px 0 rgb(255 255 255 / 0.07))",
			})
			.onMount(
				MeasureRegion().pipe(Mount.map(({ height, width }) => GlassPanelMessage.ResizedRegion({ height, width }))),
			)
			.children(
				h.div
					.id(contentId)
					.attr("data-lab-panel-content", "")
					.attr("aria-hidden", open ? "false" : "true")
					.attr("inert", open ? undefined : "")
					.class("absolute inset-y-0 flex min-h-0 flex-col")
					.style({
						right: "42px",
						// Keep text at its final measure while the outer glass reveals it.
						width: `min(${contentWidth}px, calc(${regionWidth === null ? "100vw" : `${regionWidth}px`} - var(--prompt-editor-panel-right, 24px) - 52px))`,
						opacity: open ? "1" : "0",
						visibility: open ? "visible" : "hidden",
						transition: open ? "opacity 180ms ease 50ms, visibility 0s" : "opacity 110ms ease, visibility 0s 110ms",
					})
					.onMount(ReturnFocusToToggle({ open }))
					.children(
						h.header
							.attr("data-lab-annotate-panel-header", "")
							.class("flex shrink-0 items-center gap-2 border-b px-3")
							.style({ height: `${PANEL_HEADER_HEIGHT}px`, borderColor: EDITOR_COLORS.guide })
							.children(
								ai &&
									RailButton(h, {
										key: "edit-tab",
										props: {
											tip: "Return to navigation",
											label: "Edit",
											data: { "data-lab-panel-tab": "edit" },
											className: "rounded-[var(--ds-radius-base)] p-1 text-muted-foreground hover:bg-foreground/5",
										},
										onEmit: { Pressed: () => GlassPanelMessage.PressedEditTab() },
										slots: { content: Icon(h, "ArrowLeft", { size: 14 }) },
									}),
								h.span
									.class("min-w-0 truncate text-[length:var(--ds-font-size-ui-xs)] font-medium")
									.children(ai ? "Annotations" : VIEW_LABELS[activeView]),
								!ai &&
									h.span
										.class("ml-auto text-[length:var(--ds-font-size-micro)] tabular-nums text-muted-foreground")
										.attr("title", `Estimated tokens in the ${activeView} view`)
										.children(`${active?.tokens.toLocaleString() ?? ""} tok`),
							),
						h.div
							.attr("data-lab-panel-scroll", "")
							.class("min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-2.5 pb-2 pt-1")
							.children(
								h.div
									.attr("data-lab-view-content", "")
									.class(ai && "h-full")
									.onMount(FadeInView({ view: `${tab}:${activeView}` }))
									.children(h.slots.content),
							),
					),
				h.nav
					.attr("aria-label", "Prompt views")
					.attr("data-lab-persistent-rail", "")
					.class("absolute inset-y-0 right-0 flex flex-col overflow-y-auto overflow-x-hidden overscroll-contain")
					.style({
						width: "42px",
						borderLeft: `var(--ds-border-width-hairline) solid ${open ? EDITOR_COLORS.guide : "transparent"}`,
						transition: "border-color 180ms ease",
					})
					.children(
						h.div
							.attr("data-lab-rail-header", "")
							.class("flex shrink-0 items-center justify-center border-b")
							.style({ height: `${PANEL_HEADER_HEIGHT}px`, borderColor: EDITOR_COLORS.guide })
							.children(
								RailButton(h, {
									key: "toggle",
									props: {
										tip: open ? "Collapse outline" : "Expand outline",
										label: open ? "Collapse outline" : "Expand outline",
										expanded: open,
										controls: contentId,
										data: { "data-lab-rail-toggle": "" },
										className: "lab-rail-button",
									},
									onEmit: { Pressed: () => GlassPanelMessage.PressedToggle() },
									slots: { content: open ? Icon(h, "ChevronRight", { size: 16 }) : Icon(h, "ListTree", { size: 16 }) },
								}),
							),
						h.div.class("flex flex-1 flex-col items-center gap-1 py-1.5").children(
							views.map((entry) => {
								const current = !ai && entry.id === activeView;
								const status = entry.id === "system" ? promptStatus : undefined;
								const flagged = status !== undefined && status !== "";
								return RailButton(h, {
									key: `view:${entry.id}`,
									props: {
										tip: entry.id === "system" ? "System" : VIEW_LABELS[entry.id],
										label: `${VIEW_LABELS[entry.id]}${flagged ? `: ${status}` : ""}`,
										pressed: current,
										data: { "data-lab-view": entry.id },
										className: "lab-rail-button relative",
										...(current
											? { style: { color: EDITOR_COLORS.selectionAccent, background: EDITOR_COLORS.hoverBg } }
											: {}),
									},
									onEmit: { Pressed: () => GlassPanelMessage.PressedView({ view: entry.id }) },
									slots: {
										content: [
											ViewIcon(h, entry.id),
											flagged &&
												h.span
													.attr("data-lab-save-indicator", "")
													.attr("aria-hidden", "true")
													.class(
														"absolute right-1 top-1 h-1 w-1 rounded-full bg-[color:var(--ds-color-status-warning-solid)]",
													),
										],
									},
								});
							}),
							h.span
								.attr("aria-hidden", "true")
								.class("my-1 h-px w-5 shrink-0")
								.style({ background: EDITOR_COLORS.guide }),
							RailButton(h, {
								key: "ai-tab",
								props: {
									tip: ai ? "Return to navigation" : "AI workspace",
									label: "AI",
									pressed: ai,
									data: { "data-lab-panel-tab": "ai" },
									className: "lab-rail-button relative mt-auto",
									style: ai
										? { color: ANNOTATE_COLORS.accentLit, background: ANNOTATE_COLORS.fill }
										: { color: ANNOTATE_COLORS.accentLit },
								},
								onEmit: { Pressed: () => GlassPanelMessage.PressedAiTab() },
								slots: {
									content: [
										Icon(h, "Sparkles", { size: 16 }),
										busy &&
											h.span
												.attr("data-lab-annotate-dot", "fast")
												.attr("role", "status")
												.attr("aria-label", "AI is working")
												.class("absolute right-1 top-1 h-1 w-1 rounded-full")
												.style({ background: ANNOTATE_COLORS.accentLit }),
									],
								},
							}),
						),
					),
				h.span.attr("hidden", "").attr("data-lab-dock-style", "").onMount(AttachStyleSheet({ name: "glass-panel", css: PANEL_CSS })),
			);
	},
});
