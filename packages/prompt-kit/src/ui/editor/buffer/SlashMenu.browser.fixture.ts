// A host for SlashMenu: a real textarea and the menu inside a
// `.prompt-editor-surface` element. A layout button moves the textarea (top
// of the page, bottom of the page, a caret column past the right edge, or no
// textarea until "Show textarea") and mounts a fresh menu for it.
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import { SlashMenu } from "./SlashMenu";

const LAYOUTS = ["top", "bottom", "right", "late"] as const;
const SlashHostLayout = Schema.Literals(LAYOUTS);

const SlashHostMessage = UiSchema.TaggedEnum({
	ChoseLayout: { layout: SlashHostLayout },
	ClickedShowTextarea: {},
	RequestedDismissMenu: {},
	PickedMenuCommand: { commandId: Schema.String },
});

const SlashHost = Html.component({
	name: "SlashHost",
	props: Schema.Struct({}),
	model: Schema.Struct({
		layout: SlashHostLayout,
		showTextarea: Schema.Boolean,
		dismissals: Schema.Number,
		picked: Schema.String,
	}),
	message: SlashHostMessage,
}).make({
	init: () => ({ layout: "top" as const, showTextarea: true, dismissals: 0, picked: "" }),
	update: {
		ChoseLayout: ($, { layout }) => $.evolve({ layout, showTextarea: layout !== "late" }),
		ClickedShowTextarea: ($) => $.evolve({ showTextarea: true }),
		RequestedDismissMenu: ($) => $.evolve({ dismissals: (n) => n + 1 }),
		PickedMenuCommand: ($, { commandId }) => $.evolve({ picked: commandId }),
	},
	view: (h, model) =>
		h.main.children(
			h.div.style({ position: "fixed", top: "300px", left: "20px" }).children(
				...LAYOUTS.map((layout) =>
					h.button.key(layout).attr("type", "button").on("click", SlashHostMessage.ChoseLayout({ layout })).children(`Layout ${layout}`),
				),
				h.button.key("show").attr("type", "button").on("click", SlashHostMessage.ClickedShowTextarea()).children("Show textarea"),
			),
			h.div.class("prompt-editor-surface").children(
				model.showTextarea &&
					h.textarea
						.attr("aria-label", "Editor")
						.attr("rows", "1")
						.attr("spellcheck", "false")
						.value("/")
						.style({
							position: "fixed",
							left: "20px",
							top: model.layout === "bottom" ? undefined : "100px",
							bottom: model.layout === "bottom" ? "20px" : undefined,
							width: "90vw",
							height: "20px",
							padding: "0",
							border: "0",
							resize: "none",
							fontFamily: "monospace",
							fontSize: "14px",
							lineHeight: "20px",
						}),
				SlashMenu(h, {
					key: model.layout,
					props: { query: "", selectedIndex: 0, column: model.layout === "right" ? 400 : 2 },
					onEmit: {
						Picked: ({ commandId }) => SlashHostMessage.PickedMenuCommand({ commandId }),
						RequestedSelectIndex: () => undefined,
						RequestedDismiss: () => SlashHostMessage.RequestedDismissMenu(),
					},
				}),
			),
			h.p.attr("data-testid", "dismissals").children(String(model.dismissals)),
			h.p.attr("data-testid", "picked").children(model.picked),
		),
});

export default (root: HTMLElement) => {
	Layer.launch(BrowserHost.mount(SlashHost, {}, root)).pipe(Effect.runFork);
};
