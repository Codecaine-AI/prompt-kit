// @vitest-environment node
import { expect, it } from "@effect/vitest";
import { withFixture } from "../../../testing/browser";
import "./RailButton";

it("RailButton: the tooltip escapes the clipping glass panel, and Escape closes it before the lab hears it", () =>
	withFixture("ui/lab/glass/GlassPanel.browser.fixture.ts", async (page) => {
		const button = page.getByRole("button", { name: "AI" });
		const tooltip = page.getByRole("tooltip");
		await button.hover();
		expect(await tooltip.count()).toBe(0);
		await tooltip.waitFor();
		expect(await tooltip.textContent()).toBe("AI workspace");
		expect(await button.getAttribute("aria-describedby")).toBe(await tooltip.getAttribute("id"));
		expect(await button.getAttribute("title")).toBeNull();
		// The panel clips its content and blurs behind it: the tooltip is drawn outside it, and nothing covers it.
		const panel = await page.getByRole("complementary").boundingBox();
		const box = await tooltip.boundingBox();
		if (panel === null || box === null) throw new Error("No layout");
		expect(box.x + box.width).toBeLessThanOrEqual(panel.x + 1);
		const hit = await page.evaluate(
			([x, y]) => document.elementFromPoint(x ?? 0, y ?? 0)?.closest("[role=tooltip]") !== null,
			[box.x + box.width / 2, box.y + box.height / 2],
		);
		expect(hit).toBe(true);

		// Keyboard: focus shows the label; Escape closes it, and the lab's key handler never runs.
		await page.mouse.move(0, 700);
		await tooltip.waitFor({ state: "detached" });
		await button.focus();
		await tooltip.waitFor();
		await page.keyboard.press("Escape");
		await tooltip.waitFor({ state: "detached" });
		expect(await page.getByTestId("keys").textContent()).toBe("keys 0");

		// A blur before the delay ends keeps it closed.
		await button.focus();
		await button.blur();
		await page.waitForTimeout(500);
		expect(await tooltip.count()).toBe(0);

		// A scroll closes a shown tooltip.
		await button.hover();
		await tooltip.waitFor();
		await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
		await tooltip.waitFor({ state: "detached" });

		// A click still selects the view, and no tooltip follows it.
		await page.getByRole("button", { name: "Expand outline" }).click();
		expect(await page.getByRole("complementary").getAttribute("data-lab-panel-state")).toBe("tree");
		await page.waitForTimeout(500);
		expect(await tooltip.count()).toBe(0);
	}), 60_000);
