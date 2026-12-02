import { Data, Effect } from "effect";
import type { PromptDocument } from "../nodes/types";
import {
  createRenderContext,
  renderNodes,
  type XmlMarkdownRenderOptions,
} from "./render-node";

// TODO(port:S-ALIAS) RenderXmlMarkdownOptions stays a TypeScript type: it uses the imported type XmlMarkdownRenderOptions.
export type RenderXmlMarkdownOptions = XmlMarkdownRenderOptions;

/** With `missingVariable: "error"`, a variable had no value and no fallback. */
export class MissingPromptVariable extends Data.TaggedError("MissingPromptVariable")<{
  readonly name: string;
  readonly message: string;
}> {}

/** Renders the prompt, and fails with MissingPromptVariable in "error" mode when a variable has no value. */
export function renderXmlMarkdownEffect(
  prompt: PromptDocument,
  options: RenderXmlMarkdownOptions = {},
): Effect.Effect<string, MissingPromptVariable> {
  return Effect.suspend(() => {
    const ctx = createRenderContext(options);
    const rendered = renderNodes(prompt.nodes, 0, ctx);
    return ctx.missing === undefined
      ? Effect.succeed(rendered)
      : Effect.fail(new MissingPromptVariable({ name: ctx.missing, message: `Missing prompt variable: ${ctx.missing}` }));
  });
}

/** The synchronous facade: it throws MissingPromptVariable where renderXmlMarkdownEffect fails. */
export function renderXmlMarkdown(
  prompt: PromptDocument,
  options: RenderXmlMarkdownOptions = {},
): string {
  return Effect.runSync(renderXmlMarkdownEffect(prompt, options));
}
