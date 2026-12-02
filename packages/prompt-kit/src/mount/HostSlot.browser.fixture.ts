/**
 * HostSlot in a real page, for its browser check: a harness whose button
 * shows and hides one element that carries the `HostSlot` Mount for the slot
 * "extra". The page's `HostSlots` puts a host paragraph into the element on
 * attach, takes it out on detach, and writes each call to a log outside the
 * mount root.
 */
import { Component, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import { HostSlot, HostSlots } from "./HostSlot";

const HarnessMessage = UiSchema.TaggedEnum({ ClickedToggle: {} });

const HostSlotHarness = Html.component({
	name: "HostSlotHarness",
	props: Schema.Struct({}),
	model: Schema.Struct({ shown: Schema.Boolean }),
	message: HarnessMessage,
}).make({
	init: () => ({ shown: true }),
	update: { ClickedToggle: ($) => $.evolve({ shown: (shown) => !shown }) },
	view: (h, model) =>
		h.div.children(
			h.button.attr("type", "button").attr("data-testid", "toggle").on("click", HarnessMessage.ClickedToggle()).children("toggle"),
			model.shown ? h.div.attr("data-testid", "slot").onMount(HostSlot({ name: "extra" })) : null,
		),
});

export default (root: HTMLElement) => {
	const document = root.ownerDocument;
	const log = document.createElement("p");
	log.setAttribute("data-testid", "log");
	document.body.append(log);
	const write = (entry: string) => {
		log.textContent = log.textContent === "" ? entry : `${log.textContent},${entry}`;
	};
	const slots = Layer.succeed(HostSlots, {
		attach: (name, element) =>
			Effect.sync(() => {
				const content = document.createElement("p");
				content.setAttribute("data-testid", "host-content");
				content.textContent = `host content for ${name}`;
				element.append(content);
				write(`attach:${name}`);
			}),
		detach: (name, element) =>
			Effect.sync(() => {
				element.querySelector('[data-testid="host-content"]')?.remove();
				write(`detach:${name}`);
			}),
	});
	Layer.launch(BrowserHost.mount(HostSlotHarness.pipe(Component.provide(slots)), {}, root)).pipe(Effect.runFork);
};
