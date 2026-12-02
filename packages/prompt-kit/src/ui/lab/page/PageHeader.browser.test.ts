// @vitest-environment node
import { expect, it } from "@effect/vitest";
import { withFixture } from "../../../testing/browser";
import "./PageHeader";

it("PromptPageHeader: the editor takes focus and grows with its text; collapse survives a reload", () =>
	withFixture("ui/lab/page/PageHeader.browser.fixture.ts", async (page) => {
		await page.getByText("Plans the week.").click();
		const input = page.getByRole("textbox", { name: "Agent description" });
		await expect.poll(() => input.evaluate((node) => node === document.activeElement)).toBe(true);
		const oneLine = await input.evaluate((node) => (node as HTMLTextAreaElement).offsetHeight);
		await input.press("End");
		await input.press("Shift+Enter");
		await page.keyboard.type("And the month.");
		await expect.poll(() => input.evaluate((node) => (node as HTMLTextAreaElement).offsetHeight)).toBeGreaterThan(oneLine);
		await expect.poll(() => input.evaluate((node) => (node as HTMLTextAreaElement).scrollHeight - (node as HTMLTextAreaElement).clientHeight)).toBeLessThanOrEqual(0);
		await input.press("Enter");
		await expect.poll(() => page.evaluate(() => document.body.dataset["saved"])).toBe("Plans the week.\nAnd the month.");
		expect(await input.count()).toBe(0);

		await page.getByRole("button", { name: "Collapse description" }).click();
		await page.reload();
		await page.getByRole("button", { name: "Expand description" }).waitFor();
		expect(await page.locator("[data-lab-page-description]").count()).toBe(0);
		await page.getByRole("button", { name: "Expand description" }).click();
	}), 60_000);
