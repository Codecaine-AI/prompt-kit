import { expect, test } from "bun:test";
import {
  definePrompt,
  ensurePromptNodeIds,
  validatePrompt,
  validatePromptDocumentShape,
} from "../../../src";

test("assigning a paragraph ID reserves the reference ID inside a fallback", () => {
  const prompt = definePrompt({
    id: "demo",
    nodes: [{
      type: "paragraph",
      content: [{
        type: "variable",
        name: "topic",
        fallback: [{ type: "reference", kind: "tool", name: "search", id: "node-paragraph-1" }],
      }],
    }],
  });

  expect(validatePromptDocumentShape(prompt).valid).toBe(true);
  const normalized = ensurePromptNodeIds(prompt);
  expect(normalized.nodes[0]?.id).toEqual(expect.any(String));
  expect(normalized.nodes[0]?.id).not.toBe("node-paragraph-1");
  expect(normalized.nodes[0]).toMatchObject({
    content: [{ fallback: [{ id: "node-paragraph-1", name: "search" }] }],
  });
});

test("validation reports duplicate IDs and undeclared variables inside fallbacks", () => {
  const prompt = definePrompt({
    id: "demo",
    nodes: [{
      type: "paragraph",
      id: "intro",
      content: [{
        type: "variable",
        name: "topic",
        fallback: [{ type: "variable", name: "subject", id: "intro" }],
      }],
    }],
  });

  expect(validatePromptDocumentShape(prompt).valid).toBe(true);
  const result = validatePrompt(prompt, { declaredVariables: ["topic"] });
  expect(result.diagnostics).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: "duplicate_node_id", nodeId: "intro" }),
    expect.objectContaining({
      code: "unknown_variable",
      path: ["nodes", 0, "content", 0, "fallback", 0],
    }),
  ]));
});
