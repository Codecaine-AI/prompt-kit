// Slice: per-node-type detail editors — only properties the renderer actually
// reads. A section renders its name and its attributes; a code block renders
// its language; an example renders its title as an attribute.
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";
import type { PromptBlockNode, SectionNode } from "../../../index";
import { sanitizeSectionTag } from "../steps/node-mutations";
import type { PromptAttrs } from "./attrs";
import type { PromptEditorTreeEntry } from "./domain";
import { InspectorSection, TextInput } from "./fields";
import { LanguageField } from "./LanguageField";
import { normalizeLanguage } from "./languages";
import { SectionAttributesField } from "./SectionAttributesField";

/** The node properties the inspector edits as text. */
export const NodeField = Schema.Literals([
	"sectionName",
	"fieldLabel",
	"codeLanguage",
	"exampleTitle",
	"listStart",
	"contextId",
	"contextName",
]);
export type NodeField = typeof NodeField.Type;

/**
 * The node after the user typed `value` into `field`. A field that does not
 * belong to the node's type leaves the node as it is.
 */
export const editNodeField = (node: PromptBlockNode, field: NodeField, value: string): PromptBlockNode => {
	switch (field) {
		case "sectionName":
			return node.type === "section" ? { ...node, tag: sanitizeSectionTag(value) } : node;
		case "fieldLabel":
			return node.type === "field" ? { ...node, label: value } : node;
		case "codeLanguage":
			return node.type === "codeBlock" ? { ...node, language: normalizeLanguage(value) } : node;
		case "exampleTitle":
			return node.type === "example" ? { ...node, title: value || undefined } : node;
		case "listStart": {
			const start = Number.parseInt(value.replace(/[^0-9]/g, ""), 10);
			return node.type === "orderedList" ? { ...node, start: Number.isFinite(start) ? start : undefined } : node;
		}
		case "contextId":
			return node.type === "contextUsage" ? { ...node, contextId: value } : node;
		case "contextName":
			return node.type === "contextUsage" ? { ...node, tag: value || undefined } : node;
	}
};

/** An attribute-free section carries no `attrs` key at all. */
export const withAttrs = (node: PromptBlockNode, attrs: PromptAttrs | undefined): PromptBlockNode => {
	if (node.type !== "section") return node;
	if (!attrs) {
		const { attrs: _dropped, ...rest } = node;
		return rest satisfies SectionNode;
	}
	return { ...node, attrs } satisfies SectionNode;
};

/**
 * The fields of the selected block. `onField` reports a typed value and
 * `onAttrs` the record a section's attribute rows build; the caller turns
 * them into an edit with `editNodeField` and `withAttrs`. Types with nothing
 * the renderer reads (a bullet list, a raw block) show no panel.
 */
export const NodeDetails = <M>(
	h: Html.H<M>,
	options: {
		readonly entry: PromptEditorTreeEntry;
		readonly documentVersion: number | undefined;
		readonly onField: (field: NodeField, value: string) => M;
		readonly onAttrs: (attrs: PromptAttrs | undefined) => M;
	},
) => {
	const { entry, onField } = options;
	const node = entry.node;
	const text = (label: string, field: NodeField, value: string) =>
		TextInput(h, { label, value, onChange: (next) => onField(field, next) });

	switch (node.type) {
		case "section":
			// The section's name is its tag — `<name>` — and everything else in the
			// open tag is an attribute. `title` is deliberately absent: the renderer
			// never reads it on a section, so a field for it would be dead input.
			return InspectorSection(h, {
				title: "Section",
				children: [
					text("name", "sectionName", node.tag),
					SectionAttributesField(h, {
						key: entry.id,
						props: { attrs: node.attrs, documentVersion: options.documentVersion },
						onEmit: { RequestedAttrs: ({ attrs }) => options.onAttrs(attrs) },
					}),
				],
			});
		case "field":
			return InspectorSection(h, { title: "Field", children: [text("label", "fieldLabel", node.label)] });
		case "codeBlock":
			return InspectorSection(h, {
				title: "Code",
				children: [LanguageField(h, { language: node.language, onChange: (value) => onField("codeLanguage", value) })],
			});
		case "example":
			// An example's title is real: the renderer turns it into the open tag's
			// `title="…"` attribute, so this field edits `<example title="…">`.
			return InspectorSection(h, { title: "Example", children: [text("title", "exampleTitle", node.title ?? "")] });
		case "orderedList":
			// `start` renders: the first marker is `start.`, the rest count on from it.
			return InspectorSection(h, { title: "List", children: [text("start", "listStart", String(node.start ?? 1))] });
		case "contextUsage":
			return InspectorSection(h, {
				title: "Context",
				children: [text("context id", "contextId", node.contextId), text("name", "contextName", node.tag ?? "")],
			});
		default:
			// Nothing editable on a bullet list, and raw blocks are edited in the buffer.
			return null;
	}
};
