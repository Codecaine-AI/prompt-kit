/**
 * The browser checks' harness: the Vite page in browser/ on a free port in
 * 4110-4115, and the Chromium build that this Playwright version installs. `withFixture`
 * opens one fixture, fails on any page error, and stops everything it started.
 */
import { join } from "node:path";
import { expect } from "@effect/vitest";
import { chromium, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";

const BROWSER_DIR = join(import.meta.dirname, "..", "..", "browser");

const devServer = async (): Promise<ViteDevServer> => {
	const start = async (port: number) => {
		const server = await createServer({ configFile: join(BROWSER_DIR, "vite.config.ts"), logLevel: "error", server: { port, strictPort: true } });
		return server.listen().catch((error: unknown) => server.close().then(() => Promise.reject(error)));
	};
	for (let port = 4110; port < 4115; port++) {
		try {
			return await start(port);
		} catch {
			continue;
		}
	}
	return start(4115);
};

export interface Probe {
	/** Listeners on window, document and connected nodes. */
	readonly listeners: number;
	/** Listeners on any target, detached nodes included. */
	readonly allListeners: number;
	/** Live fibers of the mounts that report to the probe's fiberMetrics. */
	readonly fibers: number;
	readonly timers: number;
	readonly frames: number;
	readonly domNodes: number;
}

/** The page's leak probe counts (browser/probes.ts). */
export const probe = (page: Page): Promise<Probe> =>
	page.evaluate(() => (globalThis as unknown as { __probe: { counts: () => Probe } }).__probe.counts());

/**
 * Opens `fixture` (a path under src/, such as "ui/lab/TrackLab.browser.fixture.ts")
 * and runs `run` on the page. A page error or console error fails the check.
 */
export async function withFixture(
	fixture: string,
	run: (page: Page) => Promise<void>,
	options: { readonly viewport?: { readonly width: number; readonly height: number } } = {},
): Promise<void> {
	const server = await devServer();
	const browser = await chromium.launch();
	const errors: Array<string> = [];
	try {
		const page = await browser.newPage({ viewport: options.viewport ?? { width: 1280, height: 800 } });
		page.on("pageerror", (error) => errors.push(String(error)));
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text());
		});
		const base = server.resolvedUrls?.local[0]?.replace(/\/$/, "") ?? "";
		await page.goto(`${base}/?fixture=${encodeURIComponent(fixture)}`);
		await page.waitForFunction(() => document.body.dataset["fixtureReady"] !== undefined || document.body.dataset["fixtureError"] !== undefined);
		const missing = await page.evaluate(() => document.body.dataset["fixtureError"]);
		expect(missing, "the fixture exists").toBeUndefined();
		await run(page);
		expect(errors, "page errors").toEqual([]);
	} finally {
		// The server closes first. On dev-daddy-01, a connection that the client
		// closes first stays in LAST-ACK on the server's side for a while. A later
		// page that connects from the same client port then hangs in `goto`.
		await server.close();
		await browser.close();
	}
}
