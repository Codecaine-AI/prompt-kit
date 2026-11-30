import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanText } from "./env-scan";
import { buildSafeEnv, checkEnv, inventory } from "./preflight";

test("all source environment reads have a class, including literal names inside template expressions", () => {
  expect(inventory().length).toBeGreaterThan(0);
  const repo = mkdtempSync(join(tmpdir(), "scan-"));
  try {
    mkdirSync(join(repo, "scripts"));
    writeFileSync(join(repo, "scripts/read.ts"), 'const message = `value: ${Bun.env[`FUTURE_OPTION`]}`;');
    for (const args of [["init", "-q"], ["add", "scripts"]]) {
      expect(Bun.spawnSync(["git", "-C", repo, ...args]).exitCode).toBe(0);
    }
    expect(() => inventory(repo)).toThrow("FUTURE_OPTION at scripts/read.ts:1");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("inventory includes literal and aliased environment reads", () => {
  const hits = scanText("read.ts", [
    'const config = process.env;',
    'const key = "SECOND_OPTION" as const;',
    'process["env"].FIRST_OPTION;',
    'process.env[key];',
    '(config).THIRD_OPTION;',
  ].join("\n"));
  expect(hits.map(hit => hit.name)).toEqual(["FIRST_OPTION", "SECOND_OPTION", "THIRD_OPTION"]);
});

test("safe env uses an empty config and refuses paths, ports, secrets and reachable URLs", async () => {
  const root = mkdtempSync(join(tmpdir(), "env-"));
  const server = createServer(socket => socket.end());
  try {
    const env = buildSafeEnv(root, { PATH: "/bin", CODEX_HOME: "/live", OPENAI_API_KEY: "private", EXTRA: "private" });
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(Object.keys(env)).not.toContain("EXTRA");
    expect(env.CODEX_HOME).toBe(join(env.HOME, ".codex"));
    expect(readFileSync(env.CODECAINE_ENV_FILE, "utf8")).toBe("");
    const child = Bun.spawnSync([process.execPath, "--no-env-file", "-e",
      "console.log(process.env.CLAUDE_PROJECT_DIR || process.cwd())"], { env });
    expect(child.exitCode).toBe(0);
    expect(child.stdout.toString().trim()).toBe(join(root, "workspace"));
    await checkEnv(root, env);
    symlinkSync(tmpdir(), join(root, "outside"));
    for (const [key, value] of [
      ["HOME", tmpdir()], ["CODECAINE_ACTION_LOG", join(root, "outside", "log")],
      ["PROMPT_KIT_STUDIO_PORT", "35931"], ["OPENAI_API_KEY", ""], ["OPENAI_BASE_URL", "https://example.org"],
    ]) await expect(checkEnv(root, { ...env, [key]: value })).rejects.toThrow();
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
    const probe = { OPENAI_BASE_URL: `http://127.0.0.1:${address.port}` };
    await expect(checkEnv(root, probe)).rejects.toThrow();
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    await checkEnv(root, probe);
  } finally {
    if (server.listening) server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
