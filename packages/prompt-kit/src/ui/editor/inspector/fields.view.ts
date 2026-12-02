// generated from src/ui/editor/inspector/fields.tsx@3d474cea2a3467e24e9be3b646209727553b164be851c19fcfa1978588827d37
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"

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

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

export const TextInput = <M>(h: Html.H<M>, {
	label,
	value,
	onChange,
}: {
	label: string;
	value: string;
	onChange: (value: string) => M;
}) => {
  return (
		h.label.class("flex flex-col gap-1.5").children(h.span.class("text-[length:var(--ds-font-size-micro)] uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-muted-foreground").children(viewChild(label)), h.input.value(viewAttr(value) ?? "").on("input", ({ value }) => onChange(value)).class("h-8 rounded-[var(--ds-radius-base)] border border-border bg-background px-2 text-[length:var(--ds-font-size-ui-xs)] text-foreground outline-none focus:border-status-success"))
	);
}

export const InspectorSection = <M>(h: Html.H<M>, {
	title,
	children,
}: {
	title: string;
	children: View.Input<M>;
}) => {
  return (
		h.section.children(h.h3.class("mb-2 flex items-center gap-2").children(h.span.class("text-[length:var(--ds-font-size-micro)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-muted-foreground").children(viewChild(title)), h.span.class("h-px flex-1 bg-border")), h.div.class("flex flex-col gap-2").children(viewChild(children)))
	);
}
