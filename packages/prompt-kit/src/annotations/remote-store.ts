/**
 * A `PromptAnnotationStore` backed by prompt-kit-server's annotation routes
 * (`createPromptAnnotationRoutes`). Pass it to `PromptInlineLab` as
 * `annotationStore` so filed requests are saved on the server and come back
 * after a reload. Writes apply locally first, so the store keeps the
 * synchronous contract the lab expects, then go to the server in order. When
 * the queue drains, the server's document replaces the local one. A failed
 * write reports through `onError`, and the server's state is reloaded once
 * no other write is queued.
 */

import { createOpenAnnotation } from "./create-open-annotation";
import type { AnnotationReply, PromptAnnotation, PromptAnnotationsDocument } from "./schema";
import type { PromptAnnotationStore } from "./store";
import { appendAnnotationReply, resolveAnnotation } from "./update-annotation";

export type RemoteAnnotationStoreOptions = {
  /** Origin (and optional prefix) that serves `/api/annotations`. */
  baseUrl: string;
  /** The prompt's catalog path relative to the project root. */
  promptPath: string;
  /** Project root, for hosts that serve several projects (the Prompt service). */
  root?: string;
  /** Extra request headers, for example the Prompt service's bearer token. */
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  onError?: (error: Error) => void;
};

export type RemotePromptAnnotationStore = PromptAnnotationStore & {
  /** Replaces local state with the server's annotations for this prompt. */
  load(): Promise<void>;
  /** Resolves when every queued write has reached the server. */
  flush(): Promise<void>;
};

export function createRemoteAnnotationStore(
  options: RemoteAnnotationStoreOptions,
): RemotePromptAnnotationStore {
  const fetcher = options.fetch ?? fetch;
  let doc: PromptAnnotationsDocument = { schemaVersion: 1, annotations: [] };
  const listeners = new Set<() => void>();
  let queue: Promise<void> = Promise.resolve();
  let pending = 0;
  /** Counts local writes, so a load that started before one can drop its stale result. */
  let writes = 0;
  /** Counts loads, so only the newest load's response reaches the document when loads overlap. */
  let loads = 0;

  function commit(annotations: PromptAnnotation[]): void {
    doc = { schemaVersion: 1, annotations };
    for (const listener of [...listeners]) listener();
  }

  function url(suffix = ""): string {
    const query = new URLSearchParams({ path: options.promptPath });
    if (options.root) query.set("root", options.root);
    return `${options.baseUrl.replace(/\/$/, "")}/api/annotations${suffix}?${query}`;
  }

  // TODO(port:A-CALLBACK): request: convertible: no await or throw in try, no runner in reach, no returned Promise
  async function request(method: string, suffix: string, body?: unknown): Promise<{ annotations: PromptAnnotation[] }> {
    const response = await fetcher(url(suffix), {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...options.headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const payload = (await response.json().catch(() => ({}))) as { annotations?: PromptAnnotation[]; detail?: string };
    if (!response.ok || !Array.isArray(payload.annotations)) {
      throw new Error(payload.detail ?? `annotation request failed: ${response.status}`);
    }
    return { annotations: payload.annotations };
  }

  // TODO(port:A-CALLBACK): refresh: it uses `request` where the rule cannot yield an Effect, and a runner must not run inside an Effect
  /** Adopts the server state unless a write was queued or a newer load started while the GET was in flight. */
  async function refresh(): Promise<void> {
    const started = writes;
    const generation = ++loads;
    const { annotations } = await request("GET", "");
    if (writes === started && generation === loads) commit(annotations);
  }

  // TODO(port:A-CALLBACK): load: it uses `refresh` where the rule cannot yield an Effect, and a runner must not run inside an Effect
  /** Waits for queued writes to land, including ones queued while it waited, then adopts the server state. */
  async function load(): Promise<void> {
    let waited: Promise<void>;
    do {
      waited = queue;
      await waited.catch(() => {});
    } while (waited !== queue);
    await refresh();
  }

  /** Queue before notifying subscribers so their writes follow this one. */
  function send(method: string, suffix: string, body: unknown): void {
    pending += 1;
    writes += 1;
    // TODO(port:A-CALLBACK): then callback: it uses `request` where the rule cannot yield an Effect, and a runner must not run inside an Effect
    // TODO(port:A-CALLBACK): catch callback: it uses `refresh` where the rule cannot yield an Effect, and a runner must not run inside an Effect
    queue = queue
      .then(async () => {
        const result = await request(method, suffix, body);
        if (pending === 1) commit(result.annotations);
      })
      .catch(async (error: unknown) => {
        options.onError?.(error instanceof Error ? error : new Error(String(error)));
        // A later queued write adopts the server state itself; reloading now would drop it locally.
        if (pending === 1) await refresh().catch(() => {});
      })
      .finally(() => {
        pending -= 1;
      });
  }

  function replace(id: string, updated: PromptAnnotation): void {
    commit(doc.annotations.map((annotation) => (annotation.id === id ? updated : annotation)));
  }

  return {
    load,
    flush: () => queue,
    add(input) {
      const annotation = createOpenAnnotation(input);
      send("POST", "", { id: annotation.id, target: input.target, body: input.body, intent: input.intent, author: input.author });
      commit([...doc.annotations, annotation]);
      return annotation;
    },
    resolve(id, resolution) {
      const existing = doc.annotations.find((annotation) => annotation.id === id);
      if (!existing) return undefined;
      const updated = resolveAnnotation(existing, resolution);
      send("POST", `/${encodeURIComponent(id)}/resolve`, resolution !== undefined ? { resolution } : {});
      replace(id, updated);
      return updated;
    },
    addReply(annotationId, input) {
      const existing = doc.annotations.find((annotation) => annotation.id === annotationId);
      if (!existing) return undefined;
      const reply: AnnotationReply = { id: crypto.randomUUID(), author: input.author, body: input.body, createdAt: new Date().toISOString() };
      send("POST", `/${encodeURIComponent(annotationId)}/replies`, { id: reply.id, author: input.author, body: input.body });
      replace(annotationId, appendAnnotationReply(existing, reply));
      return reply;
    },
    list: () => doc.annotations,
    document: () => doc,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
