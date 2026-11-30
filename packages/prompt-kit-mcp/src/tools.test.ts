import { expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverPromptProjects } from "./discovery";
import { createInteractionService } from "./service";
import { createPromptTools } from "./tools";

const guidance = async ({ profile = "generic" }: { profile?: "agent" | "single-output" | "generic" } = {}) => ({
  profile, text: "guide", snapshotId: `snapshot:${profile}`, sources: [], references: {}, catalog: [],
  topics: [{ id: "standards", title: "Standards", summary: "The standards.", text: "# Standards\n\nguide" }],
});

async function standaloneFixture(variables: string[] | undefined, nodes: unknown[]) {
  const root = await mkdtemp(join(tmpdir(), "prompt-tools-"));
  await writeFile(join(root, "prompt.json"), JSON.stringify({ kind: "prompt", schemaVersion: "prompt-kit/v1", id: "standalone", nodes }));
  await writeFile(join(root, "codecaine.prompts.json"), JSON.stringify({ name: "standalone-project",
    standalonePrompts: [{ path: "prompt.json", ...(variables === undefined ? {} : { variables }) }] }));
  return root;
}

test("published apply schema compiles with draft 2020-12 refs rooted at the MCP input", async () => {
  const tools = createPromptTools({
    resolvePrompt: async () => { throw new Error("unused"); },
  });
  const apply = tools.find((tool) => tool.name === "prompts_apply_ops")!;
  const validator = new Ajv2020({ strict: false }).compile(apply.inputSchema);
  expect(validator({ project: "p", prompt_id: "x", task_id: "t", expected_hash: "pk1-x",
    ops: [{ op: "remove_node", nodeId: "body" }] })).toBe(true);
  expect(validator({ project: "p", prompt_id: "x", task_id: "t", expected_hash: "pk1-x",
    ops: [{ op: "remove_node", nodeId: "body", extra: true }] })).toBe(false);
  const opsSchema = (apply.inputSchema.properties as Record<string, Record<string, unknown>>).ops;
  expect(opsSchema.$id).toBeUndefined();
  expect(opsSchema.$schema).toBeUndefined();
});

test("unknown standalone declarations block the check and its task report", async () => {
  const root = await standaloneFixture(undefined, [{ type: "paragraph", id: "body", content: ["text"] }]);
  try {
    const service = createInteractionService({ runtimeFingerprint: () => "runtime", guidance: guidance as never });
    const project = ((await service.call(root, "prompts_discover", {})).structuredContent.projects as Array<{ id: string }>)[0]!.id;
    const task = (await service.call(root, "prompts_begin", { project })).structuredContent.task_id as string;
    const checked = (await service.call(root, "prompts_check", { project, prompt_id: "standalone", task_id: task })).structuredContent;
    expect(checked.ok).toBe(false);
    expect(checked.variable_declarations_known).toBe(false);
    expect(JSON.stringify(checked.blocking)).toContain("variable_declarations_unknown");
    expect(checked.all_current_revisions_checked).toBe(false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("mutation lock rejects standalone declaration drift from its discovered entry", async () => {
  const root = await standaloneFixture([], [{ type: "paragraph", id: "body", content: ["text"] }]);
  try {
    const discovery = await discoverPromptProjects(root);
    const project = discovery.projects[0]!;
    const prompt = project.prompts[0]!;
    const tools = createPromptTools({ resolvePrompt: async () => ({ project, prompt }) });
    const read = await tools.find((tool) => tool.name === "prompts_read")!.execute({ project: project.id, prompt_id: prompt.id });
    await writeFile(join(root, "codecaine.prompts.json"), JSON.stringify({ name: "standalone-project",
      standalonePrompts: [{ path: "prompt.json", variables: ["changed"] }] }));
    const changed = await tools.find((tool) => tool.name === "prompts_apply_ops")!.execute({ project: project.id, prompt_id: prompt.id,
      task_id: "task", expected_hash: read.structuredContent.hash,
      ops: [{ op: "update_node", nodeId: "body", patch: { content: ["changed"] } }] });
    expect(changed.isError).toBe(true);
    expect(JSON.stringify(changed.structuredContent)).toContain("declaration configuration changed");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("fresh standalone declarations validate rendered placeholder references", async () => {
  const root = await standaloneFixture([], [
    { type: "paragraph", id: "body", content: ["text"] },
    { type: "raw", id: "raw", value: "Hello" },
  ]);
  try {
    const service = createInteractionService({ runtimeFingerprint: () => "runtime", guidance: guidance as never });
    const project = ((await service.call(root, "prompts_discover", {})).structuredContent.projects as Array<{ id: string }>)[0]!.id;
    const task = (await service.call(root, "prompts_begin", { project })).structuredContent.task_id as string;
    await service.call(root, "prompts_guidance", { task_id: task, topic: "standards" });
    const read = (await service.call(root, "prompts_read", { project, prompt_id: "standalone" })).structuredContent;
    const changed = await service.call(root, "prompts_apply_ops", { project, prompt_id: "standalone", task_id: task,
      expected_hash: read.hash, ops: [{ op: "update_node", nodeId: "raw", patch: { value: "Hello {{undeclared}}" } }] });
    expect(changed.isError).toBe(true);
    expect(JSON.stringify(changed.structuredContent)).toContain("undeclared");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("MCP can edit and restore a prompt with an undeclared legacy fallback", async () => {
  const original = await readFile(new URL(
    "../../prompt-kit-server/tests/fixtures/legacy-fallback-variable.json", import.meta.url,
  ), "utf8");
  const root = await standaloneFixture(["subject"], []);
  try {
    const file = join(root, "prompt.json");
    await writeFile(file, original);
    const service = createInteractionService({ runtimeFingerprint: () => "runtime", guidance: guidance as never });
    const discovery = await service.call(root, "prompts_discover", {});
    const [{ id: project }] = discovery.structuredContent.projects as Array<{ id: string }>;
    const task = (await service.call(root, "prompts_begin", { project })).structuredContent.task_id;
    await service.call(root, "prompts_guidance", { task_id: task, topic: "standards" });
    const target = { project, prompt_id: "legacy" };
    const read = (await service.call(root, "prompts_read", target)).structuredContent;
    expect(read).toMatchObject({ ok: true, rendered: "default text" });
    expect(await readFile(file, "utf8")).toBe(original);

    const mutation = { ...target, task_id: task, expected_hash: read.hash };
    const rejected = (await service.call(root, "prompts_apply_ops", { ...mutation, ops: [{
      op: "update_node", nodeId: "intro", patch: { content: [{
        type: "variable", name: "subject", fallback: [{
          type: "variable", name: "new-variable", fallback: ["default text"],
        }],
      }] },
    }] })).structuredContent;
    expect(rejected).toMatchObject({ ok: false, code: "validation_failed" });
    expect(await readFile(file, "utf8")).toBe(original);

    const edit = (await service.call(root, "prompts_apply_ops", { ...mutation, ops: [{
      op: "update_node", nodeId: "intro", patch: { metadata: { note: "Edited" } },
    }] })).structuredContent;
    expect(edit).toMatchObject({ ok: true, rendered: "default text" });
    const undone = (await service.call(root, "prompts_undo", {
      ...mutation, expected_hash: edit.hash, change_id: edit.changeId,
    })).structuredContent;
    expect(undone).toMatchObject({ ok: true, hash: read.hash });
    expect(await readFile(file, "utf8")).toBe(original);
  } finally { await rm(root, { recursive: true, force: true }); }
});
