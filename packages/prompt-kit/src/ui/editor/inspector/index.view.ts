// generated from src/ui/editor/inspector/index.tsx@97c288e914b7e238bcf699cc79a81367a5ba26ad8ffe134d8297edd6557285ed
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { isPathPrefix } from "../../../document/path"
import type { PromptDiagnostic, PromptDocument } from "../../../index"
import type { PromptEditorModel, PromptEditorTreeEntry } from "../model"
import type { PromptFlowChangeHandler } from "../types"
import { NodeDetails } from "./NodeDetails.view.ts"
import { InspectorSection } from "./fields.view.ts"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

export interface PromptFlowInspectorProps {
	prompt: PromptDocument;
	model: PromptEditorModel;
	selectedEntry?: PromptEditorTreeEntry;
	onPromptChange: PromptFlowChangeHandler;
}

export const PromptFlowInspector = <M>(h: Html.H<M>, {
	prompt,
	model,
	selectedEntry,
	onPromptChange,
}: PromptFlowInspectorProps) => {
  const documentDiagnostics = model.validation.diagnostics;
  const diagnostics = selectedEntry
		? documentDiagnostics.filter(
				(diagnostic) =>
					diagnostic.nodeId === selectedEntry.id ||
					(diagnostic.path !== undefined &&
						isPathPrefix(selectedEntry.path, diagnostic.path)),
			)
		: [];
  return (
		h.div.class("flex shrink-0 flex-col").children(viewChild(!selectedEntry ? (
				documentDiagnostics.length > 0 ? (
					h.div.class("pl-3 pr-1 pt-1").children(InspectorSection(h, { title: "Document diagnostics", children: DiagnosticList(h, { diagnostics: documentDiagnostics }) }))
				) : (
					h.div.class("flex items-center justify-center p-5").children(h.p.class("max-w-52 text-center text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-reading)] text-muted-foreground/70").children("Select a prompt block to inspect its structure, metadata, and validation notes."))
				)
			) : (
				h.div.class("pl-3 pr-1 pt-1").children(h.div.class("flex flex-col gap-4").children(NodeDetails(h, { entry: selectedEntry, prompt: prompt, onPromptChange: onPromptChange }), viewChild(diagnostics.length > 0 && (
							InspectorSection(h, { title: "Diagnostics", children: DiagnosticList(h, { diagnostics: diagnostics }) })
						))))
			)))
	);
}

export const DiagnosticList = <M>(h: Html.H<M>, { diagnostics }: { diagnostics: PromptDiagnostic[] }) => {
  return (
		h.ul.class("flex flex-col").children(viewChild(diagnostics.map((diagnostic, index) => (
				h.li.key(String(`${diagnostic.code}:${index}`)).class("border-b border-border/60 py-2 text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-ui)] last:border-b-0", diagnostic.severity === "error"
							? "text-destructive"
							: "text-status-warning").children(h.span.class("block text-[length:var(--ds-font-size-micro)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro-wide)]").children(viewChild(diagnostic.code)), viewChild(diagnostic.message))
			))))
	);
}
