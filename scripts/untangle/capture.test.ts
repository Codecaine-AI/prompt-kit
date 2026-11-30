import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toolClass } from "./capture-tools";

test("a new service tool needs an explicit capture class", () => {
  expect(() => toolClass("prompts_future_tool")).toThrow("prompts_future_tool");
});

// The two isolated captures took 2.64 s and 2.50 s on dev-01. Allow about three times their total.
const captureTimeoutMs = 16_000;

test("independent fixture captures agree and a changed render reports its path", async () => {
  const temp = mkdtempSync(join(tmpdir(), "capture test "));
  const run = (script: string, ...args: string[]) =>
    Bun.spawnSync([process.execPath, "--no-env-file", join(import.meta.dir, script), ...args], { env: { ...process.env, TMPDIR: temp } });
  try {
    const files = ["first.json", "second.json"].map(file => join(temp, file));
    for (const file of files) {
      const child = run("capture.ts", "--out", file);
      expect(child.exitCode, child.stderr.toString()).toBe(0);
    }
    const same = run("capture-diff.ts", ...files);
    expect(same.exitCode).toBe(0);
    expect(same.stdout.toString()).toBe("");
    const captured = await Bun.file(files[1]).json();
    for (const { name } of captured.tools) expect(["read", "write"]).toContain(toolClass(name));
    const editor = captured.prompts.find((prompt: { id: string }) => prompt.id === "promptEditorPrompt");
    expect(editor?.annotations.body.annotations).toContainEqual(expect.objectContaining({
      id: "c0dd8595-1592-4d25-889d-c407cbd30ac6", status: "resolved",
    }));
    captured.prompts[0].rendered += "changed";
    await Bun.write(files[1], JSON.stringify(captured));
    const changed = run("capture-diff.ts", ...files);
    expect(changed.exitCode).toBe(1);
    expect(changed.stdout.toString().trim()).toBe('$["prompts"][0]["rendered"]');
  } finally { rmSync(temp, { recursive: true, force: true }); }
}, captureTimeoutMs);
