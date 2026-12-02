// @vitest-environment node
import { expect, it } from "@effect/vitest";
import { withFixture } from "../../../testing/browser";
import "./GlassPanel";

it("GlassPanel: the rail expands into the outline, caps to its region, and hands focus back to the toggle", () =>
	withFixture("ui/lab/glass/GlassPanel.browser.fixture.ts", async (page) => {
		const panel = page.getByRole("complementary");
		await panel.waitFor();
		expect(await panel.getAttribute("aria-label")).toBe("Prompt navigation");
		expect(await panel.getAttribute("data-lab-panel-state")).toBe("rail");
		// The system view's save state names its rail button.
		await page.getByRole("button", { name: "Prompt: Unsaved changes" }).waitFor();
		// The panel's stylesheet sizes the rail buttons.
		expect(await page.getByRole("button", { name: "AI" }).evaluate((node) => getComputedStyle(node).display)).toBe("flex");

		await page.getByRole("button", { name: "Expand outline" }).click();
		await expect.poll(() => panel.getAttribute("data-lab-panel-state")).toBe("tree");
		const toggle = page.getByRole("button", { name: "Collapse outline" });
		expect(await toggle.getAttribute("aria-expanded")).toBe("true");
		const content = page.locator("[data-lab-panel-content]");
		expect(await toggle.getAttribute("aria-controls")).toBe(await content.getAttribute("id"));
		expect(await content.getAttribute("aria-hidden")).toBe("false");
		expect(await panel.evaluate((node) => (node as HTMLElement).style.height)).toBe("480px");

		// AI: 80% of the 600px region is 480px, under the 576px cap.
		await page.getByRole("button", { name: "AI" }).click();
		await expect.poll(() => panel.getAttribute("data-lab-panel-state")).toBe("ai");
		expect(await panel.getAttribute("aria-label")).toBe("AI workspace");
		expect(await panel.evaluate((node) => (node as HTMLElement).style.width)).toBe("520px");

		// Focus inside the content when it hides moves to the rail toggle.
		await page.getByRole("button", { name: "Inside system" }).focus();
		await page.getByRole("button", { name: "Collapse outline" }).click();
		await expect.poll(() => panel.getAttribute("data-lab-panel-state")).toBe("rail");
		expect(await content.getAttribute("inert")).toBe("");
		await page.getByRole("button", { name: "Expand outline" }).click();
		await page.getByRole("button", { name: "Inside system" }).focus();
		await page.evaluate(() => (document.querySelector("[data-lab-rail-toggle]") as HTMLElement).click());
		await expect.poll(() => page.evaluate(() => document.activeElement?.hasAttribute("data-lab-rail-toggle"))).toBe(true);
	}), 60_000);
