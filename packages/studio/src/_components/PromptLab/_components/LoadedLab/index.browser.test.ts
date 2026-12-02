// @vitest-environment node
/**
 * The Lab in the real studio page: the studio's Vite dev server on a free port in 4116-4119 over a
 * temp catalog, a stand-in Prompt service for the requests and the event stream, and Chromium.
 * An agent's change arrives as a server-sent event and reloads the prompt.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer as createHttpServer, type ServerResponse } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { PromptDocument } from "@codecaine-ai/prompt-kit";
import { chromium, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { expect, test } from "vitest";
import { studioViteConfig } from "../../../../../vite.config";

const CHROMIUM = join(homedir(), ".cache/ms-playwright/chromium-1248/chrome-linux64/chrome");
const DIAGNOSTIC = "Prompt references undeclared variable: name";

async function startStudio(workspace: string, service: string): Promise<{ studio: ViteDevServer; origin: string }> {
  for (let port = 4116; port <= 4119; port++) {
    const studio = await createServer({ ...studioViteConfig({ port, workspace }, async () => ({ url: service, token: "fixture-token" })), configFile: false, logLevel: "silent" });
    try {
      await studio.listen();
      return { studio, origin: `http://127.0.0.1:${port}` };
    } catch {
      await studio.close();
    }
  }
  throw new Error("No free port in 4116-4119 for the studio");
}

/** The Prompt service as the page sees it through the proxy: no requests, and an event stream the test writes to. */
async function startService() {
  const streams: Array<ServerResponse> = [];
  const server = createHttpServer((request, response) => {
    if (request.url?.startsWith("/api/annotations")) {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ annotations: [] }));
    } else if (request.url?.startsWith("/api/events")) {
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      response.write("event: connected\ndata: {}\n\n");
      streams.push(response);
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`,
    connected: () => streams.length > 0,
    publish: (change: unknown) => streams.forEach((stream) => stream.write(`data: ${JSON.stringify(change)}\n\n`)),
    close: () => new Promise<void>((closed) => {
      server.close(() => closed());
      server.closeAllConnections();
    }),
  };
}

test.each<{ scenario: string; variables: Array<string> | undefined; savedText: string; diagnostic: boolean }>([
  { scenario: "unchanged declarations and document", variables: undefined, savedText: "Dear friend", diagnostic: false },
  { scenario: "changed declarations and unchanged document", variables: [], savedText: "Dear friend", diagnostic: true },
  { scenario: "changed declarations and document", variables: [], savedText: "Hello friend", diagnostic: true },
])("the Lab reloads after an agent's change with $scenario", async ({ variables, savedText, diagnostic }) => {
  const workspace = await mkdtemp(join(tmpdir(), "studio-lab-browser-"));
  const writeManifest = (declarations: Array<string> | undefined) =>
    writeFile(join(workspace, "codecaine.prompts.json"), JSON.stringify({ name: "letters", standalonePrompts: [{ path: "letter.json", variables: declarations }] }));
  const writePrompt = (text: string) =>
    writeFile(join(workspace, "letter.json"), JSON.stringify({ kind: "prompt", schemaVersion: "prompt-kit/v1", id: "letter", nodes: [{ type: "paragraph", id: "body", content: [text] }] } satisfies PromptDocument));
  await writeManifest(undefined);
  await writePrompt("Dear friend");
  const service = await startService();
  const { studio, origin } = await startStudio(workspace, service.url);
  const browser = await chromium.launch({ executablePath: CHROMIUM });
  const errors: Array<string> = [];
  try {
    const { prompts } = (await (await fetch(`${origin}/api/studio/prompts`)).json()) as { prompts: Array<{ key: string; root: string; promptPath: string }> };
    const [entry] = prompts;
    if (!entry) throw new Error("No standalone prompt in the studio catalog");
    const page: Page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${origin}/p/${entry.key}`);

    const body = () => page.locator('[data-prompt-node-id="body"] [data-prompt-row-text]').first();
    const editor = () => page.getByRole("textbox").first();
    const enterDraft = async (text: string) => {
      await body().click();
      await editor().fill(text);
    };
    await expect.poll(() => body().textContent(), { timeout: 20_000 }).toBe("Dear friend");
    await expect.poll(() => service.connected(), { timeout: 10_000 }).toBe(true);

    await enterDraft("Dear {{name}}");
    // Unknown declarations: no diagnostic.
    expect(await page.getByText(DIAGNOSTIC).count()).toBe(0);

    if (variables !== undefined) await writeManifest(variables);
    if (savedText !== "Dear friend") await writePrompt(savedText);
    const reloaded = page.waitForResponse((response) => response.url().includes("/api/studio/prompt?"));
    service.publish({ root: entry.root, path: entry.promptPath, change: "replied" });
    expect((await reloaded).status()).toBe(200);

    if (savedText === "Dear friend") {
      // The same hash keeps the Lab and the draft in its editor.
      await expect.poll(() => editor().inputValue()).toBe("Dear {{name}}");
    } else {
      // A new revision mounts a fresh Lab on the saved text.
      await expect.poll(() => body().textContent(), { timeout: 10_000 }).toBe("Hello friend");
      await enterDraft("Hello {{name}}");
    }
    // In the DOM, as the React check read it: the details list may be folded.
    if (diagnostic) await page.getByText(DIAGNOSTIC).first().waitFor({ state: "attached", timeout: 10_000 });
    else {
      await page.waitForTimeout(300);
      expect(await page.getByText(DIAGNOSTIC).count()).toBe(0);
    }
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await studio.close();
    await service.close();
    await rm(workspace, { recursive: true, force: true });
  }
}, 60_000);
