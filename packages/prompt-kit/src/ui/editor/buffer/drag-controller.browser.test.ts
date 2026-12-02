// @vitest-environment node
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { probe, withFixture } from "../../../testing/browser";
import "./drag-controller";

const FIXTURE = "ui/editor/buffer/drag-controller.browser.fixture.ts";

const facts = (page: Page) => page.locator("[data-drag-facts]").getAttribute("data-drag-facts");
const ghost = (page: Page) => page.locator(".prompt-editor-surface.fixed");
const indicator = (page: Page) => page.locator("[data-prompt-drop-indicator]");

const box = async (page: Page, selector: string) => {
	const found = await page.locator(selector).first().boundingBox();
	if (found === null) throw new Error(`No layout for ${selector}`);
	return found;
};

/** Item rows in document order. */
const itemOrder = (page: Page) =>
	page.locator('[data-prompt-row-role="item"]').evaluateAll((rows) => rows.map((row) => row.getAttribute("data-prompt-node-id")));

/** Presses a grip at its center and moves the pointer to (x, y) in steps. */
const pressAndMove = async (page: Page, grip: string, x: number, y: number) => {
	const handle = await box(page, `button[aria-label="Drag ${grip}"]`);
	await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
	await page.mouse.down();
	await page.mouse.move(x, y, { steps: 12 });
};

it("TrackDrag: an item and a block drag with real pointer events; a click and Escape cancel", () =>
	withFixture(FIXTURE, async (page) => {
		const listeners = (await probe(page)).listeners;

		// A press with no travel stays a click: no ghost, and the request ends Cancelled.
		const grip = await box(page, 'button[aria-label="Drag item-3"]');
		await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
		await page.mouse.down();
		await page.mouse.move(grip.x + grip.width / 2 + 2, grip.y + grip.height / 2);
		await page.mouse.up();
		await expect.poll(() => facts(page)).toBe("Cancelled");
		expect(await ghost(page).count()).toBe(0);

		// ITEM: "Third" onto the top boundary of "First".
		const first = await box(page, '[data-prompt-node-id="item-1"][data-prompt-row-role="item"]');
		await pressAndMove(page, "item-3", first.x + 60, first.y);
		await ghost(page).waitFor();
		expect(await ghost(page).textContent()).toContain("Third");
		await indicator(page).waitFor();
		const line = await box(page, "[data-prompt-drop-indicator]");
		expect(Math.abs(line.y + line.height / 2 - first.y)).toBeLessThan(2);
		// The carried row dims while it is lifted out.
		expect(await page.locator('[data-prompt-node-id="item-3"]').evaluate((row) => (row as HTMLElement).style.opacity)).toBe("0.3");
		// The window listeners exist only while the drag is live.
		expect((await probe(page)).listeners).toBeGreaterThan(listeners);
		await page.mouse.up();
		await expect.poll(() => itemOrder(page)).toEqual(["item-3", "item-1", "item-2"]);
		expect(await ghost(page).count()).toBe(0);
		expect(await indicator(page).count()).toBe(0);
		expect(await page.locator("[data-drag-flash]").getAttribute("data-drag-flash")).toBe("item-3");
		expect((await probe(page)).listeners).toBe(listeners);
		const itemFacts = ((await facts(page)) ?? "").split(" ");
		expect(itemFacts[1]).toBe("Lifted");
		expect(itemFacts.at(-1)).toBe("Dropped");
		// Moved goes out at most once a frame, never once per pointer event.
		expect(itemFacts.filter((fact) => fact === "Moved").length).toBeLessThanOrEqual(13);

		// BLOCK: "Bravo paragraph" onto the top boundary of the section.
		const section = await box(page, '[data-prompt-node-id="sec-1"]');
		await pressAndMove(page, "para-b", section.x + 60, section.y + 3);
		await ghost(page).waitFor();
		expect(await ghost(page).textContent()).toContain("Bravo paragraph");
		await indicator(page).waitFor();
		const blockLine = await box(page, "[data-prompt-drop-indicator]");
		expect(Math.abs(blockLine.y + blockLine.height / 2 - section.y)).toBeLessThan(2);
		await page.mouse.up();
		await expect
			.poll(() => page.locator("[data-prompt-row-text]").first().textContent())
			.toBe("Bravo paragraph");
		expect(await page.locator("[data-drag-flash]").getAttribute("data-drag-flash")).toBe("para-b");

		// Escape cancels a live drag: the multi-line item's ghost says "+1 more", then nothing moves.
		const before = await itemOrder(page);
		const top = await box(page, '[data-prompt-node-id="item-3"][data-prompt-row-role="item"]');
		await pressAndMove(page, "item-2", top.x + 60, top.y);
		await ghost(page).waitFor();
		expect(await ghost(page).locator("span", { hasText: "+1 more" }).count()).toBe(1);
		await page.keyboard.press("Escape");
		await ghost(page).waitFor({ state: "detached" });
		await page.mouse.up();
		expect(((await facts(page)) ?? "").split(" ").at(-1)).toBe("Cancelled");
		expect(await itemOrder(page)).toEqual(before);
		expect((await probe(page)).listeners).toBe(listeners);
	}), 60_000);

/** Hovers a row so its grip mounts, presses the grip, and moves to (x, y) in steps. */
const grabAndMove = async (page: Page, row: string, grip: string, x: number, y: number) => {
	await page.locator(row).first().hover();
	const handle = page.locator(`${row} ${grip}`).first();
	await handle.waitFor();
	const at = await handle.boundingBox();
	if (at === null) throw new Error(`No layout for ${grip}`);
	await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
	await page.mouse.down();
	await page.mouse.move(x, y, { steps: 12 });
};

it("TrackDrag in PromptFlowXml: an item drag and a block drag reorder the document", () =>
	withFixture("ui/editor/buffer/drag-controller.surface.browser.fixture.ts", async (page) => {
		await page.locator("[data-prompt-flow-rows]").waitFor();
		const itemRow = (id: string) => `[data-prompt-node-id="${id}"][data-prompt-row-role="item"]`;

		// ITEM: "Third" onto the top boundary of "First".
		const first = await box(page, itemRow("item-1"));
		await grabAndMove(page, itemRow("item-3"), '[data-prompt-affordance="item-handle"] button', first.x + 80, first.y);
		await ghost(page).waitFor();
		expect(await ghost(page).textContent()).toContain("Third");
		await indicator(page).waitFor();
		const line = await box(page, "[data-prompt-drop-indicator]");
		expect(Math.abs(line.y + line.height / 2 - first.y)).toBeLessThan(2);
		await page.mouse.up();
		await expect.poll(() => itemOrder(page)).toEqual(["item-3", "item-1", "item-2"]);
		expect(await ghost(page).count()).toBe(0);
		expect(await indicator(page).count()).toBe(0);

		// BLOCK: "Bravo paragraph" onto the top boundary of the section.
		const section = await box(page, '[data-prompt-node-id="sec-1"]');
		await grabAndMove(page, '[data-prompt-node-id="para-b"]', '[data-prompt-affordance="block-cluster"] button', section.x + 80, section.y + 3);
		await ghost(page).waitFor();
		expect(await ghost(page).textContent()).toContain("Bravo paragraph");
		await indicator(page).waitFor();
		await page.mouse.up();
		await expect
			.poll(() => page.locator("[data-row-index]:not([data-prompt-row-role=gap])").first().getAttribute("data-prompt-node-id"))
			.toBe("para-b");
		expect(await ghost(page).count()).toBe(0);
	}), 60_000);
