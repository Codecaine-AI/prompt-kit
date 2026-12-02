import { expect, it } from "@effect/vitest"
import { definePrompt, validatePrompt } from "../../../src";
import { createPromptEditorModel } from "../../../src/ui/editor/model";

it("opening a valid prompt reserves the ID of a variable in a field value", () => {
  const prompt = definePrompt({
    id: "demo",
    nodes: [
      { type: "field", label: "Topic", value: [{ type: "variable", id: "node-paragraph-1", name: "topic" }] },
      { type: "paragraph", content: ["Write a summary."] },
    ],
  });
  const options = { declaredVariables: ["topic"] };

  expect(validatePrompt(prompt, options).diagnostics).toEqual([]);
  const model = createPromptEditorModel(prompt, options);
  expect(model.prompt.nodes[0]).toMatchObject({
    value: [{ type: "variable", id: "node-paragraph-1", name: "topic" }],
  });
  expect(typeof model.prompt.nodes[1]?.id).toBe("string");
  expect(model.validation.diagnostics).toEqual([]);
});
