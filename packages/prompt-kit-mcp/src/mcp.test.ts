import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MCP_INSTRUCTIONS } from "./instructions";
import { CLI_PATH, PACKAGE_ROOT } from "./lifecycle";

const clients: Client[] = [];
afterEach(async () => { await Promise.all(clients.splice(0).map(client => client.close())); });

test("the prompt block stays within 12 lines and 800 bytes, names the first calls, and the CLI prints it unchanged", async () => {
  expect(MCP_INSTRUCTIONS.split("\n").length).toBeLessThanOrEqual(12);
  expect(Buffer.byteLength(MCP_INSTRUCTIONS)).toBeLessThanOrEqual(800);
  for (const phrase of ["prompts_capabilities first", 'topic "standards"', "prompts_check with task_id", "compaction"]) expect(MCP_INSTRUCTIONS).toContain(phrase);
  const run = Bun.spawn([process.execPath, CLI_PATH, "instructions"], { stdout: "pipe", stderr: "pipe" });
  expect(await new Response(run.stdout).text()).toBe(`${MCP_INSTRUCTIONS}\n`);
  expect(await run.exited).toBe(0);
});

describe("stdio MCP bridge", () => {
  test("forwards real MCP tool and resource requests to the authenticated loopback daemon", async () => {
    const root = await mkdtemp(join(tmpdir(), "prompt-mcp-protocol-"));
    const stateDir = join(root, "state");
    const token = "fixture-token";
    const requests: Array<{ workspace: string; name: string; arguments: Record<string, unknown> }> = [];
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
      if (request.headers.get("authorization") !== `Bearer ${token}`) return new Response("Unauthorized", { status: 401 });
      const url = new URL(request.url);
      if (url.pathname === "/health") return Response.json({ service: "codecaine-prompts", pid: 456 });
      if (url.pathname === "/tools") return Response.json({ tools: [{ name: "prompts_discover", description: "Discover prompts", inputSchema: { type: "object", properties: {} } }, { name: "prompts_guidance", description: "Read guidance", inputSchema: { type: "object", properties: {} } }] });
      if (url.pathname === "/rpc") {
        const body = await request.json() as typeof requests[number]; requests.push(body);
        if (body.name === "prompts_guidance") return Response.json({ content: [{ type: "text", text: "serialized" }], structuredContent: { ok: true, topics: [{ id: "standards", title: "Prompt Authoring Standards", bytes: 100, parts: 1, required_for: ["prompts_apply_ops"] }] } });
        return Response.json({ content: [{ type: "text", text: "discovered" }], structuredContent: { ok: true, workspace: body.workspace, projects: [] } });
      }
      return new Response("Not found", { status: 404 });
    }});
    try {
      await mkdir(stateDir);
      await writeFile(join(stateDir, "daemon.json"), JSON.stringify({ url: `http://127.0.0.1:${server.port}`, token, pid: 456, packageRoot: PACKAGE_ROOT, startedAt: new Date().toISOString() }));
      const client = new Client({ name: "prompt-protocol-test", version: "1.0.0" }); clients.push(client);
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI_PATH, "mcp", "--workspace", root], env: { ...getDefaultEnvironment(), CODECAINE_PROMPTS_STATE_DIR: stateDir } }));
      expect(client.getInstructions()).toBe(MCP_INSTRUCTIONS);
      expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(["prompts_discover", "prompts_guidance"]);
      const called = await client.callTool({ name: "prompts_discover", arguments: {} });
      expect(called.structuredContent).toMatchObject({ ok: true, workspace: root });
      const resources = await client.listResources();
      expect(resources.resources[0]?.uri).toBe("codecaine://prompts/guidance");
      const resource = await client.readResource({ uri: "codecaine://prompts/guidance" });
      expect(resource.contents[0]).toMatchObject({ mimeType: "application/json" });
      expect(JSON.parse((resource.contents[0] as { text: string }).text).topics[0]).toMatchObject({ id: "standards", required_for: ["prompts_apply_ops"] });
      expect(requests.map(item => item.name)).toEqual(["prompts_discover", "prompts_guidance"]);
      expect(requests.every(item => item.workspace === root)).toBe(true);
    } finally { server.stop(true); await rm(root, { recursive: true, force: true }); }
  }, 15_000);
});

/** A fake daemon: it checks the bearer token, answers /health, /tools and /rpc, and counts each /rpc call by name. */
function fakeDaemon(token: { value: string }, pid: number, calls: string[]) {
  return Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    if (request.headers.get("authorization") !== `Bearer ${token.value}`) return new Response("Unauthorized", { status: 401 });
    const url = new URL(request.url);
    if (url.pathname === "/health") return Response.json({ service: "codecaine-prompts", pid });
    if (url.pathname === "/tools") return Response.json({ tools: [{ name: "prompts_discover", description: "Discover prompts", inputSchema: { type: "object", properties: {} } }] });
    const body = await request.json() as { name: string; workspace: string };
    calls.push(body.name);
    if (body.name === "crash") return new Response("Internal error", { status: 500 });
    if (body.name === "refused") return Response.json({ content: [{ type: "text", text: "refused" }], isError: true });
    return Response.json({ content: [{ type: "text", text: "ok" }], structuredContent: { ok: true, pid, workspace: body.workspace } });
  }});
}

describe("stdio MCP bridge after a daemon restart", () => {
  let root = "";
  const servers: Array<{ stop: (force?: boolean) => unknown }> = [];
  afterEach(async () => { for (const server of servers.splice(0)) server.stop(true); if (root) await rm(root, { recursive: true, force: true }); });

  /** A temp state directory with daemon.json for the server, and a bridge connected to it. */
  async function setup(server: { port: number | undefined }, token: string, pid: number) {
    root = await mkdtemp(join(tmpdir(), "prompt-mcp-reconnect-"));
    const stateDir = join(root, "state");
    await mkdir(stateDir);
    const writeState = (port: number | undefined, token: string, pid: number) => writeFile(join(stateDir, "daemon.json"),
      JSON.stringify({ url: `http://127.0.0.1:${port}`, token, pid, packageRoot: PACKAGE_ROOT, startedAt: new Date().toISOString() }));
    await writeState(server.port, token, pid);
    const client = new Client({ name: "prompt-reconnect-test", version: "1.0.0" }); clients.push(client);
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI_PATH, "mcp", "--workspace", root], env: { ...getDefaultEnvironment(), CODECAINE_PROMPTS_STATE_DIR: stateDir } }));
    return { client, stateDir, writeState };
  }

  test("a daemon that restarts on a new port with a new token serves the next call and tools/list", async () => {
    const calls: string[] = [];
    const first = fakeDaemon({ value: "token-a" }, 401_001, calls); servers.push(first);
    const { client, writeState } = await setup(first, "token-a", 401_001);
    expect((await client.callTool({ name: "prompts_discover", arguments: {} })).structuredContent).toMatchObject({ pid: 401_001 });
    first.stop(true);
    const second = fakeDaemon({ value: "token-b" }, 401_002, calls); servers.push(second);
    await writeState(second.port, "token-b", 401_002);
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(["prompts_discover"]);
    second.stop(true);
    const third = fakeDaemon({ value: "token-c" }, 401_003, calls); servers.push(third);
    await writeState(third.port, "token-c", 401_003);
    expect((await client.callTool({ name: "prompts_discover", arguments: {} })).structuredContent).toMatchObject({ pid: 401_003 });
    expect(calls).toEqual(["prompts_discover", "prompts_discover"]);
  }, 20_000);

  test("a 401 after the token rotates re-reads daemon.json and the call succeeds", async () => {
    const calls: string[] = [];
    const token = { value: "token-a" };
    const server = fakeDaemon(token, 401_004, calls); servers.push(server);
    const { client, writeState } = await setup(server, "token-a", 401_004);
    expect((await client.callTool({ name: "prompts_discover", arguments: {} })).isError).toBeFalsy();
    token.value = "token-b";
    await writeState(server.port, "token-b", 401_004);
    expect((await client.callTool({ name: "prompts_discover", arguments: {} })).structuredContent).toMatchObject({ ok: true });
    expect(calls).toEqual(["prompts_discover", "prompts_discover"]);
  }, 20_000);

  test("a call that reached the daemon and got a 500 or an isError result runs once", async () => {
    const calls: string[] = [];
    const server = fakeDaemon({ value: "token-a" }, 401_005, calls); servers.push(server);
    const { client } = await setup(server, "token-a", 401_005);
    await expect(client.callTool({ name: "crash", arguments: {} })).rejects.toThrow("Prompt service error: 500");
    expect((await client.callTool({ name: "refused", arguments: {} })).isError).toBe(true);
    expect(calls).toEqual(["crash", "refused"]);
  }, 20_000);

  test("a daemon that stays down gives one clear error after the single lookup", async () => {
    const calls: string[] = [];
    const server = fakeDaemon({ value: "token-a" }, 401_006, calls); servers.push(server);
    const { client, stateDir } = await setup(server, "token-a", 401_006);
    server.stop(true);
    // Another process holds the startup lock, so the lookup cannot start a new daemon and gives up.
    await writeFile(join(stateDir, "startup.lock"), "");
    await expect(client.callTool({ name: "prompts_discover", arguments: {} })).rejects.toThrow("Timed out waiting for Prompt service startup");
    expect(calls).toEqual([]);
  }, 30_000);
});
