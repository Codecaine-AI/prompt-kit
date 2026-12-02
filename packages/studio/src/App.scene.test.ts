import { HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { StudioPrompt } from "../server/studio-api";
import { AppNoDeps } from "./App";
import { StudioRequestError } from "./shared/catalog";

const prompt: StudioPrompt = {
  key: "letters/draft",
  root: "/scratch/letters",
  promptPath: "draft.json",
  id: "draft",
  title: "Draft letter",
  projectId: "letters",
  projectName: "Letters",
  declaredVariables: [],
};
const shell = { initialCollapsed: false, initialTheme: "light" as const, shortcut: "Ctrl+\\" };
const catalog = { workspace: prompt.root, prompts: [prompt] };

describe("App", () => {
  it.effect("shows the catalog's failure in place of the opened prompt", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { pathname: "/p/letters/draft", ...shell });
      // The prompt the URL names is read beside the catalog; the prompt page shows it.
      s.keepPending("prompt")
        .expect(Locator.text("Loading the catalog…")).toHaveAttributes({ class: "studio-message" })
        .loadFailed("catalog", new StudioRequestError({ message: "Current catalog failure", status: 503 }))
        .expect(Locator.text("Current catalog failure")).toHaveAttributes({ class: "studio-message", "data-tone": "danger" })
        .expect(Locator.text("Loading the prompt…")).toBeAbsent();
    }),
  );

  it.effect("opens the prompt the URL names once the catalog loads", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { pathname: "/p/letters/draft", ...shell });
      // The prompt page is a lazy child, a leaf here: App.play.test.ts opens it for real.
      // The App reads the prompt beside the catalog: `loaded` throws for a query with no args.
      s.loaded("prompt", { ...prompt, hash: "draft-revision", document: { kind: "prompt", schemaVersion: "prompt-kit/v1", id: "draft", nodes: [] } })
        .loaded("catalog", catalog)
        .expect(Locator.text("Loading the catalog…")).toBeAbsent()
        .expect(Locator.text("Choose a prompt in the sidebar to open it in the Lab.")).toBeAbsent()
        .expect(Locator.text("Current catalog failure")).toBeAbsent();
    }),
  );

  it.effect("asks for a prompt on the index page, and says when the catalog is empty", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { pathname: "/", ...shell });
      s.loaded("catalog", catalog).expect(Locator.text("Choose a prompt in the sidebar to open it in the Lab.")).toExist();
      const empty = yield* HtmlScene.make(AppNoDeps, { pathname: "/", ...shell });
      empty.loaded("catalog", { workspace: prompt.root, prompts: [] }).expect(Locator.text("The catalog has no prompts.")).toExist();
    }),
  );
});
