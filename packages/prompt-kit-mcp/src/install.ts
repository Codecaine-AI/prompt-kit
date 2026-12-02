import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

// TODO(port:A-FN): existing: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function existing(path: string): Promise<string | null> {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) throw new Error(`Refusing to replace symlink ${path}. Supply its actual target as an explicit installer path.`);
    if (!stat.isFile()) throw new Error(`Expected a regular file: ${path}`);
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function managedBlock(text: string, startMarker: string, endMarker: string) {
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  if ((start < 0) !== (end < 0) || (start >= 0 && end < start)) throw new Error("Incomplete Prompt Kit managed block in Codex config");
  return { start, end: end < 0 ? end : end + endMarker.length };
}

/** Preserve all unrelated TOML, including comments. Reject unmanaged name collisions. */
export function codexConfig(original: string, command: string, args: string[]): string {
  const legacy = managedBlock(original, LEGACY_START, LEGACY_END);
  let before = original;
  if (legacy.start >= 0) {
    const servers = object(Bun.TOML.parse(original), "Codex config").mcp_servers as Record<string, unknown> | undefined;
    const owned = object(servers?.[LEGACY_NAME], LEGACY_NAME);
    if (Object.keys(owned).some((key) => !["command", "args", "startup_timeout_sec", "tool_timeout_sec"].includes(key))) throw new Error("The managed Codex server has custom fields. Move its configuration out of installer management before reinstalling.");
    const head = original.slice(0, legacy.start).replace(/\n+$/, "\n");
    before = (head === "\n" ? "" : head) + original.slice(legacy.end).replace(/^\n/, "");
  }
  const parsed = object(Bun.TOML.parse(before), "Codex config");
  const { start, end } = managedBlock(before, START, END);
  const servers = parsed.mcp_servers === undefined ? {} : object(parsed.mcp_servers, "mcp_servers");
  if (start < 0 && servers[NAME] !== undefined) {
    throw new Error("Codex already has an unmanaged prompt-kit server. Rename that entry or remove it before installing; other MCP servers are preserved.");
  }
  const block = `${START}\n[mcp_servers.${NAME}]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\nstartup_timeout_sec = 30\ntool_timeout_sec = 120\n${END}`;
  if (start >= 0) {
    // The block is installer-owned. Refuse custom fields rather than silently discard them.
    const owned = object(servers[NAME], NAME);
    const supported = new Set(["command", "args", "startup_timeout_sec", "tool_timeout_sec"]);
    if (Object.keys(owned).some((key) => !supported.has(key))) throw new Error("The managed Codex server has custom fields. Move its configuration out of installer management before reinstalling.");
  }
  const after = start < 0 ? `${before}${before && !before.endsWith("\n") ? "\n" : ""}\n${block}\n` : before.slice(0, start) + block + before.slice(end);
  Bun.TOML.parse(after);
  return after;
}

/** Preserve unrelated Claude settings and refuse to commandeer an entry not created by this installer. */
export function claudeConfig(before: string | null, command: string, args: string[]): string {
  const config = before ? object(JSON.parse(before), "Claude config") : {};
  const servers = { ...(config.mcpServers === undefined ? {} : object(config.mcpServers, "mcpServers")) };
  const owned = (entry: unknown) => typeof entry === "object" && entry !== null && (entry as { env?: Record<string, unknown> }).env?.[CLAUDE_OWNER_KEY] === CLAUDE_OWNER_VALUE;
  // A legacy entry is removed only when this installer marked it; its local options carry over.
  const legacy = owned(servers[LEGACY_NAME]) ? servers[LEGACY_NAME] : undefined;
  if (legacy !== undefined) delete servers[LEGACY_NAME];
  const candidate = servers[NAME] ?? legacy;
  let previous: Record<string, unknown> = {};
  if (candidate !== undefined) {
    previous = object(candidate, NAME);
    const env = previous.env === undefined ? {} : object(previous.env, `${NAME} env`);
    if (env[CLAUDE_OWNER_KEY] !== CLAUDE_OWNER_VALUE) {
      throw new Error("Claude already has an unmanaged prompt-kit server. Rename or remove it before installing; unrelated MCP servers are preserved.");
    }
  }
  const previousEnv = previous.env === undefined ? {} : object(previous.env, `${NAME} env`);
  const { url: _url, headers: _headers, ...localOptions } = previous;
  const entry = { ...localOptions, type: "stdio", command, args, env: { ...previousEnv, [CLAUDE_OWNER_KEY]: CLAUDE_OWNER_VALUE } };
  const after = { ...config, mcpServers: { ...servers, [NAME]: entry } };
  return JSON.stringify(config) === JSON.stringify(after) && before ? before : JSON.stringify(after, null, 2) + "\n";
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

// TODO(port:A-FN): regularFile: it returns `stat?.isFile() ? readFile(path, "utf8") : null`, which may be a Promise
async function regularFile(path: string): Promise<string | null> {
  const stat = await lstat(path).catch(() => null);
  return stat?.isFile() ? readFile(path, "utf8") : null;
}
// TODO(port:A-FN): realDirectory: convertible: no await or throw in try, no runner in reach, no returned Promise
const realDirectory = async (path: string) => (await lstat(path).catch(() => null))?.isDirectory() === true;

/** The backup this installer wrote of a file it removed: `<name>.codecaine-backup-<ms>-<uuid>`. */
const BACKUP = /^SKILL\.md\.codecaine-backup-\d+-[0-9a-f-]{36}$/;
// TODO(port:A-FN): skillBackup: convertible: no await or throw in try, no runner in reach, no returned Promise
/** The newest SKILL.md backup in `dir`, which an interrupted retirement leaves after it removed SKILL.md. */
async function skillBackup(dir: string): Promise<string | null> {
  const names = (await readdir(dir)).filter((entry) => BACKUP.test(entry)).sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  for (const entry of names) { const text = await regularFile(join(dir, entry)); if (text !== null) return text; }
  return null;
}

// TODO(port:A-FN): installedSkill: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/**
 * The snapshot id of the skill copy at `dir` when an earlier install wrote it: a real directory whose snapshot.json has
 * the shape the skill generator wrote, and whose SKILL.md frontmatter names `name`. A copy with no SKILL.md counts
 * when this installer's SKILL.md backup beside it names `name`: a retirement stopped after it removed SKILL.md. Else
 * null: a symlink or any other folder is not the installer's.
 */
async function installedSkill(dir: string, name: string): Promise<string | null> {
  if (!await realDirectory(dir)) return null;
  const skillPath = join(dir, "SKILL.md");
  const skill = await lstat(skillPath).catch(() => null) ? await regularFile(skillPath) : await skillBackup(dir);
  const frontmatter = skill?.match(/^---\n([\s\S]*?)\n---\n/)?.[1];
  if (frontmatter === undefined || !new RegExp(`^name: ${name}$`, "m").test(frontmatter)) return null;
  try {
    const snapshot = JSON.parse(await regularFile(join(dir, "snapshot.json")) ?? "");
    return typeof snapshot?.schemaVersion === "number" && SNAPSHOT_ID.test(snapshot.snapshotId) && Array.isArray(snapshot.sources) ? snapshot.snapshotId : null;
  } catch {
    return null;
  }
}

// TODO(port:A-FN): generatedSkillFiles: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * The generator's regular files in the copy at `dir`: each listed reference that carries a generator's stamp, then the
 * owner markers SKILL.md and snapshot.json last. SKILL.md goes first, so a run stopped between the two leaves an
 * inactive folder that installedSkill still recognizes by its backup. A symlinked references or details folder is
 * never entered.
 */
async function generatedSkillFiles(dir: string, snapshotId: string): Promise<string[]> {
  const references = join(dir, "references");
  const inReferences = await realDirectory(references);
  const inDetails = inReferences && await realDirectory(join(references, "details"));
  const listed = [
    ...(inReferences ? RETIRED_REFERENCES.map((file) => join(references, file)) : []),
    ...(inDetails ? RETIRED_DETAILS.map((id) => join(references, "details", `${id}.md`)) : []),
  ];
  const files: string[] = [];
  for (const path of listed) { const text = await regularFile(path); if (text !== null && stamped(text, snapshotId)) files.push(path); }
  for (const path of [join(dir, "SKILL.md"), join(dir, "snapshot.json")]) if (await regularFile(path) !== null) files.push(path);
  return files;
}

// TODO(port:A-FN): managedElsewhere: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * True when another tool manages `root`: the root or a folder between `home` and the root is a symlink, as when a
 * config sync links ~/.claude/skills into its own folder. Backups written there would not survive the next sync.
 */
async function managedElsewhere(root: string, home: string): Promise<boolean> {
  const real = await realpath(root).catch(() => null);
  if (real === null) return true;
  const inside = relative(home, root);
  const expected = !inside.startsWith("..") && inside !== root
    ? join(await realpath(home), inside)
    : join(await realpath(dirname(root)), basename(root));
  return real !== expected;
}

// TODO(port:A-FN): plan: it uses `installedSkill` where the rule cannot yield an Effect, and a runner must not run inside an Effect
async function plan(options: InstallOptions) {
  const clients = [...new Set(options.clients ?? ["codex", "claude", "pi"])] as ClientName[];
  if (!clients.length || clients.some((name) => !["codex", "claude", "pi"].includes(name))) throw new Error("Choose codex, claude, pi, or all clients");
  const home = resolve(options.homeDir ?? homedir());
  // A supplied test home must never inherit real user configuration overrides.
  const useEnv = options.homeDir === undefined;
  const root = resolve(options.packageRoot ?? DEFAULT_PACKAGE_ROOT);
  const bunPath = options.bunPath ?? Bun.which("bun");
  if (!bunPath) throw new Error("Bun is required. Install Bun, then run the installer again.");
  const command = { command: resolve(bunPath), args: [join(root, "src/cli.ts"), "mcp"] };
  const files: PlannedFile[] = [];
  // TODO(port:A-CALLBACK): add: convertible: no await or throw in try, no runner in reach, no returned Promise
  const add = async (path: string, kind: PlannedFile["kind"], make: (before: string | null) => string | null) => {
    const before = await existing(path);
    files.push({ path, kind, before, after: make(before) });
  };
  if (clients.includes("codex")) {
    const dir = options.codexDir ?? (useEnv ? process.env.CODEX_HOME : undefined) ?? join(home, ".codex");
    await add(join(dir, "config.toml"), "config", (before) => codexConfig(before ?? "", command.command, command.args));
  }
  if (clients.includes("claude")) {
    if (useEnv && process.env.CLAUDE_CONFIG_DIR && !options.claudeConfigFile) throw new Error("CLAUDE_CONFIG_DIR is customized. Supply claudeConfigFile and claudeDir explicitly to avoid changing the wrong Claude configuration.");
    await add(options.claudeConfigFile ?? join(home, ".claude.json"), "config", (before) => claudeConfig(before, command.command, command.args));
  }
  if (clients.includes("pi")) {
    const dir = options.piDir ?? (useEnv ? process.env.PI_CODING_AGENT_DIR : undefined) ?? join(home, ".pi/agent");
    const legacyBridge = join(dir, `extensions/${LEGACY_NAME}.ts`);
    if ((await existing(legacyBridge))?.startsWith(LEGACY_PI_BANNER)) await add(legacyBridge, "extension", () => null);
    await add(join(dir, `extensions/${NAME}.ts`), "extension", () => `${PI_BANNER} Re-run install to update this checkout path.\nimport { createPiExtension } from ${JSON.stringify(join(root, "src/pi-extension.ts"))};\nexport default createPiExtension(${JSON.stringify(command)});\n`);
  }
  // Earlier installs wrote a skill copy into these roots. Retire the copies they own, file by file, with backups.
  const skillRoots = new Set<string>();
  if (clients.includes("codex") || clients.includes("pi")) skillRoots.add(join(home, ".agents", "skills"));
  if (clients.includes("claude")) skillRoots.add(join(options.claudeDir ?? join(home, ".claude"), "skills"));
  for (const skillRoot of skillRoots) for (const name of RETIRED_SKILLS) {
    if (await managedElsewhere(skillRoot, home)) continue;
    const dir = join(skillRoot, name);
    const snapshotId = await installedSkill(dir, name);
    if (snapshotId === null) continue;
    for (const path of await generatedSkillFiles(dir, snapshotId)) await add(path, "skill", () => null);
  }
  return { clients, command, files };
}

// TODO(port:A-FN): installClients: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Preview by default. Back up every changed existing file before an explicit write. */
export async function installClients(options: InstallOptions = {}): Promise<InstallResult> {
  const planned = await plan(options);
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
  try {
    // Every backup and replacement is durable before the first destination changes.
    for (let index = 0; index < planned.files.length; index++) {
      const file = planned.files[index]!;
      const change = result.changes[index]!;
      if (change.action === "unchanged") continue;
      await mkdir(dirname(file.path), { recursive: true });
      if (await existing(file.path) !== file.before) throw new Error(`Configuration changed during installation: ${file.path}. Run the installer again.`);
      const mode = file.before === null ? 0o600 : (await lstat(file.path)).mode & 0o777;
      const temp = `${file.path}.codecaine-${randomUUID()}.tmp`;
      staged.push({ file, change, temp, mode });
      if (file.before !== null) {
        change.backup = `${file.path}.codecaine-backup-${Date.now()}-${randomUUID()}`;
        change.backupSha256 = digest(file.before);
        await writeFile(change.backup, file.before, { flag: "wx", mode: 0o600 });
      }
      if (file.after !== null) await writeFile(temp, file.after, { flag: "wx", mode });
    }
    for (let index = 0; index < staged.length; index++) {
      const item = staged[index]!;
      if (await existing(item.file.path) !== item.file.before) throw new Error(`Configuration changed during installation: ${item.file.path}. Run the installer again.`);
      await options.testFault?.("before-commit", item.file.path, index);
      if (item.file.after === null) await rm(item.file.path);
      else await rename(item.temp, item.file.path);
      item.change.written = true;
      committed.push(item);
    }
    return result;
  } catch (error) {
    const rollbackErrors: string[] = [];
    for (const item of committed.reverse()) {
      try {
        if (item.file.before === null) await rm(item.file.path, { force: true });
        else {
          const rollback = `${item.file.path}.codecaine-rollback-${randomUUID()}.tmp`;
          try { await writeFile(rollback, item.file.before, { flag: "wx", mode: item.mode }); await rename(rollback, item.file.path); }
          finally { await rm(rollback, { force: true }); }
        }
        item.change.written = false;
      } catch (rollbackError) { rollbackErrors.push(`${item.file.path}: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`); }
    }
    await Promise.all(staged.map(item => rm(item.temp, { force: true }).catch(() => {})));
    if (rollbackErrors.length) throw new Error(`Installation failed: ${error instanceof Error ? error.message : String(error)}. Rollback also failed: ${rollbackErrors.join("; ")}`);
    await Promise.all(staged.map(item => item.change.backup ? rm(item.change.backup, { force: true }).catch(() => {}) : Promise.resolve()));
    throw error;
  }
}

// TODO(port:A-FN): doctorClients: it uses `installClients` where the rule cannot yield an Effect, and a runner must not run inside an Effect
export async function doctorClients(options: InstallOptions = {}) {
  const preview = await installClients({ ...options, write: false });
  const checks = preview.changes.map((change) => ({ path: change.path, kind: change.kind, status: change.action === "unchanged" ? "ok" : change.action === "create" ? "missing" : change.action === "remove" ? "leftover" : "outdated" }));
  return { ok: checks.every((check) => check.status === "ok"), checks, notes: [...preview.notes, "Doctor checks installed files against current sources. Client connection and model-driven editing require the acceptance exercises."] };
}

// TODO(port:A-FN): restoreInstallation: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Restore one saved write result. Refuse to overwrite edits made since installation. */
export async function restoreInstallation(report: InstallResult, options: { write?: boolean } = {}) {
  if (report.mode !== "write") throw new Error("Restore requires the saved result of an install --write run");
  const planned: Array<{ path: string; action: "remove-created-file" | "restore-backup"; content: string | null; expected: string | null }> = [];
  for (const change of report.changes.filter((entry) => entry.written).reverse()) {
    const current = await existing(change.path);
    if (change.action === "remove") {
      const backup = change.backup ? await existing(change.backup) : null;
      if (current !== null) throw new Error(`Refusing restore because the installed file changed: ${change.path}`);
      if (backup === null || digest(backup) !== change.backupSha256) throw new Error(`Missing or modified installation backup: ${change.backup}`);
      planned.push({ path: change.path, action: "restore-backup", content: backup, expected: null });
      continue;
    }
    if (current === null || digest(current) !== change.sha256) throw new Error(`Refusing restore because the installed file changed: ${change.path}`);
    if (change.action === "create") planned.push({ path: change.path, action: "remove-created-file", content: null, expected: current });
    else if (change.action === "update" && change.backup && change.backupSha256) {
      const backup = await existing(change.backup);
      if (backup === null || digest(backup) !== change.backupSha256) throw new Error(`Missing or modified installation backup: ${change.backup}`);
      planned.push({ path: change.path, action: "restore-backup", content: backup, expected: current });
    } else throw new Error(`Incomplete installation restore record: ${change.path}`);
  }
  if (options.write) for (const item of planned) {
    if (await existing(item.path) !== item.expected) throw new Error(`File changed during restore: ${item.path}`);
    if (item.content === null) await rm(item.path);
    else {
      const mode = item.expected === null ? 0o600 : (await lstat(item.path)).mode & 0o777;
      const temp = `${item.path}.codecaine-restore-${randomUUID()}.tmp`;
      try {
        await writeFile(temp, item.content, { mode, flag: "wx" });
        await rename(temp, item.path);
      } finally { await rm(temp, { force: true }); }
    }
  }
  return { mode: options.write ? "write" : "preview", changes: planned.map(({ path, action }) => ({ path, action, written: !!options.write })), notes: ["Backup files and empty directories are retained. Restart clients after restoring."] };
}
