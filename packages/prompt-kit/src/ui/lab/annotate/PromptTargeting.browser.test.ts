// @vitest-environment node
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";
import "./PromptTargeting";

const events = async (page: Page) => ((await page.getByTestId("events").textContent()) ?? "").split(",").filter((entry) => entry.length > 0);
const region = (page: Page, nodeId: string) => page.locator(`[data-prompt-node-id="${nodeId}"] [data-prompt-row-text]`).first();

it("PromptTargeting: hover rings a row, a click pins it, Escape clears it, and a Ctrl-drag picks a range", () =>
	withFixture("ui/lab/annotate/PromptTargeting.browser.fixture.ts", async (page) => {
		const hoverRing = page.locator('[data-annotation-ui="hover-ring"]');
		const chip = page.locator('[data-annotation-ui="hover-chip"]');
		const selected = page.locator('[data-annotation-ui="selected-ring"]');

		// Hover: the ring hugs the row's text, 3px outside it, and the chip names the node.
		const para = region(page, "para-1");
		await para.hover();
		await hoverRing.waitFor();
		expect(await chip.textContent()).toBe("Paragraph");
		const text = await para.boundingBox();
		const ring = await hoverRing.boundingBox();
		if (text === null || ring === null) throw new Error("No layout");
		expect(Math.round(ring.x)).toBe(Math.round(text.x - 3));
		expect(Math.round(ring.width)).toBe(Math.round(text.width + 6));
		await region(page, "item-1").hover();
		await expect.poll(() => chip.textContent()).toBe("List item");

		// Click: picks the node, and the pin draws the selected ring and stands the hover ring down.
		await para.click();
		await selected.waitFor();
		expect(await events(page)).toEqual(["PickedNode:para-1"]);
		await region(page, "item-2").hover();
		expect(await hoverRing.count()).toBe(0);
		// Sticky pin: another row click picks nothing.
		await region(page, "item-2").click();
		expect(await events(page)).toEqual(["PickedNode:para-1"]);

		// Escape from inside the container clears the pin.
		await page.getByRole("textbox", { name: "Composer" }).focus();
		await page.keyboard.press("Escape");
		await selected.waitFor({ state: "detached" });
		expect(await events(page)).toEqual(["PickedNode:para-1", "RequestedClearPin"]);

		// A Ctrl-drag (Cmd-drag on macOS, where Ctrl-press opens the context menu) across two bullets picks a range on their list; its release click picks nothing.
		const first = await region(page, "item-1").boundingBox();
		const second = await region(page, "item-2").boundingBox();
		if (first === null || second === null) throw new Error("No layout");
		await page.keyboard.down("ControlOrMeta");
		await page.mouse.move(first.x + 1, first.y + first.height / 2);
		await page.mouse.down();
		await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2, { steps: 5 });
		await page.mouse.move(second.x + second.width - 1, second.y + second.height / 2, { steps: 5 });
		await page.mouse.up();
		await page.keyboard.up("ControlOrMeta");
		await expect.poll(() => events(page)).toEqual(["PickedNode:para-1", "RequestedClearPin", "PickedRange:list-1"]);
		await selected.waitFor();
		expect(await page.evaluate(() => window.getSelection()?.isCollapsed ?? true)).toBe(true);
	}), 60_000);
