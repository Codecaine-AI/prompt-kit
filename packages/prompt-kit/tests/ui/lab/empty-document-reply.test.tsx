import { afterEach, expect, it } from "@effect/vitest"
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { PromptDocument } from "../../../src/index";
import { PromptInlineLab } from "../../../src/ui/lab";

afterEach(cleanup);

it("a document reply is available while starting its first paragraph", () => {
  const prompt: PromptDocument = {
    kind: "prompt",
    schemaVersion: "prompt-kit/v1",
    id: "empty-prompt",
    nodes: [],
  };
  const view = render(
    <PromptInlineLab
      prompt={prompt}
      declaredVariables="unknown"
      promptEditSession={{
        requests: [{
          alias: "R7",
          author: "agent",
          body: "What should the prompt cover?",
          status: "waiting",
          target: { kind: "prompt-node", docId: prompt.id, nodeId: prompt.id },
        }],
        proposals: [],
      }}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: /^Text$/ }));
  expect(document.activeElement).toBeInstanceOf(HTMLTextAreaElement);
  expect(view.queryByRole("textbox", { name: "Reply to R7" })).not.toBeNull();
});
