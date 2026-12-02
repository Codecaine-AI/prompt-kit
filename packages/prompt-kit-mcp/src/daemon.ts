import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server as NetServer } from "node:net";
import { mkdir, realpath, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { createPromptAnnotationFileStore, createPromptAnnotationRoutes, type PromptAnnotationFileStore } from "@codecaine-ai/prompt-kit-server";
import { ActionLog, newRunId } from "@codecaine-ai/action-log";
import { createInteractionService } from "./service";
import { implementationFingerprint, PACKAGE_ROOT, stateDirectory, writeDaemonState } from "./lifecycle";

/** One deterministic kernel-owned TCP port is the singleton lease for a canonical state directory. */
export function daemonLeasePort(canonicalStateDirectory: string): number {
  const word = createHash("sha256").update(canonicalStateDirectory).digest().readUInt32BE(0);
  return 20_000 + word % 20_000;
}

// TODO(port:A-FN): acquireDaemonLease: convertible: no await or throw in try, no runner in reach, no returned Promise
async function acquireDaemonLease(): Promise<NetServer> {
  const canonical = await realpath(stateDirectory());
  const port = daemonLeasePort(canonical);
  const lease = createServer(socket => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    const failed = (error: NodeJS.ErrnoException) => {
      lease.removeListener("listening", ready);
      reject(error.code === "EADDRINUSE"
        ? new Error(`A Prompt service already owns this state directory (singleton lease ${port}). Use start or mcp to connect.`)
        : error);
    };
    const ready = () => { lease.removeListener("error", failed); resolve(); };
    lease.once("error", failed);
    lease.once("listening", ready);
    lease.listen({ host: "127.0.0.1", port, exclusive: true });
  });
  return lease;
}

// TODO(port:A-FN): releaseDaemonLease: convertible: no await or throw in try, no runner in reach, no returned Promise
async function releaseDaemonLease(lease: NetServer) {
  if (!lease.listening) return;
  await new Promise<void>((resolve, reject) => lease.close(error => error ? reject(error) : resolve()));
}

const SERVER_NAME = "prompt-kit-mcp";
const daemonRunId = newRunId();
let actionLog: ActionLog | undefined;
/** Each task's pinned guidance snapshot, from its prompts_begin result, so every later call of the task carries it. */
const taskSnapshots = new Map<string, string>();

type Identity = { runId?: string; threadId?: string | null; agent?: string | null };

/** "ok", "refused" or "<n> findings". Error detail stays out, because validation text can echo the prompt payload. */
function resultSummary(result: any): string {
  // A failed prompts_check is an error result that still carries its findings, or only its blocking items.
  const data = result?.structuredContent ?? {};
  const count = (Array.isArray(data.findings) ? data.findings.length : 0) || (Array.isArray(data.blocking) ? data.blocking.length : 0);
  if (count) return `${count} findings`;
  return result?.isError ? "refused" : "ok";
}

/** Appends one action-log record for a finished call. A failed write never fails the call. */
function recordCall(body: { name: string; arguments?: any; identity?: Identity }, result: any) {
  try {
    actionLog ??= ActionLog.open();
    const identity = body.identity ?? {};
    const args = body.arguments ?? {};
    const runId = identity.runId || daemonRunId;
    const data = result?.structuredContent ?? {};
    if (body.name === "prompts_begin" && typeof args.thread_id === "string" && args.thread_id && !result?.isError) actionLog.bindThread(runId, args.thread_id);
    if (body.name === "prompts_begin" && !result?.isError && typeof data.task_id === "string" && typeof data.snapshot_id === "string") taskSnapshots.set(data.task_id, data.snapshot_id);
    const snapshotId = typeof data.snapshot_id === "string" ? data.snapshot_id : typeof args.task_id === "string" ? taskSnapshots.get(args.task_id) : undefined;
    actionLog.record({
      runId, threadId: identity.threadId || null, agent: identity.agent || SERVER_NAME, tool: body.name,
      target: typeof args.prompt_id === "string" && args.prompt_id ? args.prompt_id : "-",
      result: resultSummary(result), snapshotId: snapshotId ?? null, at: new Date(),
    });
  } catch (error) { console.error(`Action log write failed: ${error instanceof Error ? error.message : String(error)}`); }
}

// TODO(port:A-FN): handleRpc: it reads `arguments`
/** Runs one /rpc call against the service and logs it. */
export async function handleRpc(service: ReturnType<typeof createInteractionService>, body: { workspace: string; name: string; arguments?: any; identity?: Identity }) {
  const result = await service.call(body.workspace, body.name, body.arguments ?? {});
  recordCall(body, result);
  return result;
}

// TODO(port:A-FN): runDaemon: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
export async function runDaemon() {
  await mkdir(stateDirectory(), { recursive: true, mode: 0o700 });
  const lockPath = join(stateDirectory(), "daemon.lock");
  const lease = await acquireDaemonLease();
  let server: ReturnType<typeof Bun.serve> | undefined;
  let closing = false;
  try {
    // This file is diagnostic metadata only. The bound TCP lease is the authority.
    await writeFile(lockPath, String(process.pid), { mode: 0o600 });
    const token = randomBytes(32).toString("hex");
    const fingerprint = await implementationFingerprint();
    const service = createInteractionService();
    const startedAt = new Date().toISOString();
    // Prompt UI annotation routes and the request event stream, behind the same token.
    const annotationStores = new Map<string, PromptAnnotationFileStore>();
    const annotationRoutes = createPromptAnnotationRoutes((url) => {
      const root = url.searchParams.get("root");
      if (!root || !isAbsolute(root)) throw new Error("root query parameter must be an absolute project root");
      let store = annotationStores.get(root);
      if (!store) { store = createPromptAnnotationFileStore({ root }); annotationStores.set(root, store); }
      return store;
    });
    // TODO(port:A-CALLBACK): fetch: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 120, async fetch(request) {
    const url = new URL(request.url);
    if (url.hostname !== "127.0.0.1" || (request.headers.get("origin") && request.headers.get("origin") !== url.origin)) return new Response("Forbidden origin", { status: 403 });
    if (request.headers.get("authorization") !== `Bearer ${token}`) return new Response("Unauthorized", { status: 401 });
    try {
      if (url.pathname === "/health") return Response.json({ service: "codecaine-prompts", pid: process.pid, startedAt, packageRoot: PACKAGE_ROOT, fingerprint, ...service.stats() });
      if (url.pathname === "/shutdown" && request.method === "POST") { setTimeout(() => { void shutdown(); }, 100); return Response.json({ stopped: true }); }
      if (url.pathname === "/tools" && request.method === "GET") return Response.json({ tools: service.listTools() });
      if (url.pathname === "/rpc" && request.method === "POST") {
        const body = await request.json() as any;
        if (typeof body.workspace !== "string" || typeof body.name !== "string") return Response.json({ error: "workspace and name required" }, { status: 400 });
        return Response.json(await handleRpc(service, body));
      }
      const annotationResponse = await annotationRoutes(request);
      if (annotationResponse) return annotationResponse;
      return new Response("Not found", { status: 404 });
    } catch (error) { return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 }); }
    }});
    await writeDaemonState({ url: `http://127.0.0.1:${server.port}`, token, pid: process.pid, packageRoot: PACKAGE_ROOT, startedAt });
    console.error(`Codecaine Prompt service listening at http://127.0.0.1:${server.port}`);
    // TODO(port:A-CALLBACK): shutdown: it uses `server` where the rule cannot yield an Effect, and a runner must not run inside an Effect
    async function shutdown() {
      if (closing) return; closing = true; server?.stop(true);
      await unlink(join(stateDirectory(), "daemon.json")).catch(() => {});
      await releaseDaemonLease(lease).catch(() => {});
      await unlink(lockPath).catch(() => {});
      process.exit(0);
    }
    process.on("SIGTERM", () => void shutdown());
    process.on("SIGINT", () => void shutdown());
    return server;
  } catch (error) {
    server?.stop(true);
    await releaseDaemonLease(lease).catch(() => {});
    await unlink(lockPath).catch(() => {});
    throw error;
  }
}
