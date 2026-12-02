// @vitest-environment node
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";
import { SLASH_MENU_LISTBOX_ID } from "./SlashMenu";

interface Box {
	readonly top: number;
	readonly left: number;
	readonly bottom: number;
	readonly right: number;
}

/** The menu's and the textarea's boxes, the menu's visibility, and one character's advance in the textarea's font. */
const boxes = (page: Page) =>
	page.evaluate((id) => {
		const box = (element: Element | null): Box | null => {
			if (element === null) return null;
			const { top, left, bottom, right } = element.getBoundingClientRect();
			return { top, left, bottom, right };
		};
		const menu = document.getElementById(id);
		const textarea = document.querySelector("textarea");
		const probe = document.createElement("span");
		probe.style.font = "14px monospace";
		probe.textContent = "0".repeat(100);
		document.body.append(probe);
		const advance = probe.getBoundingClientRect().width / 100;
		probe.remove();
		return {
			menu: box(menu),
			textarea: box(textarea),
			visibility: menu === null ? null : getComputedStyle(menu).visibility,
			advance,
			viewport: { width: window.innerWidth, height: window.innerHeight },
		};
	}, SLASH_MENU_LISTBOX_ID);

/** Waits for the menu's placement, and returns the boxes. */
const placed = async (page: Page) => {
	await page.waitForFunction((id) => {
		const menu = document.getElementById(id);
		return menu !== null && getComputedStyle(menu).visibility === "visible";
	}, SLASH_MENU_LISTBOX_ID);
	const result = await boxes(page);
	if (result.menu === null || result.textarea === null) throw new Error("the host draws the menu and the textarea");
	return { ...result, menu: result.menu, textarea: result.textarea };
};

const dismissals = async (page: Page) => Number(await page.getByTestId("dismissals").textContent());

it("SlashMenu sits under the caret column, flips above, clamps at the right edge, and reports dismissals", () =>
	withFixture("ui/editor/buffer/SlashMenu.browser.fixture.ts", async (page) => {
		// Under the caret: one line (20px) below the textarea's top, plus the 4px gap, at column 2.
		const top = await placed(page);
		expect(top.menu.top).toBeCloseTo(top.textarea.top + 20 + 4, 0);
		expect(top.menu.left).toBeCloseTo(top.textarea.left + 2 * top.advance, 0);

		// A press on a row picks it, and the textarea keeps the focus.
		await page.getByRole("textbox", { name: "Editor" }).focus();
		await page.getByRole("option", { name: /^Section/ }).click();
		await expect.poll(() => page.getByTestId("picked").textContent()).toBe("section");
		expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("TEXTAREA");
		expect(await dismissals(page)).toBe(0);

		// A press outside the menu requests a dismissal.
		await page.mouse.click(1200, 20);
		await expect.poll(() => dismissals(page)).toBe(1);

		// No room below the caret: the menu flips above it.
		await page.getByRole("button", { name: "Layout bottom" }).click();
		const bottom = await placed(page);
		expect(bottom.textarea.bottom).toBeCloseTo(bottom.viewport.height - 20, 0);
		expect(bottom.menu.bottom).toBeCloseTo(bottom.textarea.top - 4, 0);

		// A caret column past the right edge: the menu clamps 8px inside it.
		await page.getByRole("button", { name: "Layout right" }).click();
		const right = await placed(page);
		expect(right.menu.right).toBeCloseTo(right.viewport.width - 8, 0);
		expect(right.menu.top).toBeCloseTo(right.textarea.top + 20 + 4, 0);

		// No textarea yet: the menu waits, hidden, and places itself once it mounts.
		await page.getByRole("button", { name: "Layout late" }).click();
		await page.waitForTimeout(150);
		expect((await boxes(page)).visibility).toBe("hidden");
		await page.getByRole("button", { name: "Show textarea" }).click();
		const late = await placed(page);
		expect(late.menu.top).toBeCloseTo(late.textarea.top + 20 + 4, 0);

		// A window resize requests a dismissal.
		const before = await dismissals(page);
		await page.setViewportSize({ width: 1100, height: 800 });
		await expect.poll(() => dismissals(page)).toBe(before + 1);
	}), 60_000);
