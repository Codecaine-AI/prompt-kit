import { Data, Effect, Schema } from "effect";
import type { PromptDocument } from "../nodes/types";
import {
  createRenderContext,
  renderNodes,
  XmlMarkdownRenderOptions,
} from "./render-node";

/**
 * The options of the synchronous renderXmlMarkdown. It cannot fail, so it has
 * no "error" mode for missing variables: renderXmlMarkdownEffect has that one.
 */
export const RenderXmlMarkdownOptions = Schema.Struct({
  ...XmlMarkdownRenderOptions.fields,
  missingVariable: Schema.mutableKey(Schema.optional(Schema.Literals(["placeholder", "empty"]))),
});
export type RenderXmlMarkdownOptions = typeof RenderXmlMarkdownOptions.Type;

/** With `missingVariable: "error"`, a variable had no value and no fallback. */
export class MissingPromptVariable extends Data.TaggedError("MissingPromptVariable")<{
  readonly name: string;
  readonly message: string;
}> {}

/** Renders the prompt, and fails with MissingPromptVariable in "error" mode when a variable has no value. */
export function renderXmlMarkdownEffect(
  prompt: PromptDocument,
  options: XmlMarkdownRenderOptions = {},
): Effect.Effect<string, MissingPromptVariable> {
  return Effect.suspend(() => {
    const ctx = createRenderContext(options);
    const rendered = renderNodes(prompt.nodes, 0, ctx);
    return ctx.missing === undefined
      ? Effect.succeed(rendered)
      : Effect.fail(new MissingPromptVariable({ name: ctx.missing, message: `Missing prompt variable: ${ctx.missing}` }));
  });
}

/** Renders the prompt. A missing variable renders as its `{{name}}` placeholder, or as nothing in "empty" mode. */
export function renderXmlMarkdown(
  prompt: PromptDocument,
  options: RenderXmlMarkdownOptions = {},
): string {
  return renderNodes(prompt.nodes, 0, createRenderContext(options));
}
