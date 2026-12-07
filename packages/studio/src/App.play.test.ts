import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import { App } from "./App";
import { settleUntil } from "./testing/settle";
import { serveStudio, stubEventSource, tempWorkspace } from "./testing/studio-server";

const shell = { initialCollapsed: false, initialTheme: "light" as const, shortcut: "Ctrl+\\" };
const letters = HtmlLocator.role("navigation", { name: "Letters" });

it.layer(TestHost.layer(), { buildPerTest: true })("App with the studio API", (it) => {
  it.effect.each([
    { id: "café", suffix: "caf%C3%A9", order: "slash first" },
    { id: "café", suffix: "caf%C3%A9", order: "plain first" },
    { id: "café", suffix: "caf%C3%A9", order: "plain only" },
    { id: "draft", suffix: "draft", order: "slash first" },
    { id: "draft", suffix: "draft", order: "plain first" },
    { id: "draft", suffix: "draft", order: "plain only" },
  ])("marks only the opened $id current in the catalog ($order)", ({ id, suffix, order }) =>
    Effect.gen(function* () {
      const plain = { id, path: "letter.json", title: "Plain ID letter", body: "The plain ID document." };
      const slash = { id: `${id}/`, path: "slash.json", title: "Slash ID letter", body: "The slash ID document." };
      const rows = order === "slash first" ? [slash, plain] : order === "plain first" ? [plain, slash] : [plain];
      const files: Record<string, unknown> = { "codecaine.prompts.json": { name: "Letters", standalonePrompts: rows.map((row) => ({ id: row.id, path: row.path })) } };
      for (const row of rows) {
        files[row.path] = { kind: "prompt", schemaVersion: "prompt-kit/v1", id: row === plain ? "letter" : "slash-letter", title: row.title, nodes: [{ type: "paragraph", id: "body", content: [row.body] }] };
      }
      const workspace = yield* tempWorkspace(files);
      const { origin, fetched } = yield* serveStudio(workspace);
      yield* stubEventSource;

      // The index page lists the catalog. The studio has no router: a link loads a new page.
      const index = yield* HtmlPlay.make(App, { pathname: "/", ...shell });
      yield* settleUntil(() => index.root.query(letters) !== undefined, "the catalog");
      const link = index.root.get(Locator.inside(letters, HtmlLocator.role("link", { name: plain.title })));
      const pathname = new URL(link._tag === "Element" ? (link.attrs["href"] ?? "") : "", origin).pathname;
      assert.isTrue(pathname.endsWith(`/${suffix}`), pathname);

      const opened = yield* HtmlPlay.make(App, { pathname, ...shell });
      yield* settleUntil(() => opened.root.query(Locator.className("studio-lab")) !== undefined, "the Lab");
      yield* opened.expect(HtmlLocator.role("heading", { level: 1 })).toHaveText(plain.title);
      assert.isTrue(fetched.some((url) => url.startsWith("/api/annotations?")), "the Lab read the prompt's requests");
      const links = opened.root.all(Locator.inside(letters, HtmlLocator.role("link")));
      assert.deepStrictEqual(links.map((row) => Locator.textOf(row)), rows.map((row) => row.title));
      assert.deepStrictEqual(
        links.map((row) => (row._tag === "Element" ? (row.attrs["aria-current"] ?? null) : null)),
        rows.map((row) => (row === plain ? "page" : null)),
      );
      // Each row names the prompt it opens by its catalog key, `<project id>/<prompt id>`.
      assert.deepStrictEqual(
        links.map((row) => (row._tag === "Element" ? (row.attrs["id"] ?? "") : "").replace(/^prompt:letters-[0-9a-f]{8}\//, "")),
        rows.map((row) => row.id),
      );
    }), 20_000);
});
