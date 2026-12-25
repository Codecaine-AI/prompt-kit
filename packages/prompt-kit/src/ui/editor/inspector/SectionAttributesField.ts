// Slice: the section attribute editor — the panel surface for everything that
// renders inside a section's open tag after its name.
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import cn from "classnames";
import { Schema } from "effect";
import { Icon } from "../../icons";
import {
	type AttrRow,
	attrRowsFromAttrs,
	attrsSignature,
	buildAttrs,
	type PromptAttrs,
	sanitizeAttributeKey,
} from "./attrs";
import { PromptAttrs as PromptAttrsSchema } from "./domain";

/** A row keyed independently of its position, so removing one keeps focus sane. */
const UiRow = Schema.Struct({ id: Schema.Number, key: Schema.String, value: Schema.String });
type UiRow = typeof UiRow.Type;

const SectionAttributesFieldProps = Schema.Struct({
	attrs: Schema.optional(PromptAttrsSchema),
	/** Changes when the parent replaces the document with another version of it. */
	documentVersion: Schema.optional(Schema.Number),
});

export const SectionAttributesFieldModel = Schema.Struct({
	/** The working copy: a record cannot hold a row with a value and no name yet. */
	rows: Schema.Array(UiRow),
	/** The id the next row takes. */
	nextId: Schema.Number,
	/**
	 * The record the rows were seeded from: unchanged values keep their stored
	 * type, so a number in the document survives an edit to its neighbour.
	 */
	originals: Schema.UndefinedOr(PromptAttrsSchema),
	/**
	 * The signature of the record last written or seeded. A prop that differs
	 * from it came from somewhere else (an undo, a buffer edit) and reseeds the rows.
	 */
	committed: Schema.String,
});
export type SectionAttributesFieldModel = typeof SectionAttributesFieldModel.Type;

/** The document version that the rows showed when the user acted. Row ids can repeat in the next one. */
const shownVersion = { documentVersion: Schema.optional(Schema.Number) };

export const SectionAttributesFieldMessage = UiSchema.TaggedEnum({
	UpdatedRowKey: { id: Schema.Number, value: Schema.String, ...shownVersion },
	UpdatedRowValue: { id: Schema.Number, value: Schema.String, ...shownVersion },
	ClickedRemove: { id: Schema.Number, ...shownVersion },
	ClickedAdd: {},
});

export const SectionAttributesFieldEvents = UiSchema.TaggedEnum({
	/** The record the rows build. `attrs` is absent when no row carries a name. */
	RequestedAttrs: { attrs: Schema.optional(PromptAttrsSchema) },
});

const SectionAttributesFieldDef = Html.component({
	name: "SectionAttributesField",
	props: SectionAttributesFieldProps,
	model: SectionAttributesFieldModel,
	message: SectionAttributesFieldMessage,
	events: SectionAttributesFieldEvents,
});

const seeded = (attrs: PromptAttrs | undefined, nextId: number): SectionAttributesFieldModel => {
	const rows = attrRowsFromAttrs(attrs).map((row, index) => ({ id: nextId + index, key: row.key, value: row.value }));
	return { rows, nextId: nextId + rows.length, originals: attrs, committed: attrsSignature(attrs) };
};

/**
 * The Model as it stands against the current props: a record that is not the
 * one last written or seeded reseeds the rows. The view and `update` both
 * read the Model through it, so a reseed shows at once and keeps its row ids.
 */
const current = (model: SectionAttributesFieldModel, attrs: PromptAttrs | undefined): SectionAttributesFieldModel =>
	attrsSignature(attrs) === model.committed ? model : seeded(attrs, model.nextId);

const replaceRow = (rows: ReadonlyArray<UiRow>, id: number, patch: Partial<AttrRow>): ReadonlyArray<UiRow> =>
	rows.map((row) => (row.id === id ? { id: row.id, key: patch.key ?? row.key, value: patch.value ?? row.value } : row));

/**
 * The rows are rebuilt into a record on every keystroke; rebuilding keeps the
 * order stable while a name is being retyped. Each rebuild asks the parent
 * to commit it, so attribute edits undo like any other block edit.
 */
const commit = (model: SectionAttributesFieldModel, rows: ReadonlyArray<UiRow>, nextId: number) => {
	const { attrs } = buildAttrs(rows, model.originals);
	return {
		model: { rows, nextId, originals: model.originals, committed: attrsSignature(attrs) },
		event: SectionAttributesFieldEvents.RequestedAttrs(attrs === undefined ? {} : { attrs }),
	};
};

const RowInput = <M>(
	h: Html.H<M>,
	options: {
		readonly value: string;
		readonly placeholder: string;
		readonly className: string;
		readonly invalid: boolean;
		readonly onChange: (value: string) => M;
	},
) =>
	h.input
		.value(options.value)
		.attr("placeholder", options.placeholder)
		.attr("spellcheck", "false")
		.attr("aria-invalid", options.invalid ? "true" : undefined)
		.on("input", ({ value }) => options.onChange(value))
		.class(
			cn(
				"h-7 rounded-[var(--ds-radius-base)] border bg-background px-2 text-[length:var(--ds-font-size-ui-xs)] text-foreground outline-none placeholder:text-muted-foreground/40",
				// The warning outranks the focus ring: a duplicate is flagged while
				// it is being typed, which is exactly when the flag is useful.
				options.invalid ? "border-status-warning focus:border-status-warning" : "border-border focus:border-status-success",
				options.className,
			),
		);

/**
 * Attributes are the answer to "how do I add fields to a section": each row
 * becomes `name="value"` inside the open tag, so `<steps>` becomes
 * `<steps priority="high">` as the row is typed. Key it by the entry id, so
 * another section starts a fresh working copy.
 */
export const SectionAttributesField = SectionAttributesFieldDef.make({
	init: ($) => seeded($.props.attrs, 0),
	update: {
		UpdatedRowKey: ($, { id, value, documentVersion }) => {
			if (documentVersion !== $.props.documentVersion) return $.model;
			const model = current($.model, $.props.attrs);
			const next = commit(model, replaceRow(model.rows, id, { key: sanitizeAttributeKey(value) }), model.nextId);
			return $.set(next.model).emit(next.event);
		},
		UpdatedRowValue: ($, { id, value, documentVersion }) => {
			if (documentVersion !== $.props.documentVersion) return $.model;
			const model = current($.model, $.props.attrs);
			const next = commit(model, replaceRow(model.rows, id, { value }), model.nextId);
			return $.set(next.model).emit(next.event);
		},
		ClickedRemove: ($, { id, documentVersion }) => {
			if (documentVersion !== $.props.documentVersion) return $.model;
			const model = current($.model, $.props.attrs);
			const next = commit(model, model.rows.filter((row) => row.id !== id), model.nextId);
			return $.set(next.model).emit(next.event);
		},
		ClickedAdd: ($) => {
			const model = current($.model, $.props.attrs);
			const next = commit(model, [...model.rows, { id: model.nextId, key: "", value: "" }], model.nextId + 1);
			return $.set(next.model).emit(next.event);
		},
	},
	view: (h, stored) => {
		const { attrs, documentVersion } = h.props;
		const model = current(stored, attrs);
		const duplicates = new Set(buildAttrs(model.rows, model.originals).duplicateRows);
		return h.div.class("flex flex-col gap-1.5").children(
			h.span
				.class("text-[length:var(--ds-font-size-micro)] uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-muted-foreground")
				.children("attributes"),
			model.rows.length > 0 &&
				h.div.class("flex flex-col gap-1").children(
					model.rows.map((row, index) =>
						h.div.key(String(row.id)).class("flex items-center gap-1").children(
							RowInput(h, {
								value: row.key,
								placeholder: "name",
								invalid: duplicates.has(index),
								className: "shrink-0",
								onChange: (value) => SectionAttributesFieldMessage.UpdatedRowKey({ id: row.id, value, documentVersion }),
							}).style({ width: "38%" }),
							RowInput(h, {
								value: row.value,
								placeholder: "value",
								invalid: false,
								className: "min-w-0 flex-1",
								onChange: (value) => SectionAttributesFieldMessage.UpdatedRowValue({ id: row.id, value, documentVersion }),
							}),
							h.button
								.attr("type", "button")
								.attr("aria-label", "Remove attribute")
								.on("click", SectionAttributesFieldMessage.ClickedRemove({ id: row.id, documentVersion }))
								.class("flex h-7 w-6 shrink-0 items-center justify-center text-muted-foreground/60 outline-none hover:text-foreground focus-visible:text-foreground")
								.children(Icon(h, "X", { className: "h-3 w-3" })),
						),
					),
				),
			duplicates.size > 0 &&
				h.p
					.class("text-[length:var(--ds-font-size-ui-2xs)] leading-[var(--ds-line-height-reading)] text-status-warning")
					.children("Repeated name — not saved."),
			h.button
				.attr("type", "button")
				.on("click", SectionAttributesFieldMessage.ClickedAdd())
				.class("flex items-center gap-1 self-start text-[length:var(--ds-font-size-ui-2xs)] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground")
				.children(Icon(h, "Plus", { className: "h-3 w-3" }), "Add attribute"),
		);
	},
});
