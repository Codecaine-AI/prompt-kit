// @vitest-environment node
import { expect, it } from "@effect/vitest";
import { withFixture } from "../../../testing/browser";
import "./InlineComposer";

it("InlineComposer: opens focused with the caret after the prefilled note, and Enter files it", () =>
	withFixture("ui/lab/annotate/InlineComposer.browser.fixture.ts", async (page) => {
		const textarea = page.getByRole("textbox");
		await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("TEXTAREA");
		expect(await textarea.evaluate((element) => [(element as HTMLTextAreaElement).selectionStart, (element as HTMLTextAreaElement).selectionEnd])).toEqual([8, 8]);
		await page.keyboard.type(" plus");
		await page.keyboard.press("Enter");
		await expect.poll(() => page.evaluate(() => document.body.dataset["filed"])).toBe("batch:Old note plus");
		// Enter never inserts a newline.
		expect(await textarea.inputValue()).toBe("Old note plus");
	}), 60_000);
