// @vitest-environment node
import { expect, it } from "@effect/vitest";
import { withFixture } from "../../../testing/browser";
import "./RightMarginRail";

it("RightMarginRail: each bubble lands level with its block's first row, and follows a reflow", () =>
	withFixture("ui/lab/annotate/RightMarginRail.browser.fixture.ts", async (page) => {
		const bubbleTop = (nodeId: string) =>
			page.locator(`[data-lab-comment-indicator="${nodeId}"]`).evaluate((element) => element.getBoundingClientRect().top);
		const rowTop = (row: number) => page.locator(`[data-row-index="${row}"]`).evaluate((element) => element.getBoundingClientRect().top);
		await expect.poll(async () => (await bubbleTop("para-1")) - (await rowTop(2))).toBe(0);
		await expect.poll(async () => (await bubbleTop("list-1")) - (await rowTop(6))).toBe(0);
		// The bubbles sit past the column's right edge, out of the flow.
		const rows = await page.locator("[data-prompt-flow-rows]").boundingBox();
		const bubble = await page.locator('[data-lab-comment-indicator="para-1"]').boundingBox();
		if (rows === null || bubble === null) throw new Error("No layout");
		expect(bubble.x + bubble.width).toBeGreaterThan(rows.x + rows.width);
		// A row above grows: the container resizes and the bubble below re-measures.
		await page.locator('[data-row-index="4"]').evaluate((element) => {
			(element as HTMLElement).style.height = "104px";
		});
		await expect.poll(async () => (await bubbleTop("list-1")) - (await rowTop(6))).toBe(0);
		// Hover shows the popover.
		await page.getByRole("button", { name: "1 comment on para-1" }).hover();
		await page.locator('[data-lab-comment-popover="para-1"]').waitFor();
	}), 60_000);
