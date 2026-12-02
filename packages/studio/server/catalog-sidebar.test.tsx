import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { PromptDocument } from "@codecaine-ai/prompt-kit";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { DetachedWindowAPI } from "happy-dom";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StrictMode } from "react";
import { createStudioApi, type StudioPromptDetail } from "./studio-api";

const nativeFetch = Bun.fetch;
let ownsDom = false;
let restoreDomUrl: (() => void) | undefined;
let ui: typeof import("@testing-library/react/pure");
let App: typeof import("../src/App").App;
let PromptLab: typeof import("../src/_components/PromptLab").PromptLab;

beforeAll(async () => {
  ownsDom = !GlobalRegistrator.isRegistered;
  if (ownsDom) {
    GlobalRegistrator.register({ url: "http://localhost/" });
  } else if ("happyDOM" in window && window.happyDOM instanceof DetachedWindowAPI) {
    const happyDOM = window.happyDOM;
    const originalUrl = window.location.href;
    restoreDomUrl = () => happyDOM.setURL(originalUrl);
    happyDOM.setURL("http://localhost/");
  }
  await import("../../prompt-kit/react-dedup");
  ui = await import("@testing-library/react/pure");
  ({ App } = await import("../src/App"));
  ({ PromptLab } = await import("../src/_components/PromptLab"));
});

afterAll(async () => {
  if (ownsDom) await GlobalRegistrator.unregister();
  restoreDomUrl?.();
});

test.each([
  { id: "café", suffix: "caf%C3%A9", order: "slash first" },
  { id: "café", suffix: "caf%C3%A9", order: "plain first" },
  { id: "café", suffix: "caf%C3%A9", order: "plain only" },
  { id: "draft", suffix: "draft", order: "slash first" },
  { id: "draft", suffix: "draft", order: "plain first" },
  { id: "draft", suffix: "draft", order: "plain only" },
])("marks only the opened $id current in the catalog ($order)", async ({ id, suffix, order }) => {
  const plain = { id, path: "letter.json", title: "Plain ID letter", body: "The plain ID document." };
  const slash = { id: `${id}/`, path: "slash.json", title: "Slash ID letter", body: "The slash ID document." };
  const rows = order === "slash first" ? [slash, plain] : [plain];
  if (order === "plain first") rows.push(slash);

  const workspace = await mkdtemp(join(tmpdir(), "studio-sidebar-"));
  const api = createStudioApi({ workspace });
  let fixtureAnnotationReads = 0;
  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url?.startsWith("/api/annotations?")) {
      fixtureAnnotationReads++;
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ annotations: [] }));
      return;
    }
    api(request, response, () => response.writeHead(404).end());
  });
  try {
    await writeFile(join(workspace, "codecaine.prompts.json"), JSON.stringify({
      name: "Letters",
      standalonePrompts: rows.map(({ id, path }) => ({ id, path })),
    }));
    for (const { path, title, body } of rows) {
      await writeFile(join(workspace, path), JSON.stringify({
        kind: "prompt",
        schemaVersion: "prompt-kit/v1",
        id: path === plain.path ? "letter" : "slash-letter",
        title,
        nodes: [{ type: "paragraph", id: "body", content: [body] }],
      }));
    }
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Studio did not start on loopback");

    const origin = `http://127.0.0.1:${address.port}`;
    if (!("happyDOM" in window) || !(window.happyDOM instanceof DetachedWindowAPI)) {
      throw new Error("Studio sidebar requires a Happy DOM window");
    }
    const happyDOM = window.happyDOM;
    const originalUrl = window.location.href;
    const originalFetch = globalThis.fetch;
    const originalEventSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
    const escapedRequests: string[] = [];
    const annotationRequests: Promise<Response>[] = [];
    try {
      happyDOM.setURL(origin);
      globalThis.fetch = Object.assign(
        (input: string | URL | Request, init?: RequestInit) => {
          const url = new URL(input instanceof Request ? input.url : input, origin);
          if (url.origin !== origin) {
            escapedRequests.push(url.href);
            return Promise.reject(new Error(`Request escaped the Studio fixture: ${url.href}`));
          }
          const response = nativeFetch(input instanceof Request ? input : url, init);
          if (url.pathname === "/api/annotations") annotationRequests.push(response);
          return response;
        },
        { preconnect: nativeFetch.preconnect },
      );
      Object.defineProperty(globalThis, "EventSource", {
        value: class extends EventTarget { close() {} },
        configurable: true,
      });

      const catalog = ui.render(<App />);
      const navigation = await catalog.findByRole("navigation", { name: "Letters" });
      const link = ui.within(navigation).getByRole<HTMLAnchorElement>("link", { name: plain.title });

      // Studio uses full-page navigation. Remount at the selected anchor's URL.
      happyDOM.setURL(link.href);
      expect(window.location.pathname.endsWith(`/${suffix}`)).toBe(true);
      catalog.unmount();
      const opened = ui.render(<App />);
      await opened.findByRole("heading", { level: 1, name: plain.title });
      await ui.within(opened.getByRole("main")).findByText(plain.body, { exact: true });
      await ui.act(async () => { await Promise.all(annotationRequests); });
      expect(escapedRequests).toEqual([]);
      expect(fixtureAnnotationReads).toBeGreaterThan(0);

      const sidebar = ui.within(opened.getByRole("navigation", { name: "Letters" }));
      const links = sidebar.getAllByRole("link");
      expect(links.map((row) => row.textContent)).toEqual(rows.map(({ title }) => title));
      expect(links.map((row) => row.getAttribute("aria-current"))).toEqual(
        rows.map((row) => row === plain ? "page" : null),
      );
    } finally {
      try {
        await ui.act(async () => { ui.cleanup(); });
      } finally {
        globalThis.fetch = originalFetch;
        if (originalEventSource) Object.defineProperty(globalThis, "EventSource", originalEventSource);
        else Reflect.deleteProperty(globalThis, "EventSource");
        happyDOM.setURL(originalUrl);
      }
    }
  } finally {
    await new Promise<void>((closed) => {
      server.close(() => closed());
      server.closeAllConnections();
    });
    await rm(workspace, { recursive: true, force: true });
  }
});

test.each<{
  scenario: string;
  variables: StudioPromptDetail["declaredVariables"];
  savedText: string;
  diagnostic: boolean;
}>([
  { scenario: "unchanged declarations and document", variables: undefined, savedText: "Dear friend", diagnostic: false },
  { scenario: "changed declarations and unchanged document", variables: [], savedText: "Dear friend", diagnostic: true },
  { scenario: "changed declarations and document", variables: [], savedText: "Hello friend", diagnostic: true },
])("Studio Lab refreshes after an annotation with $scenario", async ({ variables, savedText, diagnostic }) => {
  const workspace = await mkdtemp(join(tmpdir(), "studio-refresh-"));
  const manifestPath = join(workspace, "codecaine.prompts.json");
  const writeManifest = (declarations: string[] | undefined) =>
    writeFile(manifestPath, JSON.stringify({
      name: "letters", standalonePrompts: [{ path: "letter.json", variables: declarations }],
    }));
  const writePrompt = (text: string) =>
    writeFile(join(workspace, "letter.json"), JSON.stringify({
      kind: "prompt", schemaVersion: "prompt-kit/v1", id: "letter",
      nodes: [{ type: "paragraph", id: "body", content: [text] }],
    } satisfies PromptDocument));

  const api = createStudioApi({ workspace });
  const server = createServer((req, res) => api(req, res, () => res.writeHead(404).end()));
  const originalFetch = globalThis.fetch;
  const originalEventSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  const browser: {
    stream?: { onmessage?: (message: MessageEvent) => void };
    detailRequest?: Promise<Response>;
  } = {};

  try {
    await writeManifest(undefined);
    await writePrompt("Dear friend");
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Studio did not bind a TCP port");
    const origin = `http://127.0.0.1:${address.port}`;
    const listing = await nativeFetch(origin + "/api/studio/prompts");
    const { prompts }: { prompts: Array<{ key: string }> } = await listing.json();
    const [entry] = prompts;
    if (!entry) throw new Error("No standalone prompt in Studio catalog");

    // Deliver one server-sent message at the browser boundary. Detail requests
    // still reach Studio's route, discovery and store over HTTP.
    Object.defineProperty(globalThis, "EventSource", {
      configurable: true,
      value: class {
        onmessage?: (message: MessageEvent) => void;

        constructor() {
          browser.stream = this;
        }

        close() {
          delete browser.stream;
        }
      },
    });
    globalThis.fetch = Object.assign((input: RequestInfo | URL) => {
      const url = new URL(String(input), origin);
      if (url.pathname === "/api/annotations") {
        return Promise.resolve(Response.json({ annotations: [] }));
      }
      const request = nativeFetch(url).then(async (response) => {
        const body = await response.text();
        return new Response(body, { status: response.status, headers: response.headers });
      });
      browser.detailRequest = request.then((response) => response.clone());
      return request;
    }, { preconnect: nativeFetch.preconnect });

    const { container } = ui.render(<PromptLab promptKey={entry.key} />);
    const readDetail = async (): Promise<StudioPromptDetail> => {
      if (!browser.detailRequest) throw new Error("Studio did not fetch the prompt detail");
      const response = await browser.detailRequest;
      expect(response.status).toBe(200);
      return response.json();
    };
    const initialRequest = readDetail();
    await ui.act(async () => { await initialRequest; });
    const initial = await initialRequest;
    expect(initial.declaredVariables).toBeUndefined();

    const body = () => ui.within(container).getByText(/^(Dear|Hello) friend$/);
    const editor = () => ui.within(container).getByRole("textbox");
    const undeclaredVariable = () => ui.within(container).queryByText("Prompt references undeclared variable: name");
    const enterDraft = (text: string) => {
      ui.fireEvent.click(body());
      ui.fireEvent.change(editor(), { target: { value: text } });
    };

    enterDraft("Dear {{name}}");
    expect(undeclaredVariable()).toBeNull();
    if (variables !== undefined) await writeManifest(variables);
    if (savedText !== "Dear friend") await writePrompt(savedText);
    const onmessage = browser.stream?.onmessage;
    if (!onmessage) throw new Error("Studio did not subscribe to annotation events");
    delete browser.detailRequest;
    let refreshed: StudioPromptDetail | undefined;
    await ui.act(async () => {
      onmessage(new MessageEvent("message", {
        data: JSON.stringify({ root: initial.root, path: initial.promptPath, change: "replied" }),
      }));
      refreshed = await readDetail();
    });
    if (!refreshed) throw new Error("Studio did not refresh the detail");
    expect(refreshed.hash === initial.hash).toBe(savedText === "Dear friend");
    expect(refreshed.declaredVariables).toEqual(variables);

    if (savedText === "Dear friend") {
      expect(editor()).toHaveProperty("value", "Dear {{name}}");
    } else {
      expect(body().textContent).toBe("Hello friend");
      enterDraft("Hello {{name}}");
    }
    expect(undeclaredVariable() !== null).toBe(diagnostic);
  } finally {
    ui.cleanup();
    globalThis.fetch = originalFetch;
    if (originalEventSource) Object.defineProperty(globalThis, "EventSource", originalEventSource);
    else Reflect.deleteProperty(globalThis, "EventSource");
    await new Promise<void>((closed) => server.close(() => closed()));
    await rm(workspace, { recursive: true, force: true });
  }
});

const promptKey = "catalog/letter";
const promptEvent = { root: "/catalog", path: "letter.json" };

function revision(text: string) {
  return Response.json({
    key: promptKey,
    projectId: "catalog",
    projectName: "Catalog",
    root: promptEvent.root,
    promptPath: promptEvent.path,
    id: "letter",
    title: "Letter",
    hash: text,
    declaredVariables: [],
    document: {
      kind: "prompt", schemaVersion: "prompt-kit/v1", id: "letter",
      nodes: [{ type: "paragraph", id: "body", content: [text] }],
    },
  });
}

async function withPromptReplies(
  replies: Promise<Response>[],
  run: (publish: () => void) => Promise<void>,
) {

  let publish: (() => void) | undefined;
  class LocalEvents {
    onmessage?: (event: MessageEvent) => void;
    constructor() {
      publish = () => this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(promptEvent) }));
    }
    close() {
      publish = undefined;
    }
  }
  const originalEvents = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, value: LocalEvents });
  const localFetch = async (input: Parameters<typeof fetch>[0]) => {
    if (String(input).includes("/api/annotations?")) return Response.json({ annotations: [] });
    if (String(input).startsWith("/api/studio/prompt?")) {
      const reply = replies.shift();
      if (reply) return reply;
    }
    throw new Error("Unexpected fetch: " + String(input));
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(localFetch, { preconnect: nativeFetch.preconnect });

  try {
    await run(() => {
      if (!publish) throw new Error("Studio did not subscribe to annotation events");
      publish();
    });
  } finally {
    ui.cleanup();
    globalThis.fetch = originalFetch;
    if (originalEvents) Object.defineProperty(globalThis, "EventSource", originalEvents);
    else Reflect.deleteProperty(globalThis, "EventSource");
  }
}

test("Studio keeps the newest prompt text when an earlier reload finishes last", async () => {
  const older = Promise.withResolvers<Response>();
  const replies = [Promise.resolve(revision("Initial text")), older.promise, Promise.resolve(revision("Newest text"))];
  await withPromptReplies(replies, async (publish) => {
    const view = ui.render(<PromptLab promptKey={promptKey} />);
    await view.findByText("Initial text");
    await ui.act(async () => { publish(); publish(); });
    expect(view.queryByText("Newest text")).toBeTruthy();
    await ui.act(async () => { older.resolve(revision("Earlier text")); });
    expect(view.queryByText("Newest text")).toBeTruthy();
    expect(view.queryByText("Earlier text")).toBeNull();
  });
});

test.each([
  { outcome: "success", reply: () => revision("Earlier text") },
  { outcome: "failure", reply: () => Response.json({ detail: "Obsolete startup failure" }, { status: 503 }) },
])("Studio keeps reloaded text after a discarded startup $outcome", async ({ reply }) => {
  const discardedStartup = Promise.withResolvers<Response>();
  const currentStartup = Promise.withResolvers<Response>();
  const replies = [
    discardedStartup.promise,
    currentStartup.promise,
    Promise.resolve(revision("Newest text")),
  ];
  await withPromptReplies(replies, async (publish) => {
    const view = ui.render(<StrictMode><PromptLab promptKey={promptKey} /></StrictMode>);
    await ui.act(async () => { currentStartup.resolve(revision("Initial text")); });
    expect(view.getByText("Initial text")).toBeTruthy();
    await ui.act(async () => { publish(); });
    expect(view.getByText("Newest text")).toBeTruthy();

    await ui.act(async () => { discardedStartup.resolve(reply()); });
    expect(view.queryByText("Earlier text")?.textContent).toBeUndefined();
    expect(view.queryByText("Obsolete startup failure")?.textContent).toBeUndefined();
    expect(view.getByText("Newest text")).toBeTruthy();
  });
});

test("Studio shows the current startup failure after Strict Mode replays startup", async () => {
  const discardedStartup = Promise.withResolvers<Response>();
  const currentStartup = Promise.withResolvers<Response>();
  await withPromptReplies([discardedStartup.promise, currentStartup.promise], async () => {
    const view = ui.render(<StrictMode><PromptLab promptKey={promptKey} /></StrictMode>);
    await ui.act(async () => {
      currentStartup.resolve(Response.json({ detail: "Current startup failure" }, { status: 503 }));
    });
    expect(view.getByText("Current startup failure")).toBeTruthy();
    await ui.act(async () => { discardedStartup.resolve(revision("Earlier text")); });
    expect(view.getByText("Current startup failure")).toBeTruthy();
    expect(view.queryByText("Earlier text")).toBeNull();
  });
});
