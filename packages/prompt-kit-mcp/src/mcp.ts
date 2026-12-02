/**
 * The stdio MCP bridge. It forwards tools/list and each tool call to the shared local service (the daemon), which it
 * starts when none answers. Each request handler runs its Effect with the services the bridge was built with, so the
 * handlers read the same Config source as the program.
 */
import { version } from "../package.json";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListResourcesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema, RootsListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { newRunId } from "@codecaine-ai/action-log";
import { Config, Data, Effect, Option } from "effect";
import { messageOf } from "./errors";
import { MCP_INSTRUCTIONS } from "./instructions";
import { daemonFetchEffect, ensureDaemonEffect } from "./lifecycle";

/** The local service answered a request with an error, or the bridge could not reach it. */
class BridgeFailed extends Data.TaggedError("BridgeFailed")<{ readonly detail: string }> {
  override get message(): string { return this.detail; }
}
const fail = (detail: string) => Effect.fail(new BridgeFailed({ detail }));

/**
 * Who the bridge serves. The harness sets T3CODE_THREAD_ID and AI_AGENT (Claude Code under T3 Code; Codex sets
 * neither). An unset or empty variable is null.
 */
const HarnessIdentity = Config.all({
  threadId: Config.option(Config.String("T3CODE_THREAD_ID")),
  agent: Config.option(Config.String("AI_AGENT")),
});

const GUIDANCE_URI = "codecaine://prompts/guidance";

/**
 * Build the bridge for one workspace and connect it to stdio. Starts the local service when none answers. The service
 * can restart on a new port with a new token, so a request that gets no response or a 401 looks the service up again.
 */
const connectStdio = Effect.fn("mcp.connectStdio")(function* (initialWorkspace: string) {
  let state = yield* ensureDaemonEffect;
  const harness = yield* HarnessIdentity;
  const identity = { runId: newRunId(), threadId: Option.getOrNull(harness.threadId), agent: Option.getOrNull(harness.agent) };
  // The one runner of every request handler: the services this bridge was built with.
  const run = Effect.runPromiseWith(yield* Effect.context<never>());
  let workspace = resolve(initialWorkspace);
  let rootsReady: Promise<void> = Promise.resolve();
  const server = new Server({ name: "prompt-kit", version }, { capabilities: { tools: {}, resources: {} }, instructions: MCP_INSTRUCTIONS });
  /**
   * One request to the service. When it gets no response or a 401, re-read daemon.json (or start a service when none
   * answers) and send it once more. Any other response reached the service, so it is never sent again.
   */
  const send = Effect.fn("mcp.send")(function* (pathname: string, body?: unknown) {
    const first = yield* daemonFetchEffect(state, pathname, body).pipe(
      Effect.map((response): Response | null => response.status === 401 ? null : response),
      Effect.catchTag("DaemonUnreachable", () => Effect.succeed(null)),
    );
    if (first) return first;
    state = yield* ensureDaemonEffect;
    return yield* daemonFetchEffect(state, pathname, body);
  });
  const json = (response: Response) => Effect.tryPromise({ try: () => response.json() as Promise<any>, catch: (cause) => new BridgeFailed({ detail: messageOf(cause) }) });
  const call = Effect.fn("mcp.call")(function* (name: string, args: Record<string, unknown> = {}) {
    yield* Effect.tryPromise({ try: () => rootsReady, catch: (cause) => new BridgeFailed({ detail: messageOf(cause) }) });
    const response = yield* send("/rpc", { workspace, name, arguments: args, identity });
    if (!response.ok) return yield* fail(`Prompt service error: ${response.status}`);
    const result = yield* json(response);
    if (name === "prompts_discover" && !result.isError && typeof result.structuredContent?.workspace === "string") workspace = result.structuredContent.workspace;
    if (name === "prompts_capabilities" && !result.isError && typeof result.structuredContent?.scope?.workspace === "string") workspace = result.structuredContent.scope.workspace;
    return result;
  });
  const listTools = Effect.gen(function* () {
    const response = yield* send("/tools");
    if (!response.ok) return yield* fail("Prompt service unavailable");
    return yield* json(response);
  });
  const readGuidance = Effect.fn("mcp.readGuidance")(function* (uri: string) {
    if (uri !== GUIDANCE_URI) return yield* fail("Unknown resource");
    const result = yield* call("prompts_guidance");
    if (result.isError) return yield* fail(result.structuredContent?.detail ?? "Guidance unavailable");
    return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(result.structuredContent, null, 2) }] };
  });
  /** One file root from the client sets the workspace. A failed roots request keeps --workspace and prompts_discover. */
  const syncRoots = Effect.gen(function* () {
    if (!server.getClientCapabilities()?.roots) return;
    const roots = yield* Effect.tryPromise(() => server.listRoots());
    const fileRoots = roots.roots.filter(root => root.uri.startsWith("file:"));
    if (fileRoots.length === 1) workspace = resolve(fileURLToPath(fileRoots[0]!.uri));
  }).pipe(Effect.ignore);
  server.setRequestHandler(ListToolsRequestSchema, () => run(listTools));
  server.setRequestHandler(CallToolRequestSchema, request => run(call(request.params.name, request.params.arguments ?? {})));
  server.setRequestHandler(ListResourcesRequestSchema, () => ({ resources: [{ uri: GUIDANCE_URI, name: "prompt-authoring-guidance", description: "The guidance topic index: each topic with its size, its parts and the writes it unlocks. Read a topic with prompts_guidance.", mimeType: "application/json" }] }));
  server.setRequestHandler(ReadResourceRequestSchema, request => run(readGuidance(request.params.uri)));
  server.oninitialized = () => { rootsReady = run(syncRoots); };
  server.setNotificationHandler(RootsListChangedNotificationSchema, () => { rootsReady = run(syncRoots); return rootsReady; });
  yield* Effect.tryPromise({ try: () => server.connect(new StdioServerTransport()), catch: (cause) => new BridgeFailed({ detail: messageOf(cause) }) });
  return server;
});

/** Serve the bridge over stdio until the client disconnects: stdin ends or the transport closes. */
export const serveStdio = Effect.fn("mcp.serveStdio")(function* (initialWorkspace: string) {
  const server = yield* Effect.acquireRelease(
    connectStdio(initialWorkspace),
    (server) => Effect.tryPromise(() => server.close()).pipe(Effect.ignore),
  );
  yield* Effect.callback<void>((resume) => {
    const done = () => resume(Effect.void);
    if (process.stdin.readableEnded) return done();
    process.stdin.once("end", done);
    process.stdin.once("close", done);
    server.onclose = done;
    return Effect.sync(() => {
      process.stdin.off("end", done);
      process.stdin.off("close", done);
    });
  });
}, Effect.scoped);
