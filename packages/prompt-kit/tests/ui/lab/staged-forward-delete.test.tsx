import { afterEach, expect, jest, test } from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { buildXmlLineModel } from "../../../src/document/render/line-model";
import type { ParagraphNode, PromptBlockNode, PromptDocument } from "../../../src/index";
import { PromptInlineLab, type PromptEditSession } from "../../../src/ui/lab";

afterEach(cleanup);

function paragraph(id: string, text: string): ParagraphNode {
  return { type: "paragraph", id, content: [text] };
}

function mountLab(
  nodes: PromptBlockNode[],
  changes: { ids: string[]; before: string; after: string }[],
  onSave?: React.ComponentProps<typeof PromptInlineLab>["onSave"],
) {
  const prompt: PromptDocument = {
    kind: "prompt",
    schemaVersion: "prompt-kit/v1",
    id: "staged-delete",
    nodes,
  };
  const renderedBefore = buildXmlLineModel(prompt).rendered;
  const proposals: PromptEditSession["proposals"] = changes.map((change, index) => ({
    requestAlias: `R${index + 1}`,
    transactionId: `txn-${index + 1}`,
    summary: "Revise text",
    changedIds: change.ids,
    renderedBefore,
    renderedAfter: renderedBefore.replace(change.before, change.after),
    steps: [],
  }));
  const drafts: PromptDocument[] = [];
  const view = render(<PromptInlineLab prompt={prompt} declaredVariables="unknown"
    onSave={onSave} promptEditSession={{ requests: [], proposals }}
    onDraftChange={(draft) => drafts.push(draft)} />);
  return { view, drafts };
}

function deleteAtEnd() {
  const editor = document.activeElement;
  if (!(editor instanceof HTMLTextAreaElement)) throw new Error("Expected a focused editor");
  editor.setSelectionRange(editor.value.length, editor.value.length);
  fireEvent.keyDown(editor, { key: "Delete" });
  return editor;
}

test.each(["", "Saved text"])("Delete at a new start insertion preserves the staged source %j", (text) => {
  const first = paragraph("first", text);
  const second = paragraph("second", "Second paragraph");
  const { view, drafts } = mountLab([first, second], [
    {
      ids: ["first"],
      before: text,
      after: text ? "Proposed paragraph" : "Proposed paragraph\n\n",
    },
  ]);
  fireEvent.click(view.getByRole("button", { name: "Insert text at start" }));

  const editor = deleteAtEnd();

  expect(drafts).toEqual([]);
  expect(document.activeElement).toBe(editor);
  expect(editor.value).toBe("");
  expect(editor.selectionStart).toBe(0);
  expect(view.getByText("Proposed paragraph")).toBeDefined();

  fireEvent.change(editor, { target: { value: "New introduction" } });
  const saved = drafts.at(-1)?.nodes ?? [];
  expect(saved).toHaveLength(3);
  expect(saved[0]).toMatchObject({ type: "paragraph", content: ["New introduction"] });
  expect(saved.slice(1)).toEqual([first, second]);
});

test("Delete blocks a join into a staged list item and allows a join between unstaged items", () => {
  const items = [
    { type: "listItem" as const, id: "first-item", content: ["First item"] },
    { type: "listItem" as const, id: "second-item", content: ["Second item"] },
    { type: "listItem" as const, id: "third-item", content: ["Third item"] },
    { type: "listItem" as const, id: "fourth-item", content: ["Fourth item"] },
  ];
  const { view, drafts } = mountLab([{ type: "bulletList", id: "list", items }], [
    { ids: ["third-item"], before: "Third item", after: "Proposed item" },
  ]);
  fireEvent.click(view.getByText("Second item"));
  deleteAtEnd();
  expect(drafts).toEqual([]);

  fireEvent.click(view.getByText("First item"));
  deleteAtEnd();
  expect(drafts.at(-1)?.nodes).toEqual([{
    type: "bulletList", id: "list",
    items: [{ ...items[0], content: ["First itemSecond item"] }, ...items.slice(2)],
  }]);
  expect(view.getByText(/Proposed item/)).toBeDefined();
});

test("Delete preserves a visible source of a proposal that overlaps an earlier proposal", () => {
  const { view, drafts } = mountLab([
    paragraph("first", "First paragraph"),
    paragraph("second", "Second paragraph"),
    paragraph("third", "Third paragraph"),
  ], [
    { ids: ["third"], before: "Third paragraph", after: "Proposed ending" },
    { ids: ["second", "third"], before: "Second paragraph", after: "Proposed middle" },
  ]);
  expect(view.getByText("Second paragraph")).toBeDefined();
  fireEvent.click(view.getByText("First paragraph"));

  deleteAtEnd();

  expect(drafts).toEqual([]);
  expect(view.getByText("Second paragraph")).toBeDefined();
});

test("Delete keeps a staged child when an earlier proposal overlaps its section", async () => {
  jest.useFakeTimers();
  try {
    const children = [paragraph("a", "Alpha"), paragraph("b", "Bravo"), paragraph("c", "Charlie")];
    const saves: PromptDocument[] = [];
    const { view, drafts } = mountLab([{ type: "section", id: "section", tag: "rules", children }], [
      { ids: ["c"], before: "Charlie", after: "Proposed ending" },
      { ids: ["section"], before: "Bravo", after: "Proposed middle" },
    ], async (doc) => {
      saves.push(doc);
      return { hash: "saved" };
    });
    fireEvent.click(view.getByText("Alpha"));
    deleteAtEnd();
    await act(async () => { jest.advanceTimersByTime(1600); });

    expect(saves).toEqual([]);
    expect(drafts).toEqual([]);
    expect(view.getByText("Bravo")).toBeDefined();
  } finally {
    jest.useRealTimers();
  }
});
