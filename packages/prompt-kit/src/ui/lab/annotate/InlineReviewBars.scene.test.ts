import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { InlineThreadBar, InlineThreadBarEvents, ProposalActionBar } from "./InlineReviewBars";

const BarMessage = UiSchema.TaggedEnum({ ClickedAccept: {}, ClickedReject: {} });
const BarEvents = UiSchema.TaggedEnum({ Accepted: {}, Rejected: {} });

/** A stand-in parent for the stateless bar: it reports which button it heard. */
const BarHost = Html.component({
	name: "BarHost",
	props: Schema.Struct({ accept: Schema.NullOr(Schema.String), reject: Schema.NullOr(Schema.String) }),
	model: Schema.Null,
	message: BarMessage,
	events: BarEvents,
}).make({
	init: () => null,
	update: {
		ClickedAccept: ($) => $.emit(BarEvents.Accepted()),
		ClickedReject: ($) => $.emit(BarEvents.Rejected()),
	},
	view: (h) =>
		ProposalActionBar(h, {
			alias: "A2",
			author: "agent",
			summary: "Tighten the intro",
			acceptDisabledReason: h.props.accept,
			rejectDisabledReason: h.props.reject,
			onAccept: BarMessage.ClickedAccept(),
			onReject: BarMessage.ClickedReject(),
		}),
});

describe("ProposalActionBar", () => {
	it.effect("shows the alias and summary, and reports Accept and Reject", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(BarHost, { accept: null, reject: null });
			s.expect(Locator.attr("data-prompt-alias", "A2")).toHaveText("A2")
				.expect(Locator.text("Tighten the intro")).toExist()
				.expect(HtmlLocator.role("button", { name: "Accept A2" })).toHaveAttribute("title", "Accept A2")
				.click(HtmlLocator.role("button", { name: "Accept A2" }))
				.emitted(BarEvents.Accepted())
				.click(HtmlLocator.role("button", { name: "Reject A2" }))
				.emitted(BarEvents.Rejected());
		}));

	it.effect("a disabled reason disables the button and becomes its tooltip", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(BarHost, { accept: "Accept A1 first", reject: null });
			s.expect(HtmlLocator.role("button", { name: "Accept A2" })).toBeDisabled()
				.expect(HtmlLocator.role("button", { name: "Accept A2" })).toHaveAttribute("title", "Accept A1 first")
				.expect(HtmlLocator.role("button", { name: "Reject A2" })).toBeDisabled(false);
		}));
});

describe("InlineThreadBar", () => {
	const input = HtmlLocator.role("textbox", { name: "Reply to R3" });

	it.effect("Enter sends the trimmed reply and clears the input", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(InlineThreadBar, { alias: "R3", message: "Which tone?" });
			s.expect(Locator.text("Which tone?")).toExist()
				.expect(input).toHaveAttribute("placeholder", "Reply to R3…")
				.type(input, " Warmer ")
				.keydown(input, "Enter")
				.expectDefaultPrevented()
				.emitted(InlineThreadBarEvents.RequestedReply({ body: "Warmer" }))
				.expect(input).toHaveValue("");
		}));

	it.effect("the Reply button sends too, and an empty reply sends nothing", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(InlineThreadBar, { alias: "R3", author: "agent", message: "Which tone?" });
			const send = HtmlLocator.role("button", { name: "Send reply to R3" });
			s.click(send).type(input, "Cooler").click(send).emitted(InlineThreadBarEvents.RequestedReply({ body: "Cooler" }));
			const chip = s.get(Locator.attr("data-prompt-alias", "R3"));
			assert.include(chip.attrs?.["style"] ?? "", "--prompt-editor-thread-accent");
		}));
});
