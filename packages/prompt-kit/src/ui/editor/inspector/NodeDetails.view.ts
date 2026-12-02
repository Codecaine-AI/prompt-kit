// generated from src/ui/editor/inspector/NodeDetails.tsx@91876ec57fb7cd9651a1fc062db07d39ae29b3ab74b7365f2aaa0472da8669ae
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { ContextUsageNode, ExampleNode, FieldNode, OrderedListNode, PromptDocument, SectionNode } from "../../../index"
import type { PromptEditorTreeEntry } from "../model"
import { updateNode } from "../shared"
import { sanitizeSectionTag } from "../steps/node-mutations"
import type { PromptFlowChangeHandler } from "../types"
import { LanguageField } from "./LanguageField.view.ts"
import { SectionAttributesField } from "./SectionAttributesField.view.ts"
import { InspectorSection, TextInput } from "./fields.view.ts"

export const NodeDetails = <M>(h: Html.H<M>, {
	entry,
	prompt,
	onPromptChange,
}: {
	entry: PromptEditorTreeEntry;
	prompt: PromptDocument;
	onPromptChange: PromptFlowChangeHandler;
}) => {
  const node = entry.node;
  if (node.type === "section") {
		// The section's name is its tag — `<name>` — and everything else in the
		// open tag is an attribute. `title` is deliberately absent: the renderer
		// never reads it on a section, so a field for it would be dead input.
		return (
			InspectorSection(h, { title: "Section", children: [TextInput(h, { label: "name", value: node.tag, onChange: (value) =>
						updateNode(prompt, entry, onPromptChange, (current) =>
							current.type === "section"
								? ({ ...current, tag: sanitizeSectionTag(value) } satisfies SectionNode)
								: current,
						) }), SectionAttributesField(h, { entry: entry, node: node, prompt: prompt, onPromptChange: onPromptChange })] })
		);
	}
  if (node.type === "field") {
		return (
			InspectorSection(h, { title: "Field", children: TextInput(h, { label: "label", value: node.label, onChange: (label) =>
						updateNode(prompt, entry, onPromptChange, (current) =>
							current.type === "field"
								? ({ ...current, label } satisfies FieldNode)
								: current,
						) }) })
		);
	}
  if (node.type === "codeBlock") {
		return (
			InspectorSection(h, { title: "Code", children: LanguageField(h, { entry: entry, node: node, prompt: prompt, onPromptChange: onPromptChange }) })
		);
	}
  if (node.type === "example") {
		// An example's title is real: the renderer turns it into the open tag's
		// `title="…"` attribute, so this field edits `<example title="…">`.
		return (
			InspectorSection(h, { title: "Example", children: TextInput(h, { label: "title", value: node.title ?? "", onChange: (title) =>
						updateNode(prompt, entry, onPromptChange, (current) =>
							current.type === "example"
								? ({ ...current, title: title || undefined } satisfies ExampleNode)
								: current,
						) }) })
		);
	}
  if (node.type === "orderedList") {
		// `start` renders: the first marker is `start.`, the rest count on from it.
		return (
			InspectorSection(h, { title: "List", children: TextInput(h, { label: "start", value: String(node.start ?? 1), onChange: (value) => {
						const start = Number.parseInt(value.replace(/[^0-9]/g, ""), 10);
						updateNode(prompt, entry, onPromptChange, (current) =>
							current.type === "orderedList"
								? ({
										...current,
										start: Number.isFinite(start) ? start : undefined,
									} satisfies OrderedListNode)
								: current,
						);
					} }) })
		);
	}
  if (node.type === "bulletList") {
		// Nothing editable on a bullet list — no panel.
		return null;
	}
  if (node.type === "contextUsage") {
		return (
			InspectorSection(h, { title: "Context", children: [TextInput(h, { label: "context id", value: node.contextId, onChange: (contextId) =>
						updateNode(prompt, entry, onPromptChange, (current) =>
							current.type === "contextUsage"
								? ({ ...current, contextId } satisfies ContextUsageNode)
								: current,
						) }), TextInput(h, { label: "name", value: node.tag ?? "", onChange: (tag) =>
						updateNode(prompt, entry, onPromptChange, (current) =>
							current.type === "contextUsage"
								? ({ ...current, tag: tag || undefined } satisfies ContextUsageNode)
								: current,
						) })] })
		);
	}
  if (node.type === "raw") {
		// Raw blocks are edited in the buffer; nothing to inspect here.
		return null;
	}
  return null;
}
