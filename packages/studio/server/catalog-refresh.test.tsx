import { afterAll, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { PromptDocument } from "@codecaine-ai/prompt-kit";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStudioApi, type StudioPromptDetail } from "./studio-api";

let ui: typeof import("@testing-library/react/pure");
let PromptLab: typeof import("../src/_components/PromptLab").PromptLab;
const nativeFetch = globalThis.fetch;

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://localhost" });
  await import("../../prompt-kit/react-dedup");
  ui = await import("@testing-library/react/pure");
  ({ PromptLab } = await import("../src/_components/PromptLab"));
});

afterAll(() => GlobalRegistrator.unregister());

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
