import { expect, it } from "@effect/vitest"
import { definePrompt, validatePrompt } from "../../src";
import {
  compilePromptEditOps,
  PROMPT_DOCUMENT_ROOT_ID,
} from "../../src/authoring";

it("root insertion preserves the explicit child ID and allocates a distinct section ID", () => {
  const result = compilePromptEditOps(definePrompt({ id: "demo" }), [{
    op: "insert_into",
    parentNodeId: PROMPT_DOCUMENT_ROOT_ID,
    node: {
      type: "section",
      tag: "outer",
      children: [{ type: "section", id: "node-section-1", tag: "inner", children: [] }],
    },
  }]);

  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const section = result.doc.nodes[0];
  expect(typeof section?.id).toBe("string");
  expect(section).toMatchObject({
    type: "section",
    children: [{ type: "section", id: "node-section-1", tag: "inner" }],
  });
  expect(validatePrompt(result.doc).diagnostics).toEqual([]);
});
