import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, cleanup, render, within } from "@testing-library/react";
import { expect, test } from "bun:test";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "../src/App";
import { createStudioApi } from "./studio-api";

test.each([
  { id: "draft", title: "Draft letter", body: "A draft for the editor." },
  { id: "café", title: "Café letter", body: "A note for the café." },
])("marks the opened $title current in the catalog", async ({ id, title, body }) => {
  const workspace = await mkdtemp(join(tmpdir(), "studio-sidebar-"));
  const api = createStudioApi({ workspace });
  const server = createServer((request, response) => {
    // The annotation service is outside the catalog and prompt detail flow.
    if (request.url?.startsWith("/api/annotations?")) {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ annotations: [] }));
      return;
    }
    api(request, response, () => response.writeHead(404).end());
  });
  try {
    await writeFile(join(workspace, "codecaine.prompts.json"), JSON.stringify({
      name: "Letters",
      standalonePrompts: [{ id, path: "letter.json" }],
    }));
    await writeFile(join(workspace, "letter.json"), JSON.stringify({
      kind: "prompt",
      schemaVersion: "prompt-kit/v1",
      id: "letter",
      title,
      nodes: [{ type: "paragraph", id: "body", content: [body] }],
    }));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Studio did not start on loopback");

    const origin = `http://127.0.0.1:${address.port}`;
    GlobalRegistrator.register({ url: origin });
    const originalFetch = globalThis.fetch;
    const originalEventSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
    try {
      globalThis.fetch = Object.assign(
        (input: string | URL | Request, init?: RequestInit) =>
          Bun.fetch(typeof input === "string" ? new URL(input, origin) : input, init),
        Bun.fetch,
      );
      Object.defineProperty(globalThis, "EventSource", {
        value: class extends EventTarget { close() {} },
        configurable: true,
      });

      const catalog = render(<App />);
      const navigation = await catalog.findByRole("navigation", { name: "Letters" });
      const link = within(navigation).getByRole<HTMLAnchorElement>("link", { name: title });

      // Studio uses full-page navigation. Remount at the selected anchor's URL.
      window.history.pushState(null, "", link.href);
      catalog.unmount();
      const opened = render(<App />);
      await opened.findByRole("heading", { level: 1, name: title });
      await within(opened.getByRole("main")).findByText(body, { exact: true });
      const current = within(opened.getByRole("navigation", { name: "Letters" })).getByRole("link", { name: title });
      expect(current.getAttribute("aria-current")).toBe("page");
    } finally {
      await act(async () => { cleanup(); });
      globalThis.fetch = originalFetch;
      if (originalEventSource) Object.defineProperty(globalThis, "EventSource", originalEventSource);
      else Reflect.deleteProperty(globalThis, "EventSource");
      await GlobalRegistrator.unregister();
    }
  } finally {
    server.close();
    server.closeAllConnections();
    await rm(workspace, { recursive: true, force: true });
  }
});
