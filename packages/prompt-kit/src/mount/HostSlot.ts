/**
 * Host slots: a place in an Effect UI view where a React host puts its own
 * React content, as `revisionsZone` was. The view draws an empty element
 * with the `HostSlot` Mount. The Mount hands the element to the `HostSlots`
 * service while the element lives, and the React wrapper portals the host's
 * content into it. With no React host, `HostSlots.none` drops the element.
 *
 * Wave 5 deletes this module with the mount entry.
 */
import { Component, Mount } from "@effect/ui";
import { Context, Effect, Layer, Schema } from "effect";

export class HostSlots extends Context.Service<
	HostSlots,
	{
		readonly attach: (name: string, element: HTMLElement) => Effect.Effect<void>;
		readonly detach: (name: string, element: HTMLElement) => Effect.Effect<void>;
	}
>()("prompt-kit/HostSlots") {
	/** No host content: an Effect UI host renders its own content in place of a host slot. */
	static readonly none = Layer.succeed(this, { attach: () => Effect.void, detach: () => Effect.void });
}

/** Lends its element to the host's content named `name` for as long as the element lives. */
export const HostSlot = Mount.make("HostSlot", { args: { name: Schema.String } }, (node: HTMLElement, { name }) =>
	Effect.gen(function* () {
		const slots = yield* HostSlots;
		// The Mount's Scope closes when the element goes, and the release hands it back.
		yield* Effect.acquireRelease(slots.attach(name, node), () => slots.detach(name, node));
		return Component.noop;
	}),
);
