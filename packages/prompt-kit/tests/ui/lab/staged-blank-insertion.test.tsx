import { afterEach, expect, it } from "@effect/vitest"
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { PromptDocument } from "../../../src/index";
import { buildXmlLineModel } from "../../../src/document/render/line-model";
import { PromptInlineLab, type PromptEditSession } from "../../../src/ui/lab";

afterEach(cleanup);

const prompt: PromptDocument = {
  kind: "prompt",
  schemaVersion: "prompt-kit/v1",
  id: "waiting-thread",
  nodes: [
    { type: "paragraph", id: "first", content: ["First text"] },
    { type: "paragraph", id: "second", content: ["Second text"] },
  ],
};
const before = buildXmlLineModel(prompt).rendered;
const proposal: PromptEditSession["proposals"][number] = {
  requestAlias: "R1",
  transactionId: "txn-1",
  summary: "Change first paragraph",
  changedIds: ["first"],
  renderedBefore: before,
  renderedAfter: before.replace("First text", "Revised first text"),
  steps: [],
};

it.each([true, false])("can type at the start beside a blank first paragraph, staged %s", (staged) => {
  const blank: PromptDocument = {
    ...prompt,
    nodes: [{ type: "paragraph", id: "first", content: [""] }, { type: "paragraph", id: "second", content: ["Second text"] }],
  };
  const blankBefore = buildXmlLineModel(blank).rendered;
  const view = render(<PromptInlineLab prompt={blank} declaredVariables="unknown"
    promptEditSession={{ requests: [], proposals: staged ? [{
      ...proposal,
      renderedBefore: blankBefore,
      renderedAfter: buildXmlLineModel({
        ...blank,
        nodes: [{ type: "paragraph", id: "first", content: ["Proposed text"] }, ...blank.nodes.slice(1)],
      }).rendered,
    }] : [] }} />);
  if (staged) {
    expect(view.getByText("Proposed text")).toBeDefined();
  }
  fireEvent.click(view.getByRole("button", { name: "Insert text at start" }));
  expect(document.activeElement instanceof HTMLTextAreaElement).toBe(true);
});
