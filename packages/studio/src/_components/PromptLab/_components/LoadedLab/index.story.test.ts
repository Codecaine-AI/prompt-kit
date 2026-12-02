import { Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { StudioPromptDetail } from "../../../../../server/studio-api";
import { LoadedLabEvents, LoadedLabMessage, LoadedLabNoDeps, LoadRequests, ReloadRequests } from "./index";

const prompt: StudioPromptDetail = {
  key: "letters/draft",
  root: "/scratch/letters",
  promptPath: "draft.json",
  id: "draft",
  title: "Draft letter",
  projectId: "letters",
  projectName: "Letters",
  hash: "initial",
  document: { kind: "prompt", schemaVersion: "prompt-kit/v1", id: "draft", nodes: [{ type: "paragraph", id: "body", content: ["Dear friend"] }] },
};
const events = `prompt-events:${JSON.stringify(prompt.root)},${JSON.stringify(prompt.promptPath)}`;

describe("LoadedLab", () => {
  it.effect("loads the requests as it mounts, and reports a failed load", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(LoadedLabNoDeps, { prompt });
      s.expectExact(LoadRequests).resolve(LoadRequests, LoadedLabMessage.FailedLoadRequests({ reason: "Annotation service unavailable" }));
      s.emitted(LoadedLabEvents.Failed({ message: "Requests not loaded: Annotation service unavailable" }));
    }),
  );

  it.effect("reports a refused write, and on an agent's change reloads the requests and asks for the prompt", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(LoadedLabNoDeps, { prompt });
      s.resolve(LoadRequests, LoadedLabMessage.SucceededLoadRequests());
      assert.deepStrictEqual(s.subscriptions, [events, "failed-writes"]);
      s.subscription("failed-writes", LoadedLabMessage.FailedWriteRequest({ reason: "annotation request failed: 503" }))
        .emitted(LoadedLabEvents.Failed({ message: "Request not saved: annotation request failed: 503" }))
        .subscription(events, LoadedLabMessage.ChangedPromptOnServer())
        .expectExact(ReloadRequests)
        .emitted(LoadedLabEvents.RequestedReload())
        .resolve(ReloadRequests, Component.noop);
    }),
  );
});
