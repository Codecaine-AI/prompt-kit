import { BrowserHost } from "@effect/ui/html";
import { Effect } from "effect";
import { InlineComposer } from "./InlineComposer";

/** The composer editing an existing note, with each filed note written to the body's dataset. */
export default (root: HTMLElement) => {
	const doc = root.ownerDocument;
	const outside = doc.createElement("button");
	outside.textContent = "Outside";
	doc.body.prepend(outside);
	outside.focus();
	Effect.runFork(
		Effect.scoped(
			Effect.gen(function* () {
				yield* BrowserHost.mountEffect(InlineComposer, { initialValue: "Old note" }, root, {
					onEmit: (event) => {
						doc.body.dataset["filed"] = event._tag === "RequestedFile" ? `${event.disposition}:${event.body}` : event._tag;
					},
				});
				yield* Effect.never;
			}),
		),
	);
};
