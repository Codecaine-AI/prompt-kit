// A host for the editing surface, as the lab hosts it: it owns the document and
// the selection, writes back what the surface requests, and fills the `lead`
// slot. `[data-editor-host]` carries the document's nodes as JSON
// (`data-document`), the selection (`data-selected`) and the node holding the
// caret (`data-edit-target`). `?scenario=long` loads a 200-paragraph document,
// and `?scenario=nested` a section that holds a list, a field and an example.
// Other fixtures mount the same host on their own document with `mountEditorHost`.
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import type { PromptBlockNode, PromptDocument as PromptDocumentType } from "../../../document/nodes/types";
import { PromptDocument } from "../../domain/PromptDocument";
import { promptEditorModelFor } from "./derive";
import { PromptFlowXml } from "./index";

const SHORT: ReadonlyArray<PromptBlockNode> = [
	{ type: "paragraph", id: "p0", content: ["Alpha beta gamma"] },
	{ type: "paragraph", id: "p1", content: ["Delta epsilon"] },
	{ type: "paragraph", id: "p2", content: ["Zeta eta theta"] },
];

const LONG: ReadonlyArray<PromptBlockNode> = Array.from({ length: 200 }, (_, index) => ({
	type: "paragraph" as const,
	id: `p${index}`,
	content: [`Paragraph number ${index} of the long document`],
}));

const NESTED: ReadonlyArray<PromptBlockNode> = [
	{
		type: "section",
		id: "method",
		tag: "method",
		children: [
			{
				type: "orderedList",
				id: "steps",
				items: [
					{ type: "listItem", id: "step-one", content: ["Read the merged changes."] },
					{ type: "listItem", id: "step-two", content: ["Group them by area."] },
				],
			},
			{ type: "field", id: "tone", label: "Tone", value: ["Plain and direct."] },
			{
				type: "example",
				id: "example",
				title: "Good note",
				children: [{ type: "paragraph", id: "example-text", content: ["Editor: saves are faster."] }],
			},
		],
	},
];

const documentOf = (nodes: ReadonlyArray<PromptBlockNode>): PromptDocumentType =>
	promptEditorModelFor({ kind: "prompt", schemaVersion: "prompt-kit/v1", id: "editor-fixture", nodes: [...nodes] }).prompt;

const HostMessage = UiSchema.TaggedEnum({
	RequestedPromptChangeEditor: { prompt: PromptDocument, selectedNodeId: Schema.optional(Schema.String) },
	RequestedSelectNodeEditor: { nodeId: Schema.optional(Schema.String) },
	ChangedEditTargetEditor: { nodeId: Schema.optional(Schema.String) },
});

const EditorHost = Html.component({
	name: "EditorHost",
	props: Schema.Struct({ initial: PromptDocument }),
	model: Schema.Struct({
		prompt: PromptDocument,
		selectedNodeId: Schema.optional(Schema.String),
		editTarget: Schema.optional(Schema.String),
	}),
	message: HostMessage,
}).make({
	init: ($) => ({ prompt: $.props.initial, selectedNodeId: undefined, editTarget: undefined }),
	update: {
		RequestedPromptChangeEditor: ($, { prompt, selectedNodeId }) =>
			$.evolve({ prompt: promptEditorModelFor(prompt).prompt, selectedNodeId }),
		RequestedSelectNodeEditor: ($, { nodeId }) => $.evolve({ selectedNodeId: nodeId }),
		ChangedEditTargetEditor: ($, { nodeId }) => $.evolve({ editTarget: nodeId }),
	},
	view: (h, model) =>
		h.div
			.attr("data-editor-host", "")
			.attr("data-document", JSON.stringify(model.prompt.nodes))
			.attr("data-selected", model.selectedNodeId ?? "")
			.attr("data-edit-target", model.editTarget ?? "")
			.style({ display: "flex", flexDirection: "column", height: "560px", width: "900px" })
			.children(
				PromptFlowXml(h, {
					props: { prompt: model.prompt, selectedNodeId: model.selectedNodeId, hasLead: true },
					slots: { lead: h.h1.class("text-ui-lg").children("Fixture title") },
					onEmit: {
						RequestedPromptChange: ({ prompt, selectedNodeId }) =>
							HostMessage.RequestedPromptChangeEditor({ prompt, selectedNodeId }),
						RequestedSelectNode: ({ nodeId }) => HostMessage.RequestedSelectNodeEditor({ nodeId }),
						ChangedEditTarget: ({ nodeId }) => HostMessage.ChangedEditTargetEditor({ nodeId }),
					},
				}),
			),
});

/** Mounts the host on `nodes` (normalized as the editor model normalizes them) under `root`. */
export const mountEditorHost = (root: HTMLElement, nodes: ReadonlyArray<PromptBlockNode>): void => {
	Layer.launch(BrowserHost.mount(EditorHost, { initial: documentOf(nodes) }, root)).pipe(Effect.runFork);
};

export default (root: HTMLElement) => {
	const scenario = new URL(root.ownerDocument.location.href).searchParams.get("scenario");
	mountEditorHost(root, scenario === "long" ? LONG : scenario === "nested" ? NESTED : SHORT);
};
