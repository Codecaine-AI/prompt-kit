// Slice: inspector UI atoms (labeled section, text input).
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

/** A labeled text field. Every keystroke reports the value, as React's onChange did. */
export const TextInput = <M>(
	h: Html.H<M>,
	options: {
		readonly label: string;
		readonly value: string;
		readonly onChange: (value: string) => M;
	},
) =>
	h.label.class("flex flex-col gap-1.5").children(
		h.span
			.class("text-[length:var(--ds-font-size-micro)] uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-muted-foreground")
			.children(options.label),
		h.input
			.value(options.value)
			.on("input", ({ value }) => options.onChange(value))
			.class("h-8 rounded-[var(--ds-radius-base)] border border-border bg-background px-2 text-[length:var(--ds-font-size-ui-xs)] text-foreground outline-none focus:border-status-success"),
	);

/** A titled group of fields, with a rule after the title. */
export const InspectorSection = <M, C extends View.Children<M>>(
	h: Html.H<M>,
	options: { readonly title: string; readonly children: C },
) =>
	h.section.children(
		h.h3.class("mb-2 flex items-center gap-2").children(
			h.span
				.class("text-[length:var(--ds-font-size-micro)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-muted-foreground")
				.children(options.title),
			h.span.class("h-px flex-1 bg-border"),
		),
		h.div.class("flex flex-col gap-2").children(options.children),
	);
