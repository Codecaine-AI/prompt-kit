import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server as NetServer } from "node:net";
import { mkdir, realpath, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { createPromptAnnotationFileStore, createPromptAnnotationRoutes, type PromptAnnotationFileStore } from "@codecaine-ai/prompt-kit-server";
import { ActionLog, defaultPath, newRunId } from "@codecaine-ai/action-log";
import { Config, Console, Data, Effect, Option } from "effect";
import { messageOf } from "./errors";
import { makeInteractionService, type InteractionService } from "./service";
import { DaemonError, implementationFingerprintEffect, PACKAGE_ROOT, StateDirectory, writeDaemonState } from "./lifecycle";

/** One deterministic kernel-owned TCP port is the singleton lease for a canonical state directory. */
export function daemonLeasePort(canonicalStateDirectory: string): number {
  const word = createHash("sha256").update(canonicalStateDirectory).digest().readUInt32BE(0);
  return 20_000 + word % 20_000;
}

const io = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new DaemonError({ detail: messageOf(cause) }) });

const acquireDaemonLease = Effect.fn("daemon.acquireLease")(function* (directory: string) {
  const canonical = yield* io(() => realpath(directory));
  const port = daemonLeasePort(canonical);
  const lease = createServer(socket => socket.destroy());
  yield* Effect.callback<void, DaemonError>((resume) => {
    const failed = (error: NodeJS.ErrnoException) => {
      lease.removeListener("listening", ready);
      resume(Effect.fail(new DaemonError({ detail: error.code === "EADDRINUSE"
        ? `A Prompt service already owns this state directory (singleton lease ${port}). Use start or mcp to connect.`
        : error.message })));
    };
    const ready = () => { lease.removeListener("error", failed); resume(Effect.void); };
    lease.once("error", failed);
    lease.once("listening", ready);
    lease.listen({ host: "127.0.0.1", port, exclusive: true });
  });
  return lease;
});

const releaseDaemonLease = (lease: NetServer) => lease.listening
  ? Effect.callback<void, DaemonError>((resume) => { lease.close(error => resume(error ? Effect.fail(new DaemonError({ detail: error.message })) : Effect.void)); })
  : Effect.void;

const SERVER_NAME = "prompt-kit-mcp";
const daemonRunId = newRunId();
/** The open action log of each path. The daemon opens its log once. */
const actionLogs = new Map<string, ActionLog>();
/** Each task's pinned guidance snapshot, from its prompts_begin result, so every later call of the task carries it. */
const taskSnapshots = new Map<string, string>();
/** CODECAINE_ACTION_LOG moves the action log, else the action log's own default path. */
const ActionLogPath = Config.option(Config.String("CODECAINE_ACTION_LOG"));

type Identity = { runId?: string; threadId?: string | null; agent?: string | null };
type RpcBody = { workspace: string; name: string; arguments?: any; identity?: Identity };

/** An action log record was not written. The call still returns its result. */
class ActionLogWriteFailed extends Data.TaggedError("ActionLogWriteFailed")<{ readonly detail: string }> {
  override get message(): string { return this.detail; }
}

/** "ok", "refused" or "<n> findings". Error detail stays out, because validation text can echo the prompt payload. */
function resultSummary(result: any): string {
  // A failed prompts_check is an error result that still carries its findings, or only its blocking items.
  const data = result?.structuredContent ?? {};
  const count = (Array.isArray(data.findings) ? data.findings.length : 0) || (Array.isArray(data.blocking) ? data.blocking.length : 0);
  if (count) return `${count} findings`;
  return result?.isError ? "refused" : "ok";
}

/** Appends one action-log record for a finished call. A failed write never fails the call. */
const recordCall = Effect.fn("daemon.recordCall")(function* (body: RpcBody, result: any) {
  const path = Option.getOrElse(yield* ActionLogPath, () => defaultPath({}));
  yield* Effect.try({
    try: () => {
      const log = actionLogs.get(path) ?? ActionLog.open({ path });
      actionLogs.set(path, log);
      const identity = body.identity ?? {};
      const args = body.arguments ?? {};
      const runId = identity.runId || daemonRunId;
      const data = result?.structuredContent ?? {};
      if (body.name === "prompts_begin" && typeof args.thread_id === "string" && args.thread_id && !result?.isError) log.bindThread(runId, args.thread_id);
      if (body.name === "prompts_begin" && !result?.isError && typeof data.task_id === "string" && typeof data.snapshot_id === "string") taskSnapshots.set(data.task_id, data.snapshot_id);
      const snapshotId = typeof data.snapshot_id === "string" ? data.snapshot_id : typeof args.task_id === "string" ? taskSnapshots.get(args.task_id) : undefined;
      log.record({
        runId, threadId: identity.threadId || null, agent: identity.agent || SERVER_NAME, tool: body.name,
        target: typeof args.prompt_id === "string" && args.prompt_id ? args.prompt_id : "-",
        result: resultSummary(result), snapshotId: snapshotId ?? null, at: new Date(),
      });
    },
    catch: (cause) => new ActionLogWriteFailed({ detail: messageOf(cause) }),
  }).pipe(Effect.catchTag("ActionLogWriteFailed", (error) => Console.error(`Action log write failed: ${error.message}`)));
});

/** Runs one /rpc call against the service and logs it. */
export const handleRpcEffect = Effect.fn("daemon.handleRpc")(function* (service: InteractionService, body: RpcBody) {
  const result = yield* service.callEffect(body.workspace, body.name, body.arguments ?? {});
  yield* recordCall(body, result);
  return result;
});

/** Promise facade of handleRpcEffect: Config comes from the process environment. */
export function handleRpc(service: InteractionService, body: RpcBody) {
  return Effect.runPromise(handleRpcEffect(service, body));
}

/** The annotation request's root query parameter is missing or relative. */
class AnnotationRootInvalid extends Data.TaggedError("AnnotationRootInvalid")<{}> {
  override get message(): string { return "root query parameter must be an absolute project root"; }
}

/**
 * The local service: one authenticated loopback HTTP server over one interaction service. It owns the state
 * directory through a TCP lease, and it serves until /shutdown or an interrupt. Its finalizers stop the server,
 * remove daemon.json, release the lease and remove daemon.lock.
 */
export const runDaemon = Effect.gen(function* () {
  const directory = yield* StateDirectory;
  yield* io(() => mkdir(directory, { recursive: true, mode: 0o700 }));
  const lockPath = join(directory, "daemon.lock");
  yield* Effect.acquireRelease(acquireDaemonLease(directory), (lease) => releaseDaemonLease(lease).pipe(
    Effect.ignore,
    Effect.andThen(Effect.tryPromise(() => unlink(lockPath)).pipe(Effect.ignore)),
  ));
  // This file is diagnostic metadata only. The bound TCP lease is the authority.
  yield* io(() => writeFile(lockPath, String(process.pid), { mode: 0o600 }));
  const token = randomBytes(32).toString("hex");
  const fingerprint = yield* implementationFingerprintEffect;
  const service = yield* makeInteractionService();
  const startedAt = new Date().toISOString();
  // The runners of every request and route callback: the services this program runs with.
  const context = yield* Effect.context<never>();
  const run = Effect.runPromiseWith(context);
  const runSync = Effect.runSyncWith(context);
  // Prompt UI annotation routes and the request event stream, behind the same token.
  const annotationStores = new Map<string, PromptAnnotationFileStore>();
  const annotationStoreFor = (url: URL) => {
    const root = url.searchParams.get("root");
    if (!root || !isAbsolute(root)) return Effect.fail(new AnnotationRootInvalid());
    let store = annotationStores.get(root);
    if (!store) { store = createPromptAnnotationFileStore({ root }); annotationStores.set(root, store); }
    return Effect.succeed(store);
  };
  // The routes answer 400 when the store callback throws, so the callback runs its Effect synchronously.
  const annotationRoutes = createPromptAnnotationRoutes((url) => runSync(annotationStoreFor(url)));
  let requestShutdown = () => {};
  const respond = (request: Request) => Effect.gen(function* () {
    const url = new URL(request.url);
    if (url.hostname !== "127.0.0.1" || (request.headers.get("origin") && request.headers.get("origin") !== url.origin)) return new Response("Forbidden origin", { status: 403 });
    if (request.headers.get("authorization") !== `Bearer ${token}`) return new Response("Unauthorized", { status: 401 });
    if (url.pathname === "/health") return Response.json({ service: "codecaine-prompts", pid: process.pid, startedAt, packageRoot: PACKAGE_ROOT, fingerprint, ...service.stats() });
    if (url.pathname === "/shutdown" && request.method === "POST") { setTimeout(() => requestShutdown(), 100); return Response.json({ stopped: true }); }
    if (url.pathname === "/tools" && request.method === "GET") return Response.json({ tools: service.listTools() });
    if (url.pathname === "/rpc" && request.method === "POST") {
      const body = yield* io(() => request.json() as Promise<any>);
      if (typeof body.workspace !== "string" || typeof body.name !== "string") return Response.json({ error: "workspace and name required" }, { status: 400 });
      return Response.json(yield* handleRpcEffect(service, body));
    }
    const annotationResponse = yield* io(() => annotationRoutes(request));
    if (annotationResponse) return annotationResponse;
    return new Response("Not found", { status: 404 });
  }).pipe(
    Effect.catch((error) => Effect.succeed(Response.json({ error: error.message }, { status: 500 }))),
    Effect.catchDefect((defect) => Effect.succeed(Response.json({ error: messageOf(defect) }, { status: 500 }))),
  );
  const server = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 120, fetch: (request) => run(respond(request)) })),
    (server) => Effect.tryPromise(() => server.stop(true)).pipe(
      Effect.ignore,
      Effect.andThen(Effect.tryPromise(() => unlink(join(directory, "daemon.json"))).pipe(Effect.ignore)),
    ),
  );
  yield* writeDaemonState({ url: `http://127.0.0.1:${server.port}`, token, pid: process.pid, packageRoot: PACKAGE_ROOT, startedAt });
  yield* Console.error(`Codecaine Prompt service listening at http://127.0.0.1:${server.port}`);
  yield* Effect.callback<void>((resume) => { requestShutdown = () => resume(Effect.void); });
}).pipe(Effect.scoped);
