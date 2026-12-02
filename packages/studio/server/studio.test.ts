import { afterAll, beforeAll, expect, test } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { studioViteConfig } from "../vite.config";
import { createRemoteAnnotationStore } from "@codecaine-ai/prompt-kit/annotations";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ConfigProvider, Effect } from "effect";
import { CLI_PATH, PACKAGE_ROOT, readDaemonStateEffect, stopDaemonEffect } from "../../prompt-kit-mcp/src/lifecycle";

/**
 * Starts the real studio (its Vite dev server and the config of vite.config.ts)
 * on a temp catalog, with a real Prompt service in a temp state folder. The
 * test starts the service (prompt-kit-mcp's lifecycle tests cover the studio's
 * default, ensureDaemon) and hands it to the studio as its `service`.
 */
let workspace: string;
let stateDir: string;
let studio: ViteDevServer;
let origin: string;
const promptPath = "catalog/fixture/prompt/prompt.json";

/** A free port in 4116-4119, the studio's test range: the studio never starts on its default port in a test. */
async function freePort(): Promise<number> {
  for (let port = 4116; port <= 4119; port++) {
    const server = createNetServer();
    const free = await new Promise<boolean>((done) => {
      server.once("error", () => done(false));
      server.listen(port, "127.0.0.1", () => done(true));
    });
    if (free) {
      await new Promise<void>((done) => server.close(() => done()));
      return port;
    }
  }
  throw new Error("No free port in 4116-4119 for the studio");
}

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), "prompt-studio-workspace-"));
  stateDir = await mkdtemp(join(tmpdir(), "prompt-studio-state-"));
  await mkdir(join(workspace, "catalog", "fixture", "prompt"), { recursive: true });
  await writeFile(join(workspace, "codecaine.prompts.json"), JSON.stringify({ name: "fixture-project", catalogRoots: ["catalog"] }));
  await writeFile(join(workspace, "catalog", "fixture", "agent.json"), JSON.stringify({ variables: {} }));
  await writeFile(join(workspace, promptPath), JSON.stringify({
    kind: "prompt", schemaVersion: "prompt-kit/v1", id: "fixture",
    nodes: [{ type: "paragraph", id: "body", content: ["Say hello."] }],
  }));
  // The Prompt service in a temp state folder: the child gets the folder in its own environment,
  // and this process reads the service's state through the folder's Config.
  const start = Bun.spawn([process.execPath, CLI_PATH, "start"], {
    cwd: PACKAGE_ROOT,
    env: { ...getDefaultEnvironment(), CODECAINE_PROMPTS_STATE_DIR: stateDir },
    stdout: "ignore",
    stderr: "pipe",
  });
  if (await start.exited !== 0) throw new Error(`Prompt service did not start: ${await new Response(start.stderr).text()}`);
  const state = await Effect.runPromise(withStateDir(readDaemonStateEffect));
  if (!state) throw new Error("Prompt service wrote no daemon.json");
  const port = await freePort();
  studio = await createServer({
    ...studioViteConfig({ port, workspace }, async () => ({ url: state.url, token: state.token })),
    configFile: false,
    logLevel: "silent",
  });
  await studio.listen();
  origin = `http://127.0.0.1:${port}`;
}, 30_000);

afterAll(async () => {
  await studio?.close();
  await Effect.runPromise(withStateDir(stopDaemonEffect)).catch(() => {});
  await Bun.sleep(150);
  await rm(workspace, { recursive: true, force: true });
  await rm(stateDir, { recursive: true, force: true });
});

/** The test's state folder as the Prompt service's Config. */
function withStateDir<A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> {
  return effect.pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ CODECAINE_PROMPTS_STATE_DIR: stateDir })));
}

const fixtureEntry = async () => {
  const { prompts } = (await (await fetch(`${origin}/api/studio/prompts`)).json()) as { prompts: Array<{ key: string; root: string; promptPath: string }> };
  return prompts[0]!;
};

test("a request filed through the studio comes back after a fresh load, and resolves", async () => {
  const entry = await fixtureEntry();
  expect(entry.promptPath).toBe(promptPath);
  const loaded = (await (await fetch(`${origin}/api/studio/prompt?key=${encodeURIComponent(entry.key)}`)).json()) as { document: { id: string } };
  expect(loaded.document.id).toBe("fixture");

  const errors: Error[] = [];
  const options = { baseUrl: origin, promptPath, root: entry.root, onError: (error: Error) => errors.push(error) };
  const filing = createRemoteAnnotationStore(options);
  await filing.load();
  const filed = filing.add({ target: { kind: "prompt-node", docId: "fixture", nodeId: "body" } as never, body: "Say goodbye.", intent: "agent-request" as never, author: "ford" });
  await filing.flush();

  // A new store is what the page builds after a reload.
  const reloaded = createRemoteAnnotationStore(options);
  await reloaded.load();
  expect(reloaded.list().map(({ id, body, status }) => ({ id, body, status }))).toEqual([{ id: filed.id, body: "Say goodbye.", status: "open" }]);

  reloaded.resolve(filed.id, "Done.");
  await reloaded.flush();
  const again = createRemoteAnnotationStore(options);
  await again.load();
  expect(again.list()[0]).toMatchObject({ id: filed.id, status: "resolved", resolution: "Done." });
  expect(errors).toEqual([]);
}, 20_000);

test("the event stream reaches the page frame by frame through the proxy", async () => {
  const entry = await fixtureEntry();
  const controller = new AbortController();
  const response = await fetch(`${origin}/api/events`, { signal: controller.signal });
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const nextFrame = async () => decoder.decode((await reader.read()).value);
  try {
    // The stream is still open: a buffering proxy would hold this frame until the end.
    expect(await nextFrame()).toContain("event: connected");
    const store = createRemoteAnnotationStore({ baseUrl: origin, promptPath, root: entry.root });
    store.add({ target: { kind: "prompt-node", docId: "fixture", nodeId: "body" } as never, body: "Live?", intent: "agent-request" as never, author: "ford" });
    let text = "";
    while (!text.includes('"change":"created"')) text += await nextFrame();
    expect(text).toContain(promptPath);
    await store.flush();
  } finally {
    controller.abort();
  }
}, 20_000);

test("the proxy serves only the studio's own page and catalog", async () => {
  const entry = await fixtureEntry();
  const list = (root: string, headers: Record<string, string> = {}) =>
    fetch(`${origin}/api/annotations?path=${encodeURIComponent(promptPath)}&root=${encodeURIComponent(root)}`, { headers });
  expect((await list(entry.root)).status).toBe(200);
  expect((await list(entry.root, { origin: "http://evil.example" })).status).toBe(403);
  expect((await list(tmpdir())).status).toBe(403);
});
