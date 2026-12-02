import { version } from "../package.json";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListResourcesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema, RootsListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { identityFromEnv, newRunId } from "@codecaine-ai/action-log";
import { MCP_INSTRUCTIONS } from "./instructions";
import { daemonFetch, ensureDaemon } from "./lifecycle";

// TODO(port:A-FN): startMcp: convertible: no await or throw in try, no runner in reach, no returned Promise
export async function startMcp(initialWorkspace: string) {
  const state = await ensureDaemon();
  const identity = { runId: newRunId(), ...identityFromEnv() };
  let workspace = resolve(initialWorkspace);
  let rootsReady: Promise<void> = Promise.resolve();
  const server = new Server({ name: "prompt-kit", version }, { capabilities: { tools: {}, resources: {} }, instructions: MCP_INSTRUCTIONS });
  // TODO(port:A-CALLBACK): call: it reads `arguments`
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    await rootsReady;
    const response = await daemonFetch(state, "/rpc", { workspace, name, arguments: args, identity });
    if (!response.ok) throw new Error(`Prompt service error: ${response.status}`);
    const result = await response.json() as any;
    if (name === "prompts_discover" && !result.isError && typeof result.structuredContent?.workspace === "string") workspace = result.structuredContent.workspace;
    if (name === "prompts_capabilities" && !result.isError && typeof result.structuredContent?.scope?.workspace === "string") workspace = result.structuredContent.scope.workspace;
    return result;
  };
  // TODO(port:A-CALLBACK): setRequestHandler callback: it returns `response.json() as any`, which may be a Promise
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const response = await daemonFetch(state, "/tools");
    if (!response.ok) throw new Error("Prompt service unavailable");
    return response.json() as any;
  });
  // TODO(port:A-CALLBACK): setRequestHandler callback: it reads `arguments`
  server.setRequestHandler(CallToolRequestSchema, async request => call(request.params.name, request.params.arguments ?? {}));
  // TODO(port:A-CALLBACK): setRequestHandler callback: it sits inside a ported function, and a runner must not run inside an Effect
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [{ uri: "codecaine://prompts/guidance", name: "prompt-authoring-guidance", description: "The guidance topic index: each topic with its size, its parts and the writes it unlocks. Read a topic with prompts_guidance.", mimeType: "application/json" }] }));
  // TODO(port:A-CALLBACK): setRequestHandler callback: it sits inside a ported function, and a runner must not run inside an Effect
  server.setRequestHandler(ReadResourceRequestSchema, async request => {
    if (request.params.uri !== "codecaine://prompts/guidance") throw new Error("Unknown resource");
    const result = await call("prompts_guidance");
    if (result.isError) throw new Error(result.structuredContent?.detail ?? "Guidance unavailable");
    return { contents: [{ uri: request.params.uri, mimeType: "application/json", text: JSON.stringify(result.structuredContent, null, 2) }] };
  });
  // TODO(port:A-CALLBACK): syncRoots: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  const syncRoots = async () => {
    if (!server.getClientCapabilities()?.roots) return;
    try {
      const roots = await server.listRoots();
      const fileRoots = roots.roots.filter(root => root.uri.startsWith("file:"));
      if (fileRoots.length === 1) workspace = resolve(fileURLToPath(fileRoots[0]!.uri));
    } catch { /* explicit --workspace and prompts_discover remain available */ }
  };
  server.oninitialized = () => { rootsReady = syncRoots(); };
  // TODO(port:A-CALLBACK): setNotificationHandler callback: it sits inside a ported function, and a runner must not run inside an Effect
  server.setNotificationHandler(RootsListChangedNotificationSchema, async () => { rootsReady = syncRoots(); await rootsReady; });
  await server.connect(new StdioServerTransport());
  return server;
}
