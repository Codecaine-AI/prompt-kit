import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { classes, livePorts } from "./env-classes";
import { scanRepo } from "./env-scan";

export const repository = resolve(import.meta.dir, "../..");

export function inventory(repo = repository) {
  const first = new Map<string, string>();
  for (const { name, file, line } of scanRepo(repo)) {
    if (!first.has(name)) first.set(name, line ? `${file}:${line}` : file);
  }
  const entries = [...first].sort(([a], [b]) => a.localeCompare(b));
  const missing = entries.filter(([name]) => !Object.hasOwn(classes, name));
  if (missing.length) throw new Error("Unclassified environment names: " + missing.map(row => row.join(" at ")).join(", "));
  return entries.map(([name, cite]) => ({ name, class: classes[name], cite }));
}

// Resolve existing ancestors too, since a log or configuration file may not exist yet.
export function confined(root: string, path: string) {
  if (!isAbsolute(path) || path !== resolve(path)) throw new Error("Expected a normalized absolute path");
  const base = realpathSync(root);
  const rel = relative(base, path);
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) throw new Error("Path outside temp root");
  let current = base;
  for (const part of rel.split(sep)) {
    current = join(current, part);
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Symlink in confined path");
  }
  return current;
}

export function buildSafeEnv(root: string, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && classes[name] === "passthrough") env[name] = value;
  }
  const home = join(root, "home");
  Object.assign(env, {
    HOME: home, TMPDIR: join(root, "tmp"), BUN_OPTIONS: "--no-env-file",
    CODECAINE_PROMPTS_STATE_DIR: join(home, "state"), CODECAINE_ACTION_LOG: join(home, "action-log.sqlite"),
    CODECAINE_ENV_FILE: join(home, "empty.env"), CLAUDE_PROJECT_DIR: join(root, "workspace"), PROMPT_KIT_STUDIO_WORKSPACE: join(root, "workspace"), PROMPT_KIT_STUDIO_PORT: "0",
  });
  for (const [name, dir] of [["CLAUDE_CONFIG_DIR", ".claude"], ["PI_CODING_AGENT_DIR", ".pi/agent"], ["CODEX_HOME", ".codex"]]) {
    if (source[name] !== undefined) env[name] = join(home, dir);
  }
  for (const dir of [home, env.TMPDIR, env.CLAUDE_PROJECT_DIR, env.CODECAINE_PROMPTS_STATE_DIR]) mkdirSync(confined(root, dir), { recursive: true });
  writeFileSync(confined(root, env.CODECAINE_ENV_FILE), "", { flag: "wx", mode: 0o600 });
  return env;
}

function requireClosed(host: string, port: number) {
  return new Promise<void>((accept, reject) => {
    const socket = connect({ host, port });
    socket.setTimeout(350);
    socket.once("connect", () => { socket.destroy(); reject(new Error("Loopback URL answers")); });
    socket.once("timeout", () => { socket.destroy(); reject(new Error("Loopback probe timed out")); });
    socket.once("error", (err: NodeJS.ErrnoException) => err.code === "ECONNREFUSED" ? accept() : reject(err));
  });
}

export async function checkEnv(root: string, env: NodeJS.ProcessEnv) {
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    switch (classes[name]) {
      case "path": confined(root, value); break;
      case "secret": throw new Error(`Secret is set: ${name}`);
      case "port":
        if (!/^\d+$/.test(value) || Number(value) > 65535 || livePorts.has(Number(value))) throw new Error(`Unsafe port: ${name}`);
        break;
      case "url": {
        const url = new URL(value);
        const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
        if (!["https:", "http:"].includes(url.protocol) || livePorts.has(port)) throw new Error("Unsafe URL");
        const hosts = url.hostname === "localhost" ? ["127.0.0.1", "::1"] : [url.hostname.replace(/^\[|\]$/g, "")];
        for (const host of hosts) {
          if (host !== "::1" && !/^127\.(\d+\.){2}\d+$/.test(host)) throw new Error("Expected a loopback URL");
          await requireClosed(host, port);
        }
        break;
      }
    }
  }
}

if (import.meta.main) {
  const [action, separator, ...command] = Bun.argv.slice(2);
  const names = inventory();
  if (action === "scan") names.forEach(row => console.log(row.name, row.class, row.cite));
  else if (action === "run" && separator === "--" && command.length) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "preflight-")));
    try {
      const env = buildSafeEnv(root);
      await checkEnv(root, env);
      process.exitCode = await Bun.spawn(command, { env, stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exited;
    } finally { rmSync(root, { recursive: true, force: true }); }
  } else throw new Error("Usage: preflight.ts scan | run -- <command...>");
}
