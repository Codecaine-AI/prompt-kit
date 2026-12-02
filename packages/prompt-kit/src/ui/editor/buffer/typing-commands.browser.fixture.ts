// A host for the editing surface's typing, keyboard and section checks, as the
// React tests hosted it: it owns the document and the selection, writes back
// what the surface requests, and keeps the documents it replaced, so its
// "Undo" button (which keeps the editor's focus) writes the last one back.
// `[data-editor-host]` carries the document's nodes as JSON (`data-document`).
// `?scenario=<name>` picks the document (see SCENARIOS).
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import type { PromptBlockNode } from "../../../document/nodes/types";
import { PromptDocument } from "../../domain/PromptDocument";
import { promptEditorModelFor } from "./derive";
import { PromptFlowXml } from "./index";

const SCENARIOS: Readonly<Record<string, { readonly nodes: ReadonlyArray<PromptBlockNode>; readonly selected?: string }>> = {
	"empty-selected": { nodes: [{ type: "paragraph", id: "paragraph", content: [""] }], selected: "paragraph" },
	"dash-selected": { nodes: [{ type: "paragraph", id: "paragraph", content: ["-"] }], selected: "paragraph" },
	"alpha-old-beta": { nodes: [{ type: "paragraph", id: "p0", content: ["Alpha OLD Beta"] }] },
	alphabeta: { nodes: [{ type: "paragraph", id: "p0", content: ["AlphaBeta"] }] },
	"bullet-join": {
		nodes: [
			{ type: "bulletList", id: "list", items: [{ type: "listItem", content: ["Existing "] }] },
			{ type: "paragraph", id: "p", content: ["A diagram is a visual argument"] },
		],
	},
	section: { nodes: [{ type: "section", id: "section", tag: "instructions", children: [] }] },
};

const HostMessage = UiSchema.TaggedEnum({
	RequestedPromptChangeEditor: { prompt: PromptDocument, selectedNodeId: Schema.optional(Schema.String) },
	RequestedSelectNodeEditor: { nodeId: Schema.optional(Schema.String) },
	PressedUndo: {},
	ClickedUndo: {},
});

const EditorHost = Html.component({
	name: "EditorHost",
	props: Schema.Struct({ initial: PromptDocument, selected: Schema.optional(Schema.String) }),
	model: Schema.Struct({
		prompt: PromptDocument,
		selectedNodeId: Schema.optional(Schema.String),
		history: Schema.Array(PromptDocument),
	}),
	message: HostMessage,
}).make({
	init: ($) => ({ prompt: $.props.initial, selectedNodeId: $.props.selected, history: [] }),
	update: {
		RequestedPromptChangeEditor: ($, { prompt, selectedNodeId }) =>
			$.evolve({ prompt: promptEditorModelFor(prompt).prompt, selectedNodeId, history: (history) => [...history, $.model.prompt] }),
		RequestedSelectNodeEditor: ($, { nodeId }) => $.evolve({ selectedNodeId: nodeId }),
		// The press keeps the focus in the editor, as a host's undo shortcut would.
		PressedUndo: ($) => $.model,
		ClickedUndo: ($) => {
			const last = $.model.history.at(-1);
			return last === undefined ? $.model : $.evolve({ prompt: last, history: (history) => history.slice(0, -1) });
		},
	},
	view: (h, model) =>
		h.div
			.attr("data-editor-host", "")
			.attr("data-document", JSON.stringify(model.prompt.nodes))
			.style({ display: "flex", flexDirection: "column", height: "560px", width: "900px" })
			.children(
				h.button
					.attr("type", "button")
					.on("mousedown", HostMessage.PressedUndo(), { preventDefault: true })
					.on("click", HostMessage.ClickedUndo())
					.children("Undo"),
				PromptFlowXml(h, {
					props: { prompt: model.prompt, selectedNodeId: model.selectedNodeId },
					onEmit: {
						RequestedPromptChange: ({ prompt, selectedNodeId }) => HostMessage.RequestedPromptChangeEditor({ prompt, selectedNodeId }),
						RequestedSelectNode: ({ nodeId }) => HostMessage.RequestedSelectNodeEditor({ nodeId }),
						ChangedEditTarget: () => undefined,
					},
				}),
			),
});

export default (root: HTMLElement) => {
	const name = new URL(root.ownerDocument.location.href).searchParams.get("scenario") ?? "empty-selected";
	const scenario = SCENARIOS[name] ?? SCENARIOS["empty-selected"];
	if (scenario === undefined) throw new Error(`No scenario ${name}`);
	const initial = promptEditorModelFor({ kind: "prompt", schemaVersion: "prompt-kit/v1", id: "editor-fixture", nodes: [...scenario.nodes] }).prompt;
	const props = scenario.selected === undefined ? { initial } : { initial, selected: scenario.selected };
	Layer.launch(BrowserHost.mount(EditorHost, props, root)).pipe(Effect.runFork);
};
