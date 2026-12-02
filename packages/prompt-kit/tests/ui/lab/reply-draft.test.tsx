import { afterEach, expect, it } from "@effect/vitest"
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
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
const waiting = (nodeId: string): PromptEditSession["requests"][number] => ({
  alias: "R2",
  author: "agent",
  status: "waiting",
  body: "Keep the current wording?",
  target: { kind: "prompt-node", docId: prompt.id, nodeId },
});
const proposal: PromptEditSession["proposals"][number] = {
  requestAlias: "R1",
  transactionId: "txn-1",
  summary: "Change first paragraph",
  changedIds: ["first"],
  renderedBefore: before,
  renderedAfter: before.replace("First text", "Revised first text"),
  steps: [],
};

it.each([true, false])("keeps an unsent reply after rejecting a proposal, shared target %s", (shared) => {
  const replies: Array<{ alias: string; body: string }> = [];
  function Lab() {
    const [staged, setStaged] = useState(true);
    return <PromptInlineLab prompt={prompt} declaredVariables="unknown" promptEditSession={{
      requests: [waiting(shared ? "first" : "second")],
      proposals: staged ? [proposal] : [],
      onReject: () => setStaged(false),
      onReplyToRequest: (alias, body) => { replies.push({ alias, body }); },
    }} />;
  }
  const view = render(<Lab />);
  const input = () => view.getByRole("textbox", { name: "Reply to R2" });
  fireEvent.change(input(), { target: { value: "Keep  my reply, please." } });
  fireEvent.click(view.getByRole("button", { name: "Reject R1" }));
  expect(view.queryByRole("button", { name: "Reject R1" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Send reply to R2" }));
  expect(replies).toEqual([{ alias: "R2", body: "Keep  my reply, please." }]);
});
