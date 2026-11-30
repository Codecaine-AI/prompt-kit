import { copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import type { PromptProject } from "../../packages/prompt-kit-mcp/src/discovery";
import { toolClass } from "./capture-tools";
import { buildSafeEnv, checkEnv, confined, inventory, repository } from "./preflight";

export function copyCorpus(repo: string, workspace: string) {
  const manifest = "codecaine.prompts.json";
  mkdirSync(workspace, { recursive: true });
  copyFileSync(confined(repo, join(repo, manifest)), join(workspace, manifest));
  const config = JSON.parse(readFileSync(join(workspace, manifest), "utf8"));
  for (const spec of [...config.catalogRoots ?? [], ...config.standalonePrompts ?? config.standalone ?? []]) {
    const path = typeof spec === "string" ? spec : spec.path;
    const from = confined(repo, resolve(repo, path));
    if (from === repo) throw new Error("Fixture points at repository root");
    const to = confined(workspace, resolve(workspace, path));
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to, { recursive: true, filter(file) {
      if (lstatSync(file).isSymbolicLink()) throw new Error("Symlink in corpus: " + file);
      return true;
    } });
  }
  // The catalog keeps this sample beside its agent. The store reads a prompt-local sidecar.
  const agent = join(workspace, "packages/prompt-kit-mcp/catalog/prompt-editor");
  const sample = confined(workspace, join(agent, "annotations.json"));
  const sidecar = confined(workspace, join(agent, "prompt/.prompt-kit/annotations/prompt.annotations.json"));
  mkdirSync(dirname(sidecar), { recursive: true });
  copyFileSync(sample, sidecar);
}

function normalize(value: unknown, replacements: Map<string, string>): unknown {
  const replace = (text: string) => {
    for (const [from, to] of replacements) text = text.replaceAll(from, to);
    return text;
  };
  if (typeof value === "string") return replace(value);
  if (Array.isArray(value)) return value.map(item => normalize(item, replacements));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [replace(k), normalize(v, replacements)] as const)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

async function record(workspace: string, root: string) {
  const { createInteractionService } = await import("../../packages/prompt-kit-mcp/src/service");
  const { createPromptAnnotationRoutes, createPromptAnnotationFileStore, GUIDANCE_PROFILES } = await import("@codecaine-ai/prompt-kit-server");
  const { hashPrompt, renderXmlMarkdown } = await import("@codecaine-ai/prompt-kit");
  const service = createInteractionService();
  const reads: { name: string; args: Record<string, unknown>; result: unknown }[] = [];
  const prompts: { project: string; id: string; rendered: string; hash: string; annotations: unknown }[] = [];
  const gaps = ["Read-only tasks have no changed revision"];
  const profiles = new Set<string>(), kinds = new Set<string>();
  const masks = new Map([[root, "<ROOT>"]]);
  async function call(name: string, args: Record<string, unknown> = {}) {
    if (toolClass(name) !== "read") throw new Error("Capture called a write: " + name);
    const result = await service.call(workspace, name, args);
    if (result.isError && !(name === "prompts_check" && Array.isArray(result.structuredContent.blocking))) {
      throw new Error(name + ": " + JSON.stringify(result.structuredContent));
    }
    reads.push({ name, args, result });
    return result.structuredContent;
  }
  try {
    const tools = service.listTools();
    const writes = tools.filter(t => toolClass(t.name) === "write").map(t => t.name);
    const topics: string[] = [];
    let cursor: unknown;
    do {
      const page = await call("prompts_capabilities", cursor ? { cursor } : {});
      topics.push(...(page.topics as { id: string }[]).map(t => t.id));
      cursor = page.next_cursor;
    } while (cursor);
    const discovery = await call("prompts_discover");
    const projects = discovery.projects as PromptProject[];
    masks.set(String(discovery.configurationFingerprint), "<CONFIGURATION_FINGERPRINT>");
    for (const project of projects) {
      const location = relative(workspace, project.root) || ".";
      masks.set(project.id, project.id.replace(/-[0-9a-f]{8}$/, "-<" + location + ">"));
    }
    for (const project of projects) {
      const selected = await call("prompts_discover", { project: project.id });
      const tasks = new Map<string, string>();
      for (const profile of GUIDANCE_PROFILES) {
        const begin = await call("prompts_begin", { project: project.id, profile });
        const task_id = String(begin.task_id);
        masks.set(task_id, `<TASK:${relative(workspace, project.root) || "."}:${profile}>`);
        tasks.set(profile, task_id);
        await call("prompts_guidance", { task_id });
        for (const topic of topics) {
          let part = 1;
          let parts: number;
          do {
            const result = await call("prompts_guidance", { task_id, topic, part });
            parts = Number(result.parts);
          } while (++part <= parts);
        }
      }
      const store = createPromptAnnotationFileStore({ root: project.root });
      const route = createPromptAnnotationRoutes(() => store);
      for (const prompt of selected.prompts as PromptProject["prompts"]) {
        const args = { project: project.id, prompt_id: prompt.id };
        await call("prompts_read", args);
        await call("prompts_check", args);
        await call("prompts_check", { ...args, task_id: tasks.get(prompt.profile) });
        const request = await call("prompts_requests", args);
        if (!(request.requests as unknown[]).length) gaps.push(`${prompt.id}: no open request`);
        profiles.add(prompt.profile);
        kinds.add(prompt.declarationKind ?? "undeclared");
        const path = prompt.target.promptPath;
        const url = new URL("/api/annotations", "http://localhost");
        url.searchParams.set("path", path);
        const response = await route(new Request(url));
        if (!response?.ok) throw new Error("Annotation read failed for " + path);
        const document = JSON.parse(readFileSync(confined(workspace, resolve(project.root, path)), "utf8"));
        prompts.push({ project: project.id, id: prompt.id, rendered: renderXmlMarkdown(document), hash: hashPrompt(document),
          annotations: { status: response.status, body: await response.json() } });
      }
    }
    for (const profile of GUIDANCE_PROFILES) if (!profiles.has(profile)) gaps.push("No prompt with profile " + profile);
    for (const kind of ["agent", "standalone", "undeclared"]) if (!kinds.has(kind)) gaps.push("No prompt with declarations: " + kind);
    for (const { name } of tools) {
      if (toolClass(name) === "read" && !reads.some(r => r.name === name)) throw new Error("Missing capture: " + name);
    }
    return normalize({ tools, reads, prompts, writes, skipped: ["GET /api/events (stream)"], gaps }, masks);
  } finally { service.close(); }
}

if (import.meta.main) {
  const [option, output] = Bun.argv.slice(2);
  if (option !== "--out" || !output) throw new Error("Usage: capture.ts --out <file.json>");
  inventory();
  const root = realpathSync(mkdtempSync(join(tmpdir(), "capture-")));
  try {
    const env = buildSafeEnv(root);
    await checkEnv(root, env);
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, env);
    const workspace = join(root, "workspace");
    copyCorpus(repository, workspace);
    const capture = await record(workspace, root);
    await Bun.write(output, JSON.stringify(capture, null, 2) + "\n");
  } finally { rmSync(root, { recursive: true, force: true }); }
}
