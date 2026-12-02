// @vitest-environment node
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";
import type { RowsMeasure } from "./node-geometry";

/** What MeasureRows reported last, as the host shows it. */
const reported = async (page: Page): Promise<RowsMeasure | null> =>
	JSON.parse((await page.getByTestId("measure").textContent()) ?? "null") as RowsMeasure | null;

/** The layout as the page has it now, read the way MeasureRows reads it. */
const layout = (page: Page): Promise<RowsMeasure> =>
	page.evaluate(() => {
		const container = document.querySelector("[data-prompt-flow-rows]");
		const scroller = document.querySelector("[data-prompt-flow-scroll]");
		if (container === null || scroller === null) throw new Error("the host draws a scroller and a rows container");
		return {
			rows: [...container.querySelectorAll<HTMLElement>("[data-row-index]")].map((row) => ({
				top: row.offsetTop,
				height: row.offsetHeight,
				lineHeight: Number.parseFloat(getComputedStyle(row).lineHeight),
			})),
			clientHeight: scroller.clientHeight,
			scrollHeight: scroller.scrollHeight,
		};
	});

/** Waits until the last report is the layout, and returns it. */
const settled = async (page: Page): Promise<RowsMeasure> => {
	await expect.poll(async () => JSON.stringify(await reported(page)), { timeout: 5_000 }).toBe(JSON.stringify(await layout(page)));
	const measure = await reported(page);
	if (measure === null) throw new Error("MeasureRows reported nothing");
	return measure;
};

it("MeasureRows reports the rows' layout, again when a row wraps and when the line count changes", () =>
	withFixture("ui/editor/buffer/node-geometry.browser.fixture.ts", async (page) => {
		const first = await settled(page);
		expect(first.rows).toEqual([
			{ top: 0, height: 20, lineHeight: 20 },
			{ top: 20, height: 20, lineHeight: 20 },
			{ top: 40, height: 20, lineHeight: 20 },
		]);
		expect(first.clientHeight).toBeGreaterThan(0);
		expect(first.scrollHeight).toBe(400);

		// A narrower viewport narrows the container: the long row wraps to two lines.
		await page.setViewportSize({ width: 600, height: 800 });
		const wrapped = await settled(page);
		expect(wrapped.rows[1]).toEqual({ top: 20, height: 40, lineHeight: 20 });
		expect(wrapped.rows[2]?.top).toBe(60);

		// A new row changes lineCount, and the container's fixed height does not change.
		await page.getByRole("button", { name: "Add row" }).click();
		const added = await settled(page);
		expect(added.rows).toHaveLength(4);
		expect(added.rows[3]).toEqual({ top: 80, height: 20, lineHeight: 20 });

		// Nothing moved: no new report.
		const count = await page.getByTestId("measures").textContent();
		await page.waitForTimeout(200);
		expect(await page.getByTestId("measures").textContent()).toBe(count);
	}), 60_000);
