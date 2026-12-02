import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { FocusAtEnd, InlineComposer, InlineComposerEvents } from "./InlineComposer";

const textbox = HtmlLocator.role("textbox");
const queue = HtmlLocator.role("button", { name: "Queue" });
const cancel = HtmlLocator.role("button", { name: "Cancel" });

describe("InlineComposer", () => {
	it.effect("Enter files the trimmed note as a batch request on a node target", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(InlineComposer, {});
			s.expectMount(FocusAtEnd())
				.expect(textbox).toHaveAttribute("placeholder", "What should change here?")
				.expect(queue).toHaveAttribute("data-annotation-composer-action", "batch")
				.type(textbox, "  Tighten this.  ")
				.keydown(textbox, "Enter", { shift: true })
				.expectDefaultPrevented()
				.emitted(InlineComposerEvents.RequestedFile({ body: "Tighten this.", disposition: "batch" }));
		}));

	it.effect("a document target files a global note from the ↑ button", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(InlineComposer, { documentTarget: true });
			s.expectMount(FocusAtEnd())
				.expect(textbox).toHaveAttribute("placeholder", "Note about the whole document")
				.type(textbox, "Shorter overall")
				.click(queue)
				.emitted(InlineComposerEvents.RequestedFile({ body: "Shorter overall", disposition: "global" }));
		}));

	it.effect("an empty note files nothing, and Enter still never inserts a newline", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(InlineComposer, {});
			s.expectMount(FocusAtEnd()).type(textbox, "   ").keydown(textbox, "Enter").expectDefaultPrevented().click(queue);
		}));

	it.effect("opens prefilled when editing, and × cancels", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(InlineComposer, { initialValue: "Old note" });
			s.expectMount(FocusAtEnd())
				.expect(textbox).toHaveValue("Old note")
				.click(cancel)
				.emitted(InlineComposerEvents.RequestedCancel());
		}));

	it.effect("hovering a control shows its tooltip with the key", () =>
		Effect.gen(function* () {
			const tip = Locator.attr("data-lab-composer-tip");
			const s = yield* HtmlScene.make(InlineComposer, { documentTarget: true });
			s.expectMount(FocusAtEnd())
				.expect(tip).toBeAbsent()
				.fire(queue, "pointerenter", {});
			s.expect(tip).toHaveText("Queue · document⏎");
		}));
});
