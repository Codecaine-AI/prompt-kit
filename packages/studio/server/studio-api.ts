import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { pipeline } from "node:stream";
import { discoverPromptProjects, ensureDaemon } from "@codecaine-ai/prompt-kit-mcp";
import { createPromptStore } from "@codecaine-ai/prompt-kit-server";
import { Cause, Data, Effect, Exit, Schema } from "effect";
import { STUDIO_CATALOG_PATH, STUDIO_PROMPT_PATH } from "../src/shared/catalog-paths";
import type { StudioPrompt, StudioPromptDetail } from "../src/shared/studio-prompt";

/**
 * The studio's server half, a connect-style middleware that Vite mounts in
 * dev and preview (vite.config.ts):
 *
 *   GET /api/studio/prompts             the workspace catalog
 *   GET /api/studio/prompt?key=         one prompt's document
 *   *   /api/annotations*, /api/events  piped to the Prompt service
 *
 * The browser cannot call the Prompt service itself: the service wants its
 * bearer token and refuses other origins. The proxy adds the token here, on
 * the server, so it never reaches the page or a log. Bodies stream both ways
 * with no buffering, so the SSE event stream passes through live.
 */

const PromptService = Schema.Struct({
  url: Schema.mutableKey(Schema.String),
  token: Schema.mutableKey(Schema.String)
})
type PromptService = typeof PromptService.Type

export type StudioApiOptions = {
  /** Folder whose Prompt Kit catalog the studio lists. */
  workspace: string;
  /** Finds the running Prompt service. Defaults to starting it if needed. */
  service?: () => Promise<PromptService>;
};

export type { StudioPrompt, StudioPromptDetail };

/** A step of a studio request failed: catalog discovery or a prompt read. The runner answers 500. */
class StudioApiError extends Data.TaggedError("StudioApiError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** The Prompt service could not be found or started. The runner answers 502. */
class PromptServiceUnavailable extends Data.TaggedError("PromptServiceUnavailable")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** What a handled request answers: a JSON body, or a pipe to the Prompt service. */
type Reply =
  | { readonly _tag: "Json"; readonly status: number; readonly body: unknown }
  | { readonly _tag: "Proxy"; readonly service: PromptService; readonly upstream: URL };

const reply = (status: number, body: unknown): Reply => ({ _tag: "Json", status, body });

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

/** A Promise from an unported package, with its rejection as a StudioApiError. */
const attempt = <A>(evaluate: () => Promise<A>): Effect.Effect<A, StudioApiError> =>
  Effect.tryPromise({ try: evaluate, catch: (cause) => new StudioApiError({ message: messageOf(cause), cause }) });

type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

const STUDIO_PATHS = new Set<string>([STUDIO_CATALOG_PATH, STUDIO_PROMPT_PATH]);
/** The Prompt service's annotation and event routes (annotation-routes.ts), and nothing else. */
const PROXY_PATH = /^\/api\/(?:events|annotations(?:\/([A-Za-z0-9._~%-]+)\/(?:replies|resolve|thread))?)$/;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

const Route = Schema.Struct({
  kind: Schema.mutableKey(Schema.Literals(["studio", "proxy"])),
  path: Schema.mutableKey(Schema.String),
  search: Schema.mutableKey(Schema.String)
})
type Route = typeof Route.Type

/**
 * Reads the raw request target, before any URL parser can resolve `..` or
 * take a host from it. Only an origin-form target (`/path?query`) passes:
 * `//host/...` and `http://host/...` would otherwise name the upstream host.
 * Answers "reject" for any other target under /api/, and undefined for a
 * path that is not the studio's (Vite serves it).
 */
function route(target: string): Route | "reject" | undefined {
  if (!target.startsWith("/") || target.startsWith("//")) return "reject";
  const query = target.indexOf("?");
  const path = query === -1 ? target : target.slice(0, query);
  const search = query === -1 ? "" : target.slice(query);
  if (!path.startsWith("/api/")) return undefined;
  if (STUDIO_PATHS.has(path)) return { kind: "studio", path, search };
  const match = PROXY_PATH.exec(path);
  if (!match) return "reject";
  if (match[1] !== undefined && !isPlainSegment(match[1])) return "reject";
  return { kind: "proxy", path, search };
}

/** An annotation id that decodes to one ordinary path segment: never `.`, `..` or a slash. */
function isPlainSegment(raw: string): boolean {
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return false;
  }
  return id !== "." && id !== ".." && !/[/\\]/.test(id);
}

export function createStudioApi(options: StudioApiOptions): Middleware {
  const service = options.service ?? ensureDaemon;

  const catalog = attempt(() => discoverPromptProjects(options.workspace)).pipe(
    Effect.map((discovery) => discovery.projects.flatMap((project) => project.prompts.map((prompt) => ({
      target: prompt.target,
      entry: {
        key: `${project.id}/${prompt.id}`,
        projectId: project.id,
        projectName: project.name,
        root: project.root,
        id: prompt.id,
        title: prompt.title,
        promptPath: prompt.target.promptPath,
        declaredVariables: prompt.target.declaredVariables ?? [],
      } satisfies StudioPrompt,
    })))),
  );

  const handle = Effect.fn("studio.handle")(function* (method: string | undefined, target: Route) {
    const url = new URL(target.path + target.search, "http://studio.local");
    if (url.pathname === STUDIO_CATALOG_PATH && method === "GET") {
      return reply(200, { workspace: options.workspace, prompts: (yield* catalog).map(({ entry }) => entry) });
    }
    if (url.pathname === STUDIO_PROMPT_PATH && method === "GET") {
      const key = url.searchParams.get("key");
      const match = (yield* catalog).find(({ entry }) => entry.key === key);
      if (!match) return reply(404, { detail: "prompt not found in the catalog" });
      const { entry, target: promptTarget } = match;
      const read = yield* attempt(() =>
        createPromptStore({ root: entry.root }).read({
          promptPath: promptTarget.promptPath,
          ...(promptTarget.declaredVariables === undefined ? {} : { declaredVariables: promptTarget.declaredVariables }),
        }),
      );
      if (!read.ok) return reply(422, { detail: read.detail });
      return reply(200, {
        ...entry,
        declaredVariables: promptTarget.declaredVariables,
        document: read.document,
        hash: read.hash,
      } satisfies StudioPromptDetail);
    }
    if (target.kind === "studio") return reply(405, { detail: "method not allowed" });
    // The service serves any absolute root. The studio passes on only its own catalog's roots.
    const root = url.searchParams.get("root");
    if (url.pathname !== "/api/events" && !(yield* catalog).some(({ entry }) => entry.root === root)) {
      return reply(403, { detail: "root is not a project in the studio's catalog" });
    }
    const upstream = yield* Effect.tryPromise({
      try: service,
      catch: (cause) => new PromptServiceUnavailable({ message: `Prompt service is not available: ${messageOf(cause)}`, cause }),
    });
    // The service's own origin is the only host: the request contributes just the checked path and query.
    return { _tag: "Proxy", service: upstream, upstream: new URL(`${new URL(upstream.url).origin}${target.path}${target.search}`) } satisfies Reply;
  });

  /** The studio's one runner: it turns each handled request's Exit into the HTTP answer. */
  function answer(req: IncomingMessage, res: ServerResponse, exit: Exit.Exit<Reply, StudioApiError | PromptServiceUnavailable>): void {
    if (Exit.isSuccess(exit)) {
      const value = exit.value;
      if (value._tag === "Json") json(res, value.status, value.body);
      else proxy(req, res, value.service, value.upstream);
      return;
    }
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const error = Cause.squash(exit.cause);
    json(res, error instanceof PromptServiceUnavailable ? 502 : 500, { detail: messageOf(error) });
  }

  return (req, res, next) => {
    const target = route(req.url ?? "/");
    if (target === undefined) return next();
    if (target === "reject") return json(res, 404, { detail: "Not found" });
    // The proxy holds the token, so only the studio's own page may use it.
    if (!sameOrigin(req)) return json(res, 403, { detail: "Forbidden origin" });
    Effect.runFork(handle(req.method, target).pipe(
      Effect.exit,
      Effect.flatMap((exit) => Effect.sync(() => answer(req, res, exit))),
    ));
  };
}

/** A local Host header (no DNS rebinding) and, when present, an Origin that matches it. */
function sameOrigin(req: IncomingMessage): boolean {
  const host = req.headers.host;
  if (!host) return false;
  const hostname = new URL(`http://${host}`).hostname;
  if (!LOCAL_HOSTS.has(hostname)) return false;
  const origin = req.headers.origin;
  return origin === undefined || origin === `http://${host}`;
}

function proxy(req: IncomingMessage, res: ServerResponse, service: PromptService, upstream: URL): void {
  // Forward only what the routes read: never the browser's cookies, Origin or Host.
  const headers: Record<string, string> = { authorization: `Bearer ${service.token}`, accept: req.headers.accept ?? "*/*" };
  if (req.headers["content-type"]) headers["content-type"] = req.headers["content-type"];
  if (req.headers["content-length"]) headers["content-length"] = req.headers["content-length"];
  const proxyReq = httpRequest(upstream, { method: req.method, headers }, (proxyRes) => {
    const out: Record<string, string> = {};
    for (const name of ["content-type", "cache-control"]) {
      const value = proxyRes.headers[name];
      if (typeof value === "string") out[name] = value;
    }
    res.writeHead(proxyRes.statusCode ?? 502, out);
    // SSE: the headers go out now, then each frame as it arrives.
    res.flushHeaders();
    // A service that drops the connection closes the page's response too, so its EventSource reconnects.
    pipeline(proxyRes, res, () => {});
  });
  proxyReq.on("error", () => {
    if (res.headersSent) res.destroy();
    else json(res, 502, { detail: "Prompt service is not reachable" });
  });
  // The page closed or the EventSource disconnected: close the upstream too.
  res.on("close", () => proxyReq.destroy());
  req.pipe(proxyReq);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}
