import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { StrictMode } from "react";
import type { StudioPrompt, StudioPromptDetail } from "./studio-api";

const prompt = {
  key: "letters/draft",
  root: "/scratch/letters",
  promptPath: "draft.json",
  id: "draft",
  title: "Draft letter",
  projectId: "letters",
  projectName: "Letters",
  declaredVariables: [],
} satisfies StudioPrompt;
const body = "Opened draft letter";
const origin = "http://localhost";

let ui: typeof import("@testing-library/react/pure");
let App: typeof import("../src/App").App;

beforeAll(async () => {
  const { queueMicrotask, setImmediate } = globalThis;
  GlobalRegistrator.register({ url: origin + "/p/letters/draft" });
  // React caches these callbacks across test files. Keep them tied to Bun.
  Object.assign(globalThis, { queueMicrotask, setImmediate });
  await import("../../prompt-kit/react-dedup");
  ui = await import("@testing-library/react/pure");
  ({ App } = await import("../src/App"));
});

afterAll(() => GlobalRegistrator.unregister());

function catalog() {
  return Response.json({ workspace: prompt.root, prompts: [prompt] });
}

function catalogFailure(detail: string) {
  return Response.json({ detail }, { status: 503 });
}

async function withCatalogReplay(
  replies: Promise<Response>[],
  verify: (main: HTMLElement) => Promise<void>,
) {
  const originalEvents = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", {
    configurable: true,
    value: class { close() {} },
  });
  const localFetch = async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(input instanceof Request ? input.url : input, origin);
    if (url.origin === origin) {
      if (url.pathname === "/api/studio/prompts") {
        const reply = replies.shift();
        if (reply) return reply;
      }
      if (url.pathname === "/api/studio/prompt" && url.searchParams.get("key") === prompt.key) {
        return Response.json({
          ...prompt,
          hash: "draft-revision",
          document: {
            kind: "prompt",
            schemaVersion: "prompt-kit/v1",
            id: "draft",
            nodes: [{ type: "paragraph", id: "body", content: [body] }],
          },
        } satisfies StudioPromptDetail);
      }
      if (url.pathname === "/api/annotations") return Response.json({ annotations: [] });
    }
    throw new Error("Unexpected request " + url.href);
  };
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(localFetch, { preconnect: Bun.fetch.preconnect }),
  );

  try {
    const view = ui.render(<StrictMode><App /></StrictMode>);
    expect(view.getByText("Loading the catalog…")).toBeTruthy();
    expect(replies).toHaveLength(0);
    await verify(view.getByRole("main"));
  } finally {
    try {
      ui.cleanup();
    } finally {
      fetchMock.mockRestore();
      if (originalEvents) Object.defineProperty(globalThis, "EventSource", originalEvents);
      else Reflect.deleteProperty(globalThis, "EventSource");
    }
  }
}

test("Studio keeps the opened prompt when the discarded catalog returns an error", async () => {
  const discarded = Promise.withResolvers<Response>();
  const current = Promise.withResolvers<Response>();
  await withCatalogReplay([discarded.promise, current.promise], async (main) => {
    const view = ui.within(main);
    await ui.act(async () => { current.resolve(catalog()); });
    expect(view.getByText(body)).toBeTruthy();

    await ui.act(async () => { discarded.resolve(catalogFailure("Discarded catalog failure")); });
    expect(view.queryByText("Discarded catalog failure")?.textContent).toBeUndefined();
    expect(view.getByText(body)).toBeTruthy();
  });
});

test("Studio shows a current catalog error even if the discarded catalog succeeds", async () => {
  const discarded = Promise.withResolvers<Response>();
  const current = Promise.withResolvers<Response>();
  await withCatalogReplay([discarded.promise, current.promise], async (main) => {
    const view = ui.within(main);
    await ui.act(async () => { current.resolve(catalogFailure("Current catalog failure")); });
    expect(view.getByText("Current catalog failure")).toBeTruthy();

    await ui.act(async () => { discarded.resolve(catalog()); });
    expect(view.getByText("Current catalog failure")).toBeTruthy();
    expect(view.queryByText(body)).toBeNull();
  });
});
