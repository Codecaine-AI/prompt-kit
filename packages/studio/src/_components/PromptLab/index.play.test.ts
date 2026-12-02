import type { PromptDocument } from "@codecaine-ai/prompt-kit";
import { Component } from "@effect/ui";
import { HtmlPlay } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { assert, it } from "@effect/vitest";
import { Deferred, Effect, Layer } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { StudioPromptDetail } from "../../../server/studio-api";
import { GetPrompt } from "../../queries/GetPrompt";
import { StudioRequestError } from "../../shared/catalog";
import { settleUntil } from "../../testing/settle";
import { serveStudio, tempWorkspace, testPromptEvents, writeJson } from "../../testing/studio-server";
import { PromptLabNoDeps, ReloadPrompt } from "./index";

const shownHash = (result: AsyncResult.AsyncResult<StudioPromptDetail, StudioRequestError> | undefined) =>
  result !== undefined && AsyncResult.isSuccess(result) ? result.value.hash : undefined;

it.layer(TestHost.layer(), { buildPerTest: true })("PromptLab with the studio API", (it) => {
  it.effect.each<{ scenario: string; variables: ReadonlyArray<string> | undefined; savedText: string }>([
    { scenario: "unchanged declarations and document", variables: undefined, savedText: "Dear friend" },
    { scenario: "changed declarations and unchanged document", variables: [], savedText: "Dear friend" },
    { scenario: "changed declarations and document", variables: [], savedText: "Hello friend" },
  ])("reloads the prompt after an agent's change with $scenario", ({ variables, savedText }) =>
    Effect.gen(function* () {
      const manifest = (declarations: ReadonlyArray<string> | undefined) => ({ name: "letters", standalonePrompts: [{ path: "letter.json", variables: declarations }] });
      const prompt = (text: string): PromptDocument => ({ kind: "prompt", schemaVersion: "prompt-kit/v1", id: "letter", nodes: [{ type: "paragraph", id: "body", content: [text] }] });
      const workspace = yield* tempWorkspace({ "codecaine.prompts.json": manifest(undefined), "letter.json": prompt("Dear friend") });
      const { fetched } = yield* serveStudio(workspace);
      const events = yield* testPromptEvents;
      const listing = yield* Effect.tryPromise(() => fetch("/api/studio/prompts").then((response) => response.json() as Promise<{ prompts: Array<{ key: string }> }>));
      const key = listing.prompts[0]?.key ?? "";
      const PromptLabTest = PromptLabNoDeps.pipe(
        Component.provide(Layer.mergeAll(GetPrompt.layer, ReloadPrompt.layer, events.layer)),
      );
      const play = yield* HtmlPlay.make(PromptLabTest, { promptKey: key });
      const entry = () => play.root.entry(GetPrompt, { key })?.view;
      yield* settleUntil(() => shownHash(entry()) !== undefined, "the prompt");
      const initial = entry() as AsyncResult.Success<StudioPromptDetail, StudioRequestError>;
      assert.isUndefined(initial.value.declaredVariables);
      yield* settleUntil(() => fetched.some((url) => url.startsWith("/api/annotations?")), "the requests");

      // An event about another prompt reloads nothing.
      const reads = () => fetched.filter((url) => url.startsWith("/api/studio/prompt?")).length;
      yield* events.publish({ root: initial.value.root, path: "other.json" });
      yield* TestHost.settle;
      assert.strictEqual(reads(), 1);

      if (variables !== undefined) yield* writeJson(workspace, "codecaine.prompts.json", manifest(variables));
      if (savedText !== "Dear friend") yield* writeJson(workspace, "letter.json", prompt(savedText));
      yield* events.publish({ root: initial.value.root, path: initial.value.promptPath });
      yield* settleUntil(() => reads() === 2 && !(entry()?.waiting ?? true), "the reload");
      const refreshed = entry() as AsyncResult.Success<StudioPromptDetail, StudioRequestError>;
      // The same hash keeps the Lab's instance and its draft; a new one mounts a fresh Lab.
      assert.strictEqual(refreshed.value.hash === initial.value.hash, savedText === "Dear friend");
      assert.deepStrictEqual(refreshed.value.declaredVariables, variables);
    }), 20_000);
});

const promptKey = "catalog/letter";
const revision = (text: string): StudioPromptDetail => ({
  key: promptKey,
  projectId: "catalog",
  projectName: "Catalog",
  root: "/catalog",
  promptPath: "letter.json",
  id: "letter",
  title: "Letter",
  hash: text,
  declaredVariables: [],
  document: { kind: "prompt", schemaVersion: "prompt-kit/v1", id: "letter", nodes: [{ type: "paragraph", id: "body", content: [text] }] },
});

/** The page with the prompt reads answered in order by `replies`, and no requests. */
const withReplies = (replies: Array<Effect.Effect<StudioPromptDetail, StudioRequestError>>) =>
  Effect.gen(function* () {
    // The Lab's request store reads through the studio API: an empty catalog answers it.
    yield* serveStudio(yield* tempWorkspace({}));
    const events = yield* testPromptEvents;
    const PromptLabTest = PromptLabNoDeps.pipe(
      Component.provide(
        Layer.mergeAll(
          GetPrompt.toLayer(() => replies.shift() ?? Effect.die(new Error("Unexpected prompt read"))),
          ReloadPrompt.layer,
          events.layer,
        ),
      ),
    );
    const play = yield* HtmlPlay.make(PromptLabTest, { promptKey });
    const shown = () => shownHash(play.root.entry(GetPrompt, { key: promptKey })?.view);
    yield* settleUntil(() => shown() === "Initial text", "the first prompt");
    const publish = events.publish({ root: "/catalog", path: "letter.json" }).pipe(Effect.andThen(TestHost.settle));
    return { shown, publish };
  });

it.layer(TestHost.layer(), { buildPerTest: true })("PromptLab reloads", (it) => {
  it.effect("keeps the newest prompt when an earlier reload finishes last", () =>
    Effect.gen(function* () {
      const older = yield* Deferred.make<StudioPromptDetail, StudioRequestError>();
      const page = yield* withReplies([Effect.succeed(revision("Initial text")), Deferred.await(older), Effect.succeed(revision("Newest text"))]);
      yield* page.publish;
      yield* page.publish;
      yield* settleUntil(() => page.shown() === "Newest text", "the newest prompt");
      yield* Deferred.succeed(older, revision("Earlier text"));
      yield* TestHost.settle;
      assert.strictEqual(page.shown(), "Newest text");
    }));

  it.effect.each([
    { outcome: "success", end: (reply: Deferred.Deferred<StudioPromptDetail, StudioRequestError>) => Deferred.succeed(reply, revision("Earlier text")) },
    { outcome: "failure", end: (reply: Deferred.Deferred<StudioPromptDetail, StudioRequestError>) => Deferred.fail(reply, new StudioRequestError({ message: "Obsolete failure", status: 503 })) },
  ])("shows the newest prompt after a discarded reload's $outcome", ({ end }) =>
    Effect.gen(function* () {
      const discarded = yield* Deferred.make<StudioPromptDetail, StudioRequestError>();
      const current = yield* Deferred.make<StudioPromptDetail, StudioRequestError>();
      const page = yield* withReplies([Effect.succeed(revision("Initial text")), Deferred.await(discarded), Deferred.await(current)]);
      yield* page.publish;
      yield* page.publish;
      yield* end(discarded);
      yield* TestHost.settle;
      assert.strictEqual(page.shown(), "Initial text");
      yield* Deferred.succeed(current, revision("Newest text"));
      yield* settleUntil(() => page.shown() === "Newest text", "the newest prompt");
    }));
});
