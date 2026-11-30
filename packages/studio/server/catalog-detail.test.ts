import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStudioApi } from "./studio-api";

test("Studio opens a listed standalone prompt with unknown variable declarations", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "studio-detail-"));
  try {
    const document = { kind: "prompt", schemaVersion: "prompt-kit/v1", id: "letter",
      nodes: [{ type: "paragraph", id: "body", content: ["Dear {{name}}"] }] };
    await writeFile(join(workspace, "letter.json"), JSON.stringify(document));
    await writeFile(join(workspace, "codecaine.prompts.json"), JSON.stringify({
      name: "letters", standalonePrompts: [{ path: "letter.json" }],
    }));

    const api = createStudioApi({ workspace });
    function get(url: string) {
      return new Promise<Response>((resolve, reject) => {
        let status = 200;
        const request = { url, method: "GET", headers: { host: "localhost" } };
        const response = {
          writeHead(code: number) { status = code; },
          end(body: string) { resolve(new Response(body, { status })); },
        };
        api(request as IncomingMessage, response as unknown as ServerResponse, () => reject(new Error(url)));
      });
    }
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
