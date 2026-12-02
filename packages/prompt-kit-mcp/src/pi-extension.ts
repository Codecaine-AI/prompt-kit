import { version } from "../package.json";
import { Data, Effect } from "effect";
import { messageOf } from "./errors";
import { MCP_INSTRUCTIONS } from "./instructions";
/** pi has no built-in MCP client. This extension exposes the server's real schemas. */
export interface PiLaunchConfig { command: string; args: string[] }
interface ToolSchema { name: string; description?: string | undefined; inputSchema: Record<string, unknown> }
interface ToolResult { content: Array<Record<string, unknown>>; isError?: boolean | undefined; structuredContent?: unknown }
export interface BridgeConnection {
  listTools(params?: { cursor?: string }): Promise<{ tools: ToolSchema[]; nextCursor?: string | undefined }>;
  callTool(params: { name: string; arguments: Record<string, unknown> }, options?: { signal?: AbortSignal | undefined }): Promise<ToolResult>;
  close(): Promise<void>;
}
export interface PiContext { cwd: string; ui?: { notify(message: string, level?: "info" | "warning" | "error"): void } }
interface PiTool {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(id: string, params: Record<string, unknown>, signal?: AbortSignal, onUpdate?: unknown, ctx?: PiContext): Promise<{ content: Array<Record<string, unknown>>; details: unknown }>;
}
/** Structural types keep the bridge independent of pi's package rename/version. */
export interface PiExtensionAPI {
  on(event: "session_start" | "session_shutdown" | "before_agent_start", callback: (event: Record<string, unknown>, ctx: PiContext) => Promise<unknown>): void;
  registerTool(tool: PiTool): void;
}

/** The bridge could not connect, list or call. pi shows the message. */
export class PiBridgeError extends Data.TaggedError("PiBridgeError")<{ readonly detail: string }> {
  override get message(): string { return this.detail; }
}
const fail = (detail: string) => Effect.fail(new PiBridgeError({ detail }));
const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new PiBridgeError({ detail: messageOf(cause) }) });

/** Start the stdio MCP server for `cwd` and connect a client to it. A failed connect closes the transport. */
const connectEffect = Effect.fn("pi.connect")(function* (config: PiLaunchConfig, cwd: string) {
  const [{ Client }, { StdioClientTransport }] = yield* attempt(() => Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"),
    import("@modelcontextprotocol/sdk/client/stdio.js"),
  ]));
  const transport = new StdioClientTransport({ command: config.command, args: [...config.args, "--workspace", cwd], cwd, stderr: "inherit" });
  const client = new Client({ name: "codecaine-pi", version });
  yield* attempt(() => client.connect(transport, { timeout: 30_000 })).pipe(
    Effect.tapError(() => attempt(() => transport.close()).pipe(Effect.ignore)),
  );
  const connection: BridgeConnection = {
    listTools: (params) => client.listTools(params),
    callTool: async (params, options) => await client.callTool(params, undefined, { ...(options?.signal ? { signal: options.signal } : {}), timeout: 120_000 }) as ToolResult,
    close: () => client.close(),
  };
  return connection;
});

/** pi's API takes Promise callbacks, so each callback runs its own Effect. */
const connect = (config: PiLaunchConfig, cwd: string): Promise<BridgeConnection> => Effect.runPromise(connectEffect(config, cwd));

export function createPiExtension(config: PiLaunchConfig, connectClient = connect) {
  return (pi: PiExtensionAPI) => {
    let connection: BridgeConnection | undefined;
    const close = Effect.suspend(() => {
      const previous = connection;
      connection = undefined;
      return previous ? attempt(() => previous.close()) : Effect.void;
    });
    /** One registered tool: it forwards the call, and an MCP error result fails in pi. */
    const execute = (name: string, params: Record<string, unknown>, signal: AbortSignal | undefined) => Effect.gen(function* () {
      const current = connection;
      if (!current) return yield* fail("Prompt Kit is disconnected. Run /reload to reconnect.");
      const result = yield* attempt(() => current.callTool({ name, arguments: params }, { signal }));
      const content = result.content.map((item) => item.type === "text" || item.type === "image" ? item : { type: "text", text: JSON.stringify(item) });
      if (result.isError) return yield* fail(content.map((item) => item.text ?? JSON.stringify(item)).join("\n"));
      return { content, details: result.structuredContent ?? {} };
    });
    const start = (ctx: PiContext) => Effect.gen(function* () {
      // Each registered tool's runner: the services this session started with.
      const run = Effect.runPromiseWith(yield* Effect.context<never>());
      yield* close;
      const opened = yield* attempt(() => connectClient(config, ctx.cwd));
      connection = opened;
      let cursor: string | undefined;
      const seenCursors = new Set<string>();
      do {
        const after = cursor;
        const page = yield* attempt(() => opened.listTools(after ? { cursor: after } : undefined));
        for (const tool of page.tools) {
          pi.registerTool({
            name: tool.name,
            label: `Prompt Kit ${tool.name}`,
            description: tool.description ?? tool.name,
            parameters: tool.inputSchema,
            execute: (_id, params, signal) => run(execute(tool.name, params, signal)),
          });
        }
        cursor = page.nextCursor;
        if (cursor && seenCursors.has(cursor)) return yield* fail("Prompt Kit returned a repeated tools cursor");
        if (cursor) seenCursors.add(cursor);
      } while (cursor);
    }).pipe(Effect.tapError((error) => close.pipe(
      Effect.ignore,
      Effect.andThen(Effect.sync(() => ctx.ui?.notify(`Prompt Kit connection failed: ${error.message}`, "error"))),
    )));
    // Factories also run without a session. Start processes only after session_start.
    pi.on("session_start", (_event, ctx) => Effect.runPromise(start(ctx)));
    // The prompt block is the same constant the MCP server sends as its instructions, appended while connected.
    pi.on("before_agent_start", (event) => Promise.resolve(connection ? { systemPrompt: `${event.systemPrompt ?? ""}\n\n${MCP_INSTRUCTIONS}` } : undefined));
    pi.on("session_shutdown", () => Effect.runPromise(close));
  };
}
