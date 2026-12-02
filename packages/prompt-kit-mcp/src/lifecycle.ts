import { chmod, mkdir, open, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { Config, Data, Effect, Schema } from "effect";
import { messageOf } from "./errors";

export const PACKAGE_ROOT = resolve(import.meta.dir, "..");
export const CLI_PATH = join(PACKAGE_ROOT, "src/cli.ts");
/** Where the service keeps daemon.json, its locks and its log: CODECAINE_PROMPTS_STATE_DIR, else ~/.local/state/codecaine-prompts. */
export const StateDirectory = Config.String("CODECAINE_PROMPTS_STATE_DIR").pipe(
  Config.withDefault(join(homedir(), ".local", "state", "codecaine-prompts")),
);
export const DaemonState = Schema.Struct({
  url: Schema.mutableKey(Schema.String),
  token: Schema.mutableKey(Schema.String),
  pid: Schema.mutableKey(Schema.Number),
  packageRoot: Schema.mutableKey(Schema.String),
  startedAt: Schema.mutableKey(Schema.String)
})
export type DaemonState = typeof DaemonState.Type

/** The local service cannot be reached, started or stopped. */
export class DaemonError extends Data.TaggedError("DaemonError")<{ readonly detail: string }> {
  override get message(): string { return this.detail; }
}
/** A request to the local service got no response: the connection was refused, reset or never made. */
class DaemonUnreachable extends Data.TaggedError("DaemonUnreachable")<{ readonly detail: string }> {
  override get message(): string { return this.detail; }
}
/** Another process holds the startup lock. */
class StartupLockHeld extends Data.TaggedError("StartupLockHeld")<{}> {}

const fail = (detail: string) => Effect.fail(new DaemonError({ detail }));
const io = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new DaemonError({ detail: messageOf(cause) }) });
const decodeState = Schema.decodeUnknownEffect(DaemonState);

/** The state file, or null when it is missing or not a daemon state. */
export const readDaemonStateEffect = Effect.gen(function* () {
  const path = join(yield* StateDirectory, "daemon.json");
  return yield* Effect.tryPromise(async () => JSON.parse(await readFile(path, "utf8")) as unknown).pipe(
    Effect.flatMap(decodeState),
    Effect.orElseSucceed((): DaemonState | null => null),
  );
});

export const writeDaemonState = Effect.fn("lifecycle.writeDaemonState")(function* (state: DaemonState) {
  const directory = yield* StateDirectory;
  yield* io(() => mkdir(directory, { recursive: true, mode: 0o700 }));
  const path = join(directory, "daemon.json");
  yield* io(() => writeFile(path, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 }));
  yield* io(() => chmod(path, 0o600));
});

/**
 * One authenticated request to the loopback service. A state URL that is not loopback http is refused before any request.
 * A request that gets no response fails with DaemonUnreachable.
 */
export const daemonFetchEffect = Effect.fn("lifecycle.daemonFetch")(function* (state: DaemonState, pathname: string, body?: unknown) {
  const url = new URL(state.url);
  if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") return yield* fail("Invalid local service address");
  return yield* Effect.tryPromise({
    try: () => Bun.fetch(new URL(pathname, state.url), {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${state.token}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    catch: (cause) => new DaemonUnreachable({ detail: messageOf(cause) }),
  });
});

/** Promise facade of daemonFetchEffect. */
export function daemonFetch(state: DaemonState, pathname: string, body?: unknown): Promise<Response> {
  return Effect.runPromise(daemonFetchEffect(state, pathname, body));
}

/** True when the state names a loopback service that answers /health as this service with the state's pid. */
export const daemonHealthyEffect = (state: DaemonState | null): Effect.Effect<boolean> => {
  if (!state) return Effect.succeed(false);
  return Effect.tryPromise(async () => {
    const url = new URL(state.url);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") return false;
    const response = await Bun.fetch(`${state.url}/health`, { headers: { Authorization: `Bearer ${state.token}` }, signal: AbortSignal.timeout(1000) });
    const body = await response.json() as { service?: unknown; pid?: unknown };
    return response.ok && body.service === "codecaine-prompts" && body.pid === state.pid;
  }).pipe(Effect.orElseSucceed(() => false));
};

/** Promise facade of daemonHealthyEffect. */
export function daemonHealthy(state: DaemonState | null): Promise<boolean> {
  return Effect.runPromise(daemonHealthyEffect(state));
}

const owned = (state: DaemonState) => state.packageRoot === PACKAGE_ROOT
  ? Effect.succeed(state)
  : fail("Another Prompt Kit checkout owns the service. Run its stop command before switching installations.");

/** The healthy state, or null. */
const healthyState = Effect.gen(function* () {
  const state = yield* readDaemonStateEffect;
  return state && (yield* daemonHealthyEffect(state)) ? state : null;
});

/** Start the detached daemon and wait up to 10 seconds for it to answer. The caller holds the startup lock. */
const startDaemon = Effect.gen(function* () {
  const directory = yield* StateDirectory;
  const running = yield* healthyState;
  if (running) return yield* owned(running);
  const log = yield* io(() => open(join(directory, "service.log"), "a", 0o600));
  // The child inherits this process's environment.
  const child = spawn(process.execPath, [CLI_PATH, "daemon"], { cwd: PACKAGE_ROOT, detached: true, stdio: ["ignore", log.fd, log.fd] });
  child.unref();
  yield* io(() => log.close());
  for (let n = 0; n < 100; n++) {
    yield* Effect.sleep("100 millis");
    const state = yield* healthyState;
    if (state) return yield* owned(state);
  }
  return yield* fail(`Prompt service did not start. Inspect ${join(directory, "service.log")}`);
});

/** The running service's state, after starting it when none answers. One process at a time starts it, behind startup.lock. */
export const ensureDaemonEffect = Effect.gen(function* () {
  const running = yield* healthyState;
  if (running) return yield* owned(running);
  const directory = yield* StateDirectory;
  yield* io(() => mkdir(directory, { recursive: true, mode: 0o700 }));
  const lock = join(directory, "startup.lock");
  for (let attempt = 0; attempt < 100; attempt++) {
    const handle = yield* Effect.tryPromise({
      try: () => open(lock, "wx", 0o600),
      catch: (cause) => (cause as NodeJS.ErrnoException).code === "EEXIST" ? new StartupLockHeld() : new DaemonError({ detail: messageOf(cause) }),
    }).pipe(Effect.catchTag("StartupLockHeld", () => Effect.succeed(undefined)));
    if (handle === undefined) {
      const state = yield* healthyState;
      if (state) return yield* owned(state);
      const modified = yield* Effect.tryPromise(() => stat(lock)).pipe(Effect.map((info) => info.mtimeMs), Effect.orElseSucceed(() => Date.now()));
      if (Date.now() - modified > 30_000) yield* Effect.tryPromise(() => unlink(lock)).pipe(Effect.ignore);
      yield* Effect.sleep("100 millis");
      continue;
    }
    return yield* startDaemon.pipe(Effect.ensuring(Effect.tryPromise(async () => {
      await handle.close();
      await unlink(lock).catch(() => undefined);
    }).pipe(Effect.ignore)));
  }
  return yield* fail("Timed out waiting for Prompt service startup");
});

/** Promise facade of ensureDaemonEffect. */
export function ensureDaemon(): Promise<DaemonState> {
  return Effect.runPromise(ensureDaemonEffect);
}

/** Ask the running service to shut down. A service of another checkout is refused. */
export const stopDaemonEffect = Effect.gen(function* () {
  const state = yield* healthyState;
  if (!state) return { stopped: false, reason: "not running" } as unknown;
  yield* owned(state);
  const response = yield* daemonFetchEffect(state, "/shutdown", {});
  return yield* io(() => response.json() as Promise<unknown>);
});

/** Promise facade of stopDaemonEffect. */
function stopDaemon(): Promise<unknown> {
  return Effect.runPromise(stopDaemonEffect);
}

/** The hash of the runtime packages' sources. snapshot.ts imports this module, so it loads on first use. */
export const implementationFingerprintEffect = Effect.tryPromise({
  try: () => import("./snapshot"),
  catch: (cause) => new DaemonError({ detail: messageOf(cause) }),
}).pipe(Effect.flatMap((snapshot) => snapshot.runtimeHashEffect));

/** Promise facade of implementationFingerprintEffect. */
export function implementationFingerprint(): Promise<string> {
  return Effect.runPromise(implementationFingerprintEffect);
}
