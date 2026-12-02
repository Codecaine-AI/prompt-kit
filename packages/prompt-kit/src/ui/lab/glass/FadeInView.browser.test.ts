// @vitest-environment node
import { expect, it } from "@effect/vitest";
import { withFixture } from "../../../testing/browser";
import "./FadeInView";

const animations = (page: import("playwright").Page) =>
	page.evaluate(() => document.querySelector("[data-lab-view-content]")?.getAnimations().length ?? -1);

it("FadeInView: a new view fades in, the first does not, and reduced motion stills it", () =>
	withFixture("ui/lab/glass/GlassPanel.browser.fixture.ts", async (page) => {
		await page.getByRole("button", { name: "Expand outline" }).click();
		// Expanding keeps the view, so nothing animates.
		expect(await animations(page)).toBe(0);
		await page.getByRole("button", { name: "Context" }).click();
		expect(await animations(page)).toBe(1);

		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.waitForTimeout(300);
		await page.getByRole("button", { name: /^Prompt/ }).click();
		expect(await animations(page)).toBe(0);
	}), 60_000);
