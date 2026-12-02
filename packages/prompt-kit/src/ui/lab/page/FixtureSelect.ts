import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

/** The host changes context and tool previews together when a fixture is selected. */
export const LabContextFixtures = Schema.Struct({
	fixtures: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
	activeFixtureId: Schema.NullOr(Schema.String),
});
export type LabContextFixtures = typeof LabContextFixtures.Type;

export const FixtureSelect = <M>(
	h: Html.H<M>,
	options: LabContextFixtures & { readonly onFixtureSelect: (id: string) => M },
) => {
	const id = h.id("context-fixture");
	return h.div.class("grid gap-1.5 text-[length:var(--ds-font-size-ui-xs)]").children(
		h.label.attr("for", id).class("text-muted-foreground").children("Context fixture"),
		h.select
			.id(id)
			.value(options.activeFixtureId ?? "")
			.on("change", ({ value }) => options.onFixtureSelect(value))
			.class(
				"w-full min-w-0 rounded-[var(--ds-radius-base)] border border-border bg-background px-2 py-1 text-foreground outline-none focus:border-foreground/40",
			)
			.children(
				options.activeFixtureId === null && h.option.key("\u0000none").attr("value", "").disabled(true).children("Select a fixture"),
				options.fixtures.map((fixture) => h.option.key(fixture.id).attr("value", fixture.id).children(fixture.label)),
			),
		h.p.class("text-muted-foreground").children("Preview only"),
	);
};
