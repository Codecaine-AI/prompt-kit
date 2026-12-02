import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import { PromptAnnotationTarget, PromptRangeTarget } from "../../../annotations/schema";
import type { PromptDocument } from "../../../document/nodes/types";
import { buildXmlLineModel } from "../../../document/render/line-model";
import { PromptTargeting } from "./PromptTargeting";
import { appendStampedRows } from "./stamped-rows";

export const harnessPrompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "map-doc",
	nodes: [
		{
			type: "section",
			tag: "context",
			id: "sec-1",
			children: [
				{ type: "paragraph", id: "para-1", content: ["Hello world"] },
				{
					type: "bulletList",
					id: "list-1",
					items: [
						{ type: "listItem", id: "item-1", content: ["First item"] },
						{ type: "listItem", id: "item-2", content: ["Second item"] },
					],
				},
			],
		},
	],
};

export const TargetingHarnessMessage = UiSchema.TaggedEnum({
	PickedNodeTargeting: { nodeId: Schema.String },
	PickedRangeTargeting: { target: PromptRangeTarget },
	RequestedClearPinTargeting: {},
});

/**
 * The lab's part in the browser checks: annotate mode on, a picked node or
 * range becomes the pinned target, RequestedClearPin clears it, and each
 * event is listed in `[data-testid=events]`. The surface is an empty rows
 * holder the fixture fills with stamped rows, plus a composer textarea.
 */
export const TargetingHarness = Html.component({
	name: "TargetingHarness",
	props: Schema.Struct({}),
	model: Schema.Struct({ pinned: Schema.NullOr(PromptAnnotationTarget), events: Schema.Array(Schema.String) }),
	message: TargetingHarnessMessage,
}).make({
	init: () => ({ pinned: null, events: [] }),
	update: {
		PickedNodeTargeting: ($, { nodeId }) =>
			$.evolve({
				pinned: { kind: "prompt-node", docId: harnessPrompt.id, nodeId },
				events: (events) => [...events, `PickedNode:${nodeId}`],
			}),
		PickedRangeTargeting: ($, { target }) =>
			$.evolve({ pinned: target, events: (events) => [...events, `PickedRange:${target.nodeId}`] }),
		RequestedClearPinTargeting: ($) => $.evolve({ pinned: null, events: (events) => [...events, "RequestedClearPin"] }),
	},
	view: (h, model) =>
		h.div.style({ width: "600px", padding: "40px" }).children(
			h.p.attr("data-testid", "events").children(model.events.join(",")),
			PromptTargeting(h, {
				props: { active: true, prompt: harnessPrompt, pinned: model.pinned, className: "relative flex flex-col" },
				onEmit: {
					PickedNode: ({ nodeId }) => TargetingHarnessMessage.PickedNodeTargeting({ nodeId }),
					PickedRange: ({ target }) => TargetingHarnessMessage.PickedRangeTargeting({ target }),
					RequestedClearPin: () => TargetingHarnessMessage.RequestedClearPinTargeting(),
				},
				slots: {
					content: h.div.children(
						h.div.attr("data-testid", "rows"),
						h.textarea.attr("aria-label", "Composer"),
					),
				},
			}),
		),
});

export default (root: HTMLElement) =>
	new Promise<void>((ready) => {
		const doc = root.ownerDocument;
		const sheet = doc.createElement("style");
		sheet.textContent = "[data-prompt-row-text]{display:inline-block;white-space:pre} [data-prompt-row-role]{height:26px;font:15px monospace}";
		doc.head.append(sheet);
		// The first render commits on the host's scheduler: once the holder is
		// there, fill it with the stamped rows.
		const poll = setInterval(() => {
			const holder = root.querySelector<HTMLElement>("[data-testid=rows]");
			if (holder === null) return;
			clearInterval(poll);
			appendStampedRows(holder, buildXmlLineModel(harnessPrompt).lines);
			ready();
		}, 16);
		Layer.launch(BrowserHost.mount(TargetingHarness, {}, root)).pipe(Effect.runFork);
	});
