import { expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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

test.each(["apply", "undo"] as const)("%s rejects standalone declaration drift from its discovered entry", async (operation) => {
  const root = await standaloneFixture([], [{ type: "paragraph", id: "body", content: ["text"] }]);
  try {
    const discovery = await discoverPromptProjects(root);
    const project = discovery.projects[0]!;
    const prompt = project.prompts[0]!;
    const tools = createPromptTools({ resolvePrompt: async () => ({ project, prompt }) });
    const target = { project: project.id, prompt_id: prompt.id };
    const read = () => tools.find((tool) => tool.name === "prompts_read")!.execute(target);
    const original = (await read()).structuredContent;
    const apply = () => tools.find((tool) => tool.name === "prompts_apply_ops")!.execute({ ...target,
      task_id: "task", expected_hash: original.hash,
      ops: [{ op: "update_node", nodeId: "body", patch: { content: ["edited"] } }] });
    const current = operation === "undo" ? (await apply()).structuredContent : original;
    expect(current.ok).toBe(true);
    await writeFile(join(root, "codecaine.prompts.json"), JSON.stringify({ name: "standalone-project",
      standalonePrompts: [{ path: "prompt.json", variables: ["changed"] }] }));
    const changed = operation === "apply" ? await apply() :
      await tools.find((tool) => tool.name === "prompts_undo")!.execute({ ...target,
        task_id: "task", expected_hash: current.hash, change_id: current.changeId });
    expect(changed.isError).toBe(true);
    expect(JSON.stringify(changed.structuredContent)).toContain("declaration configuration changed");
    expect((await read()).structuredContent.hash).toBe(current.hash);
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
