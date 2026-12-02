import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { Data, Effect } from "effect";
import { messageOf } from "./errors";
import { PACKAGE_ROOT } from "./lifecycle";
import { loadGuidance } from "./guidance";

const repositoryRoot = resolve(PACKAGE_ROOT, "../..");
const packagePaths = ["packages/prompt-kit-mcp", "packages/prompt-kit-server", "packages/prompt-kit"];

/** A runtime package or the guidance could not be read. */
export class SnapshotFailed extends Data.TaggedError("SnapshotFailed")<{ readonly detail: string }> {
  override get message(): string { return this.detail; }
}
const io = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new SnapshotFailed({ detail: messageOf(cause) }) });

/** git's trimmed stdout, or null when git fails. */
const git = (args: string[]) => Effect.tryPromise(async () => {
  const run = Bun.spawn(["git", "-C", repositoryRoot, ...args], { stdout: "pipe", stderr: "pipe" });
  const output = await new Response(run.stdout).text();
  return await run.exited === 0 ? output.trim() : null;
}).pipe(Effect.orElseSucceed(() => null));

interface RuntimePackage { name: string; version: string; path: string; sourceHash: string; dependencies: Record<string, string> }

/** Each runtime package with the hash of its manifest and non-test sources. */
export const runtimePackagesEffect = Effect.forEach(packagePaths, (relative) => io(async (): Promise<RuntimePackage> => {
  const root = join(repositoryRoot, relative);
  const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const hash = createHash("sha256").update(await readFile(join(root, "package.json")));
  const sources = [...new Bun.Glob("src/**/*.{ts,tsx,json}").scanSync({ cwd: root, onlyFiles: true })]
    .filter(file => !file.includes("__tests__") && !file.endsWith(".test.ts") && !file.endsWith(".test.tsx")).sort();
  for (const file of sources) hash.update(file).update(await readFile(join(root, file)));
  return { name: manifest.name, version: manifest.version, path: relative, sourceHash: hash.digest("hex"), dependencies: manifest.dependencies ?? {} };
}), { concurrency: "unbounded" });

/** Promise facade of runtimePackagesEffect. */
export function runtimePackages(): Promise<RuntimePackage[]> {
  return Effect.runPromise(runtimePackagesEffect);
}

export const runtimeHashEffect = runtimePackagesEffect.pipe(
  Effect.map((packages) => createHash("sha256").update(JSON.stringify(packages)).digest("hex")),
);

/** Promise facade of runtimeHashEffect. */
export function runtimeHash(): Promise<string> {
  return Effect.runPromise(runtimeHashEffect);
}

export const createDevelopmentSnapshotEffect = Effect.fn("snapshot.create")(function* (toolContract?: unknown) {
  const guidance = yield* io(() => loadGuidance());
  const packages = yield* runtimePackagesEffect;
  const body = {
    schemaVersion: 1, kind: "local-development", packages,
    repository: { name: basename(repositoryRoot), commit: yield* git(["rev-parse", "HEAD"]), dirty: !!(yield* git(["status", "--porcelain", "--untracked-files=normal"])) },
    guidanceSnapshot: guidance.snapshotId, guidanceSources: guidance.sources,
    toolContractHash: toolContract ? createHash("sha256").update(JSON.stringify(toolContract)).digest("hex") : null,
    clients: ["codex", "claude", "pi"],
  };
  return { ...body, snapshotId: createHash("sha256").update(JSON.stringify(body)).digest("hex"), createdAt: new Date().toISOString() };
});

/** Promise facade of createDevelopmentSnapshotEffect. */
export function createDevelopmentSnapshot(toolContract?: unknown) {
  return Effect.runPromise(createDevelopmentSnapshotEffect(toolContract));
}
