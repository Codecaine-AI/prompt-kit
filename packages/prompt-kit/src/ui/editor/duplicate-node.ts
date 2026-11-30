import { assignBlockIds, assignListItemIds, collectPromptIds } from "../../document/nodes/ids";
import type {
  ListItemNode,
  PromptBlockNode,
  PromptDocument,
} from "../../document/nodes/types";

export function duplicateBlockNode(
  source: PromptBlockNode,
  prompt: PromptDocument,
): PromptBlockNode {
  return assignBlockIds(source, collectPromptIds(prompt), "duplicate");
}

export function duplicateListItem(
  source: ListItemNode,
  prompt: PromptDocument,
): ListItemNode {
  return assignListItemIds(source, collectPromptIds(prompt), "duplicate");
}
