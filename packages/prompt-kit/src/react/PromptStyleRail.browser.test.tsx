// @vitest-environment node
/**
 * The React PromptStyleRail and PromptStyleSidebar in Chromium, in a React 19
 * host under StrictMode: a change in the rail calls the host's onChange with
 * normalized settings and the rail shows what the host keeps, reset and close
 * call their callbacks, the sidebar's edge asks for a width, and after each
 * unmount no listener, timer, animation frame or DOM node is left.
 */
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { probe, withFixture } from "../testing/browser";
import "./PromptStyleRail.tsx";

const FIXTURE = "react/PromptStyleRail.browser.fixture.tsx";

interface Call {
	readonly name: string;
	readonly settings?: Record<string, unknown>;
	readonly width?: number;
}
const show = (page: Page, shown: string | null) =>
	page.evaluate((shown) => (globalThis as any).__host.show(shown), shown);
const calls = (page: Page): Promise<Array<Call>> => page.evaluate(() => (globalThis as any).__host.calls());

/** The counts that must come back to the base once a view is unmounted. */
const settled = async (page: Page) => {
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));
	const { fibers: _fibers, ...counts } = await probe(page);
	return counts;
};

it("the React style rail and sidebar call the host back and unmount with no leak", () =>
	withFixture(FIXTURE, async (page) => {
		const base = await settled(page);

		// The rail: its root is the host's own child, with the host's class.
		await show(page, "rail");
		const rail = page.getByRole("complementary", { name: "Prompt style" });
		await rail.waitFor();
		expect(await rail.getAttribute("class")).toContain("rail-under-test");
		expect((await rail.boundingBox())?.height).toBe(600);
		expect((await probe(page)).listeners).toBeGreaterThan(base.listeners);

		// A change asks the host, and the rail shows what the host keeps.
		await page.getByRole("slider", { name: "Font size" }).fill("18");
		await page.getByText("18.0px").waitFor();
		const changed = (await calls(page)).filter((call) => call.name === "onChange");
		expect(changed.at(-1)?.settings?.["fontSize"]).toBe(18);
		// The settings arrive whole, as normalizePromptStyleSettings writes them.
		expect(Object.keys(changed.at(-1)?.settings ?? {}).length).toBeGreaterThan(5);

		await page.getByRole("button", { name: "Reset to defaults" }).click();
		await expect.poll(async () => (await calls(page)).some((call) => call.name === "onReset")).toBe(true);
		await expect.poll(() => page.getByText("18.0px").count()).toBe(0);

		// Close: the host unmounts the rail, and nothing of it stays.
		await page.getByRole("button", { name: "Close style sidebar" }).click();
		await rail.waitFor({ state: "detached" });
		expect((await calls(page)).at(-1)?.name).toBe("onClose");
		await expect.poll(() => settled(page), { timeout: 5000 }).toEqual(base);

		// The docked sidebar: its edge asks the host for a width.
		await show(page, "sidebar");
		const aside = page.getByRole("complementary", { name: "Prompt style settings" });
		const handle = page.getByRole("separator", { name: "Resize style sidebar" });
		await handle.waitFor();
		expect((await aside.boundingBox())?.width).toBe(340);
		const box = (await handle.boundingBox())!;
		const x = box.x + box.width / 2;
		const y = box.y + box.height / 2;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x - 30, y);
		await page.mouse.move(x - 60, y);
		await page.mouse.up();
		await expect.poll(() => handle.getAttribute("aria-valuenow")).toBe("400");
		expect((await aside.boundingBox())?.width).toBe(400);
		await handle.focus();
		await page.keyboard.press("ArrowRight");
		await expect.poll(() => handle.getAttribute("aria-valuenow")).toBe("390");
		expect((await calls(page)).filter((call) => call.name === "onWidthChange").at(-1)?.width).toBe(390);

		// The rail inside the sidebar reaches the same host callbacks.
		await page.getByRole("slider", { name: "Font size" }).fill("16");
		await page.getByText("16.0px").waitFor();

		// Floating: Escape asks to close, and the host unmounts it.
		await show(page, "floating");
		await page.getByRole("button", { name: "Close style sidebar" }).first().waitFor();
		const closesBefore = (await calls(page)).filter((call) => call.name === "onClose").length;
		await page.keyboard.press("Escape");
		await aside.waitFor({ state: "detached" });
		expect((await calls(page)).filter((call) => call.name === "onClose").length).toBe(closesBefore + 1);
		await expect.poll(() => settled(page), { timeout: 5000 }).toEqual(base);

		// Twenty quick cycles of both leave nothing behind.
		for (let cycle = 0; cycle < 20; cycle++) {
			await show(page, cycle % 2 === 0 ? "rail" : "sidebar");
			await page.getByRole("slider", { name: "Font size" }).waitFor();
			await show(page, null);
		}
		await expect.poll(() => settled(page), { timeout: 5000 }).toEqual(base);
	}), 120_000);
