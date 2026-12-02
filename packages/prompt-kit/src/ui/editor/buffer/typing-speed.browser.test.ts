// @vitest-environment node
// Typing speed on a document of more than 200 rows: the time from a key's
// `input` event to the surface's last DOM write for it, and to the end of the
// first frame after that write. The same probe ran on the React surface of
// commit 28f2330 for the port's baseline (the numbers are in the port report).
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";

const FIXTURE = "ui/editor/buffer/typing-speed.browser.fixture.ts";
const TEXT = "the quick brown fox jumps over the lazy dog and keeps running far away today ok";
const WARMUP = 10;
/** A loose budget for a loaded machine. A quiet one commits a key in about 4 ms. */
const COMMIT_BUDGET_MS = 100;

interface Sample {
	readonly commit: number;
	readonly paint: number;
}

/** Installs `__speed.settle()`: it waits for the key's DOM writes to stop and returns the two times. */
const installProbe = () => {
	let input = 0;
	let lastWrite = 0;
	new MutationObserver(() => {
		lastWrite = performance.now();
	}).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
	window.addEventListener("input", () => { input = performance.now(); }, true);
	const frame = () =>
		new Promise<number>((resolve) =>
			requestAnimationFrame(() => {
				const channel = new MessageChannel();
				channel.port1.onmessage = () => resolve(performance.now());
				channel.port2.postMessage(0);
			}),
		);
	(globalThis as unknown as { __speed: { settle: () => Promise<Sample> } }).__speed = {
		settle: async () => {
			let seen = -1;
			let painted = 0;
			let quiet = 0;
			const deadline = performance.now() + 3000;
			while ((quiet < 3 || seen < input) && performance.now() < deadline) {
				const end = await frame();
				if (lastWrite !== seen) {
					seen = lastWrite;
					painted = end;
					quiet = 0;
				} else quiet += 1;
			}
			return { commit: seen - input, paint: painted - input };
		},
	};
};

const settle = (page: Page): Promise<Sample> =>
	page.evaluate(() => (globalThis as unknown as { __speed: { settle: () => Promise<Sample> } }).__speed.settle());

const median = (values: ReadonlyArray<number>): number =>
	[...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN;

it("PromptFlowXml: a key typed into a 200-row document reaches the DOM within the budget", () =>
	withFixture(FIXTURE, async (page) => {
		await page.locator("[data-prompt-flow-rows]").waitFor();
		expect(await page.locator("[data-row-index]").count()).toBeGreaterThanOrEqual(200);
		const row = page.locator('[data-prompt-node-id="s4-p3"] [data-prompt-row-content]');
		await row.scrollIntoViewIfNeeded();
		const box = await row.boundingBox();
		if (box === null) throw new Error("The row has no layout");
		// A click past the end of the text lands the caret at the end.
		await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
		await page.waitForFunction(() => document.activeElement instanceof HTMLTextAreaElement);
		await page.keyboard.press("End");
		await page.evaluate(installProbe);
		const samples: Array<Sample> = [];
		for (const key of TEXT) {
			await page.keyboard.type(key);
			samples.push(await settle(page));
		}
		// Every key reached the editor and the host, in order.
		expect(await page.evaluate(() => (document.activeElement as HTMLTextAreaElement).value)).toMatch(new RegExp(`${TEXT}$`));
		expect(await page.locator("[data-speed-version]").textContent()).toBe(String(TEXT.length));
		const measured = samples.slice(WARMUP);
		const commit = median(measured.map((sample) => sample.commit));
		const paint = median(measured.map((sample) => sample.paint));
		console.log(`typing speed, 200-row document: input to last DOM write ${commit.toFixed(1)} ms, to the frame's end ${paint.toFixed(1)} ms (medians of ${measured.length} keys)`);
		expect(commit).toBeGreaterThanOrEqual(0);
		expect(commit).toBeLessThan(COMMIT_BUDGET_MS);
	}), 120_000);
