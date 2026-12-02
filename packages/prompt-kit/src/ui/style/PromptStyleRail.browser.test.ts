// @vitest-environment node
import { expect, it } from "@effect/vitest";

import { withFixture } from "../../testing/browser";

it("PromptStyleRail keeps its folds across a reload", () =>
	withFixture("ui/style/PromptStyleRail.browser.fixture.ts", async (page) => {
		const layout = page.getByRole("button", { name: "Layout" });
		expect(await layout.getAttribute("aria-expanded")).toBe("false");
		await layout.click();
		await page.getByRole("slider", { name: "Indent", exact: true }).waitFor();
		expect(await page.evaluate(() => localStorage.getItem("promptLab.styleRail.sections.v1"))).toBe('{"Layout":true}');

		await page.reload();
		await page.waitForFunction(() => document.body.dataset["fixtureReady"] !== undefined);
		await page.getByRole("slider", { name: "Indent", exact: true }).waitFor();
		expect(await page.getByRole("button", { name: "Layout" }).getAttribute("aria-expanded")).toBe("true");
		expect(await page.locator("svg.lucide-sliders-horizontal").count()).toBe(1);
	}), 60_000);
