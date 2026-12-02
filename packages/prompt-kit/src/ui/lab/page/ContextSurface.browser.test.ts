// @vitest-environment node
import { expect, it } from "@effect/vitest";
import { withFixture } from "../../../testing/browser";
import { contextOutlineSections } from "./context-outline";
import { CONTENT } from "./ContextSurface.browser.fixture";
import "./ContextSurface";

it("ContextSurface: every entry has an anchor row, a click scrolls to it, and scrolling moves the mark", () =>
	withFixture("ui/lab/page/ContextSurface.browser.fixture.ts", async (page) => {
		const outline = page.getByRole("navigation", { name: "Prompt sections" });
		await outline.waitFor();
		for (const section of contextOutlineSections(CONTENT)) {
			expect(await page.locator(`[data-prompt-row="${section.row}"]`).count()).toBe(1);
		}
		// The rendered rows stay byte-exact, JSON included, with its tokens colored and no field layout.
		const rows = await page.locator("[data-prompt-row]").allTextContents();
		expect(rows.join("\n")).toBe(CONTENT);
		expect(await page.locator('[data-json-token="key"]').first().textContent()).toBe('"brand"');
		expect(await page.locator('[data-json-token="number"]').first().textContent()).toBe("3");
		expect(await page.locator("dl").count()).toBe(0);

		const first = outline.getByRole("button", { name: "section_0" });
		await expect.poll(() => first.getAttribute("aria-current")).toBe("location");
		const target = outline.getByRole("button", { name: "section_8" });
		await target.click();
		expect(await target.getAttribute("aria-current")).toBe("location");
		const scroller = page.locator('[data-context-scroll="context"]');
		await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(100);

		// Scrolling back to the top hands the mark back to the first section.
		await scroller.evaluate((node) => node.scrollTo({ top: 0 }));
		await expect.poll(() => first.getAttribute("aria-current")).toBe("location");
		expect(await target.getAttribute("aria-current")).toBeNull();
	}), 60_000);
