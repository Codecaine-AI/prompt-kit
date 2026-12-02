import { afterEach, expect, it } from "@effect/vitest"
import { cleanup, fireEvent, render } from "@testing-library/react";
import { buildXmlLineModel } from "../../../src/document/render/line-model";
import type { PromptDocument } from "../../../src/index";
import { PromptInlineLab, type PromptEditSession } from "../../../src/ui/lab";

afterEach(cleanup);

const prompt: PromptDocument = {
  kind: "prompt",
  schemaVersion: "prompt-kit/v1",
  id: "staged-insertion",
  nodes: [{ type: "paragraph", id: "body", content: ["Existing text"] }],
};

it.each(["end", "start"])("keeps the staged paragraph protected during insertion at the %s", (boundary) => {
  const before = buildXmlLineModel(prompt).rendered;
  const session: PromptEditSession = {
    requests: [],
    proposals: [{
      requestAlias: "R1",
      transactionId: "txn-1",
      summary: "Replace the paragraph",
      changedIds: ["body"],
      renderedBefore: before,
      renderedAfter: before.replace("Existing text", "Proposed text"),
      steps: [],
    }],
  };
  const view = render(<PromptInlineLab prompt={prompt} declaredVariables="unknown" promptEditSession={session} />);
  const originalRow = () => view.container.querySelector('[data-prompt-node-id="body"][data-prompt-row-role="content"]');

  expect(view.container.querySelector("[data-prompt-staged-region]")?.textContent).toContain("Proposed text");
  expect(originalRow()).toBeNull();
  fireEvent.click(view.getByRole("button", { name: `Insert text at ${boundary}` }));
  expect({
    originalVisible: originalRow() !== null,
    insertionFocused: document.activeElement instanceof HTMLTextAreaElement,
  }).toEqual({ originalVisible: false, insertionFocused: true });
});
