// Slice: node-id rename controller — commits as a path-addressed remove+insert
// step pair so an id change stays invertible.
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { PromptDocument } from "../../domain/PromptDocument";
import { applySteps, type PromptStep } from "../transactions";
import { PromptChangeFields, PromptEditorTreeEntry } from "./domain";

export const NodeIdFieldProps = Schema.Struct({
	prompt: PromptDocument,
	entry: PromptEditorTreeEntry,
});
export type NodeIdFieldProps = typeof NodeIdFieldProps.Type;

export const NodeIdFieldModel = Schema.Struct({
	/** What the user typed, not yet committed. */
	draft: Schema.String,
	/** The entry and node id the draft belongs to. Another one shows its own id. */
	source: Schema.String,
});
export type NodeIdFieldModel = typeof NodeIdFieldModel.Type;

const NodeIdFieldMessage = UiSchema.TaggedEnum({
	UpdatedDraft: { value: Schema.String },
	BlurredInput: {},
	PressedEnter: {},
});

export const NodeIdFieldEvents = UiSchema.TaggedEnum({
	RequestedPromptChange: PromptChangeFields,
});

const NodeIdFieldDef = Html.component({
	name: "NodeIdField",
	props: NodeIdFieldProps,
	model: NodeIdFieldModel,
	message: NodeIdFieldMessage,
	events: NodeIdFieldEvents,
});

const sourceOf = (entry: PromptEditorTreeEntry) => `${entry.id}\u0000${entry.node.id ?? ""}`;

/** The draft against the current entry: a new entry or node id resets it to that id. */
const draftOf = (model: NodeIdFieldModel, entry: PromptEditorTreeEntry) =>
	model.source === sourceOf(entry) ? model.draft : (entry.node.id ?? "");

/**
 * Node-id editing commits on blur/Enter as a remove+insert step pair at the
 * same path. An update-step keyed by node id cannot invert an id change (the
 * inverse lookup would miss), while path-addressed remove/insert steps undo
 * and redo cleanly. Empty ids are rejected — editor surfaces require ids.
 */
const commitRename = (model: NodeIdFieldModel, props: NodeIdFieldProps) => {
	const { entry, prompt } = props;
	const nextId = draftOf(model, entry).trim();
	const source = sourceOf(entry);
	if (!nextId || nextId === entry.node.id) {
		return { model: { draft: entry.node.id ?? "", source }, event: undefined };
	}
	const steps: ReadonlyArray<PromptStep> = [
		{ op: "remove", path: entry.path, removed: entry.node },
		{ op: "insert", path: entry.path, node: { ...entry.node, id: nextId } },
	];
	return {
		model: { draft: draftOf(model, entry), source },
		event: NodeIdFieldEvents.RequestedPromptChange({ prompt: applySteps(prompt, steps), selectedNodeId: nextId, steps }),
	};
};

export const NodeIdField = NodeIdFieldDef.make({
	init: ($) => ({ draft: $.props.entry.node.id ?? "", source: sourceOf($.props.entry) }),
	update: {
		UpdatedDraft: ($, { value }) => $.set({ draft: value, source: sourceOf($.props.entry) }),
		BlurredInput: ($) => {
			const next = commitRename($.model, $.props);
			return next.event ? $.set(next.model).emit(next.event) : $.set(next.model);
		},
		PressedEnter: ($) => {
			const next = commitRename($.model, $.props);
			return next.event ? $.set(next.model).emit(next.event) : $.set(next.model);
		},
	},
	view: (h, model) =>
		h.label.class("flex flex-col gap-1.5").children(
			h.span
				.class("text-[length:var(--ds-font-size-micro)] uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-muted-foreground")
				.children("node id"),
			h.input
				.value(draftOf(model, h.props.entry))
				.on("input", ({ value }) => NodeIdFieldMessage.UpdatedDraft({ value }))
				.on("blur", NodeIdFieldMessage.BlurredInput())
				.on("keydown", ({ key }) => (key === "Enter" ? NodeIdFieldMessage.PressedEnter() : undefined), { preventDefault: true })
				.class("h-8 rounded-[var(--ds-radius-base)] border border-border bg-background px-2 text-[length:var(--ds-font-size-ui-xs)] text-foreground outline-none focus:border-status-success")
				.attr("spellcheck", "false"),
		),
});
