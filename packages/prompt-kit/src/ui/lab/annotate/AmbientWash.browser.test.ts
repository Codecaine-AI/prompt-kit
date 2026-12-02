// @vitest-environment node
import { expect, it } from "@effect/vitest";
import { withFixture } from "../../../testing/browser";
import "./AmbientWash";

it("AttachStyleSheet: the panel's stylesheet lives in the head while the panel does", () =>
	withFixture("ui/lab/glass/GlassPanel.browser.fixture.ts", async (page) => {
		await page.getByRole("complementary").waitFor();
		const css = await page.evaluate(() => document.head.querySelector('style[data-lab-style="glass-panel"]')?.textContent ?? null);
		expect(css).toContain(".lab-rail-button");
		expect(await page.evaluate(() => document.head.querySelectorAll('style[data-lab-style="glass-panel"]').length)).toBe(1);
	}), 60_000);
