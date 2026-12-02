// generated from src/ui/lab/annotate/PanelQueue.tsx@e7ea30914351d366d2982d8cb8f6f0f96f23fce6e50a025571d296b5f89cfb86
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"

// TODO(port:V-EVENT) RecordRow: a handler with more than one statement needs an update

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

export const GroupHeader = <M>(h: Html.H<M>, { label }: { label: string }) => {
  return (
		h.div.class("px-1.5 pb-0.5 pt-2 text-[length:var(--ds-font-size-micro)] uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-muted-foreground/60 first:pt-0.5").children(viewChild(label))
	);
}
