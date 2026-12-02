/**
 * PromptLabHost: what the lab asks of its host and waits for. A React host's
 * Promise callbacks (`onSave`, `onManifestSave`, `onAnnotationAgentRun`,
 * `onAnnotationUndoPatch`) and its annotation store are this one service.
 * `PromptLabHost.layerMemory` is the host with nothing wired: no save
 * endpoint, and an annotation store that lives as long as the Layer.
 * `promptLabHostOf` builds the service from callbacks read at call time, so
 * a React wrapper can serve its latest props through refs.
 */
import { Context, Data, Effect, Layer, Queue, Stream } from "effect";
import type { PromptAnnotationsDocument } from "../../annotations/schema";
import { createAnnotationStore, type AnnotationStoreAddInput, type PromptAnnotationStore } from "../../annotations/store";
import type { PromptDocument } from "../../document/nodes/types";
import type { PromptAnnotationRunAgentResult, PromptAnnotationUndoPatchResult } from "./annotate/domain";
import type { ManifestSaveOutcome, PromptSaveOutcome } from "./domain";

/** A host call that threw or rejected. */
export class PromptLabHostError extends Data.TaggedError("PromptLabHostError")<{ readonly cause: unknown }> {
	/** The thrown error's message, or `fallback` for anything else. */
	text(fallback: string): string {
		return this.cause instanceof Error ? this.cause.message : fallback;
	}
}

export interface PromptLabHostShape {
	/** Persists the draft. `{ hash }` makes it the saved baseline; `{ errors }` shows above the surface. */
	readonly save: (prompt: PromptDocument) => Effect.Effect<PromptSaveOutcome, PromptLabHostError>;
	/** Persists the page-header fields. */
	readonly saveManifest: (patch: {
		readonly model: string;
		readonly description: string;
	}) => Effect.Effect<ManifestSaveOutcome, PromptLabHostError>;
	/** Sends an agent-request annotation off to be fixed. */
	readonly runAnnotationAgent: (annotationId: string) => Effect.Effect<PromptAnnotationRunAgentResult, PromptLabHostError>;
	/** Undoes an applied annotation agent patch. */
	readonly undoAnnotationPatch: (
		patchId: string,
		changedIds: ReadonlyArray<string> | undefined,
	) => Effect.Effect<PromptAnnotationUndoPatchResult, PromptLabHostError>;
	/** The store behind annotate mode when no session owns the requests. */
	readonly annotations: {
		/** The store's document now, then after each change. */
		readonly changes: Stream.Stream<PromptAnnotationsDocument>;
		readonly add: (input: AnnotationStoreAddInput) => Effect.Effect<void>;
		readonly resolve: (annotationId: string) => Effect.Effect<void>;
		readonly reply: (annotationId: string, input: { readonly author: string; readonly body: string }) => Effect.Effect<void>;
	};
}

/** A host's callbacks and store. Each is read when the lab calls, so it may change between calls. */
export interface PromptLabHostCallbacks {
	readonly onSave?: ((prompt: PromptDocument) => Promise<PromptSaveOutcome>) | undefined;
	readonly onManifestSave?:
		| ((patch: { model: string; description: string }) => Promise<ManifestSaveOutcome>)
		| undefined;
	readonly onAnnotationAgentRun?: ((annotationId: string) => Promise<PromptAnnotationRunAgentResult>) | undefined;
	readonly onAnnotationUndoPatch?:
		| ((patchId: string, changedIds?: string[]) => Promise<PromptAnnotationUndoPatchResult>)
		| undefined;
	/** The store to use now. */
	readonly annotationStore: PromptAnnotationStore;
}

const call = <A>(run: () => Promise<A>): Effect.Effect<A, PromptLabHostError> =>
	Effect.tryPromise({ try: run, catch: (cause) => new PromptLabHostError({ cause }) });

/** The service over a host's callbacks. `read` returns the callbacks as they are now. */
export const promptLabHostOf = (read: () => PromptLabHostCallbacks): PromptLabHostShape => ({
	save: (prompt) =>
		call(() => {
			const save = read().onSave;
			return save ? save(prompt) : Promise.resolve<PromptSaveOutcome>({ errors: ["No save endpoint"] });
		}),
	saveManifest: (patch) =>
		call(() => {
			const save = read().onManifestSave;
			return save
				? save({ model: patch.model, description: patch.description })
				: Promise.resolve<ManifestSaveOutcome>({ errors: ["No save endpoint"] });
		}),
	runAnnotationAgent: (annotationId) =>
		call(() => {
			const run = read().onAnnotationAgentRun;
			return run
				? run(annotationId)
				: Promise.resolve<PromptAnnotationRunAgentResult>({ ok: false, detail: "No agent is available." });
		}),
	undoAnnotationPatch: (patchId, changedIds) =>
		call(() => {
			const undo = read().onAnnotationUndoPatch;
			return undo
				? undo(patchId, changedIds === undefined ? undefined : [...changedIds])
				: Promise.resolve<PromptAnnotationUndoPatchResult>({ ok: false, detail: "No undo is available." });
		}),
	annotations: {
		changes: Stream.callback<PromptAnnotationsDocument>((queue) =>
			Effect.acquireRelease(
				Effect.sync(() => {
					const store = read().annotationStore;
					Queue.offerUnsafe(queue, store.document());
					return store.subscribe(() => Queue.offerUnsafe(queue, store.document()));
				}),
				(unsubscribe) => Effect.sync(unsubscribe),
			),
		),
		add: (input) => Effect.sync(() => void read().annotationStore.add(input)),
		resolve: (annotationId) => Effect.sync(() => void read().annotationStore.resolve(annotationId)),
		reply: (annotationId, input) =>
			Effect.sync(() => void read().annotationStore.addReply(annotationId, { author: input.author, body: input.body })),
	},
});

export class PromptLabHost extends Context.Service<PromptLabHost, PromptLabHostShape>()("prompt-kit/PromptLabHost") {
	/** No host wiring: nothing saves, no agent runs, and annotations live in memory for the life of the Layer. */
	static readonly layerMemory = Layer.sync(this, () => {
		const callbacks: PromptLabHostCallbacks = { annotationStore: createAnnotationStore() };
		return promptLabHostOf(() => callbacks);
	});
}
