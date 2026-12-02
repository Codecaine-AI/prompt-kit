// @vitest-environment node
/**
 * TrackLab in Chromium: it reports whether the lab is wide enough for a
 * margin dock, spies the outline's active section as the scroller moves,
 * scrolls a clicked section into place while holding its row active, and
 * hears the lab's shortcuts on the document only for keys pressed inside the
 * lab or while nothing holds focus.
 */
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../testing/browser";
import { LINE_HEIGHT_PX } from "../surface/editor-surface";
import "./TrackLab.ts";

const text = (page: Page, id: string) => page.getByTestId(id).textContent();
const scrollTop = (page: Page) => page.evaluate(() => document.querySelector('[data-prompt-flow-scroll="xml"]')!.scrollTop);

it("TrackLab reports the lab's width, its active section and its shortcuts", () =>
	withFixture(
		"ui/lab/TrackLab.browser.fixture.ts",
		async (page) => {
			// Width: 1280 is the margin breakpoint.
			await expect.poll(() => text(page, "wide")).toBe("true");
			await page.setViewportSize({ width: 1000, height: 800 });
			await expect.poll(() => text(page, "wide")).toBe("false");
			await page.setViewportSize({ width: 1400, height: 800 });
			await expect.poll(() => text(page, "wide")).toBe("true");

			// The spy: the last section at or above the top (a two-line grace), and the last one at the bottom.
			await expect.poll(() => text(page, "row")).toBe("0");
			await page.evaluate(() => document.querySelector('[data-prompt-flow-scroll="xml"]')!.scrollTo({ top: 24 * 22 }));
			await expect.poll(() => text(page, "row")).toBe("20");
			await page.evaluate(() => document.querySelector('[data-prompt-flow-scroll="xml"]')!.scrollTo({ top: 24 * 10 }));
			await expect.poll(() => text(page, "row")).toBe("0");
			await page.evaluate(() => {
				const scroller = document.querySelector('[data-prompt-flow-scroll="xml"]')!;
				scroller.scrollTo({ top: scroller.scrollHeight });
			});
			await expect.poll(() => text(page, "row")).toBe("40");

			// A clicked section scrolls to one line below the top edge; its row stays active while the scroll moves.
			await page.getByRole("button", { name: "go 20" }).click();
			expect(await text(page, "row")).toBe("20");
			await expect.poll(() => scrollTop(page), { timeout: 5000 }).toBe(24 * 20 - LINE_HEIGHT_PX);
			await expect.poll(() => text(page, "row")).toBe("20");
			await page.getByRole("button", { name: "go 0" }).click();
			await expect.poll(() => scrollTop(page), { timeout: 5000 }).toBe(0);
			expect(await text(page, "row")).toBe("0");

			// Shortcuts from inside the lab.
			await page.getByTestId("inside").focus();
			await page.keyboard.press("Control+z");
			await page.keyboard.press("Control+Shift+z");
			await page.keyboard.press("Control+s");
			await expect.poll(() => text(page, "pressed")).toBe("Undo,Redo,Save");
			// Escape is left alone until the lab has something to close.
			await page.keyboard.press("Escape");
			await page.getByRole("button", { name: "escape Outline" }).click();
			await page.keyboard.press("Escape");
			await expect.poll(() => text(page, "pressed")).toBe("Undo,Redo,Save,Escape");

			// A key pressed in a field outside the lab is not the lab's.
			await page.getByTestId("outside").focus();
			await page.keyboard.press("Control+z");
			await page.keyboard.press("Escape");
			// With nothing focused, the lab still hears it.
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			await page.keyboard.press("Control+Shift+z");
			await expect.poll(() => text(page, "pressed")).toBe("Undo,Redo,Save,Escape,Redo");

			// Outside the system view undo and redo stand down, and Cmd+S is swallowed but reports nothing.
			await page.getByTestId("inside").click();
			await page.getByText("system false").waitFor();
			await page.keyboard.press("Control+z");
			await page.keyboard.press("Control+s");
			await page.getByRole("button", { name: "escape None" }).click();
			await page.keyboard.press("Escape");
			expect(await text(page, "pressed")).toBe("Undo,Redo,Save,Escape,Redo");
		},
		{ viewport: { width: 1280, height: 800 } },
	), 60_000);
