import {
  validatePrompt,
  visitPrompt,
  type PromptDocument,
  type PromptNode,
  type PromptValidationResult,
} from "@codecaine-ai/prompt-kit";

type OccurrenceCounts = Map<string, number>;
type InlineOwner = readonly (string | undefined)[];

interface IdOccurrences {
  visible: number;
  locations: OccurrenceCounts;
}

/**
 * Older stores validated IDs and declarations outside inline fallbacks. Accept
 * those old occurrences from disk, or carry them forward from a known revision.
 * The prompt and its canonical bytes are never changed by this check.
 */
export function validateStoredFallbacks(
  document: PromptDocument,
  declaredVariables: string[] | undefined,
  stored: PromptDocument,
): PromptValidationResult {
  const validation = validatePrompt(document, { declaredVariables });
  if (validation.ok) return validation;

  const candidate = collectOccurrences(document);
  const previous = document === stored ? candidate : collectOccurrences(stored);
  const diagnostics = validation.diagnostics.filter((diagnostic) => {
    if (diagnostic.code === "duplicate_node_id" && diagnostic.nodeId) {
      const current = candidate.ids.get(diagnostic.nodeId);
      const before = previous.ids.get(diagnostic.nodeId);
      return !current || current.visible > 1 || !before ||
        ![...current.locations].every(([key, count]) => count <= (before.locations.get(key) ?? 0));
    }
    if (diagnostic.code === "unknown_variable" && diagnostic.path) {
      const key = candidate.variablePaths.get(JSON.stringify(diagnostic.path));
      return key === undefined ||
        (candidate.variables.get(key) ?? 0) > (previous.variables.get(key) ?? 0);
    }
    return true;
  });
  return { ok: diagnostics.every(({ severity }) => severity !== "error"), diagnostics };
}

function collectOccurrences(document: PromptDocument) {
  const owners = new WeakMap<PromptNode, InlineOwner>();
  const ids = new Map<string, IdOccurrences>();
  const variables: OccurrenceCounts = new Map();
  const variablePaths = new Map<string, string>();

  visitPrompt(document, ({ node, parent, path }) => {
    const type = "type" in node ? node.type : "prompt";
    const inline = "type" in node && (node.type === "variable" || node.type === "reference");
    const owner = inline && parent ? owners.get(parent) : undefined;
    // A block ID and its inline ancestors identify the context independently
    // of edits to surrounding text or the block's position in the document.
    const address = inline ? [...(owner ?? []), type, node.id, node.name] : [type, node.id];
    owners.set(node, address);
    const inFallback = path.includes("fallback");
    const key = JSON.stringify(inFallback ? [owner, node] : address);

    if (inFallback && type === "variable") {
      variablePaths.set(JSON.stringify(path), key);
      increment(variables, key);
    }
    if (node.id) {
      let group = ids.get(node.id);
      if (!group) {
        group = { visible: 0, locations: new Map() };
        ids.set(node.id, group);
      }
      if (!inFallback) group.visible += 1;
      increment(group.locations, key);
    }
  }, { includeFallbacks: true });

  return { ids, variables, variablePaths };
}

function increment(counts: OccurrenceCounts, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
