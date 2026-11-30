import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import type { StudioPromptDetail } from "./studio-api";

const origin = "http://localhost";
const root = "/scratch/letters";
const promptPath = "draft.json";
const promptKey = "letters/draft";

let ui: typeof import("@testing-library/react/pure");
let PromptLab: typeof import("../src/_components/PromptLab").PromptLab;

beforeAll(async () => {
  const { queueMicrotask, setImmediate } = globalThis;
  GlobalRegistrator.register({ url: origin });
  // React caches these callbacks across test files. Keep them tied to Bun.
  Object.assign(globalThis, { queueMicrotask, setImmediate });
  await import("../../prompt-kit/react-dedup");
  ui = await import("@testing-library/react/pure");
  ({ PromptLab } = await import("../src/_components/PromptLab"));
});

afterAll(() => GlobalRegistrator.unregister());

function revision(hash: string, text: string) {
  return Response.json({
    key: promptKey,
    root,
    promptPath,
    id: "draft",
    title: "Draft letter",
    projectId: "letters",
    projectName: "Letters",
    hash,
    declaredVariables: [],
    document: {
      kind: "prompt",
      schemaVersion: "prompt-kit/v1",
      id: "draft",
      nodes: [{ type: "paragraph", id: "body", content: [text] }],
    },
  } satisfies StudioPromptDetail);
}

function annotations() {
  return Response.json({ annotations: [] });
}

test.each([
  { owner: "retired", showsError: false },
  { owner: "current", showsError: true },
  { owner: "superseded read on the same", showsError: false },
  { owner: "same Lab after a discarded refresh", showsError: true },
])("Studio handles an annotation read failure ($owner)", async ({ owner, showsError }) => {
  const retired = Promise.withResolvers<Response>();
  const current = Promise.withResolvers<Response>();
  const discardedRefresh = owner === "same Lab after a discarded refresh";
  const sameRevision = discardedRefresh || owner === "superseded read on the same";
  const visibleText = sameRevision ? "Initial draft text" : "Refreshed draft text";
  const reads = sameRevision
    ? [retired.promise, current.promise]
    : [retired.promise, Promise.resolve(annotations()), current.promise];
  const details = [
    revision("initial", "Initial draft text"),
    revision(sameRevision ? "initial" : "latest", visibleText),
  ];

  if (discardedRefresh) {
    reads.push(Promise.resolve(Response.json({ detail: "Latest refresh failed" }, { status: 503 })));
    details.push(revision("initial", visibleText));
  }

  class LocalEvents {
    onmessage?: (event: MessageEvent) => void;
    closed = false;
    constructor(url: string) {
      expect(url).toBe("/api/events");
      streams.push(this);
    }
    close() {
      this.closed = true;
    }
    publish() {
      if (this.closed) throw new Error("Cannot publish to a closed stream");
      this.onmessage?.(new MessageEvent("message", {
        data: JSON.stringify({ root, path: promptPath }),
      }));
    }
  }
  const streams: LocalEvents[] = [];
  const originalEvents = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, value: LocalEvents });
  const localFetch = async (...[input, init]: Parameters<typeof fetch>) => {
    const url = new URL(input instanceof Request ? input.url : input, origin);
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (url.origin === origin && method === "GET") {
      if (url.pathname === "/api/studio/prompt" && url.searchParams.get("key") === promptKey) {
        const detail = details.shift();
        if (detail) return detail;
      }
      if (url.pathname === "/api/annotations" && url.searchParams.get("root") === root
        && url.searchParams.get("path") === promptPath) {
        const reply = reads.shift();
        if (reply) return reply;
      }
    }
    throw new Error("Unexpected request " + method + " " + url.href);
  };
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(localFetch, { preconnect: Bun.fetch.preconnect }),
  );

  try {
    const view = ui.render(<PromptLab promptKey={promptKey} />);
    await ui.act(async () => {});
    expect(view.getByText("Initial draft text")).toBeTruthy();
    expect(reads).toHaveLength(sameRevision && !discardedRefresh ? 1 : 2);
    const firstStream = streams.find((stream) => !stream.closed);
    if (!firstStream) throw new Error("The initial Lab did not open an event stream");

    await ui.act(async () => { firstStream.publish(); });
    if (discardedRefresh) await ui.act(async () => { firstStream.publish(); });
    expect(view.getByText(visibleText)).toBeTruthy();
    expect(firstStream.closed).toBe(!sameRevision);
    expect(reads).toHaveLength(0);

    const [successfulRead, failedRead] = showsError && !discardedRefresh ? [retired, current] : [current, retired];
    await ui.act(async () => { successfulRead.resolve(annotations()); });
    expect(view.getByText(visibleText)).toBeTruthy();

    await ui.act(async () => {
      failedRead.resolve(Response.json({ detail: "Annotation service unavailable" }, { status: 503 }));
    });
    const error = view.queryByText(/Annotation service unavailable/);
    if (showsError) {
      expect(error).toBeTruthy();
    } else {
      expect(error?.textContent).toBeUndefined();
      expect(view.getByText(visibleText)).toBeTruthy();
    }
  } finally {
    try {
      ui.cleanup();
    } finally {
      fetchMock.mockRestore();
      if (originalEvents) Object.defineProperty(globalThis, "EventSource", originalEvents);
      else Reflect.deleteProperty(globalThis, "EventSource");
    }
  }
});
