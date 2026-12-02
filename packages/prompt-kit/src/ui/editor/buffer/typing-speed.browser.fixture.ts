// The typing-speed fixture: a host that owns a document of more than 200 rows
// (sections of paragraphs and bullet lists), as the lab hosts the surface. It
// builds the editor model for every edit, as the lab does, and writes back what
// the surface requests. `[data-speed-version]` counts the edits, so a check
// can see when the host has taken one.
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import type { PromptBlockNode } from "../../../document/nodes/types";
import { PromptDocument } from "../../domain/PromptDocument";
import { promptEditorModelFor } from "./derive";
import { PromptFlowXml } from "./index";

/** Nine sections: each holds seven paragraphs and a six-item bullet list. */
const speedNodes = (): Array<PromptBlockNode> =>
	Array.from({ length: 9 }, (_, section): PromptBlockNode => ({
		type: "section",
		id: `s${section}`,
		tag: `section_${section}`,
		children: [
			...Array.from({ length: 6 }, (_, index): PromptBlockNode => ({
				type: "paragraph",
				id: `s${section}-p${index}`,
				content: [`Paragraph ${index} of section ${section} states one rule of the prompt in a full sentence.`],
			})),
			{
				type: "bulletList",
				id: `s${section}-l`,
				items: Array.from({ length: 6 }, (_, index) => ({
					type: "listItem" as const,
					content: [`Item ${index} of section ${section} names one step.`],
				})),
			},
			{ type: "paragraph", id: `s${section}-end`, content: [`Section ${section} ends here.`] },
		],
	}));

const SpeedHostMessage = UiSchema.TaggedEnum({
	RequestedPromptChangeEditor: { prompt: PromptDocument, selectedNodeId: Schema.optional(Schema.String) },
	RequestedSelectNodeEditor: { nodeId: Schema.optional(Schema.String) },
});

const SpeedHost = Html.component({
	name: "SpeedHost",
	props: Schema.Struct({ initial: PromptDocument }),
	model: Schema.Struct({
		prompt: PromptDocument,
		selectedNodeId: Schema.optional(Schema.String),
		version: Schema.Number,
	}),
	message: SpeedHostMessage,
}).make({
	init: ($) => ({ prompt: $.props.initial, selectedNodeId: undefined, version: 0 }),
	update: {
		RequestedPromptChangeEditor: ($, { prompt, selectedNodeId }) =>
			$.evolve({ prompt: promptEditorModelFor(prompt).prompt, selectedNodeId, version: (version) => version + 1 }),
		RequestedSelectNodeEditor: ($, { nodeId }) => $.evolve({ selectedNodeId: nodeId }),
	},
	view: (h, model) =>
		h.div
			.attr("data-editor-host", "")
			.style({ display: "flex", flexDirection: "column", height: "720px", width: "1000px" })
			.children(
				h.span.attr("data-speed-version", "").children(String(model.version)),
				PromptFlowXml(h, {
					props: { prompt: model.prompt, selectedNodeId: model.selectedNodeId, hasLead: true },
					slots: { lead: h.h1.children("Fixture title") },
					onEmit: {
						RequestedPromptChange: ({ prompt, selectedNodeId }) =>
							SpeedHostMessage.RequestedPromptChangeEditor({ prompt, selectedNodeId }),
						RequestedSelectNode: ({ nodeId }) => SpeedHostMessage.RequestedSelectNodeEditor({ nodeId }),
						ChangedEditTarget: () => undefined,
					},
				}),
			),
});

export default (root: HTMLElement) => {
	const initial = promptEditorModelFor({
		kind: "prompt",
		schemaVersion: "prompt-kit/v1",
		id: "typing-speed",
		nodes: speedNodes(),
	}).prompt;
	Layer.launch(BrowserHost.mount(SpeedHost, { initial }, root)).pipe(Effect.runFork);
};
