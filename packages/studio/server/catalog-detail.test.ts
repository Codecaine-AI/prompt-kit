import { expect, test } from "bun:test";
import type { PromptDocument } from "@codecaine-ai/prompt-kit";
import { createPromptEditorModel } from "@codecaine-ai/prompt-kit/ui";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoadedPrompt, StudioPrompt } from "../src/shared/catalog";
import { createStudioApi } from "./studio-api";

function studioGet(workspace: string) {
  const api = createStudioApi({ workspace });
  return (url: string) => new Promise<Response>((resolve, reject) => {
    let status = 200;
    const request = { url, method: "GET", headers: { host: "localhost" } };
    const response = {
      writeHead(code: number) { status = code; },
      end(body: string) { resolve(new Response(body, { status })); },
    };
    api(request as IncomingMessage, response as unknown as ServerResponse, () => reject(new Error(url)));
  });
}

test("Studio opens a listed standalone prompt with unknown variable declarations", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "studio-detail-"));
  try {
    const document = { kind: "prompt", schemaVersion: "prompt-kit/v1", id: "letter",
      nodes: [{ type: "paragraph", id: "body", content: ["Dear {{name}}"] }] };
    await writeFile(join(workspace, "letter.json"), JSON.stringify(document));
    await writeFile(join(workspace, "codecaine.prompts.json"), JSON.stringify({
      name: "letters", standalonePrompts: [{ path: "letter.json" }],
    }));

    const get = studioGet(workspace);
    const listing = await (await get("/api/studio/prompts")).json();
    expect(listing.prompts).toHaveLength(1);
    const detail = await get("/api/studio/prompt?key=" + encodeURIComponent(listing.prompts[0].key));
    expect({ status: detail.status, body: await detail.json() }).toMatchObject({
      status: 200, body: { document },
    });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("Studio opens a stored fallback collision with its original anchor and revision", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "studio-detail-"));
  try {
    const bytes = await readFile(new URL(
      "../../prompt-kit-server/tests/fixtures/legacy-fallback-collision.json", import.meta.url,
    ), "utf8");
    const path = join(workspace, "prompt.json");
    await writeFile(path, bytes);
    await writeFile(join(workspace, "codecaine.prompts.json"), JSON.stringify({
      standalonePrompts: [{ path: "prompt.json", variables: ["subject", "inner"] }],
    }));

    const get = studioGet(workspace);
    const listing: { prompts: StudioPrompt[] } = await (await get("/api/studio/prompts")).json();
    const [entry] = listing.prompts;
    if (!entry) throw new Error("Stored prompt is missing from the catalog");
    const detail = await get("/api/studio/prompt?key=" + encodeURIComponent(entry.key));
    expect({ status: detail.status, body: await detail.json() }).toMatchObject({
      status: 200,
      body: {
        hash: "pk1-0599613a74423d84633743b6da7851c9225c0a1baab32fc41d503e2dd2a782ff",
        document: JSON.parse(bytes),
      },
    });
    expect(await readFile(path, "utf8")).toBe(bytes);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("Studio Lab accepts a typed variable when the standalone prompt omits declarations", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "studio-lab-validation-"));
  try {
    const document: PromptDocument = {
      kind: "prompt", schemaVersion: "prompt-kit/v1", id: "omitted",
      nodes: [{ type: "paragraph", id: "body", content: ["Dear ", { type: "variable", name: "name" }] }],
    };
    await writeFile(join(workspace, "omitted.json"), JSON.stringify(document));
    await writeFile(join(workspace, "empty.json"), JSON.stringify({ ...document, id: "empty" }));
    await writeFile(join(workspace, "codecaine.prompts.json"), JSON.stringify({
      name: "letters",
      standalonePrompts: [
        { path: "omitted.json" },
        { path: "empty.json", variables: [] },
      ],
    }));

    const get = studioGet(workspace);
    const listing: { prompts: StudioPrompt[] } = await (await get("/api/studio/prompts")).json();
    const emptyEntry = listing.prompts.find(({ id }) => id === "empty");
    const omittedEntry = listing.prompts.find(({ id }) => id === "omitted");
    if (!emptyEntry || !omittedEntry) throw new Error("Both standalone prompts must be listed");
    expect(omittedEntry.declaredVariables).toEqual([]);
    expect(emptyEntry.declaredVariables).toEqual([]);

    const empty = await get("/api/studio/prompt?key=" + encodeURIComponent(emptyEntry.key));
    expect(empty.status).toBe(422);
    expect((await empty.json()).detail).toContain("unknown_variable");

    const omitted = await get("/api/studio/prompt?key=" + encodeURIComponent(omittedEntry.key));
    expect(omitted.status).toBe(200);
    const detail: LoadedPrompt = await omitted.json();
    const lab = createPromptEditorModel(detail.document, {
      declaredVariables: detail.declaredVariables,
    });
    expect(lab.validation.diagnostics.map(({ code }) => code)).not.toContain("unknown_variable");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
