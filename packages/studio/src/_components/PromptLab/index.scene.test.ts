import { HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { StudioPromptDetail } from "../../../server/studio-api";
import { StudioRequestError } from "../../shared/catalog";
import { LoadedLab, LoadedLabEvents } from "./_components/LoadedLab";
import { PromptLabNoDeps, ReloadPrompt } from "./index";
import { Component } from "@effect/ui";

const promptKey = "letters/draft";

const revision = (hash: string, text: string): StudioPromptDetail => ({
  key: promptKey,
  root: "/scratch/letters",
  promptPath: "draft.json",
  id: "draft",
  title: "Draft letter",
  projectId: "letters",
  projectName: "Letters",
  hash,
  declaredVariables: [],
  document: { kind: "prompt", schemaVersion: "prompt-kit/v1", id: "draft", nodes: [{ type: "paragraph", id: "body", content: [text] }] },
});

const failure = (message: string) => new StudioRequestError({ message, status: 503 });

describe("PromptLab", () => {
  it.effect("shows the startup failure in place of the Lab", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(PromptLabNoDeps, { promptKey });
      s.expect(Locator.text("Loading the prompt…")).toHaveAttributes({ class: "studio-message", "data-tone": false })
        .loadFailed("prompt", failure("Current startup failure"))
        .expect(Locator.text("Current startup failure")).toHaveAttributes({ class: "studio-message", "data-tone": "danger" });
    }),
  );

  it.effect("reloads when the Lab asks, keeps the Lab through a failed reload, and mounts a new one per revision", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(PromptLabNoDeps, { promptKey });
      // The Lab is keyed by the revision's hash: a step that names the key finds it.
      s.loaded("prompt", revision("initial", "Initial text"))
        .childEmit(LoadedLab, "initial", LoadedLabEvents.RequestedReload())
        .expectExact(ReloadPrompt);
      assert.deepStrictEqual(s.current.pending[0]?.command.args, { key: promptKey });
      s.resolve(ReloadPrompt, Component.noop)
        .loadFailed("prompt", failure("Obsolete reload failure"))
        .expect(Locator.text("Obsolete reload failure")).toBeAbsent()
        .childEmit(LoadedLab, "initial", LoadedLabEvents.RequestedReload())
        .resolve(ReloadPrompt, Component.noop)
        .loaded("prompt", revision("latest", "Newest text"))
        .childEmit(LoadedLab, "latest", LoadedLabEvents.RequestedReload())
        .resolve(ReloadPrompt, Component.noop);
      // The retired Lab is gone, so nothing it would report can reach the page.
      const retired = HtmlScene.start(PromptLabNoDeps, { promptKey }).loaded("prompt", revision("latest", "Newest text"));
      assert.throws(() => retired.childEmit(LoadedLab, "initial", LoadedLabEvents.Failed({ message: "Requests not loaded: Annotation service unavailable" })));
    }),
  );

  it.effect("shows the current Lab's failure in place of the Lab", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(PromptLabNoDeps, { promptKey });
      s.loaded("prompt", revision("initial", "Initial draft text"))
        .childEmit(LoadedLab, "initial", LoadedLabEvents.Failed({ message: "Requests not loaded: Annotation service unavailable" }))
        .expect(Locator.text("Requests not loaded: Annotation service unavailable")).toHaveAttributes({ class: "studio-message", "data-tone": "danger" });
    }),
  );
});
