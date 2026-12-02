// Host-owned agent configuration shown inside the CONFIG zone.
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

/**
 * The CONFIG zone's host contract. A field shows a select only when it has
 * options and the caller passes its change callback to ConfigSurface.
 */
export const LabConfigZone = Schema.Struct({
	model: Schema.NullOr(Schema.String),
	modelOptions: Schema.optionalKey(Schema.Array(Schema.String)),
	/** Absent: no thinking row. */
	thinking: Schema.optionalKey(Schema.NullOr(Schema.String)),
	thinkingOptions: Schema.optionalKey(Schema.Array(Schema.String)),
	/** Disable edits while a save is pending or the host is read-only. */
	disabled: Schema.optionalKey(Schema.Boolean),
	status: Schema.optionalKey(Schema.String),
	error: Schema.optionalKey(Schema.String),
});
export type LabConfigZone = typeof LabConfigZone.Type;

interface ConfigRow<M> {
	readonly key: string;
	readonly label: string;
	readonly value: string | null;
	readonly options: ReadonlyArray<string> | undefined;
	readonly onChange: ((value: string) => M) | undefined;
}

export const ConfigSurface = <M>(
	h: Html.H<M>,
	options: {
		readonly configZone: LabConfigZone;
		readonly onModelChange?: ((model: string) => M) | undefined;
		readonly onThinkingChange?: ((thinking: string) => M) | undefined;
	},
) => {
	const { configZone } = options;
	const rows: Array<ConfigRow<M>> = [
		{ key: "model", label: "Model", value: configZone.model, options: configZone.modelOptions, onChange: options.onModelChange },
		...(configZone.thinking !== undefined
			? [{ key: "thinking", label: "Default thinking", value: configZone.thinking, options: configZone.thinkingOptions, onChange: options.onThinkingChange }]
			: []),
	];
	return h.div.class("grid gap-3 text-[length:var(--ds-font-size-ui-xs)]").children(
		rows.map(({ key, label, value, options: choices, onChange }) => {
			const id = h.id("config", key);
			return h.div.key(key).class("grid gap-1.5").children(
				h.label.attr("for", id).class("text-muted-foreground").children(label),
				choices !== undefined && choices.length > 0 && onChange !== undefined
					? h.select
							.id(id)
							.value(value ?? "")
							.disabled(configZone.disabled === true)
							.on("change", ({ value: next }) => onChange(next))
							.class(
								"w-full min-w-0 rounded-[var(--ds-radius-base)] border border-border bg-background px-2 py-1 text-foreground outline-none focus:border-foreground/40 disabled:opacity-50",
							)
							.children(
								!choices.includes(value ?? "") &&
									h.option.key("\u0000current").attr("value", value ?? "").disabled(true).children(value ?? "Select a value"),
								choices.map((option) => h.option.key(option).attr("value", option).children(option)),
							)
					: h.span.class("min-w-0 truncate text-foreground").children(value ?? "Not configured"),
			);
		}),
		configZone.status !== undefined && configZone.status !== "" && h.p.attr("role", "status").class("text-muted-foreground").children(configZone.status),
		configZone.error !== undefined && configZone.error !== "" && h.p.attr("role", "alert").class("text-destructive").children(configZone.error),
	);
};
