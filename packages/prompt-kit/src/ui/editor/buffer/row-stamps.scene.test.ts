import { Locator } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { buildXmlLineModel } from "../../../document/render/line-model";
import type { PromptDocument } from "../../../index";
import { promptEditorModelFor } from "./derive";
import "./index";
import { editorScene } from "./testing";

const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "stamp-doc",
	nodes: [
		{
			type: "section",
			tag: "context",
			id: "sec-1",
			children: [
				{ type: "paragraph", id: "para-1", content: ["Hello world"] },
				{ type: "bulletList", id: "list-1", items: [{ type: "listItem", id: "item-1", content: ["First"] }] },
			],
		},
		{ type: "codeBlock", id: "code-1", language: "ts", code: "const a = 1;" },
	],
};

/** True when `node` or an element below it carries `name`. */
const hasDescendantAttr = (node: Locator.Node, name: string): boolean =>
	(node.children ?? []).some((child) => child.attrs?.[name] !== undefined || hasDescendantAttr(child, name));

describe("PromptFlowXml row stamps", () => {
	it.effect("scene: stamps every row with its role and non-gap rows with their node id", () =>
		Effect.gen(function* () {
			const normalized = promptEditorModelFor(prompt).prompt;
			const s = yield* editorScene(normalized);

			const lines = buildXmlLineModel(normalized).lines;
			const rows = s.all(Locator.attr("data-row-index"));
			expect(rows.length).toBe(lines.length);
			// The fixture exercises every role, including gap separators.
			expect(new Set(lines.map((line) => line.role))).toEqual(new Set(["gap", "open", "close", "content", "fence", "item"]));

			rows.forEach((row, index) => {
				const line = lines[index];
				if (line === undefined) throw new Error(`no line ${index}`);
				const attr = (name: string) => row.attrs?.[name] ?? null;
				expect(attr("data-prompt-row-role")).toBe(line.role);
				if (line.role === "gap") {
					// Gap rows belong to no node visually — no node id or parent stamp.
					expect(attr("data-prompt-node-id")).toBeNull();
					expect(attr("data-prompt-parent-node-id")).toBeNull();
				} else {
					// Item rows stamp the ITEM's own id; every other row keeps its node id.
					expect(attr("data-prompt-node-id")).toBe(line.itemId ?? line.nodeId);
					// The parent stamp names the enclosing block (none at the top level).
					expect(attr("data-prompt-parent-node-id")).toBe(line.parentNodeId ?? null);
					// Every non-gap row exposes its text region for range mapping.
					expect(hasDescendantAttr(row, "data-prompt-row-text")).toBe(true);
				}
			});
		}),
	);
});
