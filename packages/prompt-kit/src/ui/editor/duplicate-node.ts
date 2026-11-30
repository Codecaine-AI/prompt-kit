import { assignBlockIds, assignListItemIds } from "../../document/nodes/ids";
import type {
  ListItemNode,
  PromptBlockNode,
  PromptDocument,
  PromptNode,
} from "../../document/nodes/types";
import { visitPrompt } from "../../document/transforms/visit";

export function duplicateBlockNode(
  source: PromptBlockNode,
  prompt: PromptDocument,
): PromptBlockNode {
  return assignBlockIds(source, collectIdsForDuplicate(prompt), "duplicate");
}

export function duplicateListItem(
  source: ListItemNode,
  prompt: PromptDocument,
): ListItemNode {
  return assignListItemIds(source, collectIdsForDuplicate(prompt), "duplicate");
}

function collectIdsForDuplicate(prompt: PromptDocument): Set<string> {
  const used = new Set<string>();
  function reserve(node: PromptNode): void {
    if (node.id) used.add(node.id);
    if ("type" in node && node.type === "variable") {
      for (const part of node.fallback ?? []) {
        if (typeof part !== "string") reserve(part);
      }
    }
  }
  visitPrompt(prompt, ({ node }) => reserve(node));
  return used;
}
