/**
 * The prompt page: loads one catalog prompt and mounts the Lab on it (LoadedLab), keyed by the
 * revision's hash: a new revision mounts a fresh Lab, which reads its document only on mount. A
 * reload with the same hash keeps the Lab and its draft. App.ts loads this module lazily, so the
 * Lab and its Layers stay out of the entry chunk.
 */
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { GetPrompt } from "../../queries/GetPrompt";
import { PromptEvents } from "../../shared/prompt-events";
import type { StudioPromptDetail } from "../../shared/studio-prompt";
import { LoadedLab } from "./_components/LoadedLab";

const PromptLabMessage = UiSchema.TaggedEnum({
  /** The Lab's read or write failed. */
  FailedLab: { message: Schema.String },
  /** An agent changed the prompt the Lab shows. */
  RequestedReloadLab: {},
});

/** Reloads the prompt: an agent changed it. The reload is the invalidation. */
export class ReloadPrompt extends Command.Service<ReloadPrompt>()("studio/ReloadPrompt", {
  args: { key: Schema.String },
  invalidates: ({ key }) => [GetPrompt.entry({ key })],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const PromptLabDef = Html.component({
  name: "PromptLab",
  props: Schema.Struct({ promptKey: Schema.String }),
  /** A failed read or save: the page shows it in place of the Lab, as the studio always has. */
  model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
  message: PromptLabMessage,
  queries: { prompt: { query: GetPrompt, args: ({ props }) => ({ key: props.promptKey }) } },
});

/** The prompt to show: the last one loaded. A failed reload keeps it, as the studio always has. */
const shown = (result: AsyncResult.AsyncResult<StudioPromptDetail, unknown>): StudioPromptDetail | undefined => Option.getOrUndefined(AsyncResult.value(result));

const Message = <M>(h: Html.H<M>, text: string, danger: boolean) =>
  h.p.class("studio-message").attr("data-tone", danger ? "danger" : undefined).children(text);

export const PromptLabNoDeps = PromptLabDef.make({
  init: () => ({ error: null }),
  update: {
    FailedLab: ($, { message }) => $.evolve({ error: message }),
    RequestedReloadLab: ($) => $.run(ReloadPrompt.make({ key: $.props.promptKey })),
  },
  view: (h, model) => {
    if (model.error !== null) return Message(h, model.error, true);
    const result = h.queries.prompt;
    const prompt = shown(result);
    if (prompt === undefined) {
      return AsyncResult.isFailure(result)
        ? Message(h, Option.match(AsyncResult.error(result), { onNone: () => "The prompt did not load.", onSome: (error) => error.message }), true)
        : Message(h, "Loading the prompt…", false);
    }
    return LoadedLab(h, {
      key: prompt.hash,
      props: { prompt },
      onEmit: {
        Failed: ({ message }) => PromptLabMessage.FailedLab({ message }),
        RequestedReload: () => PromptLabMessage.RequestedReloadLab(),
      },
    });
  },
});

/** GetPrompt comes from the App, which starts the read before this chunk loads. */
export const PromptLab = PromptLabNoDeps.pipe(Component.provide(Layer.mergeAll(ReloadPrompt.layer, PromptEvents.layer)));
