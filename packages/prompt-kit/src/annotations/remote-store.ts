/**
 * A `PromptAnnotationStore` backed by prompt-kit-server's annotation routes
 * (`createPromptAnnotationRoutes`). Give it to the lab through `PromptLabHost`
 * as the annotation store so filed requests are saved on the server and come back
 * after a reload. Writes apply locally first, so the store keeps the
 * synchronous contract the lab expects, then go to the server in order. When
 * the queue drains, the server's document replaces the local one. A failed
 * write reports through `onError`, and the server's state is reloaded once
 * no other write is queued.
 */

import { Data, Effect, Option, Schema } from "effect";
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

/** A failed annotation request: the network failed, or the server answered with no annotation list. */
export class AnnotationRequestError extends Data.TaggedError("AnnotationRequestError")<{
  readonly message: string;
  readonly status?: number;
  readonly cause?: unknown;
}> {}

/** The server owns the annotation shape (prompt-kit-server validates it), so the page checks only for a list. */
const AnnotationList = Schema.declare((input: unknown): input is ReadonlyArray<PromptAnnotation> => Array.isArray(input));
const AnnotationsPayload = Schema.Struct({
  annotations: Schema.optionalKey(AnnotationList),
  detail: Schema.optionalKey(Schema.String),
});
type AnnotationsPayload = typeof AnnotationsPayload.Type;
const decodePayload = Schema.decodeUnknownOption(AnnotationsPayload);

/** The store's one runner: its Promise facades (load, and each queued write) run through it. */
const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect);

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

  /** One fetch and the decode of its JSON body, as an Effect that fails with AnnotationRequestError. */
  function request(method: string, suffix: string, body?: unknown): Effect.Effect<{ annotations: PromptAnnotation[] }, AnnotationRequestError> {
    return Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: () =>
          fetcher(url(suffix), {
            method,
            headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...options.headers },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
        catch: (cause) => new AnnotationRequestError({ message: cause instanceof Error ? cause.message : String(cause), cause }),
      });
      const json = yield* Effect.tryPromise(() => response.json()).pipe(Effect.orElseSucceed((): unknown => ({})));
      const payload = Option.getOrElse(decodePayload(json), (): AnnotationsPayload => ({}));
      if (!response.ok || payload.annotations === undefined) {
        return yield* new AnnotationRequestError({ message: payload.detail ?? `annotation request failed: ${response.status}`, status: response.status });
      }
      return { annotations: [...payload.annotations] };
    });
  }

  /** Adopts the server state unless a write was queued or a newer load started while the GET was in flight. */
  const refresh: Effect.Effect<void, AnnotationRequestError> = Effect.gen(function* () {
    const started = writes;
    const generation = ++loads;
    const { annotations } = yield* request("GET", "");
    if (writes === started && generation === loads) commit(annotations);
  });

  /** Waits for queued writes to land, including ones queued while it waited. */
  const drain: Effect.Effect<void> = Effect.gen(function* () {
    let waited: Promise<void>;
    do {
      waited = queue;
      const current = waited;
      yield* Effect.ignore(Effect.tryPromise(() => current));
    } while (waited !== queue);
  });

  /** Waits for the queue, then adopts the server state. */
  const load: Effect.Effect<void, AnnotationRequestError> = Effect.andThen(drain, refresh);

  /** One queued write. It never fails: a failure reports through onError and reloads when it is the last write. */
  function write(method: string, suffix: string, body: unknown): Effect.Effect<void> {
    return request(method, suffix, body).pipe(
      Effect.tap((result) => Effect.sync(() => {
        if (pending === 1) commit(result.annotations);
      })),
      Effect.asVoid,
      Effect.catch((error) => Effect.gen(function* () {
        yield* Effect.sync(() => options.onError?.(error));
        // A later queued write adopts the server state itself; reloading now would drop it locally.
        if (pending === 1) yield* Effect.ignore(refresh);
      })),
      Effect.ensuring(Effect.sync(() => {
        pending -= 1;
      })),
    );
  }

  /** Queue before notifying subscribers so their writes follow this one. */
  function send(method: string, suffix: string, body: unknown): void {
    pending += 1;
    writes += 1;
    const step = write(method, suffix, body);
    queue = queue.then(() => run(step));
  }

  function replace(id: string, updated: PromptAnnotation): void {
    commit(doc.annotations.map((annotation) => (annotation.id === id ? updated : annotation)));
  }

  return {
    load: () => run(load),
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
