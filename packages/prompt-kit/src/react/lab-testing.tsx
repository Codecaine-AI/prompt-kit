/**
 * Helpers for the React tests of `PromptInlineLab` (happy-dom). The wrapper
 * mounts the Effect UI lab with the browser host, whose fibers run in browser
 * tasks: every step that makes the lab work is followed by `settle()`.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";

/** Lets the lab's fibers, its renders and React's portals finish. */
export const settle = async (turns = 4): Promise<void> => {
	for (let turn = 0; turn < turns; turn += 1) {
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
	}
};

/** Renders `element` and waits for the lab to mount. `rerender` waits too. */
export const renderLab = async (element: ReactElement) => {
	const result = render(element);
	await settle();
	return {
		...result,
		rerender: async (next: ReactElement) => {
			result.rerender(next);
			await settle();
		},
	};
};

/** Clicks an element and waits for the lab. */
export const click = async (element: Element): Promise<void> => {
	fireEvent.click(element);
	await settle();
};

/** Clicks the button with this accessible name. */
export const clickButton = async (name: string | RegExp): Promise<void> => click(screen.getByRole("button", { name }));

/** Sends a keydown and waits for the lab. */
export const keyDown = async (element: Element | Document, init: KeyboardEventInit): Promise<void> => {
	fireEvent.keyDown(element, init);
	await settle();
};

/** Types into an input or textarea as a user does: the value, then the `input` event. */
export const typeInto = async (element: Element, value: string): Promise<void> => {
	fireEvent.input(element, { target: { value } });
	await settle();
};

/** Runs one synchronous DOM step (a `fireEvent`, a store call) and waits for the lab. */
export const step = async (run: () => void): Promise<void> => {
	run();
	await settle();
};

/**
 * Moves the pointer onto an element. `pointerenter` does not bubble, and the
 * browser host hears it on the element itself, so the event is dispatched
 * natively (testing-library's `pointerEnter` sends `pointerover` for React).
 */
export const pointerEnter = async (element: Element): Promise<void> => {
	fireEvent(element, new Event("pointerenter", { bubbles: false }));
	await settle();
};

/** Moves the pointer off an element. */
export const pointerLeave = async (element: Element): Promise<void> => {
	fireEvent(element, new Event("pointerleave", { bubbles: false }));
	await settle();
};
