import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";

import { PromptStyleSettingsSchema } from "./domain";
import { PROMPT_STYLE_DEFAULTS } from "./prompt-style-settings";
import { PromptStyleSidebar } from "./PromptStyleSidebar";

const HostMessage = UiSchema.TaggedEnum({
	RequestedWidthSidebar: { width: Schema.Number },
	RequestedCloseSidebar: {},
	RequestedSettingsSidebar: { settings: PromptStyleSettingsSchema },
	RequestedResetSidebar: {},
	ClickedFloat: {},
	ClickedOpen: {},
});

// A host that owns the sidebar's width and visibility, as a lab page does.
const SidebarHost = Html.component({
	name: "SidebarHost",
	props: Schema.Struct({}),
	model: Schema.Struct({
		width: Schema.Number,
		open: Schema.Boolean,
		docked: Schema.Boolean,
		settings: PromptStyleSettingsSchema,
	}),
	message: HostMessage,
}).make({
	init: () => ({ width: 340, open: true, docked: true, settings: { ...PROMPT_STYLE_DEFAULTS } }),
	update: {
		RequestedWidthSidebar: ($, { width }) => $.evolve({ width }),
		RequestedCloseSidebar: ($) => $.evolve({ open: false }),
		RequestedSettingsSidebar: ($, { settings }) => $.evolve({ settings }),
		RequestedResetSidebar: ($) => $.evolve({ settings: { ...PROMPT_STYLE_DEFAULTS } }),
		ClickedFloat: ($) => $.evolve({ docked: false }),
		ClickedOpen: ($) => $.evolve({ open: true }),
	},
	view: (h, model) =>
		h.div.class("flex h-[600px]").children(
			h.main.key("main").class("flex-1").children(
				h.button.key("float").attr("type", "button").on("click", HostMessage.ClickedFloat()).children("Float"),
				h.button.key("open").attr("type", "button").on("click", HostMessage.ClickedOpen()).children("Open"),
			),
			PromptStyleSidebar(h, {
				props: { docked: model.docked, open: model.open, settings: model.settings, width: model.width },
				onEmit: {
					RequestedWidth: ({ width }) => HostMessage.RequestedWidthSidebar({ width }),
					RequestedClose: () => HostMessage.RequestedCloseSidebar(),
					RequestedSettings: ({ settings }) => HostMessage.RequestedSettingsSidebar({ settings }),
					RequestedReset: () => HostMessage.RequestedResetSidebar(),
				},
			}),
		),
});

export default (root: HTMLElement) => {
	Layer.launch(BrowserHost.mount(SidebarHost, {}, root)).pipe(Effect.runFork);
};
