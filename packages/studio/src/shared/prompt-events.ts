/**
 * The Prompt service's event stream (`/api/events`, through the studio's proxy): an agent's reply
 * or resolve, or a change to a prompt file. The prompt page reloads its prompt and requests when an
 * event names them.
 */
import { Context, Effect, Layer, Option, Queue, Schema, Stream } from "effect";

/** One event: the project root and the prompt path it is about. Other fields are not read. */
export const PromptChange = Schema.Struct({
  root: Schema.optionalKey(Schema.String),
  path: Schema.optionalKey(Schema.String),
});
export type PromptChange = typeof PromptChange.Type;

const decodeChange = Schema.decodeUnknownOption(Schema.fromJsonString(PromptChange));

export class PromptEvents extends Context.Service<PromptEvents, {
  /** Every event while the stream runs. The connection opens when the stream starts and closes when it ends. */
  readonly changes: Stream.Stream<PromptChange>;
}>()("studio/PromptEvents") {
  static readonly layer = Layer.succeed(this, {
    changes: Stream.callback<PromptChange>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const events = new EventSource("/api/events");
          events.onmessage = (message: MessageEvent<unknown>) => {
            const change = typeof message.data === "string" ? decodeChange(message.data) : Option.none();
            if (Option.isSome(change)) Queue.offerUnsafe(queue, change.value);
          };
          return events;
        }),
        (events) => Effect.sync(() => events.close()),
      ),
    ),
  });
}
