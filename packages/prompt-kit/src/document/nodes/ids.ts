import { visitBlockNode, visitPrompt } from "../transforms/visit";
import type {
  ListItemNode,
  PromptBlockNode,
  PromptInline,
  PromptDocument,
  PromptNode,
} from "./types";

/**
 * Ensures every block node (and list item) in the document carries a stable
 * id. Runs before canonical serialization so revisions can be diffed at the
 * block level, and before editor sessions so tree entries are addressable.
 */
export function ensurePromptNodeIds(prompt: PromptDocument): PromptDocument {
  const used = collectPromptIds(prompt);
  const nodes = prompt.nodes.map((node) => assignBlockIds(node, used));
  return { ...prompt, nodes };
}

export function collectPromptIds(prompt: PromptDocument): Set<string> {
  const ids = new Set<string>([prompt.id]);
  visitPrompt(prompt, ({ node }) => {
    if (node.id) ids.add(node.id);
  }, { includeFallbacks: true });
  return ids;
}

// Port note (S-ALIAS): IdAssignment stays a TypeScript type: an in-process mode type of the id assigner, not data that crosses a boundary, so no Schema decodes it.
type IdAssignment = "preserve" | "duplicate" | { inlineCollisions: ReadonlySet<string> };

export function assignBlockIds(
  node: PromptBlockNode,
  used: Set<string>,
  mode: IdAssignment = "preserve",
): PromptBlockNode {
  const id = (mode === "duplicate" ? undefined : node.id) ?? nextPromptNodeId(node.type, used);
  used.add(id);
  const assignChild = (child: PromptBlockNode) => assignBlockIds(child, used, mode);

  switch (node.type) {
    case "section":
      return {
        ...node,
        id,
        children: node.children.map(assignChild),
      };
    case "bulletList":
    case "orderedList":
      return {
        ...node,
        id,
        items: node.items.map((item) => assignListItemIds(item, used, mode)),
      };
    case "field":
      return {
        ...node,
        id,
        children: node.children?.map(assignChild),
        value: assignInlineIds(node.value, used, mode),
      };
    case "example":
      return {
        ...node,
        id,
        children: node.children.map(assignChild),
      };
    case "contextUsage":
      return {
        ...node,
        id,
        instructions: node.instructions.map(assignChild),
      };
    case "paragraph":
      return {
        ...node,
        id,
        content: assignInlineIds(node.content, used, mode),
      };
    case "codeBlock":
    case "raw":
      return { ...node, id };
  }
  // Unknown node types pass through unchanged so downstream consumers
  // (canonicalization, validation) can report them by name.
  return { ...(node as PromptBlockNode), id };
}

export function assignListItemIds(
  node: ListItemNode,
  used: Set<string>,
  mode: IdAssignment = "preserve",
): ListItemNode {
  const id = (mode === "duplicate" ? undefined : node.id) ?? nextPromptNodeId("listItem", used);
  used.add(id);
  return {
    ...node,
    id,
    children: node.children?.map((child) => assignBlockIds(child, used, mode)),
    content: assignInlineIds(node.content, used, mode),
  };
}

function assignInlineIds(
  content: PromptInline[],
  used: Set<string>,
  mode: IdAssignment,
): PromptInline[] {
  if (mode === "preserve") return content;
  return content.map((part) => {
    if (typeof part === "string") return part;
    let copy = part;
    if (part.id !== undefined && (mode === "duplicate" || mode.inlineCollisions.has(part.id))) {
      const id = nextPromptNodeId(part.type, used);
      used.add(id);
      copy = { ...part, id };
    }
    if (copy.type === "variable" && copy.fallback) {
      return { ...copy, fallback: assignInlineIds(copy.fallback, used, mode) };
    }
    return copy;
  });
}

export function nextPromptNodeId(type: string, used: Set<string>): string {
  const prefix = `node-${type.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)}`;
  let index = 1;
  let id = `${prefix}-${index}`;
  while (used.has(id)) {
    index += 1;
    id = `${prefix}-${index}`;
  }
  return id;
}

export function prepareBlockForInsert(
  node: PromptBlockNode,
  prompt: PromptDocument,
): PromptBlockNode {
  const occupied = collectPromptIds(prompt);
  const used = new Set(occupied);
  const nodeIds = collectBlockIds(node);
  const prepared =
    nodeIds.length > 0 && nodeIds.every((id) => !used.has(id))
      ? node
      : stripBlockIds(node);

  // Reserve all retained IDs before assigning replacements.
  const inlineCollisions = new Set<string>();
  visitBlockNode(prepared, ({ node }) => {
    if (node.id) used.add(node.id);
    visitInsertInline(node, (id) => {
      used.add(id);
      if (occupied.has(id)) inlineCollisions.add(id);
    });
  });
  return assignBlockIds(prepared, used, inlineCollisions.size ? { inlineCollisions } : "preserve");
}

function visitInsertInline(node: PromptNode, visitId: (id: string) => void): void {
  if (!("type" in node) || (node.type !== "reference" && node.type !== "variable")) return;
  if (node.id) visitId(node.id);
  if (node.type === "variable") {
    for (const part of node.fallback ?? []) {
      if (typeof part !== "string") visitInsertInline(part, visitId);
    }
  }
}

export function collectBlockIds(node: PromptBlockNode): string[] {
  const ids: string[] = [];
  visitBlockNode(node, ({ node }) => {
    if (
      node.id &&
      "type" in node &&
      node.type !== "variable" &&
      node.type !== "reference"
    ) {
      ids.push(node.id);
    }
  });
  return ids;
}

export function stripBlockIds(node: PromptBlockNode): PromptBlockNode {
  switch (node.type) {
    case "section":
      return {
        ...node,
        id: undefined,
        children: node.children.map(stripBlockIds),
      };
    case "bulletList":
    case "orderedList":
      return {
        ...node,
        id: undefined,
        items: node.items.map(stripListItemIds),
      };
    case "field":
      return {
        ...node,
        id: undefined,
        children: node.children?.map(stripBlockIds),
      };
    case "example":
      return {
        ...node,
        id: undefined,
        children: node.children.map(stripBlockIds),
      };
    case "contextUsage":
      return {
        ...node,
        id: undefined,
        instructions: node.instructions.map(stripBlockIds),
      };
    case "paragraph":
    case "codeBlock":
    case "raw":
      return { ...node, id: undefined };
  }
}

export function stripListItemIds(node: ListItemNode): ListItemNode {
  return {
    ...node,
    id: undefined,
    children: node.children?.map(stripBlockIds),
  };
}
