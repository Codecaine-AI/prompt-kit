// @vitest-environment node
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";

const FIXTURE = "ui/editor/buffer/GrowTextArea.browser.fixture.ts";

/** Whether the textarea holds the focus, and its selection. */
const seat = (page: Page) =>
	page.evaluate(() => {
		const textarea = document.querySelector("textarea");
		return {
			focused: textarea !== null && document.activeElement === textarea,
			selection: [textarea?.selectionStart ?? null, textarea?.selectionEnd ?? null],
		};
	});

const height = (page: Page) => page.locator("textarea").evaluate((node) => node.getBoundingClientRect().height);

it("SeatEditor focuses the textarea and seats the caret for an offset, the end, a range and an offset past the end", () =>
	withFixture(FIXTURE, async (page) => {
		await page.locator("textarea").waitFor();
		await expect.poll(() => seat(page)).toEqual({ focused: true, selection: [3, 3] });
		await page.getByRole("button", { name: "Caret end" }).click();
		await expect.poll(() => seat(page)).toEqual({ focused: true, selection: [11, 11] });
		await page.getByRole("button", { name: "Caret range" }).click();
		await expect.poll(() => seat(page)).toEqual({ focused: true, selection: [2, 5] });
		// A range selection types over: the next key replaces "llo".
		await page.keyboard.type("y");
		await expect.poll(() => page.locator("textarea").inputValue()).toBe("hey world");
		await page.getByRole("button", { name: "Caret 99" }).click();
		await expect.poll(() => seat(page)).toEqual({ focused: true, selection: [11, 11] });
	}), 60_000);

it("SeatEditor grows the textarea when the text wraps and when it gets a newline", () =>
	withFixture(FIXTURE, async (page) => {
		const textarea = page.locator("textarea");
		await textarea.waitFor();
		const oneLine = await height(page);
		expect(oneLine).toBeGreaterThan(0);
		await page.keyboard.press("End");
		await page.keyboard.type(" and a long run of words that cannot fit on one line");
		await expect.poll(() => height(page)).toBeGreaterThan(oneLine);
		const wrapped = await height(page);
		// The textarea never scrolls: its height is its content.
		expect(await textarea.evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true);
		await page.keyboard.press("Enter");
		await page.keyboard.type("next");
		await expect.poll(() => height(page)).toBeGreaterThan(wrapped);
		expect(await textarea.inputValue()).toContain("\nnext");
	}), 60_000);
