import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer } from "effect";

import { PROMPT_STYLE_DEFAULTS } from "./prompt-style-settings";
import { PromptStyleRail } from "./PromptStyleRail";

export default (root: HTMLElement) => {
	root.style.height = "600px";
	Layer.launch(BrowserHost.mount(PromptStyleRail, { settings: { ...PROMPT_STYLE_DEFAULTS } }, root)).pipe(Effect.runFork);
};
