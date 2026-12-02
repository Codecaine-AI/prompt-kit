/**
 * The Lab on one revision of a prompt. The prompt page keys it by the revision's hash, so a new
 * revision mounts a fresh Lab with its own request store, and a retired store's failures go
 * nowhere. Requests are saved through the studio's proxy (`/api/annotations`), which adds the
 * Prompt service's token: the remote store applies a write locally first, then sends it. An event
 * about this prompt reloads its requests here and asks the page to reload the prompt.
 */
import { createRemoteAnnotationStore, type RemotePromptAnnotationStore } from "@codecaine-ai/prompt-kit/annotations";
import { HostSlots, PromptLab, PromptLabHost, promptLabHostOf } from "@codecaine-ai/prompt-kit/effect";
import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Context, Effect, Layer, Queue, Schema, Stream } from "effect";
import { PromptEvents } from "../../../../shared/prompt-events";
import { StudioPromptDetail } from "../../../../shared/studio-prompt";

/** The request store of one revision, and the messages of its failed writes. */
class StudioAnnotations extends Context.Service<StudioAnnotations, {
  readonly store: RemotePromptAnnotationStore;
  readonly failedWrites: Stream.Stream<string>;
}>()("studio/StudioAnnotations") {
  static readonly layer = ({ root, promptPath }: { readonly root: string; readonly promptPath: string }) =>
    Layer.effect(
      this,
      Effect.gen(function* () {
        const failures = yield* Queue.unbounded<string>();
        // A relative base: the page's own origin, whose proxy adds the service token.
        const store = createRemoteAnnotationStore({ baseUrl: "", promptPath, root, onError: (cause) => Queue.offerUnsafe(failures, cause.message) });
        return { store, failedWrites: Stream.fromQueue(failures) };
      }),
    );
}

/** The Lab's host: no save endpoint and no agent, as in the studio's React page, and the remote store. */
const HostLive = Layer.effect(
  PromptLabHost,
  Effect.gen(function* () {
    const { store } = yield* StudioAnnotations;
    return promptLabHostOf(() => ({ annotationStore: store }));
  }),
);

export const LoadedLabMessage = UiSchema.TaggedEnum({
  SucceededLoadRequests: {},
  FailedLoadRequests: { reason: Schema.String },
  /** The store reported a write the server refused. */
  FailedWriteRequest: { reason: Schema.String },
  /** The event stream named this prompt. */
  ChangedPromptOnServer: {},
});

export const LoadedLabEvents = UiSchema.TaggedEnum({
  /** A read or a write failed: the page shows `message` in place of the Lab. */
  Failed: { message: Schema.String },
  /** An agent changed the prompt: reload it. */
  RequestedReload: {},
});

/** Loads the revision's requests when the Lab mounts. A failure shows. */
export class LoadRequests extends Command.Service<LoadRequests>()("studio/LoadRequests", {
  success: LoadedLabMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { store } = yield* StudioAnnotations;
      return () =>
        Effect.tryPromise({ try: () => store.load(), catch: (cause) => (cause instanceof Error ? cause.message : String(cause)) }).pipe(
          Effect.match({
            onSuccess: () => LoadedLabMessage.SucceededLoadRequests(),
            onFailure: (reason) => LoadedLabMessage.FailedLoadRequests({ reason }),
          }),
        );
    }),
  );
}

/** Reloads the requests after an agent's change. Silent: a failed reload keeps what the Lab shows. */
export class ReloadRequests extends Command.Service<ReloadRequests>()("studio/ReloadRequests") {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { store } = yield* StudioAnnotations;
      return () => Effect.ignore(Effect.tryPromise(() => store.load()));
    }),
  );
}

const LoadedLabDef = Html.component({
  name: "LoadedLab",
  props: Schema.Struct({ prompt: StudioPromptDetail }),
  model: Schema.Null,
  message: LoadedLabMessage,
  events: LoadedLabEvents,
});

export const LoadedLabNoDeps = LoadedLabDef.make({
  init: ($) => $.set(null).run(LoadRequests.make()),
  update: {
    SucceededLoadRequests: ($) => $.model,
    FailedLoadRequests: ($, { reason }) => $.emit(LoadedLabEvents.Failed({ message: `Requests not loaded: ${reason}` })),
    FailedWriteRequest: ($, { reason }) => $.emit(LoadedLabEvents.Failed({ message: `Request not saved: ${reason}` })),
    ChangedPromptOnServer: ($) => $.run(ReloadRequests.make()).emit(LoadedLabEvents.RequestedReload()),
  },
  subscriptions: ({ props }) => [
    Subscription.make("prompt-events", [props.prompt.root, props.prompt.promptPath], ([root, path]) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const events = yield* PromptEvents;
          return events.changes.pipe(
            Stream.filter((change) => change.root === root && change.path === path),
            Stream.map(() => LoadedLabMessage.ChangedPromptOnServer()),
          );
        }),
      ),
    ),
    Subscription.make(
      "failed-writes",
      Stream.unwrap(
        Effect.gen(function* () {
          const annotations = yield* StudioAnnotations;
          return annotations.failedWrites.pipe(Stream.map((reason) => LoadedLabMessage.FailedWriteRequest({ reason })));
        }),
      ),
    ),
  ],
  view: (h) =>
    h.div.class("studio-lab").children(
      PromptLab(h, {
        props: {
          prompt: h.props.prompt.document,
          declaredVariables: h.props.prompt.declaredVariables ?? "unknown",
          savedHash: h.props.prompt.hash,
          followTheme: true,
        },
      }),
    ),
});

/** Each Lab builds its own store: a fresh one per revision, closed with the Lab. */
export const LoadedLab = LoadedLabNoDeps.pipe(
  Component.provide((props: { readonly prompt: StudioPromptDetail }) =>
    Layer.mergeAll(LoadRequests.layer, ReloadRequests.layer, HostLive, HostSlots.none).pipe(
      Layer.provideMerge(StudioAnnotations.layer(props.prompt)),
    ),
  ),
);
