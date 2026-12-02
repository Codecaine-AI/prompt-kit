// @vitest-environment node
import { expect, it } from "@effect/vitest";

import { withFixture } from "../../testing/browser";
import { PROMPT_STYLE_DEFAULTS, PROMPT_STYLE_STORAGE_KEY } from "../style/prompt-style-settings";

it("PromptView projects the saved style and follows another tab's save", () =>
	withFixture("ui/view/PromptView.browser.fixture.ts", async (page) => {
		const surface = page.locator(".prompt-editor-surface");
		const table = surface.locator("table");
		await table.waitFor();
		const fontSize = () => table.evaluate((node) => getComputedStyle(node).fontSize);
		expect(await surface.evaluate((node) => node.style.getPropertyValue("--prompt-editor-font-size"))).toBe("15px");
		expect(await fontSize()).toBe("15px");

		// Another tab saves a bigger font: the storage event reaches this tab.
		await page.evaluate(
			({ key, settings }) => {
				localStorage.setItem(key, JSON.stringify({ version: 3, settings }));
				window.dispatchEvent(new StorageEvent("storage", { key }));
			},
			{ key: PROMPT_STYLE_STORAGE_KEY, settings: { ...PROMPT_STYLE_DEFAULTS, fontSize: 20 } },
		);
		await page.waitForFunction(() => getComputedStyle(document.querySelector("table")!).fontSize === "20px");
		// The landmark row reads a notch larger than the body text.
		const landmark = await surface
			.locator('tr[data-prompt-row="0"] td')
			.nth(1)
			.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
		expect(landmark).toBeGreaterThan(20);
		expect(await surface.locator('tr[data-prompt-row="4"] td').nth(1).textContent()).toBe("        - keep it short");
	}), 60_000);
