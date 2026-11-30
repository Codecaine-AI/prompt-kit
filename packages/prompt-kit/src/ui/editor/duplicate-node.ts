import { assignBlockIds, assignListItemIds } from "../../document/nodes/ids";
import type {
  ListItemNode,
  PromptBlockNode,
  PromptDocument,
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
  visitPrompt(prompt, ({ node }) => {
    if (node.id) used.add(node.id);
  });
  return used;
}
