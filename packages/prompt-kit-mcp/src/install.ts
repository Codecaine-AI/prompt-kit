import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Config, Data, Effect, Option } from "effect";
import { isMissing, messageOf } from "./errors";

export type ClientName = "codex" | "claude" | "pi";
export interface InstallOptions {
  clients?: ClientName[];
  write?: boolean;
  homeDir?: string;
  packageRoot?: string;
  bunPath?: string;
  /** Explicit paths support non-default client installations. */
  codexDir?: string;
  claudeDir?: string;
  claudeConfigFile?: string;
  piDir?: string;
  /** Failure injection for transactional installer tests. */
  testFault?: (phase: "before-commit", path: string, index: number) => void | Promise<void>;
}
export interface InstallChange {
  path: string;
  kind: "config" | "skill" | "extension";
  action: "create" | "update" | "remove" | "unchanged";
  sha256: string;
  written: boolean;
  backup?: string;
  backupSha256?: string;
}
export interface InstallResult {
  mode: "preview" | "write";
  clients: ClientName[];
  changes: InstallChange[];
  command: { command: string; args: string[] };
  notes: string[];
}
/** `after: null` removes a file an earlier install wrote: a legacy entry or a retired skill copy's file. */
type PlannedFile = { path: string; kind: InstallChange["kind"]; before: string | null; after: string | null };
const NAME = "prompt-kit";
const START = "# BEGIN PROMPT KIT MCP (managed by prompt-kit-mcp install)";
const END = "# END PROMPT KIT MCP";
// Earlier versions installed under this name. Install removes only what they marked as managed.
const LEGACY_NAME = "codecaine-prompts";
const LEGACY_START = "# BEGIN CODECAINE PROMPTS MCP (managed by prompt-kit-mcp install)";
const LEGACY_END = "# END CODECAINE PROMPTS MCP";
const PI_BANNER = "// Managed by Prompt Kit.";
const LEGACY_PI_BANNER = "// Managed by Codecaine Prompts.";
const CLAUDE_OWNER_KEY = "CODECAINE_PROMPTS_INSTALLER";
const CLAUDE_OWNER_VALUE = "prompt-kit-mcp/v1";
const DEFAULT_PACKAGE_ROOT = fileURLToPath(new URL("../", import.meta.url));
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/** An install, doctor or restore step refused or failed. detail is the text the caller reads. */
export class InstallError extends Data.TaggedError("InstallError")<{ readonly detail: string }> {
  override get message(): string { return this.detail; }
}
/** The path does not exist. existing answers null for it. */
class FileMissing extends Data.TaggedError("FileMissing")<{}> {}

const fail = (detail: string) => Effect.fail(new InstallError({ detail }));
/** A filesystem call. A failure keeps the call's own message. */
const fs = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new InstallError({ detail: messageOf(cause) }) });
/** A parse that throws on bad input. A failure keeps the parser's message. */
const parse = <A>(run: () => A) => Effect.try({ try: run, catch: (cause) => new InstallError({ detail: messageOf(cause) }) });
/** A filesystem call whose missing path is FileMissing. */
const fsOrMissing = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => isMissing(cause) ? new FileMissing() : new InstallError({ detail: messageOf(cause) }) });
/** Remove a file and ignore every failure: cleanup of temporary files and backups. */
const removeQuietly = (path: string) => Effect.tryPromise(() => rm(path, { force: true })).pipe(Effect.ignore);

/** The regular file's text, or null when it does not exist. A symlink or another kind of file is refused. */
const existing = (path: string): Effect.Effect<string | null, InstallError> => Effect.gen(function* () {
  const stat = yield* fsOrMissing(() => lstat(path));
  if (stat.isSymbolicLink()) return yield* fail(`Refusing to replace symlink ${path}. Supply its actual target as an explicit installer path.`);
  if (!stat.isFile()) return yield* fail(`Expected a regular file: ${path}`);
  return yield* fsOrMissing(() => readFile(path, "utf8"));
}).pipe(Effect.catchTag("FileMissing", () => Effect.succeed(null)));

function object(value: unknown, label: string): Effect.Effect<Record<string, unknown>, InstallError> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return fail(`${label} must be an object`);
  return Effect.succeed(value as Record<string, unknown>);
}

function managedBlock(text: string, startMarker: string, endMarker: string) {
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  if ((start < 0) !== (end < 0) || (start >= 0 && end < start)) return fail("Incomplete Prompt Kit managed block in Codex config");
  return Effect.succeed({ start, end: end < 0 ? end : end + endMarker.length });
}

const CODEX_FIELDS = new Set(["command", "args", "startup_timeout_sec", "tool_timeout_sec"]);
const CUSTOM_FIELDS = "The managed Codex server has custom fields. Move its configuration out of installer management before reinstalling.";

/** Preserve all unrelated TOML, including comments. Reject unmanaged name collisions. */
export const codexConfigEffect = Effect.fn("install.codexConfig")(function* (original: string, command: string, args: string[]) {
  const legacy = yield* managedBlock(original, LEGACY_START, LEGACY_END);
  let before = original;
  if (legacy.start >= 0) {
    const servers = (yield* object(yield* parse(() => Bun.TOML.parse(original)), "Codex config")).mcp_servers as Record<string, unknown> | undefined;
    const owned = yield* object(servers?.[LEGACY_NAME], LEGACY_NAME);
    if (Object.keys(owned).some((key) => !CODEX_FIELDS.has(key))) return yield* fail(CUSTOM_FIELDS);
    const head = original.slice(0, legacy.start).replace(/\n+$/, "\n");
    before = (head === "\n" ? "" : head) + original.slice(legacy.end).replace(/^\n/, "");
  }
  const current = before;
  const parsed = yield* object(yield* parse(() => Bun.TOML.parse(current)), "Codex config");
  const { start, end } = yield* managedBlock(before, START, END);
  const servers = parsed.mcp_servers === undefined ? {} : yield* object(parsed.mcp_servers, "mcp_servers");
  if (start < 0 && servers[NAME] !== undefined) {
    return yield* fail("Codex already has an unmanaged prompt-kit server. Rename that entry or remove it before installing; other MCP servers are preserved.");
  }
  const block = `${START}\n[mcp_servers.${NAME}]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\nstartup_timeout_sec = 30\ntool_timeout_sec = 120\n${END}`;
  if (start >= 0) {
    // The block is installer-owned. Refuse custom fields rather than silently discard them.
    const owned = yield* object(servers[NAME], NAME);
    if (Object.keys(owned).some((key) => !CODEX_FIELDS.has(key))) return yield* fail(CUSTOM_FIELDS);
  }
  const after = start < 0 ? `${before}${before && !before.endsWith("\n") ? "\n" : ""}\n${block}\n` : before.slice(0, start) + block + before.slice(end);
  yield* parse(() => Bun.TOML.parse(after));
  return after;
});

/** Sync facade of codexConfigEffect. It throws InstallError. */
export function codexConfig(original: string, command: string, args: string[]): string {
  return Effect.runSync(codexConfigEffect(original, command, args));
}

const ownedByInstaller = (entry: unknown) => typeof entry === "object" && entry !== null && (entry as { env?: Record<string, unknown> }).env?.[CLAUDE_OWNER_KEY] === CLAUDE_OWNER_VALUE;

/** Preserve unrelated Claude settings and refuse to commandeer an entry not created by this installer. */
export const claudeConfigEffect = Effect.fn("install.claudeConfig")(function* (before: string | null, command: string, args: string[]) {
  const config = before ? yield* object(yield* parse(() => JSON.parse(before) as unknown), "Claude config") : {};
  const servers = { ...(config.mcpServers === undefined ? {} : yield* object(config.mcpServers, "mcpServers")) };
  // A legacy entry is removed only when this installer marked it; its local options carry over.
  const legacy = ownedByInstaller(servers[LEGACY_NAME]) ? servers[LEGACY_NAME] : undefined;
  if (legacy !== undefined) delete servers[LEGACY_NAME];
  const candidate = servers[NAME] ?? legacy;
  let previous: Record<string, unknown> = {};
  if (candidate !== undefined) {
    previous = yield* object(candidate, NAME);
    const env = previous.env === undefined ? {} : yield* object(previous.env, `${NAME} env`);
    if (env[CLAUDE_OWNER_KEY] !== CLAUDE_OWNER_VALUE) {
      return yield* fail("Claude already has an unmanaged prompt-kit server. Rename or remove it before installing; unrelated MCP servers are preserved.");
    }
  }
  const previousEnv = previous.env === undefined ? {} : yield* object(previous.env, `${NAME} env`);
  const { url: _url, headers: _headers, ...localOptions } = previous;
  const entry = { ...localOptions, type: "stdio", command, args, env: { ...previousEnv, [CLAUDE_OWNER_KEY]: CLAUDE_OWNER_VALUE } };
  const after = { ...config, mcpServers: { ...servers, [NAME]: entry } };
  return JSON.stringify(config) === JSON.stringify(after) && before ? before : JSON.stringify(after, null, 2) + "\n";
});

/** Sync facade of claudeConfigEffect. It throws InstallError. */
export function claudeConfig(before: string | null, command: string, args: string[]): string {
  return Effect.runSync(claudeConfigEffect(before, command, args));
}

/** The skill copies earlier installs wrote. Agents now read the guidance through prompts_capabilities and prompts_guidance. */
const RETIRED_SKILLS = [NAME, LEGACY_NAME];
/**
 * The reference files the old skill generators wrote, as names in the copy. A file with one of these names counts
 * only when it opens with a generator's stamp, so a user's file of the same name stays.
 */
const RETIRED_REFERENCES = ["standards.md", "catalog.md", "prompt-state-reference.md", "prompt-tool-guide.md"];
const RETIRED_DETAILS = ["placement", "agent-structure", "workflow", "single-output-structure", "quality", "techniques", "document-model", "authoring-model",
  "validation", "editing-model", "transactions", "edit-prompts", "work-requests", "editor-state-reference", "editor-tool-guide"];
const SNAPSHOT_ID = /^sha256:[0-9a-f]{64}$/;
/** The first line the old generators wrote: the server's names the copy's snapshot id, prompt-kit-mcp's names its source. */
const SERVER_STAMP = "<!-- Generated by @codecaine-ai/prompt-kit-server guidance; snapshot ";
const MCP_STAMP = "<!-- Generated by prompt-kit-mcp from ";
/** True when `text` opens with a generator's stamp, and a snapshot stamp names `snapshotId`. */
function stamped(text: string, snapshotId: string): boolean {
  const first = text.split("\n", 1)[0]!;
  if (first.startsWith(SERVER_STAMP)) return first.slice(SERVER_STAMP.length).startsWith(`${snapshotId}. `);
  return first.startsWith(MCP_STAMP);
}

/** The lstat of a path, or null when it cannot be read. */
const lstatOrNull = (path: string) => Effect.tryPromise(() => lstat(path)).pipe(Effect.orElseSucceed(() => null));
/** A regular file's text, or null for a missing path or any other kind of file. */
const regularFile = Effect.fn("install.regularFile")(function* (path: string) {
  const stat = yield* lstatOrNull(path);
  return stat?.isFile() ? yield* fs(() => readFile(path, "utf8")) : null;
});
const realDirectory = (path: string) => lstatOrNull(path).pipe(Effect.map((stat) => stat?.isDirectory() === true));

/** The backup this installer wrote of a file it removed: `<name>.codecaine-backup-<ms>-<uuid>`. */
const BACKUP = /^SKILL\.md\.codecaine-backup-\d+-[0-9a-f-]{36}$/;
/** The newest SKILL.md backup in `dir`, which an interrupted retirement leaves after it removed SKILL.md. */
const skillBackup = Effect.fn("install.skillBackup")(function* (dir: string) {
  const names = (yield* fs(() => readdir(dir))).filter((entry) => BACKUP.test(entry)).sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  for (const entry of names) { const text = yield* regularFile(join(dir, entry)); if (text !== null) return text; }
  return null;
});

/**
 * The snapshot id of the skill copy at `dir` when an earlier install wrote it: a real directory whose snapshot.json has
 * the shape the skill generator wrote, and whose SKILL.md frontmatter names `name`. A copy with no SKILL.md counts
 * when this installer's SKILL.md backup beside it names `name`: a retirement stopped after it removed SKILL.md. Else
 * null: a symlink or any other folder is not the installer's.
 */
const installedSkill = Effect.fn("install.installedSkill")(function* (dir: string, name: string) {
  if (!(yield* realDirectory(dir))) return null;
  const skillPath = join(dir, "SKILL.md");
  const skill = (yield* lstatOrNull(skillPath)) ? yield* regularFile(skillPath) : yield* skillBackup(dir);
  const frontmatter = skill?.match(/^---\n([\s\S]*?)\n---\n/)?.[1];
  if (frontmatter === undefined || !new RegExp(`^name: ${name}$`, "m").test(frontmatter)) return null;
  // A snapshot.json that is missing, unreadable or not JSON means the copy is not the installer's.
  return yield* Effect.gen(function* () {
    const text = (yield* regularFile(join(dir, "snapshot.json"))) ?? "";
    const snapshot = yield* parse(() => JSON.parse(text) as { schemaVersion?: unknown; snapshotId?: unknown; sources?: unknown } | null);
    return typeof snapshot?.schemaVersion === "number" && typeof snapshot.snapshotId === "string" && SNAPSHOT_ID.test(snapshot.snapshotId) && Array.isArray(snapshot.sources) ? snapshot.snapshotId : null;
  }).pipe(Effect.orElseSucceed(() => null));
});

/**
 * The generator's regular files in the copy at `dir`: each listed reference that carries a generator's stamp, then the
 * owner markers SKILL.md and snapshot.json last. SKILL.md goes first, so a run stopped between the two leaves an
 * inactive folder that installedSkill still recognizes by its backup. A symlinked references or details folder is
 * never entered.
 */
const generatedSkillFiles = Effect.fn("install.generatedSkillFiles")(function* (dir: string, snapshotId: string) {
  const references = join(dir, "references");
  const inReferences = yield* realDirectory(references);
  const inDetails = inReferences && (yield* realDirectory(join(references, "details")));
  const listed = [
    ...(inReferences ? RETIRED_REFERENCES.map((file) => join(references, file)) : []),
    ...(inDetails ? RETIRED_DETAILS.map((id) => join(references, "details", `${id}.md`)) : []),
  ];
  const files: string[] = [];
  for (const path of listed) { const text = yield* regularFile(path); if (text !== null && stamped(text, snapshotId)) files.push(path); }
  for (const path of [join(dir, "SKILL.md"), join(dir, "snapshot.json")]) if ((yield* regularFile(path)) !== null) files.push(path);
  return files;
});

/**
 * True when another tool manages `root`: the root or a folder between `home` and the root is a symlink, as when a
 * config sync links ~/.claude/skills into its own folder. Backups written there would not survive the next sync.
 */
const managedElsewhere = Effect.fn("install.managedElsewhere")(function* (root: string, home: string) {
  const real = yield* Effect.tryPromise(() => realpath(root)).pipe(Effect.orElseSucceed(() => null));
  if (real === null) return true;
  const inside = relative(home, root);
  const expected = !inside.startsWith("..") && inside !== root
    ? join(yield* fs(() => realpath(home)), inside)
    : join(yield* fs(() => realpath(dirname(root))), basename(root));
  return real !== expected;
});

/**
 * The client folders from the environment. A supplied test home never reads them. CLAUDE_CONFIG_DIR only marks a
 * customized Claude setup. An unset or empty variable is none.
 */
const ClientDirectories = Config.all({
  codexHome: Config.option(Config.String("CODEX_HOME")),
  claudeConfigDir: Config.option(Config.String("CLAUDE_CONFIG_DIR")),
  piDir: Config.option(Config.String("PI_CODING_AGENT_DIR")),
});

const plan = Effect.fn("install.plan")(function* (options: InstallOptions) {
  const clients = [...new Set(options.clients ?? ["codex", "claude", "pi"])] as ClientName[];
  if (!clients.length || clients.some((name) => !["codex", "claude", "pi"].includes(name))) return yield* fail("Choose codex, claude, pi, or all clients");
  const home = resolve(options.homeDir ?? homedir());
  // A supplied test home must never inherit real user configuration overrides.
  const useEnv = options.homeDir === undefined;
  const env = yield* ClientDirectories;
  const fromEnv = (value: Option.Option<string>) => useEnv ? Option.getOrUndefined(value) : undefined;
  const root = resolve(options.packageRoot ?? DEFAULT_PACKAGE_ROOT);
  const bunPath = options.bunPath ?? Bun.which("bun");
  if (!bunPath) return yield* fail("Bun is required. Install Bun, then run the installer again.");
  const command = { command: resolve(bunPath), args: [join(root, "src/cli.ts"), "mcp"] };
  const files: PlannedFile[] = [];
  const add = (path: string, kind: PlannedFile["kind"], make: (before: string | null) => Effect.Effect<string | null, InstallError>) => Effect.gen(function* () {
    const before = yield* existing(path);
    files.push({ path, kind, before, after: yield* make(before) });
  });
  if (clients.includes("codex")) {
    const dir = options.codexDir ?? fromEnv(env.codexHome) ?? join(home, ".codex");
    yield* add(join(dir, "config.toml"), "config", (before) => codexConfigEffect(before ?? "", command.command, command.args));
  }
  if (clients.includes("claude")) {
    if (fromEnv(env.claudeConfigDir) && !options.claudeConfigFile) return yield* fail("CLAUDE_CONFIG_DIR is customized. Supply claudeConfigFile and claudeDir explicitly to avoid changing the wrong Claude configuration.");
    yield* add(options.claudeConfigFile ?? join(home, ".claude.json"), "config", (before) => claudeConfigEffect(before, command.command, command.args));
  }
  if (clients.includes("pi")) {
    const dir = options.piDir ?? fromEnv(env.piDir) ?? join(home, ".pi/agent");
    const legacyBridge = join(dir, `extensions/${LEGACY_NAME}.ts`);
    if ((yield* existing(legacyBridge))?.startsWith(LEGACY_PI_BANNER)) yield* add(legacyBridge, "extension", () => Effect.succeed(null));
    yield* add(join(dir, `extensions/${NAME}.ts`), "extension", () => Effect.succeed(`${PI_BANNER} Re-run install to update this checkout path.\nimport { createPiExtension } from ${JSON.stringify(join(root, "src/pi-extension.ts"))};\nexport default createPiExtension(${JSON.stringify(command)});\n`));
  }
  // Earlier installs wrote a skill copy into these roots. Retire the copies they own, file by file, with backups.
  const skillRoots = new Set<string>();
  if (clients.includes("codex") || clients.includes("pi")) skillRoots.add(join(home, ".agents", "skills"));
  if (clients.includes("claude")) skillRoots.add(join(options.claudeDir ?? join(home, ".claude"), "skills"));
  for (const skillRoot of skillRoots) for (const name of RETIRED_SKILLS) {
    if (yield* managedElsewhere(skillRoot, home)) continue;
    const dir = join(skillRoot, name);
    const snapshotId = yield* installedSkill(dir, name);
    if (snapshotId === null) continue;
    for (const path of yield* generatedSkillFiles(dir, snapshotId)) yield* add(path, "skill", () => Effect.succeed(null));
  }
  return { clients, command, files };
});

/** Preview by default. Back up every changed existing file before an explicit write. */
export const installClientsEffect = Effect.fn("install.installClients")(function* (options: InstallOptions = {}) {
  const planned = yield* plan(options);
  const result: InstallResult = {
    mode: options.write ? "write" : "preview", clients: planned.clients, command: planned.command, changes: [],
    notes: ["Restart Codex and Claude Code after installation. In pi, use /reload or start a new session.", "Each connection discovers its active workspace; no fixed project is written into user configuration.", "pi uses a native extension that forwards the same MCP tools. It has no built-in MCP client.", "Agents read the guidance through prompts_capabilities and prompts_guidance. The installer writes no skill, and it removes the skill copies that earlier installs wrote."],
  };
  // Complete parsing and generation for all clients before changing any user file.
  for (const file of planned.files) {
    const action = file.before === file.after ? "unchanged" : file.before === null ? "create" : file.after === null ? "remove" : "update";
    const change: InstallChange = { path: file.path, kind: file.kind, action, sha256: digest(file.after ?? ""), written: false };
    result.changes.push(change);
  }
  if (!options.write) return result;

  type Staged = { file: PlannedFile; change: InstallChange; temp: string; mode: number };
  const staged: Staged[] = [];
  const committed: Staged[] = [];
  const unchangedSincePlan = (file: PlannedFile) => existing(file.path).pipe(Effect.flatMap((current) => current === file.before
    ? Effect.void
    : fail(`Configuration changed during installation: ${file.path}. Run the installer again.`)));
  const commit = Effect.gen(function* () {
    // Every backup and replacement is durable before the first destination changes.
    for (let index = 0; index < planned.files.length; index++) {
      const file = planned.files[index]!;
      const change = result.changes[index]!;
      if (change.action === "unchanged") continue;
      yield* fs(() => mkdir(dirname(file.path), { recursive: true }));
      yield* unchangedSincePlan(file);
      const mode = file.before === null ? 0o600 : (yield* fs(() => lstat(file.path))).mode & 0o777;
      const temp = `${file.path}.codecaine-${randomUUID()}.tmp`;
      staged.push({ file, change, temp, mode });
      const before = file.before;
      if (before !== null) {
        const backup = `${file.path}.codecaine-backup-${Date.now()}-${randomUUID()}`;
        change.backup = backup;
        change.backupSha256 = digest(before);
        yield* fs(() => writeFile(backup, before, { flag: "wx", mode: 0o600 }));
      }
      const after = file.after;
      if (after !== null) yield* fs(() => writeFile(temp, after, { flag: "wx", mode }));
    }
    for (let index = 0; index < staged.length; index++) {
      const item = staged[index]!;
      yield* unchangedSincePlan(item.file);
      yield* fs(async () => { await options.testFault?.("before-commit", item.file.path, index); });
      if (item.file.after === null) yield* fs(() => rm(item.file.path));
      else yield* fs(() => rename(item.temp, item.file.path));
      item.change.written = true;
      committed.push(item);
    }
    return result;
  });
  /** Put back every committed file, remove the staged files, and fail with the commit's error. */
  const rollback = (error: InstallError) => Effect.gen(function* () {
    const rollbackErrors: string[] = [];
    for (const item of committed.reverse()) {
      const before = item.file.before;
      yield* Effect.gen(function* () {
        if (before === null) yield* fs(() => rm(item.file.path, { force: true }));
        else {
          const restore = `${item.file.path}.codecaine-rollback-${randomUUID()}.tmp`;
          yield* fs(async () => { await writeFile(restore, before, { flag: "wx", mode: item.mode }); await rename(restore, item.file.path); }).pipe(
            Effect.ensuring(removeQuietly(restore)),
          );
        }
        item.change.written = false;
      }).pipe(Effect.catch((rollbackError) => Effect.sync(() => { rollbackErrors.push(`${item.file.path}: ${rollbackError.message}`); })));
    }
    yield* Effect.forEach(staged, (item) => removeQuietly(item.temp), { concurrency: "unbounded", discard: true });
    if (rollbackErrors.length) return yield* fail(`Installation failed: ${error.message}. Rollback also failed: ${rollbackErrors.join("; ")}`);
    yield* Effect.forEach(staged, (item) => item.change.backup ? removeQuietly(item.change.backup) : Effect.void, { concurrency: "unbounded", discard: true });
    return yield* Effect.fail(error);
  });
  return yield* commit.pipe(Effect.catch(rollback));
});

/** Promise facade of installClientsEffect: Config comes from the process environment. */
export function installClients(options: InstallOptions = {}): Promise<InstallResult> {
  return Effect.runPromise(installClientsEffect(options));
}

export const doctorClientsEffect = Effect.fn("install.doctorClients")(function* (options: InstallOptions = {}) {
  const preview = yield* installClientsEffect({ ...options, write: false });
  const checks = preview.changes.map((change) => ({ path: change.path, kind: change.kind, status: change.action === "unchanged" ? "ok" : change.action === "create" ? "missing" : change.action === "remove" ? "leftover" : "outdated" }));
  return { ok: checks.every((check) => check.status === "ok"), checks, notes: [...preview.notes, "Doctor checks installed files against current sources. Client connection and model-driven editing require the acceptance exercises."] };
});

/** Promise facade of doctorClientsEffect. */
export function doctorClients(options: InstallOptions = {}) {
  return Effect.runPromise(doctorClientsEffect(options));
}

/** Restore one saved write result. Refuse to overwrite edits made since installation. */
export const restoreInstallationEffect = Effect.fn("install.restoreInstallation")(function* (report: InstallResult, options: { write?: boolean } = {}) {
  if (report.mode !== "write") return yield* fail("Restore requires the saved result of an install --write run");
  const planned: Array<{ path: string; action: "remove-created-file" | "restore-backup"; content: string | null; expected: string | null }> = [];
  /** The backup's text when its hash is the recorded one. */
  const verified = (change: InstallChange, backup: string | null) => backup === null || digest(backup) !== change.backupSha256
    ? fail(`Missing or modified installation backup: ${change.backup}`)
    : Effect.succeed(backup);
  const backupOf = (change: InstallChange) => (change.backup ? existing(change.backup) : Effect.succeed(null)).pipe(
    Effect.flatMap((backup) => verified(change, backup)),
  );
  for (const change of report.changes.filter((entry) => entry.written).reverse()) {
    const current = yield* existing(change.path);
    if (change.action === "remove") {
      const backup = change.backup ? yield* existing(change.backup) : null;
      if (current !== null) return yield* fail(`Refusing restore because the installed file changed: ${change.path}`);
      planned.push({ path: change.path, action: "restore-backup", content: yield* verified(change, backup), expected: null });
      continue;
    }
    if (current === null || digest(current) !== change.sha256) return yield* fail(`Refusing restore because the installed file changed: ${change.path}`);
    if (change.action === "create") planned.push({ path: change.path, action: "remove-created-file", content: null, expected: current });
    else if (change.action === "update" && change.backup && change.backupSha256) {
      planned.push({ path: change.path, action: "restore-backup", content: yield* backupOf(change), expected: current });
    } else return yield* fail(`Incomplete installation restore record: ${change.path}`);
  }
  if (options.write) for (const item of planned) {
    if ((yield* existing(item.path)) !== item.expected) return yield* fail(`File changed during restore: ${item.path}`);
    const content = item.content;
    if (content === null) yield* fs(() => rm(item.path));
    else {
      const mode = item.expected === null ? 0o600 : (yield* fs(() => lstat(item.path))).mode & 0o777;
      const temp = `${item.path}.codecaine-restore-${randomUUID()}.tmp`;
      yield* fs(async () => { await writeFile(temp, content, { mode, flag: "wx" }); await rename(temp, item.path); }).pipe(
        Effect.ensuring(removeQuietly(temp)),
      );
    }
  }
  return { mode: options.write ? "write" : "preview", changes: planned.map(({ path, action }) => ({ path, action, written: !!options.write })), notes: ["Backup files and empty directories are retained. Restart clients after restoring."] };
});

/** Promise facade of restoreInstallationEffect. */
export function restoreInstallation(report: InstallResult, options: { write?: boolean } = {}) {
  return Effect.runPromise(restoreInstallationEffect(report, options));
}
