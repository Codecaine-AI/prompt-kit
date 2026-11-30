import {
  validatePrompt,
  visitPrompt,
  type PromptDocument,
  type PromptNode,
  type PromptValidationResult,
  type PromptInline,
  type VariableReferenceNode,
} from "@codecaine-ai/prompt-kit";

type OccurrenceCounts = Map<string, number>;
type OwnerKeys = WeakMap<PromptNode, number>;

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

  const owners = matchOwners(stored, document);
  const candidate = collectOccurrences(document, owners);
  const previous = document === stored ? candidate : collectOccurrences(stored, owners);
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

function collectOccurrences(document: PromptDocument, owners: OwnerKeys) {
  const ids = new Map<string, IdOccurrences>();
  const variables: OccurrenceCounts = new Map();
  const variablePaths = new Map<string, string>();

  visitPrompt(document, ({ node, parent, path }) => {
    const variable = isVariable(node);
    const reference = "type" in node && node.type === "reference";
    const address = variable || reference
      ? [parent && (owners.get(parent) ?? blockKey(parent)), node.type, node.id, node.name]
      : blockKey(node);
    const inFallback = path.includes("fallback");
    const key = JSON.stringify(inFallback ? [parent && owners.get(parent), node] : address);

    if (inFallback && variable) {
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

function isVariable(node: PromptInline | PromptNode): node is VariableReferenceNode {
  return typeof node !== "string" && "type" in node && node.type === "variable";
}

function blockKey(node: PromptNode): string {
  return JSON.stringify(["type" in node ? node.type : "prompt", node.id]);
}

function rootOwners(document: PromptDocument): Map<string, VariableReferenceNode[]> {
  const byBlock = new Map<string, VariableReferenceNode[]>();
  visitPrompt(document, ({ node, parent }) => {
    if (!isVariable(node) || !parent) return;
    const key = blockKey(parent);
    const owners = byBlock.get(key) ?? [];
    owners.push(node);
    byBlock.set(key, owners);
  });
  return byBlock;
}

function matchOwners(before: PromptDocument, after: PromptDocument): OwnerKeys {
  const owners: OwnerKeys = new WeakMap();
  let nextKey = 0;
  const previous = rootOwners(before);
  const current = before === after ? previous : rootOwners(after);
  for (const key of new Set([...previous.keys(), ...current.keys()])) {
    match(previous.get(key) ?? [], current.get(key) ?? []);
  }
  return owners;

  function match(left: VariableReferenceNode[], right: VariableReferenceNode[]): void {
    const identity = (node: VariableReferenceNode) => JSON.stringify([node.id, node.name]);
    const previous = groupOwners(left, identity);
    const current = groupOwners(right, identity);
    for (const key of new Set([...previous.keys(), ...current.keys()])) {
      const oldGroup = previous.get(key) ?? [];
      const newGroup = current.get(key) ?? [];
      // Metadata and literal text can identify reordered siblings. Equal-sized
      // groups also permit text edits in place. Insertion alone confers no match.
      matchAnchored(oldGroup, newGroup, (node) => node.metadata && JSON.stringify(node.metadata));
      matchAnchored(oldGroup, newGroup, (node) => {
        const text = node.fallback?.filter((part) => typeof part === "string");
        return text?.length ? JSON.stringify(text) : undefined;
      });
      const unmatchedOld = oldGroup.filter((node) => !owners.has(node));
      const unmatchedNew = newGroup.filter((node) => !owners.has(node));
      if (oldGroup.length === newGroup.length && unmatchedOld.length === unmatchedNew.length) {
        unmatchedOld.forEach((node, index) => pair(node, unmatchedNew[index]));
      } else {
        unmatchedOld.forEach((node) => pair(node, undefined));
        unmatchedNew.forEach((node) => pair(undefined, node));
      }
    }
  }

  function matchAnchored(
    left: VariableReferenceNode[],
    right: VariableReferenceNode[],
    anchor: (node: VariableReferenceNode) => string | undefined,
  ): void {
    const previous = groupOwners(left.filter((node) => !owners.has(node)), anchor);
    const current = groupOwners(right.filter((node) => !owners.has(node)), anchor);
    for (const [key, oldGroup] of previous) {
      const newGroup = current.get(key);
      if (key !== undefined && oldGroup.length === 1 && newGroup?.length === 1) {
        pair(oldGroup[0], newGroup[0]);
      }
    }
  }

  function pair(left?: VariableReferenceNode, right?: VariableReferenceNode): void {
    const key = ++nextKey;
    if (left) owners.set(left, key);
    if (right) owners.set(right, key);
    match(left?.fallback?.filter(isVariable) ?? [], right?.fallback?.filter(isVariable) ?? []);
  }
}

function groupOwners<Key>(
  nodes: VariableReferenceNode[],
  keyOf: (node: VariableReferenceNode) => Key,
): Map<Key, VariableReferenceNode[]> {
  const groups = new Map<Key, VariableReferenceNode[]>();
  for (const node of nodes) {
    const key = keyOf(node);
    const group = groups.get(key);
    if (group) group.push(node);
    else groups.set(key, [node]);
  }
  return groups;
}

function increment(counts: OccurrenceCounts, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
