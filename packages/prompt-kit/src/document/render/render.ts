import type { PromptDocument } from "../nodes/types";
import {
  createRenderContext,
  renderNodes,
  type XmlMarkdownRenderOptions,
} from "./render-node";

// TODO(port:S-ALIAS) RenderXmlMarkdownOptions stays a TypeScript type: it uses the imported type XmlMarkdownRenderOptions.
export type RenderXmlMarkdownOptions = XmlMarkdownRenderOptions;

export function renderXmlMarkdown(
  prompt: PromptDocument,
  options: RenderXmlMarkdownOptions = {},
): string {
  const ctx = createRenderContext(options);
  return renderNodes(prompt.nodes, 0, ctx);
}
