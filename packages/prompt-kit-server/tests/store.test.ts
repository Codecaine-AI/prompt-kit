import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtemp, mkdir, readFile, readdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createServer } from "node:net";

import {
  canonicalizePrompt,
  definePrompt,
  hashPrompt,
  type PromptDocument,
  type PromptInline,
} from "@codecaine-ai/prompt-kit";
import { PROMPT_DOCUMENT_ROOT_ID } from "@codecaine-ai/prompt-kit/authoring";
import { createPromptStore, RENDERED_PROMPT_HEADER } from "../src";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function doc(text: string, withId = true): PromptDocument {
  return {
    kind: "prompt",
    schemaVersion: "prompt-kit/v1",
    id: "agent",
    nodes: [{ type: "paragraph", ...(withId ? { id: "intro" } : {}), content: [text] }],
  };
}

async function fixture(initial = doc("before")) {
  const root = await mkdtemp(join(tmpdir(), "prompt-store-test-"));
  roots.push(root);
  await writeFile(join(root, "prompt.json"), canonicalizePrompt(initial));
  return {
    root,
    target: { promptPath: "prompt.json", declaredVariables: [] as string[] },
    store: createPromptStore({ root, lockTimeoutMs: 2_000 }),
  };
}

describe("filesystem prompt store", () => {
  test.each([
    {
      fixtureName: "legacy-fallback-collision",
      blockId: "node-paragraph-1",
      declaredVariables: ["subject", "inner"],
      rendered: "{{tool:search}}",
      hash: "pk1-0599613a74423d84633743b6da7851c9225c0a1baab32fc41d503e2dd2a782ff",
      code: "duplicate_node_id",
      replacementFallback: [{
        type: "variable", name: "inner", fallback: [
          { type: "reference", id: "node-paragraph-1", kind: "tool", name: "lookup" },
        ],
      }] satisfies PromptInline[],
    },
    {
      fixtureName: "legacy-fallback-variable",
      blockId: "intro",
      declaredVariables: ["subject"],
      rendered: "default text",
      hash: "pk1-e98f495ec18c1b7893b5f1dae081c3c0d0721c963287eb9c195b97ea2e717cf5",
      code: "unknown_variable",
      replacementFallback: [{
        type: "variable", name: "inner", fallback: ["replacement text"],
      }] satisfies PromptInline[],
    },
  ])("opens, edits, repairs, and restores $fixtureName", async ({
    fixtureName, blockId, declaredVariables, rendered, hash, code, replacementFallback,
  }) => {
    const { root, store } = await fixture();
    const target = { promptPath: "prompt.json", declaredVariables: [...declaredVariables] };
    const file = join(root, target.promptPath);
    const original = await readFile(new URL(`./fixtures/${fixtureName}.json`, import.meta.url), "utf8");
    await writeFile(file, original);
    const beforeRead = await stat(file);

    const opened = await store.read(target);
    if (!opened.ok) throw new Error(opened.detail);
    expect(opened).toMatchObject({ hash, rendered, document: JSON.parse(original) });
    expect(await readFile(file, "utf8")).toBe(original);
    expect(await stat(file)).toMatchObject({ ino: beforeRead.ino, mtimeMs: beforeRead.mtimeMs });
    expect(await readdir(root)).toEqual(["prompt.json"]);

    const same = await store.save(target, { document: opened.document, expectedHash: hash });
    expect(same).toMatchObject({ ok: true, hash });
    expect(await readFile(file, "utf8")).toBe(original);

    const newViolation = { ...opened.document, nodes: [
      ...opened.document.nodes,
      { ...opened.document.nodes[0]!, id: "other" },
    ] };
    expect(await store.save(target, { document: newViolation, expectedHash: hash }))
      .toMatchObject({ ok: false, diagnostics: [expect.objectContaining({ code })] });
    expect(await store.applyOps(target, {
      expectedHash: hash,
      ops: [{ op: "update_node", nodeId: blockId, patch: { content: [
        { type: "variable", name: "subject", fallback: replacementFallback },
      ] } }],
    })).toMatchObject({ ok: false, diagnostics: [expect.objectContaining({ code })] });
    expect(await readFile(file, "utf8")).toBe(original);

    const edited = await store.applyOps(target, {
      expectedHash: hash,
      ops: [{ op: "insert_into", parentNodeId: PROMPT_DOCUMENT_ROOT_ID, index: 0,
        node: { type: "paragraph", content: ["Unrelated edit"] } }],
    });
    if (!edited.ok) throw new Error(edited.detail);
    expect(JSON.parse(await readFile(file, "utf8")).nodes[1]).toEqual(opened.document.nodes[0]);

    expect(await store.save(target, { document: doc("repair"), expectedHash: hash }))
      .toMatchObject({ ok: false, status: 409, currentHash: edited.hash });
    const repaired = await store.save(target, {
      document: doc("repair"), expectedHash: edited.hash, source: "studio",
    });
    if (!repaired.ok) throw new Error(repaired.detail);
    expect(repaired.rendered).toBe("repair");
    expect(await store.readLatestChange(target, repaired.hash)).toEqual({
      ok: true, change: { changeId: repaired.changeId, afterHash: repaired.hash, source: "studio" },
    });
    expect(await store.save(target, { document: opened.document, expectedHash: repaired.hash }))
      .toMatchObject({ ok: false, diagnostics: [expect.objectContaining({ code })] });

    const restoredEdit = await store.undo(target, { expectedHash: repaired.hash, changeId: repaired.changeId });
    expect(restoredEdit).toMatchObject({ ok: true, hash: edited.hash });
    // The undo of the repair restored the revision at which the first edit
    // was committed, so it can now be undone to the original revision.
    const restoredOriginal = await store.undo(target, { expectedHash: edited.hash, changeId: edited.changeId });
    expect(restoredOriginal).toMatchObject({ ok: true, hash, rendered, document: opened.document });
    expect(await readFile(file, "utf8")).toBe(original);
  });

  test.each([
    ["string", "application-specific text"],
    ["array", [{ type: "reference", id: "node-paragraph-1", kind: "tool", name: "lookup" }]],
  ])("ignores an extra %s fallback on the document envelope", async (_shape, fallback) => {
    const { root, target, store } = await fixture();
    const document = doc("Body", false);
    const extension = { ...document, type: "variable", fallback };
    const bytes = JSON.stringify(extension);
    const file = join(root, target.promptPath);
    await writeFile(file, bytes);

    const opened = await store.read(target);
    expect(opened).toMatchObject({
      ok: true,
      hash: hashPrompt(document),
      document: { ...document, nodes: [{ type: "paragraph", id: "node-paragraph-1", content: ["Body"] }] },
    });
    expect(hashPrompt(extension)).toBe(hashPrompt(document));
    expect(await readFile(file, "utf8")).toBe(bytes);
    expect(await readdir(root)).toEqual(["prompt.json"]);
  });

  test("rejects ordinary duplicate IDs on both save and read", async () => {
    const original = doc("before");
    const { root, store, target } = await fixture(original);
    const file = join(root, target.promptPath);
    const duplicate = { ...original, nodes: [...original.nodes, ...doc("second").nodes] };
    const failure = { ok: false, diagnostics: [expect.objectContaining({ code: "duplicate_node_id" })] };
    expect(await store.save(target, { document: duplicate, expectedHash: hashPrompt(original) }))
      .toMatchObject(failure);
    expect(await readFile(file, "utf8")).toBe(canonicalizePrompt(original));

    const duplicateBytes = canonicalizePrompt(duplicate);
    await writeFile(file, duplicateBytes);
    expect(await store.read(target)).toMatchObject(failure);
    expect(await readFile(file, "utf8")).toBe(duplicateBytes);
  });

  test.each([
    ["unknown_variable", { type: "variable", name: "inner", fallback: ["default"] }],
    ["duplicate_node_id", { type: "reference", id: "intro", kind: "tool", name: "lookup" }],
  ] satisfies [string, PromptInline][])("keeps %s allowances with their own idless sibling", async (code, violation) => {
    function owner(text: string, ...parts: PromptInline[]): PromptInline {
      return { type: "variable", name: "subject", fallback: [text, ...parts] };
    }
    function document(...content: PromptInline[]): PromptDocument {
      return { ...doc(""), nodes: [{ type: "paragraph", id: "intro", content }] };
    }
    const original = document(owner("left", violation), owner("right", violation));
    const { root, store, target } = await fixture(original);
    target.declaredVariables = ["subject"];
    const untouched = document("intro", owner("left updated", violation), owner("right updated", violation));
    const edited = await store.save(target, { expectedHash: hashPrompt(original), document: untouched });
    if (!edited.ok) throw new Error(edited.detail);
    const moved = document("intro", owner("left updated"), owner("right updated", violation, violation));
    expect(await store.save(target, { expectedHash: edited.hash, document: moved }))
      .toMatchObject({ ok: false, diagnostics: expect.arrayContaining([expect.objectContaining({ code })]) });
    expect(await readFile(join(root, target.promptPath), "utf8")).toBe(canonicalizePrompt(untouched));
    const shifted = document(owner("inserted"), owner("right updated", violation), owner("left updated", violation));
    expect(await store.save(target, { expectedHash: edited.hash, document: shifted }))
      .toMatchObject({ ok: true, document: shifted });
  });

  test.each([
    ['"application data"'],
    ['[{ "id": "node-paragraph-1", "type": "reference", "kind": "tool", "name": "lookup" }]'],
  ])("preserves a raw envelope on resave, edit, and undo (%s)", async (fallback) => {
    const { root, store, target } = await fixture();
    const file = join(root, target.promptPath);
    const extension = `"type" : "variable",\r\n  "fallback" : ${fallback}`;
    const raw = `{\r\n  ${extension},\r\n  "nodes" : [{"type":"paragraph","content":["Body"]}],\r\n  "id":"agent", "schemaVersion":"prompt-kit/v1", "kind":"prompt"\r\n}\r\n`;
    await writeFile(file, raw);

    const opened = await store.read(target);
    if (!opened.ok) throw new Error(opened.detail);
    await expect(store.save(target, { expectedHash: opened.hash, document: opened.document }))
      .resolves.toMatchObject({ ok: true, hash: opened.hash });
    expect(await readFile(file, "utf8")).toBe(raw);

    const edited = await store.applyOps(target, { expectedHash: opened.hash, ops: [{
      op: "update_node", nodeId: "node-paragraph-1", patch: { content: ["Edited"] },
    }] });
    if (!edited.ok) throw new Error(edited.detail);
    expect(await readFile(file, "utf8")).toContain(extension);
    expect(await store.undo(target, { expectedHash: edited.hash, changeId: edited.changeId }))
      .toMatchObject({ ok: true, hash: opened.hash });
    expect(await readFile(file, "utf8")).toBe(raw);
  });

  test("recovers an interrupted write and undoes it to the raw before-image", async () => {
    const { root, store, target } = await fixture();
    const file = join(root, target.promptPath);
    const original = doc("before");
    const raw = `{ "nodes" : ${JSON.stringify(original.nodes)},\r\n "kind":"prompt","id":"agent","schemaVersion":"prompt-kit/v1" }\r\n`;
    await writeFile(file, raw);
    const journal = join(root, ".prompt-kit/changes");
    const interrupted = createPromptStore({ root, failAfterCanonicalCommit: () => { throw new Error("interrupted"); } });
    const changed = doc("after");
    expect(await interrupted.save(target, { expectedHash: hashPrompt(original), document: changed }))
      .toMatchObject({ ok: false, committed: true });
    const [record] = await readdir(journal);
    const changeId = record!.slice(0, -".json".length);
    const after = await readFile(file, "utf8");
    await writeFile(file, after + " ");
    expect(await store.undo(target, { expectedHash: hashPrompt(changed), changeId }))
      .toMatchObject({ ok: false, code: "storage_error" });
    expect(await readFile(file, "utf8")).toBe(after + " ");

    await writeFile(file, after);
    expect(await store.undo(target, { expectedHash: hashPrompt(changed), changeId }))
      .toMatchObject({ ok: true, recovered: true, hash: hashPrompt(original) });
    expect(await readFile(file, "utf8")).toBe(raw);
  });

  test("rejects an altered raw before-image even when its canonical hash still matches", async () => {
    const { root, store, target } = await fixture();
    const file = join(root, target.promptPath);
    const oldBytes = " " + await readFile(file, "utf8");
    await writeFile(file, oldBytes);
    const changed = await store.save(target, { expectedHash: hashPrompt(doc("before")), document: doc("after") });
    if (!changed.ok) throw new Error(changed.detail);
    const currentBytes = await readFile(file, "utf8");
    const recordPath = join(root, ".prompt-kit/changes", changed.changeId + ".json");
    const record = JSON.parse(await readFile(recordPath, "utf8"));
    record.beforeBytes = oldBytes + " ";
    await writeFile(recordPath, JSON.stringify(record));

    expect(await store.undo(target, { expectedHash: changed.hash, changeId: changed.changeId }))
      .toMatchObject({ ok: false, code: "storage_error" });
    expect(await readFile(file, "utf8")).toBe(currentBytes);
  });

  test("read normalizes in memory without mutating disk and derives flat render path", async () => {
    const f = await fixture(doc("read only", false));
    const before = await readFile(join(f.root, "prompt.json"), "utf8");
    const result = await f.store.read(f.target);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.nodes[0]?.id).toBe("node-paragraph-1");
    expect(result.renderedPath).toBe("prompt.rendered.md");
    expect(await readFile(join(f.root, "prompt.json"), "utf8")).toBe(before);
    expect(await readdir(f.root)).toEqual(["prompt.json"]);
  });


  test("applyOps compiles against the locked fresh revision", async () => {
    const f = await fixture();
    const applied = await f.store.applyOps(f.target, {
      expectedHash: hashPrompt(doc("before")),
      ops: [{ op: "update_node", nodeId: "intro", patch: { content: ["edited"] } }],
      source: "mcp:test",
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.changedIds).toEqual(["intro"]);
    expect(applied.rendered).toBe("edited");
    expect(JSON.parse(await readFile(join(f.root, "prompt.json"), "utf8"))).toEqual(doc("edited"));
  });


  test("inserts a field whose reference ID is already used by another field", async () => {
    const initial = definePrompt({
      id: "demo",
      nodes: [{
        type: "field",
        id: "original",
        label: "Existing tool",
        value: [{ type: "reference", kind: "tool", name: "search", id: "tool-ref" }],
      }],
    });
    const f = await fixture(initial);
    const applied = await f.store.applyOps(f.target, {
      expectedHash: hashPrompt(initial),
      ops: [{
        op: "insert_into",
        parentNodeId: PROMPT_DOCUMENT_ROOT_ID,
        node: {
          type: "field",
          id: "new-field",
          label: "New tool",
          value: [{ type: "reference", kind: "tool", name: "lookup", id: "tool-ref" }],
        },
      }],
    });

    if (!applied.ok) throw new Error(applied.detail);
    const reopened = await f.store.read(f.target);
    if (!reopened.ok) throw new Error(reopened.detail);
    expect(reopened.document.nodes).toMatchObject([
      { id: "original", value: [{ name: "search", id: "tool-ref" }] },
      { type: "field", label: "New tool", value: [{ type: "reference", kind: "tool", name: "lookup" }] },
    ]);
  });

  test("returns the exact canonical roundtrip and validates hyphenated variables", async () => {
    const f = await fixture();
    const input = {
      ...doc("hello {{user-name}}"),
      unknownEnvelope: "drop me",
      nodes: [{ ...doc("x").nodes[0], content: ["hello {{user-name}}"], unknownNode: true }],
    } as unknown as PromptDocument;
    const saved = await f.store.save(
      { promptPath: "prompt.json", declaredVariables: ["user-name"] },
      { document: input, expectedHash: hashPrompt(doc("before")) },
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const disk = JSON.parse(await readFile(join(f.root, "prompt.json"), "utf8"));
    expect(saved.document).toEqual(disk);
    expect(disk.unknownEnvelope).toBeUndefined();
    expect(disk.nodes[0].unknownNode).toBeUndefined();
  });


  test("uses mutation-time declarations instead of a stale target snapshot", async () => {
    const f = await fixture();
    const target = { promptPath: "prompt.json", declaredVariables: [] };
    const accepted = await f.store.save(target, {
      document: doc("hello {{new-name}}"),
      expectedHash: hashPrompt(doc("before")),
      validate: () => ({ ok: true, declaredVariables: ["new-name"] }),
    });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    const rejected = await f.store.save(target, {
      document: doc("hello {{still-missing}}"),
      expectedHash: accepted.hash,
      validate: () => ({ ok: true, declaredVariables: ["new-name"] }),
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.detail).toContain("still-missing");
  });


  test("a host validator cannot bypass target variable declarations", async () => {
    const f = await fixture();
    const target = { promptPath: "prompt.json", declaredVariables: [] };
    const raw = await f.store.save(target, {
      document: doc("{{missing-name}}"),
      expectedHash: hashPrompt(doc("before")),
      validate: () => ({ ok: true }),
    });
    expect(raw.ok).toBe(false);
    if (!raw.ok) expect(raw.detail).toContain("missing-name");

    const structured: PromptDocument = {
      ...doc("ignored"),
      nodes: [{ type: "paragraph", id: "intro", content: [{ type: "variable", name: "missing-name" }] }],
    };
    const node = await f.store.save(target, {
      document: structured,
      expectedHash: hashPrompt(doc("before")),
      validate: () => ({ ok: true }),
    });
    expect(node.ok).toBe(false);
    if (!node.ok) expect(node.detail).toContain("unknown_variable");
  });

  test("reads validated latest provenance for the current revision", async () => {
    const f = await fixture();
    const saved = await f.store.save(f.target, {
      document: doc("provenance"),
      expectedHash: hashPrompt(doc("before")),
      source: "prompt-kit-mcp",
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const latest = await f.store.readLatestChange(f.target, saved.hash);
    expect(latest).toEqual({
      ok: true,
      change: { changeId: saved.changeId, afterHash: saved.hash, source: "prompt-kit-mcp" },
    });
  });

  test("returns the latest completed save when matching revisions share a timestamp", async () => {
    const f = await fixture();
    const document = doc("provenance");
    const firstWriter = createPromptStore({
      root: f.root,
      failAfterCanonicalCommit: () => {
        // Finish the first save at the same clock time as the second.
        setSystemTime(new Date("2026-01-01T00:00:01.000Z"));
      },
    });
    setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    try {
      const first = await firstWriter.save(f.target, {
        document,
        expectedHash: hashPrompt(doc("before")),
        source: "prompt-kit-mcp",
      });
      if (!first.ok) throw new Error(first.detail);

      const second = await f.store.save(f.target, {
        document,
        expectedHash: first.hash,
        source: "studio",
      });
      if (!second.ok) throw new Error(second.detail);
      expect(second.hash).toBe(first.hash);

      expect(await f.store.readLatestChange(f.target, second.hash)).toEqual({
        ok: true,
        change: { changeId: second.changeId, afterHash: second.hash, source: "studio" },
      });

      const movedRoot = f.root + "-moved";
      await rename(f.root, movedRoot);
      roots.push(movedRoot);
      const movedStore = createPromptStore({ root: movedRoot });
      const third = await movedStore.save({ ...f.target, renderedPath: "new.md" }, {
        document,
        expectedHash: second.hash,
        source: "after-move",
      });
      if (!third.ok) throw new Error(third.detail);
      expect(await movedStore.readLatestChange(f.target, third.hash)).toEqual({
        ok: true,
        change: { changeId: third.changeId, afterHash: third.hash, source: "after-move" },
      });
    } finally {
      setSystemTime();
    }
  });


  test("latest provenance survives a later render-path configuration change", async () => {
    const f = await fixture();
    const saved = await f.store.save(f.target, {
      document: doc("moved render"),
      expectedHash: hashPrompt(doc("before")),
      source: "prompt-kit-mcp",
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const latest = await f.store.readLatestChange(
      { ...f.target, renderedPath: "generated/system.md" },
      saved.hash,
    );
    expect(latest.ok).toBe(true);
    if (latest.ok) expect(latest.change?.changeId).toBe(saved.changeId);
  });

  test("latest provenance survives a render-path change after a restored revision", async () => {
    const f = await fixture();
    const promptFile = join(f.root, f.target.promptPath);
    const backup = await readFile(promptFile);
    const interrupted = createPromptStore({
      root: f.root,
      failAfterCanonicalCommit: () => { throw new Error("interrupted render"); },
    });
    const beforeHash = hashPrompt(doc("before"));
    expect(await interrupted.save(f.target, {
      expectedHash: beforeHash, document: doc("interrupted"),
    })).toMatchObject({ ok: false, committed: true });

    await writeFile(promptFile, backup);
    const saved = await f.store.save(f.target, {
      expectedHash: beforeHash, document: doc("current"), source: "studio",
    });
    expect(JSON.parse(await readFile(promptFile, "utf8"))).toEqual(doc("current"));
    if (!saved.ok) throw new Error(saved.detail);
    const moved = { ...f.target, renderedPath: "generated/system.md" };
    expect(await f.store.readLatestChange(moved, saved.hash)).toEqual({
      ok: true, change: { changeId: saved.changeId, afterHash: saved.hash, source: "studio" },
    });
  });

  test("concurrent saves with one expected hash produce one winner and one conflict", async () => {
    const f = await fixture();
    const current = hashPrompt(doc("before"));
    const [a, b] = await Promise.all([
      f.store.save(f.target, { document: doc("alpha"), expectedHash: current, source: "a" }),
      createPromptStore({ root: f.root }).save(f.target, {
        document: doc("beta"),
        expectedHash: current,
        source: "b",
      }),
    ]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    const loser = a.ok ? b : a;
    expect(loser.ok).toBe(false);
    if (!loser.ok) expect(loser.code).toBe("conflict");
  });

  test("rejects stale saves, malformed documents, and undeclared raw variables", async () => {
    const f = await fixture();
    const stale = await f.store.save(f.target, {
      document: doc("next"),
      expectedHash: "pk1-stale",
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.code).toBe("conflict");

    const invalid = await f.store.save(f.target, {
      document: { ...doc("bad"), nodes: [{ type: "wat" }] } as unknown as PromptDocument,
      expectedHash: hashPrompt(doc("before")),
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.code).toBe("invalid_document");

    const variable = await f.store.save(f.target, {
      document: doc("hello {{missing}}"),
      expectedHash: hashPrompt(doc("before")),
    });
    expect(variable.ok).toBe(false);
    if (!variable.ok) expect(variable.detail).toContain("undeclared variable");
  });

  test("reports a canonical commit when render fails and the next mutation recovers it", async () => {
    const f = await fixture();
    let fail = true;
    const broken = createPromptStore({
      root: f.root,
      failAfterCanonicalCommit: () => {
        if (fail) {
          fail = false;
          throw new Error("injected derived failure");
        }
      },
    });
    const attempted = await broken.save(f.target, {
      document: doc("committed"),
      expectedHash: hashPrompt(doc("before")),
    });
    expect(attempted.ok).toBe(false);
    if (!attempted.ok) expect(attempted.committed).toBe(true);
    expect(JSON.parse(await readFile(join(f.root, "prompt.json"), "utf8"))).toEqual(doc("committed"));

    const current = hashPrompt(doc("committed"));
    const recovered = await createPromptStore({ root: f.root }).save(f.target, {
      document: doc("after recovery"),
      expectedHash: current,
    });
    expect(recovered.ok).toBe(true);
    if (recovered.ok) expect(recovered.recovered).toBe(true);
    const rendered = await readFile(join(f.root, "prompt.rendered.md"), "utf8");
    expect(rendered).toBe(`${RENDERED_PROMPT_HEADER}after recovery\n`);
  });


  test("recovers an interrupted journal after its prompt directory is relocated", async () => {
    const root = await mkdtemp(join(tmpdir(), "prompt-store-move-"));
    roots.push(root);
    await mkdir(join(root, "old"));
    await writeFile(join(root, "old", "prompt.json"), canonicalizePrompt(doc("before")));
    const target = { promptPath: "old/prompt.json", declaredVariables: [] };
    const failed = await createPromptStore({
      root,
      failAfterCanonicalCommit: () => { throw new Error("stop after canonical"); },
    }).save(target, {
      document: doc("committed before move"),
      expectedHash: hashPrompt(doc("before")),
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.committed).toBe(true);
    await rename(join(root, "old"), join(root, "moved"));

    const afterMove = await createPromptStore({ root }).save(
      { promptPath: "moved/prompt.json", declaredVariables: [] },
      {
        document: doc("should not commit"),
        expectedHash: hashPrompt(doc("committed before move")),
        validate: () => ({ ok: false, errors: ["stop after recovery"] }),
      },
    );
    expect(afterMove.ok).toBe(false);
    expect(await readFile(join(root, "moved", "prompt.rendered.md"), "utf8")).toBe(
      `${RENDERED_PROMPT_HEADER}committed before move\n`,
    );
  });

  test("undo is revision guarded and scoped to the store root and prompt", async () => {
    const f = await fixture();
    const saved = await f.store.save(f.target, {
      document: doc("one"),
      expectedHash: hashPrompt(doc("before")),
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const second = await f.store.save(f.target, {
      document: doc("two"),
      expectedHash: saved.hash,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const guarded = await f.store.undo(f.target, {
      changeId: saved.changeId,
      expectedHash: second.hash,
    });
    expect(guarded.ok).toBe(false);
    if (!guarded.ok) expect(guarded.code).toBe("undo_conflict");
    const undone = await f.store.undo(f.target, {
      changeId: second.changeId,
      expectedHash: second.hash,
    });
    expect(undone.ok).toBe(true);
    if (undone.ok) expect(undone.hash).toBe(saved.hash);
  });

  test("confines traversal and symlinks for prompts, renders, and journals", async () => {
    const f = await fixture();
    const traversal = await f.store.read({ promptPath: "../prompt.json" });
    expect(traversal.ok).toBe(false);
    if (!traversal.ok) expect(traversal.code).toBe("invalid_path");

    await mkdir(join(f.root, "outside"));
    await symlink(join(f.root, "outside"), join(f.root, "linked"));
    const linked = await f.store.read({ promptPath: "linked/prompt.json" });
    expect(linked.ok).toBe(false);
    if (!linked.ok) expect(linked.code).toBe("invalid_path");

    await symlink(join(f.root, "outside", "render.md"), join(f.root, "evil.md"));
    const render = await f.store.save(
      { promptPath: "prompt.json", renderedPath: "evil.md" },
      { document: doc("x"), expectedHash: hashPrompt(doc("before")) },
    );
    expect(render.ok).toBe(false);
    if (!render.ok) expect(render.code).toBe("invalid_path");
  });



  test("does not split locks when an unrelated listener releases the prompt port", async () => {
    const f = await fixture();
    const { realpath } = await import("node:fs/promises");
    const promptFile = join(await realpath(f.root), "prompt.json");
    const key = createHash("sha256").update(promptFile).digest("hex");
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    const port = 10_000 + (Number.parseInt(key.slice(0, 8), 16) + uid) % 10_000;
    const blocker = createServer((socket) => socket.destroy());
    await new Promise<void>((resolveListen) => blocker.listen({ host: "127.0.0.1", port }, resolveListen));
    const expectedHash = hashPrompt(doc("before"));
    const writers = ["first", "second"].map((text) =>
      createPromptStore({ root: f.root, lockTimeoutMs: 2_000 }).save(f.target, {
        document: doc(text),
        expectedHash,
      }),
    );
    await Bun.sleep(50);
    await new Promise<void>((resolveClose) => blocker.close(() => resolveClose()));
    const outcomes = await Promise.all(writers);
    expect(outcomes.filter((result) => result.ok)).toHaveLength(1);
    expect(outcomes.filter((result) => !result.ok && result.code === "conflict")).toHaveLength(1);
  });

  test("recovers a stale PID lock safely under multiple contenders", async () => {
    const f = await fixture();
    const { realpath } = await import("node:fs/promises");
    const lockRoot = join(f.root, "locks");
    const promptFile = join(await realpath(f.root), "prompt.json");
    const key = createHash("sha256").update(promptFile).digest("hex");
    const lockDir = join(lockRoot, `${key}.lock`);
    await mkdir(lockDir, { recursive: true });
    await writeFile(
      join(lockDir, "owner.json"),
      JSON.stringify({
        version: 1,
        pid: 2147483647,
        processStartedAt: 0,
        nonce: "dead-owner",
        createdAt: 0,
        promptFile,
      }),
    );
    const expectedHash = hashPrompt(doc("before"));
    const outcomes = await Promise.all(
      ["a", "b", "c"].map((text) =>
        createPromptStore({ root: f.root, lockRoot, lockTimeoutMs: 2_000 }).save(f.target, {
          document: doc(text),
          expectedHash,
        }),
      ),
    );
    expect(outcomes.filter((result) => result.ok)).toHaveLength(1);
    expect(outcomes.filter((result) => !result.ok && result.code === "conflict")).toHaveLength(2);
  });

  test("rejects render overwrite and corrupt undo journals without changing canonical bytes", async () => {
    const f = await fixture();
    const before = await readFile(join(f.root, "prompt.json"), "utf8");
    const overwrite = await f.store.save(
      { promptPath: "prompt.json", renderedPath: "prompt.json" },
      { document: doc("lost"), expectedHash: hashPrompt(doc("before")) },
    );
    expect(overwrite.ok).toBe(false);
    expect(await readFile(join(f.root, "prompt.json"), "utf8")).toBe(before);

    const saved = await f.store.save(f.target, {
      document: doc("saved"),
      expectedHash: hashPrompt(doc("before")),
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const journal = join(f.root, ".prompt-kit", "changes", `${saved.changeId}.json`);
    const record = JSON.parse(await readFile(journal, "utf8"));
    record.beforeHash = "pk1-corrupt";
    await writeFile(journal, JSON.stringify(record));
    const undo = await f.store.undo(f.target, {
      changeId: saved.changeId,
      expectedHash: saved.hash,
    });
    expect(undo.ok).toBe(false);
    if (!undo.ok) expect(undo.code).toBe("storage_error");
  });

  test("folder-form prompts derive prompt/system.md", async () => {
    const root = await mkdtemp(join(tmpdir(), "prompt-store-folder-"));
    roots.push(root);
    await mkdir(join(root, "prompt"));
    await writeFile(join(root, "prompt", "prompt.json"), canonicalizePrompt(doc("folder")));
    const store = createPromptStore({ root });
    const result = await store.save(
      { promptPath: "prompt/prompt.json", declaredVariables: [] },
      { document: doc("saved"), expectedHash: hashPrompt(doc("folder")) },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.renderedPath).toBe("prompt/system.md");
  });
});
