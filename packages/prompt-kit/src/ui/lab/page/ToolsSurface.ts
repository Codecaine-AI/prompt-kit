// Read-only TOOLS surface: the agent's runtime tool surface rendered as a
// document on the same surface style as the context preview (shared editor
// background, PromptView rendering, native selection/copy only). The outline
// lives in the dock — this surface is only the buffer.
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { PromptView } from "../../view/PromptView";
import { ReadOnlyColumn, ReadOnlyDocument, ReadOnlyEmpty, ReadOnlySurface } from "./StateSurface";

/**
 * The TOOLS view's host contract. When present the dock's view switcher
 * gains a `tools` entry; the surface renders `renderedTools` — a pseudo-XML
 * document the host builds from the agent's tool definitions (one
 * `<tool name="…">` element per tool, so the shared outline labels rows by
 * tool name). null = the host has no tool preview for this agent.
 */
export const LabToolsZone = Schema.Struct({ renderedTools: Schema.NullOr(Schema.String) });
export type LabToolsZone = typeof LabToolsZone.Type;

const TOOL_LINE = /^(\s*)<tool\b([\s\S]*?)\/>(\s*)$/;
const ATTRIBUTE_NAME = /[A-Za-z_:]/;
const ATTRIBUTE_NAME_REST = /[\w:.-]/;

function toolAttributes(source: string): string[] | null {
	const attributes: string[] = [];
	let index = 0;
	while (index < source.length) {
		const separatorStart = index;
		while (/\s/.test(source[index] ?? "")) index++;
		if (index === source.length) return attributes;
		if (index === separatorStart) return null;
		const start = index;
		if (!ATTRIBUTE_NAME.test(source[index] ?? "")) return null;
		index++;
		while (ATTRIBUTE_NAME_REST.test(source[index] ?? "")) index++;
		while (/\s/.test(source[index] ?? "")) index++;
		if (source[index] !== "=") return null;
		index++;
		while (/\s/.test(source[index] ?? "")) index++;
		const quote = source[index];
		if (quote !== '"' && quote !== "'") return null;
		index++;
		let escaped = false;
		for (; index < source.length; index++) {
			const character = source[index];
			if (character === quote && !escaped) {
				index++;
				attributes.push(source.slice(start, index).trim());
				break;
			}
			escaped = character === "\\" && !escaped;
			if (character !== "\\") escaped = false;
		}
		if (attributes.length === 0 || index > source.length) return null;
		if (source[index - 1] !== quote) return null;
	}
	return attributes;
}

/** Format tool rows for the read-only view without changing the host string. */
export function formatToolsForDisplay(renderedTools: string): string {
	return renderedTools
		.split("\n")
		.flatMap((line) => {
			const matched = line.match(TOOL_LINE);
			if (!matched) return [line];
			const [, indent = "", body = ""] = matched;
			const attributes = toolAttributes(body);
			if (!attributes || attributes.length < 2) return [line];
			return [`${indent}<tool`, ...attributes.map((attribute) => `${indent}    ${attribute}`), `${indent}/>`];
		})
		.join("\n");
}

export const ToolsSurface = <M>(h: Html.H<M>, options: { readonly toolsZone: LabToolsZone }) => {
	const rendered = formatToolsForDisplay(options.toolsZone.renderedTools ?? "");
	return ReadOnlySurface(h).children(
		rendered.trim().length > 0
			? ReadOnlyDocument(h, "tools").children(
					ReadOnlyColumn(h).children(
						PromptView(h, { key: "tools", props: { content: rendered, title: "Tools", bare: true, inheritStyle: true } }),
					),
				)
			: ReadOnlyEmpty(h, "No tool preview for this agent."),
	);
};
