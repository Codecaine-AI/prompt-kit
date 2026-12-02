import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer } from "effect";

import { PromptView } from "./PromptView";

const content = ["<system>", "    intro prose", "", "    <rules>", "        - keep it short", "    </rules>", "</system>"].join("\n");

export default (root: HTMLElement) => {
	Layer.launch(BrowserHost.mount(PromptView, { content, title: "Prompt" }, root)).pipe(Effect.runFork);
};
