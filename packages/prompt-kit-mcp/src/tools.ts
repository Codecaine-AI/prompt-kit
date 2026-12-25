import {
  lintPrompt,
  parsePromptEditOps,
  promptEditOpsJsonSchema,
  readPromptAddressMap,
  type PromptEditOp,
  type PromptLintProfile,
} from "@codecaine-ai/prompt-kit/authoring";
import { validatePrompt } from "@codecaine-ai/prompt-kit";
import {
  confinePath, createPromptAnnotationFileStore, createPromptStore,
  type PromptAnnotationFailure, type PromptAnnotationFileStore, type PromptStore, type PromptStoreFailure, type PromptStoreValidator,
} from "@codecaine-ai/prompt-kit-server";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Data, Effect } from "effect";
import { normalizeDeclarations } from "./declarations";
import type { DiscoveredPrompt, PromptProject } from "./discovery";
import { messageOf } from "./errors";

export interface PromptToolResult {
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
  isError?: boolean;
}

/**
 * A refused or failed tool call. The service and the tools answer it as `{ ok: false, detail }`, so detail is the
 * text the caller reads.
 */
export class ToolRefused extends Data.TaggedError("ToolRefused")<{ readonly detail: string }> {
  override get message(): string { return this.detail; }
}
export const refuse = (detail: string) => Effect.fail(new ToolRefused({ detail }));
/** A call into a store or a file. A failure keeps the call's own message. */
export const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new ToolRefused({ detail: messageOf(cause) }) });

export interface PromptTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** The call as an Effect. It never fails: a refusal is an error result. */
  executeEffect(args: unknown): Effect.Effect<PromptToolResult>;
  /** Promise facade of executeEffect. */
  execute(args: unknown): Promise<PromptToolResult>;
}

export interface PromptToolContext {
  resolvePrompt(projectId: string, promptId: string): Effect.Effect<{ project: PromptProject; prompt: DiscoveredPrompt }, ToolRefused>;
  /** A write reached the prompt file. hash is undefined when the file could not be read back after a failed render. */
  onMutation?(event: { taskId?: string | undefined; projectId: string; promptId: string; hash: string | undefined }): void;
  onCheck?(event: { taskId?: string | undefined; projectId: string; promptId: string; hash: string; ok: boolean }): void;
  profileForTask?(taskId: string | undefined, fallback: PromptLintProfile): PromptLintProfile;
}

const string = { type: "string", minLength: 1 };
/** An optional field that a client may also send as null. Only an omitted field or null counts as absent. */
export const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: "null" }] });
const targetProperties = { project: string, prompt_id: string };
const schema = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: "object", properties, required, additionalProperties: false,
});
const embeddedPromptEditOpsSchema = structuredClone(promptEditOpsJsonSchema) as Record<string, unknown>;
const promptEditOpsDefinitions = embeddedPromptEditOpsSchema.$defs;
delete embeddedPromptEditOpsSchema.$defs;
delete embeddedPromptEditOpsSchema.$id;
delete embeddedPromptEditOpsSchema.$schema;

function result(data: Record<string, unknown>, error = data.ok === false): PromptToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, ...(error ? { isError: true } : {}) };
}

/** validatePrompt's options for a prompt whose declarations may be unknown. */
const declared = (declaredVariables: string[] | undefined) => declaredVariables === undefined ? {} : { declaredVariables };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function exact(args: unknown, required: string[], optional: string[] = []): Effect.Effect<Record<string, unknown>, ToolRefused> {
  if (!record(args)) return refuse("Tool arguments must be an object.");
  const allowed = new Set([...required, ...optional]);
  const extras = Object.keys(args).filter((key) => !allowed.has(key));
  if (extras.length) return refuse(`Unknown argument${extras.length === 1 ? "" : "s"}: ${extras.join(", ")}.`);
  for (const key of required) {
    if (key === "ops") { if (!(key in args)) return refuse("ops is required."); continue; }
    if (typeof args[key] !== "string" || !(args[key] as string).trim()) return refuse(`${key} must be a non-empty string.`);
  }
  return Effect.succeed(args);
}

function storeFailure(value: PromptStoreFailure | PromptAnnotationFailure): PromptToolResult {
  return result({ ...value });
}

const OP_FIELDS: Record<string, Set<string>> = {
  update_node: new Set(["op", "nodeId", "patch"]), insert_after: new Set(["op", "refNodeId", "node"]),
  insert_into: new Set(["op", "parentNodeId", "index", "node"]), remove_node: new Set(["op", "nodeId"]),
  move_after: new Set(["op", "nodeId", "refNodeId"]),
};

function strictOps(value: unknown): Effect.Effect<void, ToolRefused> {
  if (!Array.isArray(value) || value.length === 0) return refuse("ops must be a non-empty array.");
  for (const [index, raw] of value.entries()) {
    const fields = record(raw) && typeof raw.op === "string" ? OP_FIELDS[raw.op] : undefined;
    if (!record(raw) || !fields) continue;
    const extra = Object.keys(raw).filter((key) => !fields.has(key));
    if (extra.length) return refuse(`Op ${index}: unknown field${extra.length === 1 ? "" : "s"} ${extra.join(", ")}.`);
    if (raw.op === "insert_into" && raw.index !== undefined && (!Number.isInteger(raw.index) || (raw.index as number) < 0)) return refuse(`Op ${index}: index must be a non-negative integer.`);
  }
  return Effect.void;
}

/** Direct adapter over the shared filesystem store; no Kernel or model process is started. */
export function createPromptTools(context: PromptToolContext): PromptTool[] {
  const stores = new Map<string, PromptStore>();
  const annotationStores = new Map<string, PromptAnnotationFileStore>();
  function annotationsFor(root: string): PromptAnnotationFileStore {
    let store = annotationStores.get(root);
    if (!store) { store = createPromptAnnotationFileStore({ root }); annotationStores.set(root, store); }
    return store;
  }
  const selected = Effect.fn("tools.selected")(function* (args: Record<string, unknown>) {
    const projectId = args.project as string;
    const promptId = args.prompt_id as string;
    const selection = yield* context.resolvePrompt(projectId, promptId);
    let store = stores.get(selection.project.root);
    if (!store) { store = createPromptStore({ root: selection.project.root }); stores.set(selection.project.root, store); }
    return { ...selection, store, projectId, promptId };
  });
  type Choice = Effect.Success<ReturnType<typeof selected>>;
  /**
   * A tool whose body is an Effect. A refusal, and any other failure of the body, is an error result with the
   * failure's message, as the MCP client reads it.
   */
  function tool(name: string, description: string, inputSchema: Record<string, unknown>,
    body: (args: unknown) => Effect.Effect<Record<string, unknown> | PromptToolResult, ToolRefused>): PromptTool {
    const executeEffect = (raw: unknown) => Effect.suspend(() => body(raw)).pipe(
      Effect.map((output) => "content" in output ? output as PromptToolResult : result(output)),
      Effect.catch((error) => Effect.succeed(result({ ok: false, detail: error.message }))),
      Effect.catchDefect((defect) => Effect.succeed(result({ ok: false, detail: messageOf(defect) }))),
    );
    return { name, description, inputSchema, executeEffect, execute: (raw) => Effect.runPromise(executeEffect(raw)) };
  }
  const snapshot = Effect.fn("tools.snapshot")(function* (args: Record<string, unknown>) {
    const choice = yield* selected(args);
    const read = yield* attempt(() => choice.store.read(choice.prompt.target));
    if (!read.ok) return { choice, failure: storeFailure(read) } as const;
    const validation = validatePrompt(read.document, declared(choice.prompt.target.declaredVariables));
    const selectedProfile = context.profileForTask?.(args.task_id as string | undefined, choice.prompt.profile) ?? choice.prompt.profile;
    const findings = lintPrompt(read.document, selectedProfile);
    return { choice, read, validation, findings, selectedProfile, failure: undefined } as const;
  });
  const currentDeclarations = Effect.fn("tools.currentDeclarations")(function* (choice: Choice) {
    const source = choice.prompt.declarationSource;
    if (!source) return choice.prompt.target.declaredVariables;
    const file = yield* attempt(() => confinePath(choice.project.root, source));
    const value = yield* attempt(async () => JSON.parse(await readFile(file, "utf8")) as unknown);
    if (!record(value)) return yield* refuse("The current declaration source is not an object.");
    let declaration: Record<string, unknown>;
    let fingerprintValue: unknown = value;
    if (choice.prompt.declarationKind === "standalone") {
      const configured = value.standalonePrompts ?? value.standalone;
      if (!Array.isArray(configured)) return yield* refuse("The current standalone prompt declaration list is missing.");
      const matches = configured.filter((entry) => (typeof entry === "string" ? entry : record(entry) ? entry.path : undefined) === choice.prompt.declarationIdentity);
      if (matches.length !== 1) return yield* refuse("The standalone prompt declaration is missing or ambiguous. Run prompts_discover again.");
      fingerprintValue = matches[0];
      declaration = typeof matches[0] === "string" ? { path: matches[0] } : matches[0] as Record<string, unknown>;
    } else declaration = value;
    const currentFingerprint = createHash("sha256").update(JSON.stringify(fingerprintValue)).digest("hex");
    if (choice.prompt.declarationFingerprint && currentFingerprint !== choice.prompt.declarationFingerprint) {
      return yield* refuse("Prompt declaration configuration changed after discovery. Begin a new task from current discovery.");
    }
    return yield* normalizeDeclarations(
      declaration, choice.prompt.declarationKind, "The current agent variables declaration must be an object or array of names.",
    ).pipe(Effect.mapError((error) => new ToolRefused({ detail: error.message })));
  });

  /** The error answer of a failed write. A write that committed before it failed still counts as a change of the task. */
  const writeFailure = Effect.fn("tools.writeFailure")(function* (failed: PromptStoreFailure, choice: Choice, taskId: string) {
    if (failed.committed) {
      const read = yield* attempt(() => choice.store.read(choice.prompt.target));
      context.onMutation?.({ taskId, projectId: choice.projectId, promptId: choice.promptId, hash: read.ok ? read.hash : undefined });
    }
    return storeFailure(failed);
  });

  /** The store calls this validator with the store lock held. It is the store's callback, so it runs its own Effect. */
  function mutationValidator(choice: Choice): PromptStoreValidator {
    return ({ document }) => Effect.runPromise(currentDeclarations(choice).pipe(Effect.map((declarations) => {
      if (declarations === undefined) return { ok: false as const, errors: ["Variable declarations are unknown. Add variables: [] (or the declared names) to the standalone prompt entry."] };
      const structural = validatePrompt(document, { declaredVariables: declarations });
      const errors = structural.diagnostics.filter((finding) => finding.severity === "error").map((finding) => `${finding.code}: ${finding.message}`);
      return errors.length ? { ok: false as const, errors } : { ok: true as const, declaredVariables: declarations };
    })));
  }

  return [
    tool("prompts_read", "Read the normalized prompt, production render, current hash, stable address map, declarations, profile, and findings. Use hash as expected_hash for edits.", schema(targetProperties), (raw) => Effect.gen(function* () {
      const args = yield* exact(raw, ["project", "prompt_id"]);
      const state = yield* snapshot(args);
      if (state.failure) return state.failure;
      const { choice, read, validation, findings, selectedProfile } = state;
      return { ok: true, document: read.document, hash: read.hash, expected_hash: read.hash, rendered: read.rendered,
        address_map: readPromptAddressMap(read.document), declared_variables: choice.prompt.target.declaredVariables,
        variable_declarations_known: choice.prompt.target.declaredVariables !== undefined, profile: selectedProfile,
        validation, findings, prompt_path: read.promptPath, rendered_path: read.renderedPath };
    })),
    tool("prompts_apply_ops", "Apply an atomic batch of ID-relative prompt operations at the expected revision. Requires prompts_begin, task_id, and the task's read of every part of prompts_guidance topic \"standards\".", { ...schema({ ...targetProperties, task_id: string, expected_hash: string, ops: embeddedPromptEditOpsSchema }), $defs: promptEditOpsDefinitions }, (raw) => Effect.gen(function* () {
      const args = yield* exact(raw, ["project", "prompt_id", "task_id", "expected_hash", "ops"]);
      yield* strictOps(args.ops);
      const parsed = parsePromptEditOps(args.ops);
      if (!parsed.ok) return { ok: false, detail: "Operation arguments failed validation.", errors: parsed.errors };
      const choice = yield* selected(args);
      const profile = context.profileForTask?.(args.task_id as string, choice.prompt.profile) ?? choice.prompt.profile;
      const changed = yield* attempt(() => choice.store.applyOps(choice.prompt.target, {
        ops: parsed.ops as PromptEditOp[], expectedHash: args.expected_hash as string, source: "prompt-kit-mcp",
        validate: mutationValidator(choice),
      }));
      if (!changed.ok) return yield* writeFailure(changed, choice, args.task_id as string);
      context.onMutation?.({ taskId: args.task_id as string, projectId: choice.projectId, promptId: choice.promptId, hash: changed.hash });
      return { ...changed, expected_hash: changed.hash, profile, findings: lintPrompt(changed.document, profile),
        validation: validatePrompt(changed.document, declared(choice.prompt.target.declaredVariables)),
        next: "Changes are saved. Run prompts_check with task_id for this revision before you report." };
    })),
    tool("prompts_undo", "Undo a change created through this service, only while its resulting revision is current. Requires prompts_begin and task_id.", schema({ ...targetProperties, task_id: string, change_id: string, expected_hash: string }), (raw) => Effect.gen(function* () {
      const args = yield* exact(raw, ["project", "prompt_id", "task_id", "change_id", "expected_hash"]);
      const choice = yield* selected(args);
      const profile = context.profileForTask?.(args.task_id as string, choice.prompt.profile) ?? choice.prompt.profile;
      const undone = yield* attempt(() => choice.store.undo(choice.prompt.target, {
        changeId: args.change_id as string, expectedHash: args.expected_hash as string, source: "prompt-kit-mcp",
        validate: mutationValidator(choice),
      }));
      if (!undone.ok) return yield* writeFailure(undone, choice, args.task_id as string);
      context.onMutation?.({ taskId: args.task_id as string, projectId: choice.projectId, promptId: choice.promptId, hash: undone.hash });
      return { ...undone, expected_hash: undone.hash, profile,
        findings: lintPrompt(undone.document, profile), next: "Undo is saved. Run prompts_check for this revision." };
    })),
    tool("prompts_requests", "Read the open human requests (agent-request annotations) filed on one prompt, with their targets, threads, and replies. Use hash as expected_hash for prompts_request_reply.", schema({ ...targetProperties, task_id: string }, ["project", "prompt_id"]), (raw) => Effect.gen(function* () {
      const args = yield* exact(raw, ["project", "prompt_id"], ["task_id"]);
      const choice = yield* selected(args);
      const listed = yield* attempt(() => annotationsFor(choice.project.root).list(choice.prompt.target.promptPath));
      if (!listed.ok) return storeFailure(listed);
      const requests = listed.annotations.filter((entry) => entry.intent === "agent-request" && entry.status === "open");
      return { ok: true, prompt_path: listed.path, hash: listed.hash, expected_hash: listed.hash, requests,
        next: requests.length ? "Work each request with prompts_apply_ops and prompts_check, close it with prompts_request_reply and close: true, then call prompts_requests again to confirm it is closed. Ask with prompts_request_reply when it is ambiguous." : "No open requests." };
    })),
    tool("prompts_request_reply", "Answer one request. Without close, body is a reply on the request's thread, a question or a short progress note, and the request stays open. With close: true, body is the one-sentence resolution that names what changed or why not, and the request closes: send it after the request's edit is saved, or to decline it. Requires prompts_begin, task_id, and the expected_hash from prompts_requests.",
      schema({ ...targetProperties, task_id: string, request_id: string, expected_hash: string, body: string, close: { ...nullable({ type: "boolean" }), description: "true closes the request with body as its resolution. Omit it, or pass false or null, to reply and leave the request open." } },
        ["project", "prompt_id", "task_id", "request_id", "expected_hash", "body"]), (raw) => Effect.gen(function* () {
      const args = yield* exact(raw, ["project", "prompt_id", "task_id", "request_id", "expected_hash", "body"], ["close"]);
      if (args.close != null && typeof args.close !== "boolean") return yield* refuse("close must be true, false, or null.");
      const choice = yield* selected(args);
      const store = annotationsFor(choice.project.root);
      if (args.close === true) {
        const resolved = yield* attempt(() => store.resolve(choice.prompt.target.promptPath, args.request_id as string,
          { resolution: args.body as string, actor: "agent", expectedHash: args.expected_hash as string }));
        if (!resolved.ok) return storeFailure(resolved);
        return { ok: true, request: resolved.annotation, hash: resolved.hash, expected_hash: resolved.hash,
          next: "Call prompts_requests again and confirm that the request is closed, then work the next open request." };
      }
      const replied = yield* attempt(() => store.reply(choice.prompt.target.promptPath, args.request_id as string,
        { author: "agent", body: args.body as string, expectedHash: args.expected_hash as string }));
      if (!replied.ok) return storeFailure(replied);
      return { ok: true, request: replied.annotation, reply: replied.reply, hash: replied.hash, expected_hash: replied.hash };
    })),
    tool("prompts_check", "Check the current revision for structural, variable, and selected profile findings. A missing declaration source is reported as unknown, not passing. With task_id, the result also reports each prompt the task changed: changed lists its current hash and whether that revision passed prompts_check, and all_current_revisions_checked is true when every one did.", schema({ ...targetProperties, task_id: nullable(string) }, ["project", "prompt_id"]), (raw) => Effect.gen(function* () {
      const args = yield* exact(raw, ["project", "prompt_id"], ["task_id"]);
      if (args.task_id != null && (typeof args.task_id !== "string" || !args.task_id)) return yield* refuse("task_id must be a non-empty string.");
      const state = yield* snapshot(args);
      if (state.failure) return state.failure;
      const { choice, read, validation, findings, selectedProfile } = state;
      const declarationsKnown = choice.prompt.target.declaredVariables !== undefined;
      const blocking = [...validation.diagnostics.filter((item) => item.severity === "error"), ...findings.filter((item) => item.severity === "error"),
        ...(!declarationsKnown ? [{ code: "variable_declarations_unknown", severity: "error" as const,
          message: "Variable declarations are unknown. Declare variables: [] for no variables or list every supported name in codecaine.prompts.json." }] : [])];
      const ok = blocking.length === 0;
      context.onCheck?.({ taskId: args.task_id as string | undefined, projectId: choice.projectId, promptId: choice.promptId, hash: read.hash, ok });
      return { ok, hash: read.hash, expected_hash: read.hash, structurally_valid: validation.ok,
        variable_declarations_known: declarationsKnown, profile: selectedProfile, validation, findings, blocking };
    })),
  ];
}
