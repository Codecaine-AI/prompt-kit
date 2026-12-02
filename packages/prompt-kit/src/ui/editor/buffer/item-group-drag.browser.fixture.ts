// The surface on item-group-drag's document: a list with a multi-line item
// inside the group range, a second list, and a trailing paragraph.
import type { PromptDocument } from "../../../document/nodes/types";
import { mountSurface } from "./drag-controller.surface.browser.fixture";

const source: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "group-drag-doc",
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
						{ type: "listItem", id: "item-a", content: ["Alpha"] },
						{ type: "listItem", id: "item-b", content: ["Bravo"] },
						{
							type: "listItem",
							id: "item-c",
							content: ["Charlie"],
							children: [{ type: "paragraph", id: "para-c", content: ["Charlie detail"] }],
						},
						{ type: "listItem", id: "item-d", content: ["Delta"] },
						{ type: "listItem", id: "item-e", content: ["Echo"] },
					],
				},
				{
					type: "bulletList",
					id: "list-2",
					items: [
						{ type: "listItem", id: "other-1", content: ["Other one"] },
						{ type: "listItem", id: "other-2", content: ["Other two"] },
					],
				},
				{ type: "paragraph", id: "para-tail", content: ["Not a list"] },
			],
		},
	],
};

export default (root: HTMLElement) => mountSurface(root, source);
