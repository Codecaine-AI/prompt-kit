// Prompt block details: type-specific fields, plus diagnostics only when the
// block actually has issues.
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import cn from "classnames";
import { Schema } from "effect";
import { isPathPrefix } from "../../../document/path";
import type { PromptBlockNode, PromptDiagnostic } from "../../../index";
import { PromptDocument } from "../../domain/PromptDocument";
import { updatePromptBlockNodeByIdWithStep } from "../transactions";
import { PromptAttrs, PromptChangeFields, PromptEditorModel, PromptEditorTreeEntry } from "./domain";
import { InspectorSection } from "./fields";
import { editNodeField, NodeDetails, NodeField, withAttrs } from "./NodeDetails";

export const PromptFlowInspectorProps = Schema.Struct({
	prompt: PromptDocument,
	model: PromptEditorModel,
	selectedEntry: Schema.optional(PromptEditorTreeEntry),
	/** Changes when the parent replaces the document with another version of it. */
	documentVersion: Schema.optional(Schema.Number),
});
export type PromptFlowInspectorProps = typeof PromptFlowInspectorProps.Type;

const PromptFlowInspectorMessage = UiSchema.TaggedEnum({
	/** `documentVersion` is the version that the field showed when the user typed. */
	UpdatedNodeField: { field: NodeField, value: Schema.String, documentVersion: Schema.optional(Schema.Number) },
	RequestedAttrsSectionAttributes: { attrs: Schema.optional(PromptAttrs) },
});

/**
 * `RequestedPromptChange` carries what `PromptFlowChangeHandler` got: the next
 * document, the node to keep selected, and the steps of the edit.
 */
export const PromptFlowInspectorEvents = UiSchema.TaggedEnum({
	RequestedPromptChange: PromptChangeFields,
});

const PromptFlowInspectorDef = Html.component({
	name: "PromptFlowInspector",
	props: PromptFlowInspectorProps,
	model: Schema.Null,
	message: PromptFlowInspectorMessage,
	events: PromptFlowInspectorEvents,
});

/** The edit of the selected node as an event, or none when nothing changed. */
const edit = (props: PromptFlowInspectorProps, updater: (node: PromptBlockNode) => PromptBlockNode) => {
	const entry = props.selectedEntry;
	if (!entry) return undefined;
	const result = updatePromptBlockNodeByIdWithStep(props.prompt, entry.id, updater);
	if (!result.step) return undefined;
	return PromptFlowInspectorEvents.RequestedPromptChange({
		prompt: result.prompt,
		selectedNodeId: entry.id,
		steps: [result.step],
	});
};

/** A list of validation notes: the code over the message, in the severity's color. */
const DiagnosticList = <M>(h: Html.H<M>, diagnostics: ReadonlyArray<PromptDiagnostic>) =>
	h.ul.class("flex flex-col").children(
		diagnostics.map((diagnostic, index) =>
			h.li
				.key(`${diagnostic.code}:${index}`)
				.class(
					cn(
						"border-b border-border/60 py-2 text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-ui)] last:border-b-0",
						diagnostic.severity === "error" ? "text-destructive" : "text-status-warning",
					),
				)
				.children(
					h.span
						.class("block text-[length:var(--ds-font-size-micro)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro-wide)]")
						.children(diagnostic.code),
					diagnostic.message,
				),
		),
	);

export const PromptFlowInspector = PromptFlowInspectorDef.make({
	init: () => null,
	update: {
		UpdatedNodeField: ($, { field, value, documentVersion }) => {
			// The whole value was typed on the old document: it would overwrite the new one's.
			if (documentVersion !== $.props.documentVersion) return $.model;
			const event = edit($.props, (node) => editNodeField(node, field, value));
			return event ? $.emit(event) : $.model;
		},
		RequestedAttrsSectionAttributes: ($, { attrs }) => {
			const event = edit($.props, (node) => withAttrs(node, attrs));
			return event ? $.emit(event) : $.model;
		},
	},
	view: (h) => {
		const { model, selectedEntry, documentVersion } = h.props;
		const documentDiagnostics = model.validation.diagnostics;
		if (!selectedEntry) {
			return h.div.class("flex shrink-0 flex-col").children(
				documentDiagnostics.length > 0
					? h.div
							.class("pl-3 pr-1 pt-1")
							.children(InspectorSection(h, { title: "Document diagnostics", children: [DiagnosticList(h, documentDiagnostics)] }))
					: h.div.class("flex items-center justify-center p-5").children(
							h.p
								.class("max-w-52 text-center text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-reading)] text-muted-foreground/70")
								.children("Select a prompt block to inspect its structure, metadata, and validation notes."),
						),
			);
		}
		const diagnostics = documentDiagnostics.filter(
			(diagnostic) =>
				diagnostic.nodeId === selectedEntry.id ||
				(diagnostic.path !== undefined && isPathPrefix(selectedEntry.path, diagnostic.path)),
		);
		return h.div.class("flex shrink-0 flex-col").children(
			h.div.class("pl-3 pr-1 pt-1").children(
				h.div.class("flex flex-col gap-4").children(
					NodeDetails(h, {
						entry: selectedEntry,
						documentVersion,
						onField: (field, value) => PromptFlowInspectorMessage.UpdatedNodeField({ field, value, documentVersion }),
						onAttrs: (attrs) => PromptFlowInspectorMessage.RequestedAttrsSectionAttributes({ attrs }),
					}),
					diagnostics.length > 0 &&
						InspectorSection(h, { title: "Diagnostics", children: [DiagnosticList(h, diagnostics)] }),
				),
			),
		);
	},
});
