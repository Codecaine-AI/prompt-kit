// The surface on item-drag's document: a section-nested list whose item at
// index 1 has a nested child paragraph, and a trailing paragraph.
import type { PromptDocument } from "../../../document/nodes/types";
import { mountSurface } from "./drag-controller.surface.browser.fixture";

const source: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "item-drag-doc",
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
	],
};

export default (root: HTMLElement) => mountSurface(root, source);
