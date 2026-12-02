import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";

import { PROMPT_EDITOR_ROOT_CLASS } from "../../surface/editor-surface";
import { EditCaret } from "../domain";
import { GrowTextArea } from "./GrowTextArea";

const TEXT = "hello world";

/** Each button remounts the editor with its caret. */
const CASES: ReadonlyArray<{ readonly label: string; readonly caret: EditCaret }> = [
	{ label: "Caret 3", caret: 3 },
	{ label: "Caret end", caret: "end" },
	{ label: "Caret range", caret: [2, 5] },
	{ label: "Caret 99", caret: 99 },
];

const HostMessage = UiSchema.TaggedEnum({
	ClickedCase: { index: Schema.Number },
	UpdatedText: { value: Schema.String },
	BlurredEditor: {},
});

// A host that keeps the editor's value in its Model, as the surface does, in
// a narrow column so a long line wraps.
const EditorHost = Html.component({
	name: "EditorHost",
	props: Schema.Struct({}),
	model: Schema.Struct({ value: Schema.String, caret: EditCaret, seq: Schema.Number }),
	message: HostMessage,
}).make({
	init: () => ({ value: TEXT, caret: 3, seq: 0 }),
	update: {
		ClickedCase: ($, { index }) =>
			$.evolve({ value: TEXT, caret: CASES[index]?.caret ?? "end", seq: (seq) => seq + 1 }),
		UpdatedText: ($, { value }) => $.evolve({ value }),
		BlurredEditor: ($) => $.model,
	},
	view: (h, model) =>
		h.div.class(PROMPT_EDITOR_ROOT_CLASS, "bg-card text-foreground").children(
			h.div.key("cases").children(
				CASES.map((item, index) =>
					h.button.key(item.label).attr("type", "button").on("click", HostMessage.ClickedCase({ index })).children(item.label),
				),
			),
			h.div.key(`edit:${model.seq}`).attr("data-testid", "editor").style({ width: "240px" }).children(
				GrowTextArea(h, {
					value: model.value,
					caret: model.caret,
					on: {
						updatedText: ({ value }) => HostMessage.UpdatedText({ value }),
						pressedKey: () => undefined,
						blurred: HostMessage.BlurredEditor(),
						pasted: () => undefined,
					},
				}),
			),
		),
});

export default (root: HTMLElement) => {
	Layer.launch(BrowserHost.mount(EditorHost, {}, root)).pipe(Effect.runFork);
};
