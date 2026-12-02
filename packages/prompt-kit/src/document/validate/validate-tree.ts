import {
  PROMPT_KIT_SCHEMA_VERSION,
  type PromptDocument,
  type PromptNode,
} from "../nodes/types";
import { isXmlName } from "../render/escaping";
import { visitPrompt } from "../transforms/visit";
import type { PromptDiagnostic, PromptValidationResult } from "./diagnostics";

// Port note (S-STRUCT): ValidatePromptOptions stays a TypeScript type: an in-process function options type (it takes any Iterable), not data that crosses a boundary, so no Schema decodes it.
export interface ValidatePromptOptions {
  declaredVariables?: Iterable<string> | undefined;
}

export function validatePrompt(
  prompt: PromptDocument,
  options: ValidatePromptOptions = {},
): PromptValidationResult {
  const diagnostics: PromptDiagnostic[] = [];
  const ids = new Map<string, { firstPath: Array<string | number>; count: number }>();
  const declaredVariables = options.declaredVariables
    ? new Set(options.declaredVariables)
    : undefined;

  if (prompt.schemaVersion !== PROMPT_KIT_SCHEMA_VERSION) {
    diagnostics.push({
      severity: "error",
      code: "unknown_schema_version",
      message: `Unsupported prompt schema version: ${prompt.schemaVersion}`,
      path: ["schemaVersion"],
    });
  }

  if (prompt.id.trim().length === 0) {
    diagnostics.push({
      severity: "error",
      code: "missing_prompt_id",
      message: "Prompt id must be non-empty.",
      path: ["id"],
    });
  }

  visitPrompt(prompt, (entry) => {
    const { node, path } = entry;
    if ("id" in node && node.id) {
      const seen = ids.get(node.id);
      if (seen) {
        seen.count += 1;
      } else {
        ids.set(node.id, { firstPath: path, count: 1 });
      }
    }
    validateNode(node, path, diagnostics, declaredVariables);
  }, { includeFallbacks: true });

  for (const [id, { firstPath, count }] of ids) {
    if (count > 1) {
      diagnostics.push({
        severity: "error",
        code: "duplicate_node_id",
        message: `Duplicate prompt node id: ${id}`,
        path: firstPath,
        nodeId: id,
      });
    }
  }

  return {
    ok: diagnostics.every((diagnostic) => diagnostic.severity !== "error"),
    diagnostics,
  };
}

function validateNode(
  node: PromptNode,
  path: Array<string | number>,
  diagnostics: PromptDiagnostic[],
  declaredVariables: Set<string> | undefined,
): void {
  if ("type" in node && node.type === "section" && !isXmlName(node.tag)) {
    diagnostics.push({
      severity: "error",
      code: "invalid_section_tag",
      message: `Section tag is not a valid XML name: ${node.tag}`,
      path: [...path, "tag"],
      nodeId: node.id,
    });
  }

  if ("type" in node && node.type === "contextUsage" && node.contextId.length === 0) {
    diagnostics.push({
      severity: "error",
      code: "missing_context_id",
      message: "Context usage nodes must name a context id.",
      path: [...path, "contextId"],
      nodeId: node.id,
    });
  }

  if (
    "type" in node &&
    node.type === "variable" &&
    declaredVariables &&
    !declaredVariables.has(node.name)
  ) {
    diagnostics.push({
      severity: "error",
      code: "unknown_variable",
      message: `Prompt references undeclared variable: ${node.name}`,
      path,
      nodeId: node.id,
    });
  }
}
