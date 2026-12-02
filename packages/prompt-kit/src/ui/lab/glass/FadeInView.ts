/**
 * Fades each selected view into place without remounting its editor or forms:
 * put `FadeInView({ view })` on the element that holds the view, and each new
 * `view` value plays a 240ms fade and rise on it. The first value does not
 * animate, and nothing animates under prefers-reduced-motion.
 */
import { Component, Mount } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";

const FRAMES: Array<Keyframe> = [
	{ opacity: 0, transform: "translateY(6px)" },
	{ opacity: 1, transform: "translateY(0)" },
];
const TIMING: KeyframeAnimationOptions = { duration: 240, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" };

export const FadeInView = Mount.make(
	"FadeInView",
	{ args: { view: Schema.String } },
	(node: HTMLElement, first, changes) =>
		Effect.suspend(() => {
			let previous = first.view;
			let running: Animation | undefined;
			const reducedMotion = () =>
				node.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
			return Stream.runForEach(changes, ({ view }) =>
				Effect.sync(() => {
					if (view === previous) return;
					previous = view;
					running?.cancel();
					running = undefined;
					if (typeof node.animate !== "function" || reducedMotion()) return;
					running = node.animate(FRAMES, TIMING);
				}),
			).pipe(
				Effect.ensuring(Effect.sync(() => running?.cancel())),
				Effect.as(Component.noop),
			);
		}),
);
