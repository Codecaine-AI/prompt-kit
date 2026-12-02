// @vitest-environment node
/**
 * The React `PromptInlineLab` in Chromium, in a React 19 host under
 * StrictMode: the lab mounts, a typed edit reaches the host as a draft and,
 * after the autosave debounce, as one `onSave` call; the host's revisions
 * zone shows in the outline's history view; and after the unmount no
 * listener, timer, animation frame, fiber or DOM node is left, over one
 * cycle and over ten.
 */
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { probe, withFixture } from "../testing/browser";
import "./PromptInlineLab.tsx";

const FIXTURE = "react/PromptInlineLab.browser.fixture.tsx";
const host = <A,>(page: Page, call: string): Promise<A> => page.evaluate((call) => (globalThis as any).__host[call](), call);

const settled = async (page: Page) => {
	// Every fiber of the mount has ended once its Scope closed.
	await expect.poll(async () => (await probe(page)).fibers, { timeout: 5000 }).toBe(0);
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));
	return probe(page);
};

it("the React lab mounts, autosaves a typed edit and unmounts with no leak", () =>
	withFixture(FIXTURE, async (page) => {
		const base = await settled(page);

		await host(page, "mount");
		await page.locator("[data-lab-dock]").waitFor();
		const row = page.locator('[data-prompt-node-id="intro"] [data-prompt-row-content]');
		await row.waitFor();
		// No wrapper element: the lab's root is the host element's own child, and fills it.
		expect(await page.evaluate(() => document.querySelector("[data-lab-mode]")?.parentElement?.getAttribute("data-testid"))).toBe("host");
		expect((await page.locator("[data-lab-mode]").boundingBox())?.height).toBe(600);
		const mounted = await probe(page);
		expect(mounted.fibers).toBeGreaterThan(0);
		expect(mounted.listeners).toBeGreaterThan(base.listeners);

		// A click puts the caret in the row; typing edits the document.
		await row.click();
		const editor = page.locator("textarea");
		await editor.waitFor();
		await page.keyboard.press("End");
		await page.keyboard.type(" Twice.");
		await expect.poll(() => editor.inputValue()).toBe("Read the scene. Twice.");
		await expect.poll(async () => (await host<Array<string>>(page, "drafts")).at(-1) ?? "").toContain("Read the scene. Twice.");
		// The collapsed rail says the draft is not saved yet.
		await page.getByRole("button", { name: /^Prompt: (Unsaved changes|Saving)$/ }).waitFor();
		expect(await host<Array<string>>(page, "saves")).toEqual([]);

		// The debounce ends: one save, of the draft as typed.
		await expect.poll(() => host<Array<string>>(page, "saves"), { timeout: 6000 }).toHaveLength(1);
		expect((await host<Array<string>>(page, "saves"))[0]).toContain("Read the scene. Twice.");
		await page.getByRole("button", { name: "Prompt", exact: true }).waitFor();

		// Cmd/Ctrl+Z walks the draft back, and the draft is dirty again.
		await page.keyboard.press("Control+z");
		await expect.poll(async () => (await host<Array<string>>(page, "drafts")).at(-1) ?? "").not.toContain("Twice.");

		// The host's React content rides the revisions host slot.
		await page.getByRole("button", { name: "Expand outline" }).click();
		await page.getByRole("button", { name: "History" }).click();
		await expect.poll(() => page.locator("[data-lab-panel-history]").textContent()).toBe("Revision 3");

		await host(page, "unmount");
		expect(await settled(page)).toEqual({ ...base, fibers: 0 });
		expect(await page.locator("[data-lab-dock]").count()).toBe(0);
		expect(await page.getByTestId("revisions").count()).toBe(0);
		expect(await page.locator("style[data-lab-style]").count()).toBe(0);

		for (let cycle = 0; cycle < 10; cycle++) {
			await host(page, "mount");
			await page.locator('[data-prompt-node-id="intro"] [data-prompt-row-content]').waitFor();
			await page.getByRole("button", { name: "AI" }).click();
			await page.locator('[data-lab-mode="annotate"]').waitFor();
			await host(page, "unmount");
			// The old mount's fibers end before the next mount: see the report's note on a click lost in that window.
			await settled(page);
		}
		// A host that swaps the lab for a new instance in one commit (a `key`) gets a live lab each time.
		await host(page, "mount");
		await page.locator('[data-prompt-node-id="intro"] [data-prompt-row-content]').waitFor();
		for (let cycle = 0; cycle < 3; cycle++) {
			await page.getByRole("button", { name: "AI" }).click();
			await page.locator('[data-lab-mode="annotate"]').waitFor();
			await host(page, "remount");
			await page.locator('[data-lab-mode="edit"]').waitFor();
		}
		await host(page, "unmount");
		expect(await settled(page)).toEqual({ ...base, fibers: 0 });
	}), 120_000);
