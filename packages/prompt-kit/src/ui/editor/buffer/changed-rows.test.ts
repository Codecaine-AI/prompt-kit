import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { afterEach, expect, it, vi } from "@effect/vitest";
import { Effect, Fiber, Layer, Schema } from "effect";
import { PromptDocument } from "../../domain/PromptDocument";
import { PromptFlowXml } from "./index";
import { bullets, paragraph, promptOf } from "./testing";

const ROW_PX = 20;
const list = (...texts: ReadonlyArray<string>) => {
	const node = bullets("list", texts);
	return promptOf(node.type === "bulletList" ? { ...node, items: node.items.map((item, at) => ({ ...item, id: texts[at] })) } : node);
};

const Message = UiSchema.TaggedEnum({ Changed: { prompt: PromptDocument }, Undone: {} });
/** A parent that holds the document `first`; its button swaps it for `next`, as an undo does. */
const hostOf = (first: PromptDocument, next: PromptDocument) =>
	Html.component({
		name: "ChangedRowsHost",
		props: Schema.Struct({}),
		model: Schema.Struct({ prompt: PromptDocument }),
		message: Message,
	}).make({
		init: () => ({ prompt: first }),
		update: {
			Changed: ($, { prompt }) => $.evolve({ prompt: promptOf(...prompt.nodes) }),
			Undone: ($) => $.evolve({ prompt: next }),
		},
		view: (h, model) =>
			h.div.children(
				h.button.attr("id", "undo").on("click", Message.Undone()),
				PromptFlowXml(h, {
					props: { prompt: model.prompt },
					onEmit: {
						RequestedPromptChange: ({ prompt }) => Message.Changed({ prompt }),
						RequestedSelectNode: () => undefined,
						ChangedEditTarget: () => undefined,
					},
				}),
			),
	});

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const rowOf = (id: string) => find(`[data-prompt-node-id="${id}"]`)!;
const drawn = () =>
	[...document.querySelectorAll('[data-prompt-row-role="item"], [data-prompt-row-role="content"]')]
		.map((row) => row.getAttribute("data-prompt-node-id"))
		.join(" ");
const until = (ready: () => boolean) => Effect.promise(() => vi.waitFor(() => expect(ready()).toBe(true)));
const settled = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 30)));
const pointer = (target: EventTarget, type: string, clientY: number) =>
	target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: 5, clientY, button: 0, buttons: 1 }));

/** Mounts the surface in the test's DOM, where every row is `ROW_PX` high. */
const mounted = (first: PromptDocument, next: PromptDocument = first) =>
	Effect.gen(function* () {
		const topOf = (element: HTMLElement) => Number(element.closest("[data-row-index]")?.getAttribute("data-row-index") ?? 0) * ROW_PX;
		const proto = HTMLElement.prototype;
		vi.spyOn(proto, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
			return new DOMRect(0, topOf(this), 500, ROW_PX);
		});
		vi.spyOn(proto, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
			return topOf(this);
		});
		vi.spyOn(proto, "offsetHeight", "get").mockReturnValue(ROW_PX);
		const root = document.body.appendChild(document.createElement("div"));
		yield* Effect.acquireRelease(
			Effect.forkChild(Layer.launch(BrowserHost.mount(hostOf(first, next), {}, root))),
			(app) => Fiber.interrupt(app),
		);
		yield* until(() => drawn() !== "");
	});

/** Lifts item c of the list a to e, lets the parent hand over `next`, and releases at the top. */
const dragToTop = (...next: ReadonlyArray<string>) =>
	Effect.gen(function* () {
		yield* mounted(list("a", "b", "c", "d", "e"), list(...next));
		const grip = () => find('[data-prompt-affordance="item-handle"] button');
		pointer(rowOf("c"), "pointerenter", 2.5 * ROW_PX);
		yield* until(() => grip() !== null);
		pointer(grip()!, "pointerdown", 2.5 * ROW_PX);
		yield* until(() => {
			pointer(window, "pointermove", 2);
			return find(".fixed") !== null;
		});
		find("#undo")!.click();
		yield* until(() => drawn() === next.join(" "));
		yield* settled;
		pointer(window, "pointerup", 2);
		yield* settled;
		return drawn();
	});

it.live("a drag moves nothing when an undo changes the rows under it", () =>
	Effect.gen(function* () {
		expect(yield* dragToTop("b", "c", "d", "e")).toBe("b c d e");
	}),
);

it.live("a drag goes on when the parent only rebuilds the same document", () =>
	Effect.gen(function* () {
		expect(yield* dragToTop("a", "b", "c", "d", "e")).toBe("c a b d e");
	}),
);

it.live("a drag selects from the pressed block when the press closes an untouched new paragraph", () =>
	Effect.gen(function* () {
		yield* mounted(promptOf(paragraph("a", "A"), paragraph("b", "B"), paragraph("c", "C")));
		find('button[aria-label="Insert text here"]')!.click();
		yield* until(() => find("textarea") !== null);
		pointer(rowOf("b"), "pointerdown", 4.5 * ROW_PX);
		// The browser takes the focus away right after the press.
		find("textarea")!.dispatchEvent(new FocusEvent("blur"));
		yield* until(() => find("textarea") === null);
		pointer(window, "pointermove", 2);
		yield* until(() => find("[data-prompt-selection-ring]") !== null);
		expect(find("[data-prompt-selection-ring]")!.getAttribute("data-prompt-selection-ring")).toBe("0-2");
	}),
);
