#!/usr/bin/env bun
/**
 * `codecaine-prompts`: the Prompt Kit command line. This module is the one runner: it reads Config from the process
 * environment and then the shared Codecaine env file (see codecaine-env.ts), and it is the only place that turns a
 * failure into stderr text and exit code 1.
 */
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Cause, Config, Console, Data, Effect, Layer, Option } from "effect";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { newRunId } from "@codecaine-ai/action-log";
import { CodecaineEnvLive } from "./codecaine-env";
import { runDaemon } from "./daemon";
import { messageOf } from "./errors";
import { guidanceManifest } from "./guidance-manifest";
import { MCP_INSTRUCTIONS } from "./instructions";
import { doctorClientsEffect, installClientsEffect, restoreInstallationEffect, type ClientName, type InstallResult } from "./install";
import { daemonFetchEffect, daemonHealthyEffect, ensureDaemonEffect, PACKAGE_ROOT, readDaemonStateEffect, StateDirectory, stopDaemonEffect } from "./lifecycle";
import { serveStdio } from "./mcp";
import { makeInteractionService } from "./service";
import { createDevelopmentSnapshotEffect } from "./snapshot";

const USAGE = `Prompt Kit\n\n  install [--write] [--clients codex,claude,pi]  Install the connection (preview by default)\n  restore REPORT [--write]                  Restore a saved installation report\n  doctor                                    Check installed bindings\n  mcp [--workspace PATH]                    Start stdio MCP bridge\n  discover [--workspace PATH]               List prompt projects\n  tools                                     List typed tools\n  call TOOL --args JSON [--workspace PATH]  Invoke a tool for testing\n  snapshot [--out FILE]                     Record development snapshot\n  instructions                              Print the prompt block (MCP instructions)\n  manifest                                  Print the rule-unit manifest as JSON\n  start | status | stop                     Control the shared local service`;

/** A command failed with a message for the person who ran it. */
class CommandFailed extends Data.TaggedError("CommandFailed")<{ readonly detail: string }> {
  override get message(): string { return this.detail; }
}
/** The command printed its result, and the result says it failed. The runner only exits 1. */
class ResultFailed extends Data.TaggedError("ResultFailed")<{}> {}

const args = process.argv.slice(2);
const command = args.shift() ?? "help";
function option(name: string): string | undefined { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; }
const out = (value: unknown) => Console.log(JSON.stringify(value, null, 2));
const attempt = <A>(run: () => A | Promise<A>) => Effect.tryPromise({ try: async () => run(), catch: (cause) => new CommandFailed({ detail: messageOf(cause) }) });

/** --workspace, else CLAUDE_PROJECT_DIR (set by Claude Code), else the current directory. */
const Workspace = Effect.gen(function* () {
  const project = yield* Config.option(Config.String("CLAUDE_PROJECT_DIR"));
  return resolve(option("--workspace") ?? Option.getOrElse(project, () => process.cwd()));
});
/** Who runs the CLI, from the harness: T3CODE_THREAD_ID and AI_AGENT. An unset or empty variable is null. */
const Identity = Config.all({
  threadId: Config.option(Config.String("T3CODE_THREAD_ID")),
  agent: Config.option(Config.String("AI_AGENT")),
}).pipe(Config.map(({ threadId, agent }) => ({ threadId: Option.getOrNull(threadId), agent: Option.getOrNull(agent) })));

/** discover, call and tools: one request to the local service, started when none answers. */
const serviceRequest = Effect.gen(function* () {
  const state = yield* ensureDaemonEffect;
  const name = command === "discover" ? "prompts_discover" : args[0];
  const response = command === "tools"
    ? yield* daemonFetchEffect(state, "/tools")
    : yield* daemonFetchEffect(state, "/rpc", { workspace: yield* Workspace, name,
      arguments: command === "discover" ? {} : yield* attempt(() => JSON.parse(option("--args") ?? "{}")),
      identity: { runId: newRunId(), ...(yield* Identity) } });
  const result = yield* attempt(() => response.json() as Promise<{ isError?: boolean }>);
  yield* out(result);
  if (!response.ok || result.isError) return yield* new ResultFailed();
});

const program = Effect.gen(function* () {
  switch (command) {
    case "mcp": return yield* serveStdio(yield* Workspace);
    case "daemon": return yield* runDaemon;
    case "start": { const state = yield* ensureDaemonEffect; return yield* out({ url: state.url, pid: state.pid, stateDirectory: yield* StateDirectory }); }
    case "stop": return yield* out(yield* stopDaemonEffect);
    case "status": {
      const state = yield* readDaemonStateEffect;
      return yield* out({ running: yield* daemonHealthyEffect(state), url: state?.url, pid: state?.pid, packageRoot: state?.packageRoot, stateDirectory: yield* StateDirectory });
    }
    case "discover": case "call": case "tools": return yield* serviceRequest;
    case "install": {
      const clients = option("--clients")?.split(",") as ClientName[] | undefined;
      if (clients?.some(client => !["codex", "claude", "pi"].includes(client))) return yield* new CommandFailed({ detail: "Clients must be codex,claude,pi" });
      const home = option("--home");
      return yield* out(yield* installClientsEffect({ ...(clients ? { clients } : {}), write: args.includes("--write"), ...(home === undefined ? {} : { homeDir: home }) }));
    }
    case "restore": {
      const file = args[0];
      if (!file) return yield* new CommandFailed({ detail: "Provide a saved installation report" });
      const report = yield* attempt(() => Bun.file(file).json() as Promise<InstallResult>);
      return yield* out(yield* restoreInstallationEffect(report, { write: args.includes("--write") }));
    }
    case "doctor": {
      const home = option("--home");
      const report = yield* doctorClientsEffect(home === undefined ? {} : { homeDir: home });
      yield* out(report);
      if (!report.ok) return yield* new ResultFailed();
      return;
    }
    case "snapshot": {
      const destination = resolve(option("--out") ?? join(PACKAGE_ROOT, "artifacts", "snapshot.json"));
      const service = yield* makeInteractionService();
      const snapshot = yield* createDevelopmentSnapshotEffect(service.listTools());
      service.close();
      yield* attempt(async () => { await mkdir(resolve(destination, ".."), { recursive: true }); await writeFile(destination, JSON.stringify(snapshot, null, 2) + "\n"); });
      return yield* out({ path: destination, snapshot: snapshot.snapshotId });
    }
    case "instructions": return yield* Console.log(MCP_INSTRUCTIONS);
    case "manifest": return yield* out(guidanceManifest());
    default: return yield* Console.log(USAGE);
  }
});

/** The one place that turns a failure into what a person sees: its message on stderr. */
const report = (cause: Cause.Cause<unknown>) => {
  if (Cause.hasInterruptsOnly(cause)) return Effect.void;
  const error = Cause.squash(cause);
  if (error instanceof ResultFailed) return Effect.void;
  return Console.error(messageOf(error));
};

program.pipe(
  Effect.tapCause(report),
  Effect.provide(CodecaineEnvLive.pipe(Layer.provideMerge(BunServices.layer))),
  BunRuntime.runMain({ disableErrorReporting: true }),
);
