/**
 * The Play tests' studio: the real studio API (server/studio-api.ts) on a loopback port over a temp
 * catalog, the page's relative fetches sent to it, and the Prompt service's event stream as a
 * Queue the test publishes to. `/api/annotations` reads answer an empty list here, so no test
 * starts a Prompt service.
 */
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, Queue, Stream } from "effect";
import { createStudioApi } from "../../server/studio-api";
import { type PromptChange, PromptEvents } from "../shared/prompt-events";

/** A temp workspace with these files, removed when the scope closes. */
export const tempWorkspace = (files: Readonly<Record<string, unknown>>) =>
  Effect.acquireRelease(
    Effect.tryPromise(async () => {
      const workspace = await mkdtemp(join(tmpdir(), "studio-play-"));
      for (const [path, content] of Object.entries(files)) await writeFile(join(workspace, path), JSON.stringify(content));
      return workspace;
    }),
    (workspace) => Effect.promise(() => rm(workspace, { recursive: true, force: true })),
  );

/** Writes one JSON file into the workspace, as an agent or an editor would. */
export const writeJson = (workspace: string, path: string, content: unknown) =>
  Effect.tryPromise(() => writeFile(join(workspace, path), JSON.stringify(content)));

/**
 * Serves the studio API for `workspace` on a free loopback port, and sends the page's relative
 * fetches to it while the scope is open. Returns the URLs the page fetched, in order.
 */
export const serveStudio = (workspace: string) =>
  Effect.gen(function* () {
    const api = createStudioApi({ workspace });
    const server = createServer((request, response) => {
      if (request.method === "GET" && request.url?.startsWith("/api/annotations?")) {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ annotations: [] }));
        return;
      }
      api(request, response, () => response.writeHead(404).end());
    });
    yield* Effect.acquireRelease(
      Effect.tryPromise(async () => {
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
      }),
      () => Effect.promise(() => new Promise<void>((closed) => {
        server.close(() => closed());
        server.closeAllConnections();
      })),
    );
    const address = server.address();
    const origin = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
    const fetched: Array<string> = [];
    const original = globalThis.fetch;
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        globalThis.fetch = Object.assign(
          (input: string | URL | Request, init?: RequestInit) => {
            const url = new URL(input instanceof Request ? input.url : input, origin);
            fetched.push(`${url.pathname}${url.search}`);
            return original(url, init);
          },
          { preconnect: original.preconnect },
        );
      }),
      () => Effect.sync(() => {
        globalThis.fetch = original;
      }),
    );
    return { origin, fetched };
  });

/** PromptEvents with a Queue in place of the Prompt service's stream. */
export const testPromptEvents = Effect.gen(function* () {
  const queue = yield* Queue.unbounded<PromptChange>();
  return {
    layer: Layer.succeed(PromptEvents, { changes: Stream.fromQueue(queue) }),
    publish: (change: PromptChange) => Queue.offer(queue, change),
  };
});

/** A stand-in EventSource while the scope is open: the real PromptEvents Layer opens one, and the test host has none. */
export const stubEventSource = Effect.acquireRelease(
  Effect.sync(() => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
    Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class extends EventTarget { close() {} } });
    return original;
  }),
  (original) =>
    Effect.sync(() => {
      if (original) Object.defineProperty(globalThis, "EventSource", original);
      else Reflect.deleteProperty(globalThis, "EventSource");
    }),
);
