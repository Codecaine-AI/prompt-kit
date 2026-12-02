import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { validatePromptDocumentShape, type PromptDocument } from "@codecaine-ai/prompt-kit";
import { Data, Effect } from "effect";
import { normalizeDeclarations } from "./declarations";
import { isMissing, messageOf } from "./errors";

export type PromptProfile = "agent" | "single-output" | "generic";

export interface PromptTarget {
  promptPath: string;
  renderedPath?: string;
  declaredVariables?: string[];
}

export interface DiscoveredPrompt {
  id: string;
  title: string;
  profile: PromptProfile;
  target: PromptTarget;
  source: "catalog" | "standalone";
  /** Root-relative manifest supplying declarations; reloaded while mutations hold the store lock. */
  declarationSource?: string;
  declarationKind?: "agent" | "standalone";
  declarationIdentity?: string;
  declarationFingerprint?: string;
}

export interface PromptDiscoveryIssue {
  path: string;
  detail: string;
}

export interface PromptProject {
  id: string;
  name: string;
  root: string;
  defaultProfile: PromptProfile;
  prompts: DiscoveredPrompt[];
  errors: PromptDiscoveryIssue[];
}

export interface PromptDiscovery {
  workspace: string;
  projects: PromptProject[];
  warnings: string[];
  configurationFingerprint: string;
}

type Manifest = {
  name?: unknown;
  projects?: unknown;
  catalogRoots?: unknown;
  standalone?: unknown;
  standalonePrompts?: unknown;
  profile?: unknown;
};

/** A workspace, manifest, catalog or prompt that discovery cannot use. detail is the text the result reports. */
export class DiscoveryFailed extends Data.TaggedError("DiscoveryFailed")<{ readonly detail: string }> {
  override get message(): string { return this.detail; }
}

const fail = (detail: string) => Effect.fail(new DiscoveryFailed({ detail }));
/** A filesystem call. A failure keeps the call's own message. */
const io = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new DiscoveryFailed({ detail: messageOf(cause) }) });

const inside = (root: string, target: string): boolean => {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

const isDirectory = (path: string) => Effect.tryPromise(() => stat(path)).pipe(
  Effect.map((info) => info.isDirectory()),
  Effect.orElseSucceed(() => false),
);

/** Read one entry for a pattern, without following symlinks. */
const scan = (pattern: string, cwd: string, onlyFiles: boolean) =>
  io(() => Array.fromAsync(new Bun.Glob(pattern).scan({ cwd, onlyFiles, followSymlinks: false })));

/** The file does not exist. readJson answers undefined for it. */
class FileMissing extends Data.TaggedError("FileMissing")<{}> {}

/** The parsed JSON file, or undefined when it does not exist. */
const readJson = (path: string): Effect.Effect<unknown, DiscoveryFailed> => Effect.tryPromise({
  try: async () => JSON.parse(await readFile(path, "utf8")) as unknown,
  catch: (cause) => isMissing(cause) ? new FileMissing() : new DiscoveryFailed({ detail: `Cannot read ${path}: ${messageOf(cause)}` }),
}).pipe(Effect.catchTag("FileMissing", () => Effect.succeed(undefined)));

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function profile(value: unknown, fallback: PromptProfile = "generic"): Effect.Effect<PromptProfile, DiscoveryFailed> {
  if (value === undefined) return Effect.succeed(fallback);
  if (value === "agent" || value === "single-output" || value === "generic") return Effect.succeed(value);
  return fail(`Invalid prompt profile ${JSON.stringify(value)}`);
}

const confinedExisting = Effect.fn("discovery.confinedExisting")(function* (root: string, input: string, kind: "file" | "directory") {
  if (typeof input !== "string" || !input || isAbsolute(input)) return yield* fail(`${kind} path must be a non-empty relative path`);
  const lexical = resolve(root, input);
  if (!inside(root, lexical)) return yield* fail(`${kind} path escapes project: ${input}`);
  const canonical = yield* io(() => realpath(lexical));
  if (!inside(root, canonical)) return yield* fail(`${kind} symlink escapes project: ${input}`);
  const info = yield* io(() => stat(canonical));
  if (kind === "file" ? !info.isFile() : !info.isDirectory()) return yield* fail(`${input} is not a ${kind}`);
  return canonical;
});

function relativeTarget(root: string, file: string): string {
  return relative(root, file).split(sep).join("/");
}

interface LoadOptions {
  id?: unknown; title?: unknown; profile?: unknown; renderedPath?: unknown; declaration?: Record<string, unknown> | undefined; source: DiscoveredPrompt["source"];
  declarationSource?: string | undefined; declarationKind?: DiscoveredPrompt["declarationKind"]; declarationIdentity?: string; declarationFingerprint?: string | undefined;
}

const loadPrompt = Effect.fn("discovery.loadPrompt")(function* (projectRoot: string, file: string, options: LoadOptions) {
  const canonical = yield* io(() => realpath(file));
  if (!inside(projectRoot, canonical)) return yield* fail("Prompt symlink escapes project");
  const raw = yield* readJson(canonical);
  const checked = validatePromptDocumentShape(raw);
  if (!checked.valid) return yield* fail(`Invalid PromptDocument: ${checked.errors.join("; ")}`);
  const document = raw as PromptDocument;
  let renderedPath: string | undefined;
  if (options.renderedPath !== undefined) {
    if (typeof options.renderedPath !== "string" || isAbsolute(options.renderedPath)) return yield* fail("renderedPath must be relative");
    const lexical = resolve(projectRoot, options.renderedPath);
    if (!inside(projectRoot, lexical)) return yield* fail("renderedPath escapes project");
    // Existing parents are canonicalized by the store again before mutation.
    let cursor = dirname(lexical);
    while (!(yield* isDirectory(cursor))) {
      const parent = dirname(cursor);
      if (parent === cursor) return yield* fail("renderedPath has no confined existing parent");
      cursor = parent;
    }
    const parent = cursor;
    if (!inside(projectRoot, yield* io(() => realpath(parent)))) return yield* fail("renderedPath parent symlink escapes project");
    renderedPath = relativeTarget(projectRoot, lexical);
  }
  const promptProfile = yield* profile(options.profile);
  const declaredVariables = yield* normalizeDeclarations(
    options.declaration, options.declarationKind, "Variable declarations must be an object or an array of names",
  );
  const prompt: DiscoveredPrompt = {
    id: typeof options.id === "string" && options.id ? options.id : document.id,
    title: typeof options.title === "string" && options.title ? options.title : document.title ?? document.id,
    profile: promptProfile,
    target: {
      promptPath: relativeTarget(projectRoot, canonical),
      ...(renderedPath ? { renderedPath } : {}),
      ...(declaredVariables !== undefined ? { declaredVariables } : {}),
    },
    source: options.source,
    ...(options.declarationSource ? { declarationSource: options.declarationSource } : {}),
    ...(options.declarationKind ? { declarationKind: options.declarationKind } : {}),
    ...(options.declarationIdentity ? { declarationIdentity: options.declarationIdentity } : {}),
    ...(options.declarationFingerprint ? { declarationFingerprint: options.declarationFingerprint } : {}),
  };
  return prompt;
});

const scanCatalog = Effect.fn("discovery.scanCatalog")(function* (projectRoot: string, catalogRoot: string, defaultProfile: PromptProfile) {
  const prompts: DiscoveredPrompt[] = [];
  const errors: PromptDiscoveryIssue[] = [];
  const files = new Set<string>();
  for (const pattern of ["*/prompt/prompt.json", "*/prompt.json", "*.prompt.json"]) {
    for (const match of yield* scan(pattern, catalogRoot, true)) files.add(match);
  }
  for (const match of [...files].sort()) {
    const file = join(catalogRoot, match);
    const one = Effect.gen(function* () {
      const parts = match.split("/");
      const agentDir = parts.length >= 3 && parts.at(-2) === "prompt" ? resolve(catalogRoot, ...parts.slice(0, -2)) : dirname(file);
      const agent = yield* readJson(join(agentDir, "agent.json"));
      if (agent !== undefined && !object(agent)) return yield* fail("agent.json must contain an object");
      const rel = relativeTarget(projectRoot, file);
      const conventionalRender = parts.at(-2) === "prompt" ? join(dirname(file), "system.md") : join(dirname(file), "prompt.rendered.md");
      prompts.push(yield* loadPrompt(projectRoot, file, {
        profile: object(agent) ? agent.profile ?? defaultProfile : defaultProfile,
        declaration: object(agent) ? agent : undefined,
        declarationSource: object(agent) ? relativeTarget(projectRoot, join(agentDir, "agent.json")) : undefined,
        declarationKind: object(agent) ? "agent" : undefined,
        declarationFingerprint: object(agent) ? createHash("sha256").update(JSON.stringify(agent)).digest("hex") : undefined,
        renderedPath: relativeTarget(projectRoot, conventionalRender),
        source: "catalog",
      }));
      if (!rel) return yield* fail("Invalid empty prompt path");
    });
    yield* one.pipe(Effect.catch((error) => Effect.sync(() => { errors.push({ path: relativeTarget(projectRoot, file), detail: error.message }); })));
  }
  return { prompts, errors };
});

function entries(value: unknown, label: string): Effect.Effect<unknown[], DiscoveryFailed> {
  if (value === undefined) return Effect.succeed([]);
  if (!Array.isArray(value)) return fail(`${label} must be an array`);
  return Effect.succeed(value);
}

/** The path an issue names for a catalog or standalone entry. */
const specPath = (spec: unknown) => object(spec) && typeof spec.path === "string" ? spec.path : String(spec);

const buildProject = Effect.fn("discovery.buildProject")(function* (root: string, manifest: Manifest | undefined, conventionalCatalogs: string[]) {
  const prompts: DiscoveredPrompt[] = [];
  const errors: PromptDiscoveryIssue[] = [];
  const issue = (spec: unknown) => (error: { readonly message: string }) => Effect.sync(() => { errors.push({ path: specPath(spec), detail: error.message }); });
  const defaultProfile = yield* profile(manifest?.profile);
  const configuredCatalogs = yield* entries(manifest?.catalogRoots, "catalogRoots");
  const catalogSpecs = configuredCatalogs.length ? configuredCatalogs : conventionalCatalogs;
  for (const spec of catalogSpecs) {
    yield* Effect.gen(function* () {
      const path = typeof spec === "string" ? spec : object(spec) && typeof spec.path === "string" ? spec.path : undefined;
      if (!path) return yield* fail("Catalog entry must be a path string or object with path");
      const catalog = yield* confinedExisting(root, path, "directory");
      const result = yield* scanCatalog(root, catalog, yield* profile(object(spec) ? spec.profile : undefined, defaultProfile));
      prompts.push(...result.prompts); errors.push(...result.errors);
    }).pipe(Effect.catch(issue(spec)));
  }
  const standalone = yield* entries(manifest?.standalonePrompts ?? manifest?.standalone, "standalonePrompts");
  for (const spec of standalone) {
    yield* Effect.gen(function* () {
      const entry = typeof spec === "string" ? { path: spec } : spec;
      if (!object(entry) || typeof entry.path !== "string") return yield* fail("Standalone entry must be a path string or object with path");
      const path = entry.path;
      const file = yield* confinedExisting(root, path, "file");
      prompts.push(yield* loadPrompt(root, file, { id: entry.id, title: entry.title, profile: entry.profile ?? defaultProfile, renderedPath: entry.renderedPath,
        declaration: entry, source: "standalone", declarationSource: "codecaine.prompts.json",
        declarationKind: "standalone", declarationIdentity: path,
        declarationFingerprint: createHash("sha256").update(JSON.stringify(spec)).digest("hex") }));
    }).pipe(Effect.catch(issue(spec)));
  }
  if (!prompts.length && !errors.length) return undefined;
  const seen = new Set<string>();
  const unique = prompts.filter((prompt) => {
    const key = prompt.id;
    if (!seen.has(key)) { seen.add(key); return true; }
    errors.push({ path: prompt.target.promptPath, detail: `Duplicate prompt id ${key}` }); return false;
  });
  const name = typeof manifest?.name === "string" && manifest.name ? manifest.name : basename(root);
  const id = `${name.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-")}-${createHash("sha256").update(root).digest("hex").slice(0, 8)}`;
  const project: PromptProject = { id, name, root, defaultProfile, prompts: unique, errors };
  return project;
});

/** Discover only explicit manifests, declared workspace members, and package catalog directories. */
export const discoverPromptProjectsEffect = Effect.fn("discovery.discoverPromptProjects")(function* (input: string) {
  const workspace = yield* io(() => realpath(resolve(input)));
  if (!(yield* isDirectory(workspace))) return yield* fail("Workspace must be a directory");
  const warnings: string[] = [];
  const roots = new Set<string>([workspace]);
  const workspaceManifest = (yield* readJson(join(workspace, "codecaine.prompts.json"))) as Manifest | undefined;
  if (workspaceManifest !== undefined && !object(workspaceManifest)) return yield* fail("codecaine.prompts.json must contain an object");
  const pkg = yield* readJson(join(workspace, "package.json"));
  const members = yield* readJson(join(workspace, "members.json"));
  if (members !== undefined && !Array.isArray(members)) return yield* fail("members.json must contain an array");
  const declared = [
    ...(yield* entries(workspaceManifest?.projects, "projects")),
    ...(Array.isArray(members) ? members.map((entry) => object(entry) ? entry.dir : undefined) : []),
  ];
  for (const member of declared) {
    if (typeof member !== "string") return yield* fail("projects entries must be relative paths");
    yield* confinedExisting(workspace, member, "directory").pipe(
      Effect.match({ onFailure: (error) => { warnings.push(error.message); }, onSuccess: (root) => { roots.add(root); } }),
    );
  }
  const patterns = object(pkg) ? (Array.isArray(pkg.workspaces) ? pkg.workspaces : object(pkg.workspaces) ? pkg.workspaces.packages : undefined) : undefined;
  if (Array.isArray(patterns)) for (const pattern of patterns) {
    if (typeof pattern !== "string" || isAbsolute(pattern) || pattern.includes("**") || pattern.split("/").includes("..")) continue;
    for (const match of yield* scan(pattern, workspace, false)) {
      // An unavailable or escaping workspace member is skipped.
      yield* confinedExisting(workspace, match, "directory").pipe(
        Effect.match({ onFailure: () => undefined, onSuccess: (root) => { roots.add(root); } }),
      );
    }
  }
  const projects: PromptProject[] = [];
  const claimedPromptFiles = new Set<string>();
  for (const root of [...roots].sort()) {
    yield* Effect.gen(function* () {
      const raw = root === workspace ? workspaceManifest : yield* readJson(join(root, "codecaine.prompts.json"));
      if (raw !== undefined && !object(raw)) return yield* fail("manifest must contain an object");
      const manifest = raw as Manifest | undefined;
      const conventions: string[] = [];
      if (yield* isDirectory(join(root, "catalog"))) conventions.push("catalog");
      // At the workspace root, recognize only the established package catalog directories convention.
      // Workspace members already own their catalog. Use this convention only
      // when no member roots were declared, avoiding duplicate project entries.
      if (root === workspace && roots.size === 1) conventions.push(...yield* scan("packages/*/catalog", root, false));
      const project = yield* buildProject(root, manifest, conventions);
      if (project) {
        project.prompts = project.prompts.filter((prompt) => {
          const canonical = resolve(project.root, prompt.target.promptPath);
          if (claimedPromptFiles.has(canonical)) return false;
          claimedPromptFiles.add(canonical); return true;
        });
        if (project.prompts.length || project.errors.length) projects.push(project);
      }
    }).pipe(Effect.catch((error) => Effect.sync(() => { warnings.push(`${root}: ${error.message}`); })));
  }
  const configurationFingerprint = createHash("sha256").update(JSON.stringify(projects.map((project) => ({
    root: project.root,
    prompts: project.prompts.map(({ id, profile, target, source, declarationSource, declarationKind, declarationIdentity, declarationFingerprint }) =>
      ({ id, profile, target, source, declarationSource, declarationKind, declarationIdentity, declarationFingerprint })),
    errors: project.errors,
  })))).digest("hex");
  const discovery: PromptDiscovery = { workspace, projects, warnings, configurationFingerprint };
  return discovery;
});

/** Promise facade of discoverPromptProjectsEffect. It rejects with DiscoveryFailed. */
export function discoverPromptProjects(input: string): Promise<PromptDiscovery> {
  return Effect.runPromise(discoverPromptProjectsEffect(input));
}
