// The real surface: PromptFlowXml with TrackDrag on its section, inside a host
// that owns the document and the selection and writes back what the surface
// requests, as an app does. `[data-drag-host]` lists the step count of each
// RequestedPromptChange in `data-changes`.
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import type { PromptDocument as PromptDocumentType } from "../../../document/nodes/types";
import { PromptDocument } from "../../domain/PromptDocument";
import { promptEditorModelFor } from "./derive";
import { PromptFlowXml } from "./index";

const source: PromptDocumentType = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "drag-surface-doc",
	nodes: [
		{
			type: "section",
			tag: "steps",
			id: "sec-1",
			children: [
				{
					type: "orderedList",
					id: "list-1",
					items: [
						{ type: "listItem", id: "item-1", content: ["First"] },
						{
							type: "listItem",
							id: "item-2",
							content: ["Second"],
							children: [{ type: "paragraph", id: "para-1", content: ["Second detail"] }],
						},
						{ type: "listItem", id: "item-3", content: ["Third"] },
					],
				},
				{ type: "paragraph", id: "para-2", content: ["Not a list"] },
			],
		},
		{ type: "paragraph", id: "para-a", content: ["Alpha paragraph"] },
		{ type: "paragraph", id: "para-b", content: ["Bravo paragraph"] },
	],
};

const HostMessage = UiSchema.TaggedEnum({
	RequestedPromptChangeEditor: { prompt: PromptDocument, selectedNodeId: Schema.optional(Schema.String), stepCount: Schema.Number },
	RequestedSelectNodeEditor: { nodeId: Schema.optional(Schema.String) },
});

const DragSurfaceHost = Html.component({
	name: "DragSurfaceHost",
	props: Schema.Struct({ initial: PromptDocument }),
	model: Schema.Struct({
		prompt: PromptDocument,
		selectedNodeId: Schema.optional(Schema.String),
		changes: Schema.Array(Schema.Number),
	}),
	message: HostMessage,
}).make({
	init: ($) => ({ prompt: $.props.initial, selectedNodeId: undefined, changes: [] }),
	update: {
		RequestedPromptChangeEditor: ($, { prompt, selectedNodeId, stepCount }) =>
			$.evolve({ prompt: promptEditorModelFor(prompt).prompt, selectedNodeId, changes: [...$.model.changes, stepCount] }),
		RequestedSelectNodeEditor: ($, { nodeId }) => $.evolve({ selectedNodeId: nodeId }),
	},
	view: (h, model) =>
		h.div
			.attr("data-drag-host", "")
			.attr("data-changes", model.changes.join(" "))
			.style({ display: "flex", flexDirection: "column", height: "640px", width: "760px" })
			.children(
				PromptFlowXml(h, {
					props: { prompt: model.prompt, selectedNodeId: model.selectedNodeId },
					onEmit: {
						RequestedPromptChange: ({ prompt, selectedNodeId, steps }) =>
							HostMessage.RequestedPromptChangeEditor({ prompt, selectedNodeId, stepCount: steps?.length ?? 0 }),
						RequestedSelectNode: ({ nodeId }) => HostMessage.RequestedSelectNodeEditor({ nodeId }),
						ChangedEditTarget: () => undefined,
					},
				}),
			),
});

/** Mounts the host on `doc` (normalized as the editor model normalizes it) in `root`. */
export const mountSurface = (root: HTMLElement, doc: PromptDocumentType): void => {
	Layer.launch(BrowserHost.mount(DragSurfaceHost, { initial: promptEditorModelFor(doc).prompt }, root)).pipe(Effect.runFork);
};

export default (root: HTMLElement) => mountSurface(root, source);
