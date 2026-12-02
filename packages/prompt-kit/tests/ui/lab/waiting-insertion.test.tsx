import { afterEach, expect, it } from "@effect/vitest"
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { PromptDocument } from "../../../src/index";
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
const waiting = (nodeId: string): PromptEditSession["requests"][number] => ({
  alias: "R2",
  author: "agent",
  status: "waiting",
  body: "Keep the current wording?",
  target: { kind: "prompt-node", docId: prompt.id, nodeId },
});
it("the waiting bar stays between its preceding paragraph and target during insertion", () => {
  const view = render(<PromptInlineLab prompt={prompt} declaredVariables="unknown"
    promptEditSession={{ requests: [waiting("second")], proposals: [] }} />);
  const bar = () => view.getByLabelText("Reply to R2");
  const row = (id: string) => view.container.querySelector(
    `[data-prompt-node-id="${id}"][data-prompt-row-role="content"]`,
  );
  const ordering = () => [
    Boolean((row("first")?.compareDocumentPosition(bar()) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING),
    Boolean((row("second")?.compareDocumentPosition(bar()) ?? 0) & Node.DOCUMENT_POSITION_PRECEDING),
  ];
  expect(ordering()).toEqual([true, true]);
  fireEvent.click(view.getByRole("button", { name: "Insert text at start" }));
  expect(document.activeElement instanceof HTMLTextAreaElement).toBe(true);
  expect(ordering()).toEqual([true, true]);
});
