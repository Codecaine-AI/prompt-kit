import { afterEach, expect, test, vi } from "vitest";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { Duplex, Readable, Writable } from "node:stream";
import { createStudioApi } from "./studio-api";

const createConnection = http.globalAgent.createConnection;
afterEach(() => {
  http.globalAgent.createConnection = createConnection;
});

/** The service's end of the connection, in memory. */
function fakeSocket(): Duplex {
  const socket = new Duplex({ read() {}, write: (_chunk, _encoding, done) => done() });
  const same = () => socket;
  return Object.assign(socket, { setTimeout: same, setNoDelay: same, setKeepAlive: same, ref: same, unref: same });
}

test("the page's event stream closes when the service drops the connection", async () => {
  const upstream = fakeSocket();
  http.globalAgent.createConnection = (() => upstream) as unknown as typeof createConnection;
  const req = Object.assign(Readable.from([]), { method: "GET", url: "/api/events", headers: { host: "localhost:1" } });
  let received = "";
  const page = Object.assign(
    new Writable({ write: (chunk, _encoding, done) => { received += chunk; done(); } }),
    { headersSent: false, writeHead() { page.headersSent = true; return page; }, flushHeaders() {} },
  );
  const api = createStudioApi({ workspace: tmpdir(), service: async () => ({ url: "http://127.0.0.1:9", token: "fixture-token" }) });
  api(req as unknown as IncomingMessage, page as unknown as ServerResponse, () => {});

  upstream.push("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n4\r\nabcd\r\n");
  await vi.waitFor(() => expect(received).toBe("abcd"));
  expect(page.closed).toBe(false);

  upstream.push(null);
  await vi.waitFor(() => expect(page.closed).toBe(true));
});
