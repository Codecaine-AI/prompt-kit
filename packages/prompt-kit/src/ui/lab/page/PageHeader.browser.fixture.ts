import { BrowserHost } from "@effect/ui/html";
import { Effect } from "effect";
import { PromptPageHeader, type PromptPageHeaderEvents, type PromptPageHeaderProps } from "./PageHeader";

/** The page header, saved as the lab saves it: a request becomes the next description. */
export default (root: HTMLElement) => {
	let props: PromptPageHeaderProps = { name: "Planner", description: "Plans the week.", editable: true };
	Effect.runFork(
		Effect.scoped(
			Effect.gen(function* () {
				const header = yield* BrowserHost.mountEffect(PromptPageHeader, props, root, {
					onEmit: (event: PromptPageHeaderEvents) => {
						root.ownerDocument.body.dataset["saved"] = event.description;
						props = { ...props, description: event.description };
						header.setProps(props);
					},
				});
				yield* Effect.never;
			}),
		),
	);
};
