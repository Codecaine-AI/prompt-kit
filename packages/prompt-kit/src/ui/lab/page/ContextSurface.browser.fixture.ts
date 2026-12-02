import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { ContextSurface } from "./ContextSurface";

/** Twelve tall sections in a 300px surface, so the outline has something to scroll to; plus one JSON payload. */
export const CONTENT = [
	...Array.from({ length: 12 }, (_, index) => [
		`<section_${index}>`,
		...Array.from({ length: 6 }, (_, line) => `    line ${line} of section ${index}`),
		`</section_${index}>`,
	]).flat(),
	"<evaluation_assignment>",
	JSON.stringify({ brand: "Example Skincare", count: 3, ready: true, requirements: ["Check every page."] }, null, 2),
	"</evaluation_assignment>",
].join("\n");

export default (root: HTMLElement) => {
	const frame = root.ownerDocument.createElement("div");
	frame.style.cssText = "display:flex;flex-direction:column;width:1000px;height:300px";
	root.append(frame);
	Layer.launch(BrowserHost.mount(ContextSurface, { context: { renderedContext: CONTENT } }, frame)).pipe(Effect.runFork);
};
