import { describe, expect, it } from "@effect/vitest"

import { PROMPT_KIT_SCHEMA_VERSION, type PromptDocument } from "../../src/document/nodes/types";
import { ensurePromptNodeIds } from "../../src/document/nodes/ids";
import {
  promptAnnotationSchema,
  promptNodeTargetAdapter,
  promptRangeTargetAdapter,
  promptTargetFingerprint,
  targetForNode,
  targetFingerprintChanged,
  withTargetFingerprint,
  type PromptAnnotation,
  type PromptAnnotationsDocument,
  type PromptNodeTarget,
  type PromptRangeTarget,
  type ValidationIssue,
} from "../../src/annotations/schema";
import {
  buildXmlLineModel,
  nodeRenderedText,
} from "../../src/document/render/line-model";

const doc: PromptDocument = ensurePromptNodeIds({
  kind: "prompt",
  schemaVersion: PROMPT_KIT_SCHEMA_VERSION,
  id: "prompt-doc-1",
  title: "Fixture",
  nodes: [
    {
      type: "section",
      tag: "context",
      children: [{ type: "paragraph", content: ["Some context."] }],
    },
    {
      type: "bulletList",
      items: [{ type: "listItem", content: ["First item"] }],
    },
  ],
});

const sectionId = doc.nodes[0]!.id!;
const paragraphId = (doc.nodes[0] as { children: { id?: string }[] }).children[0]!
  .id!;
// ensurePromptNodeIds assigns every list ITEM its own stable id too — items
// are annotation targets in their own right (bullet-level granularity).
const itemId = (doc.nodes[1] as { items: { id?: string }[] }).items[0]!.id!;

function annotation(overrides: Partial<PromptAnnotation> = {}): PromptAnnotation {
  return {
    id: "ann-1",
    target: targetForNode(doc, sectionId),
    body: "Tighten this section.",
    intent: "agent-request",
    author: "ford",
    status: "open",
    createdAt: "2026-07-30T00:00:00.000Z",
    ...overrides,
  };
}

function documentWith(
  ...annotations: PromptAnnotation[]
): PromptAnnotationsDocument {
  return { schemaVersion: 1, annotations };
}

describe("promptNodeTargetAdapter", () => {
  it("validates a well-formed target", () => {
    const issues: { path: string; message: string }[] = [];
    const target = promptNodeTargetAdapter.validateTarget(
      { kind: "prompt-node", docId: "prompt-doc-1", nodeId: sectionId },
      "$.annotations[0].target",
      issues,
    );
    expect(issues).toEqual([]);
    expect(target).toEqual({
      kind: "prompt-node",
      docId: "prompt-doc-1",
      nodeId: sectionId,
    });
  });

  it("accepts user-editable node ids outside the strict isId pattern", () => {
    const issues: { path: string; message: string }[] = [];
    const target = promptNodeTargetAdapter.validateTarget(
      { kind: "prompt-node", docId: "prompt-doc-1", nodeId: "my node (draft)" },
      "$.annotations[0].target",
      issues,
    );
    expect(issues).toEqual([]);
    expect(target?.nodeId).toBe("my node (draft)");
  });

  it("rejects a missing docId", () => {
    const issues: { path: string; message: string }[] = [];
    const target = promptNodeTargetAdapter.validateTarget(
      { kind: "prompt-node", nodeId: sectionId },
      "$.annotations[0].target",
      issues,
    );
    expect(target).toBeNull();
    expect(issues).toEqual([
      {
        path: "$.annotations[0].target.docId",
        message: "Prompt node target requires a non-empty docId.",
      },
    ]);
  });

  it("rejects empty nodeId", () => {
    const issues: { path: string; message: string }[] = [];
    const target = promptNodeTargetAdapter.validateTarget(
      { kind: "prompt-node", docId: "prompt-doc-1", nodeId: "" },
      "$.annotations[0].target",
      issues,
    );
    expect(target).toBeNull();
    expect(issues).toEqual([
      {
        path: "$.annotations[0].target.nodeId",
        message: "Prompt node target requires a non-empty nodeId.",
      },
    ]);
  });

  it("keys and labels targets", () => {
    const target = targetForNode(doc, sectionId);
    expect(promptAnnotationSchema.targetKey(target)).toBe(
      `prompt-node:prompt-doc-1:${sectionId}`,
    );
    expect(promptAnnotationSchema.targetLabel(target)).toBe(`Node ${sectionId}`);
  });

  it("does not report an existing LIST ITEM id as dangling", () => {
    // promptHasNode's visitPrompt walk reaches list items, so an item-id
    // target resolves like any block target.
    expect(itemId).toBeTruthy();
    expect(
      promptNodeTargetAdapter.dangling(targetForNode(doc, itemId), doc),
    ).toBeNull();
    // Once the list item is removed, the same target is reported dangling.
    const docWithoutItems = ensurePromptNodeIds({ ...doc, nodes: [doc.nodes[0]!] });
    expect(
      promptNodeTargetAdapter.dangling(targetForNode(doc, itemId), docWithoutItems),
    ).toBe(`Node "${itemId}" no longer exists.`);
  });
});

describe("promptRangeTargetAdapter", () => {
  // Offsets index the node's rendered text — its own lines joined with "\n"
  // — so the fixture derives them from the same helper the adapter uses.
  const paragraphText = nodeRenderedText(buildXmlLineModel(doc).lines, paragraphId);
  const quote = "Some context.";
  const start = paragraphText.indexOf(quote);
  const rangeTarget: PromptRangeTarget = {
    kind: "prompt-range",
    docId: "prompt-doc-1",
    nodeId: paragraphId,
    start,
    end: start + quote.length,
    quote,
  };

  it("validates a well-formed target", () => {
    const issues: { path: string; message: string }[] = [];
    const target = promptRangeTargetAdapter.validateTarget(
      { ...rangeTarget },
      "$.annotations[0].target",
      issues,
    );
    expect(issues).toEqual([]);
    expect(target).toEqual(rangeTarget);
  });

  it("rejects missing/invalid fields with per-field issues", () => {
    const issues: { path: string; message: string }[] = [];
    const target = promptRangeTargetAdapter.validateTarget(
      { kind: "prompt-range", docId: "", nodeId: "", start: -1, end: 4, quote: "" },
      "$.t",
      issues,
    );
    expect(target).toBeNull();
    expect(issues).toEqual([
      { path: "$.t.docId", message: "Prompt range target requires a non-empty docId." },
      { path: "$.t.nodeId", message: "Prompt range target requires a non-empty nodeId." },
      { path: "$.t.start", message: "Prompt range target requires an integer start >= 0." },
      { path: "$.t.quote", message: "Prompt range target requires a non-empty quote." },
    ]);
  });

  it("rejects end <= start and non-integer offsets", () => {
    const issues: { path: string; message: string }[] = [];
    const target = promptRangeTargetAdapter.validateTarget(
      { ...rangeTarget, start: 4, end: 4 },
      "$.t",
      issues,
    );
    expect(target).toBeNull();
    expect(issues).toEqual([
      { path: "$.t.end", message: "Prompt range target requires an integer end > start." },
    ]);

    const fractional: { path: string; message: string }[] = [];
    expect(
      promptRangeTargetAdapter.validateTarget(
        { ...rangeTarget, start: 1.5 },
        "$.t",
        fractional,
      ),
    ).toBeNull();
    expect(fractional).toEqual([
      { path: "$.t.start", message: "Prompt range target requires an integer start >= 0." },
    ]);
  });

  it("keys and labels targets", () => {
    expect(promptAnnotationSchema.targetKey(rangeTarget)).toBe(
      `prompt-range:prompt-doc-1:${paragraphId}:${rangeTarget.start}-${rangeTarget.end}`,
    );
    expect(promptAnnotationSchema.targetLabel(rangeTarget)).toBe(
      'Text "Some context."',
    );
  });

  it("label normalizes whitespace and truncates long quotes", () => {
    const longQuote =
      "  A   very\nlong selection whose text keeps going well past forty characters  ";
    const label = promptRangeTargetAdapter.label({
      ...rangeTarget,
      quote: longQuote,
    });
    expect(label).toBe('Text "A very long selection whose text keeps g…"');
    // 40 quote characters plus the ellipsis between the quotes.
    expect(label).not.toContain("\n");
  });

  it("round-trips through the schema alongside prompt-node annotations", () => {
    const input = documentWith(
      annotation(),
      annotation({ id: "ann-2", target: rangeTarget }),
    );
    const result = promptAnnotationSchema.validateDocument(input);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.document).toEqual(input);
  });

  describe("dangling", () => {
    it("skips while the document is not loaded", () => {
      expect(promptRangeTargetAdapter.dangling(rangeTarget, null)).toBe("skip");
      // Once loaded, it resolves while the quote still appears in the text.
      expect(promptRangeTargetAdapter.dangling(rangeTarget, doc)).toBeNull();
    });

    it("flags a document id mismatch", () => {
      expect(
        promptRangeTargetAdapter.dangling(
          { ...rangeTarget, docId: "other-doc" },
          doc,
        ),
      ).toBe('Annotation targets document "other-doc" but "prompt-doc-1" is loaded.');
    });

    it("flags a missing node", () => {
      expect(
        promptRangeTargetAdapter.dangling(
          { ...rangeTarget, nodeId: "node-gone" },
          doc,
        ),
      ).toBe('Node "node-gone" no longer exists.');
    });

    it("resolves a range anchored on a LIST ITEM id", () => {
      // An item's rendered text is its own line; offsets index that string.
      const itemText = nodeRenderedText(buildXmlLineModel(doc).lines, itemId);
      const itemQuote = "First item";
      const itemStart = itemText.indexOf(itemQuote);
      expect(itemStart).toBeGreaterThanOrEqual(0);
      expect(
        promptRangeTargetAdapter.dangling(
          {
            kind: "prompt-range",
            docId: "prompt-doc-1",
            nodeId: itemId,
            start: itemStart,
            end: itemStart + itemQuote.length,
            quote: itemQuote,
          },
          doc,
        ),
      ).toBeNull();
    });

    it("flags quote drift after the node's text is edited", () => {
      const drifted = JSON.parse(JSON.stringify(doc)) as PromptDocument;
      (
        drifted.nodes[0] as unknown as { children: { content: string[] }[] }
      ).children[0]!.content = ["Different words entirely."];
      expect(promptRangeTargetAdapter.dangling(rangeTarget, drifted)).toBe(
        "Selected text no longer matches.",
      );
    });
  });
});

describe("promptAnnotationSchema.validateDocument", () => {
  it("round-trips a document with prompt-node annotations", () => {
    const input = documentWith(
      annotation(),
      annotation({
        id: "ann-2",
        target: targetForNode(doc, paragraphId),
        intent: "note",
        status: "resolved",
        resolution: "Done.",
      }),
    );
    const result = promptAnnotationSchema.validateDocument(input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.document).toEqual(input);
    }
  });

  it("rejects an unknown target kind with the configured message", () => {
    const result = promptAnnotationSchema.validateDocument(
      documentWith(
        annotation({
          target: { kind: "block", blockId: "b1" } as never,
        }),
      ),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toEqual([
        {
          path: "$.annotations[0].target.kind",
          message: "Annotation target kind must be prompt-node or prompt-range.",
        },
      ]);
    }
  });

  it("rejects intents and statuses outside the configured sets", () => {
    const result = promptAnnotationSchema.validateDocument(
      documentWith(
        annotation({ intent: "todo" as never, status: "archived" as never }),
      ),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toEqual([
        {
          path: "$.annotations[0].intent",
          message: "Annotation intent must be note or agent-request.",
        },
        {
          path: "$.annotations[0].status",
          message: "Annotation status must be open or resolved.",
        },
      ]);
    }
  });

  it("surfaces target field issues at nested paths", () => {
    const result = promptAnnotationSchema.validateDocument(
      documentWith(annotation({ target: { kind: "prompt-node" } as never })),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toEqual([
        {
          path: "$.annotations[0].target.docId",
          message: "Prompt node target requires a non-empty docId.",
        },
        {
          path: "$.annotations[0].target.nodeId",
          message: "Prompt node target requires a non-empty nodeId.",
        },
      ]);
    }
  });
});

describe("promptAnnotationSchema.detectDanglingTargets", () => {
  it("skips checks while the document is not loaded", () => {
    const dangling = promptAnnotationSchema.detectDanglingTargets(
      documentWith(annotation({ target: targetForNode(doc, "gone") })),
      { "prompt-node": null },
    );
    expect(dangling).toEqual([]);
  });

  it("flags a document id mismatch", () => {
    const dangling = promptAnnotationSchema.detectDanglingTargets(
      documentWith(
        annotation({
          target: { kind: "prompt-node", docId: "other-doc", nodeId: sectionId },
        }),
      ),
      { "prompt-node": doc },
    );
    expect(dangling).toEqual([
      {
        annotationId: "ann-1",
        reason:
          'Annotation targets document "other-doc" but "prompt-doc-1" is loaded.',
      },
    ]);
  });

  it("flags a missing node and passes present nodes", () => {
    const dangling = promptAnnotationSchema.detectDanglingTargets(
      documentWith(
        annotation({ target: targetForNode(doc, "node-gone") }),
        annotation({ id: "ann-2", target: targetForNode(doc, paragraphId) }),
      ),
      { "prompt-node": doc },
    );
    expect(dangling).toEqual([
      { annotationId: "ann-1", reason: 'Node "node-gone" no longer exists.' },
    ]);
  });

  it("resolves nested list item ids assigned by ensurePromptNodeIds", () => {
    const listItemId = (doc.nodes[1] as { items: { id?: string }[] }).items[0]!
      .id!;
    const dangling = promptAnnotationSchema.detectDanglingTargets(
      documentWith(annotation({ target: targetForNode(doc, listItemId) })),
      { "prompt-node": doc },
    );
    expect(dangling).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Target fingerprints                                                 */
/* ------------------------------------------------------------------ */

describe("target fingerprints", () => {
  it("withTargetFingerprint stamps the node's content, and drift is detectable", () => {
    const filed = withTargetFingerprint(doc, targetForNode(doc, paragraphId));
    expect(filed.fingerprint).toEqual(expect.any(String));
    // Nothing has moved yet.
    expect(targetFingerprintChanged(doc, filed)).toBe(false);

    // An accepted change rewrites the paragraph under the filed note.
    const edited: PromptDocument = ensurePromptNodeIds({
      ...doc,
      nodes: [
        {
          type: "section",
          tag: "context",
          id: sectionId,
          children: [
            { type: "paragraph", id: paragraphId, content: ["Different now."] },
          ],
        },
        ...doc.nodes.slice(1),
      ],
    });
    expect(targetFingerprintChanged(edited, filed)).toBe(true);
    // A node the change did not touch is still quiet.
    const untouched = withTargetFingerprint(doc, targetForNode(doc, itemId));
    expect(targetFingerprintChanged(edited, untouched)).toBe(false);
  });

  it("reports a top-level paragraph whose text was cleared, but not a deleted one", () => {
    const withNodes = (nodes: PromptDocument["nodes"]): PromptDocument => ({ ...doc, nodes });
    const before = withNodes([{ type: "paragraph", id: "top", content: ["Hi."] }]);
    const filed = withTargetFingerprint(before, targetForNode(before, "top"));
    expect(targetFingerprintChanged(withNodes([{ type: "paragraph", id: "top", content: [] }]), filed)).toBe(true);
    expect(targetFingerprintChanged(withNodes([]), filed)).toBe(false);
  });

  it("a list nested in an item does not move the item's stored fingerprint", () => {
    const withItem = (children: PromptDocument["nodes"]): PromptDocument => ({
      ...doc,
      nodes: [{ type: "bulletList", id: "outer", items: [{ type: "listItem", id: "item", content: ["A"], children }] }],
    });
    const nested = withItem([
      { type: "bulletList", id: "inner", items: [{ type: "listItem", id: "x", content: ["X"] }] },
    ]);
    for (const id of ["item", "outer"]) {
      expect(promptTargetFingerprint(nested, targetForNode(nested, id))).toBe(
        promptTargetFingerprint(withItem([]), targetForNode(nested, id)),
      );
    }
  });

  it("an UNSTAMPED target never reports drift (older documents stay quiet)", () => {
    const plain = targetForNode(doc, paragraphId);
    expect(plain.fingerprint).toBeUndefined();
    expect(targetFingerprintChanged(doc, plain)).toBe(false);
  });

  it("document-level targets carry no fingerprint", () => {
    const target: PromptNodeTarget = {
      kind: "prompt-node",
      docId: doc.id,
      nodeId: doc.id,
    };
    const wholeDoc = withTargetFingerprint(doc, target);
    expect(wholeDoc.fingerprint).toBeUndefined();
    expect(promptTargetFingerprint(doc, wholeDoc)).toBeUndefined();
  });

  it("the field is additive: absent validates, present validates, junk does not", () => {
    const issues: ValidationIssue[] = [];
    // Absent — every document written before the field existed.
    expect(
      promptNodeTargetAdapter.validateTarget(
        { kind: "prompt-node", docId: doc.id, nodeId: paragraphId },
        "$.target",
        issues,
      ),
    ).toEqual({ kind: "prompt-node", docId: doc.id, nodeId: paragraphId });
    // Present — round-trips through validation.
    expect(
      promptNodeTargetAdapter.validateTarget(
        {
          kind: "prompt-node",
          docId: doc.id,
          nodeId: paragraphId,
          fingerprint: "deadbeef",
        },
        "$.target",
        issues,
      ),
    ).toEqual({
      kind: "prompt-node",
      docId: doc.id,
      nodeId: paragraphId,
      fingerprint: "deadbeef",
    });
    expect(issues).toEqual([]);

    // Junk is rejected rather than silently dropped.
    expect(
      promptNodeTargetAdapter.validateTarget(
        { kind: "prompt-node", docId: doc.id, nodeId: paragraphId, fingerprint: 7 },
        "$.target",
        issues,
      ),
    ).toBeNull();
    expect(issues).toEqual([
      {
        path: "$.target.fingerprint",
        message: "Annotation target fingerprint must be a non-empty string.",
      },
    ]);
  });

  it("a fingerprint never changes a target's identity or its dangling check", () => {
    const plain = targetForNode(doc, paragraphId);
    const filed = withTargetFingerprint(doc, plain);
    expect(promptAnnotationSchema.targetKey(filed)).toBe(
      promptAnnotationSchema.targetKey(plain),
    );
    expect(
      promptAnnotationSchema.detectDanglingTargets(
        documentWith(annotation({ target: filed })),
        { "prompt-node": doc },
      ),
    ).toEqual([]);
  });
});
