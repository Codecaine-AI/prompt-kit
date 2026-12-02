import { afterEach, expect, it } from "@effect/vitest"
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { PromptDocument } from "../../../src/index";
import { PromptInlineLab } from "../../../src/ui/lab";

afterEach(cleanup);

const prompt: PromptDocument = {
  kind: "prompt",
  schemaVersion: "prompt-kit/v1",
  id: "end-insertion",
  nodes: [
    {
      type: "section",
      id: "first",
      tag: "first",
      children: [{ type: "paragraph", id: "first-body", content: ["Existing first text"] }],
    },
    { type: "paragraph", id: "second", content: ["Existing second text"] },
  ],
};

it.each([["no selection", false], ["selected section", true]])("appends typed text at the end with %s", (_selection, selectSection) => {
  const drafts: PromptDocument[] = [];
  const view = render(
    <PromptInlineLab prompt={prompt} declaredVariables="unknown" onDraftChange={(draft) => drafts.push(draft)} />,
  );
  const selectedSection = '[data-prompt-node-id="first"][data-prompt-row-selected]';
  if (selectSection) {
    const closeTag = view.container.querySelector(
      '[data-prompt-node-id="first"][data-prompt-row-role="close"] [data-prompt-row-content]',
    );
    if (!closeTag) throw new Error("Expected the section's closing tag");
    fireEvent.click(closeTag);
    expect(Boolean(view.container.querySelector(selectedSection))).toBe(true);
  }

  fireEvent.click(view.getByRole("button", { name: "Insert text at end" }));
  expect(Boolean(view.container.querySelector(selectedSection))).toBe(false);
  expect(drafts).toHaveLength(0);
  const field = document.activeElement;
  if (!(field instanceof HTMLTextAreaElement)) throw new Error("Expected a focused text field");
  fireEvent.change(field, { target: { value: "New end text" } });
  expect(drafts.at(-1)?.nodes).toEqual([
    ...prompt.nodes,
    { type: "paragraph", id: expect.any(String), content: ["New end text"] },
  ]);
});
