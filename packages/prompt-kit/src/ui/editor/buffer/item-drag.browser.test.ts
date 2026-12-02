// @vitest-environment node
// The item drag's pointer loop on the real surface: the lift threshold, the
// slot the ghost's anchor picks, the ghost, the drop line and Escape.
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";
import "./drag-controller";

const FIXTURE = "ui/editor/buffer/item-drag.browser.fixture.ts";
const itemRow = (id: string) => `[data-prompt-node-id="${id}"][data-prompt-row-role="item"]`;
const ghost = (page: Page) => page.locator(".prompt-editor-surface.fixed");
const indicator = (page: Page) => page.locator("[data-prompt-drop-indicator]");
/** The step count of each change the surface asked for. */
const changes = async (page: Page) => {
	const text = (await page.locator("[data-drag-host]").getAttribute("data-changes")) ?? "";
	return text === "" ? [] : text.split(" ").map(Number);
};
const itemOrder = (page: Page) =>
	page.locator('[data-prompt-row-role="item"]').evaluateAll((rows) => rows.map((row) => row.getAttribute("data-prompt-node-id")));

const box = async (page: Page, selector: string) => {
	const found = await page.locator(selector).first().boundingBox();
	if (found === null) throw new Error(`No layout for ${selector}`);
	return found;
};

/** Hovers the item's row, presses its grip at the center, and returns the press point. */
const pressGrip = async (page: Page, id: string) => {
	await page.locator(itemRow(id)).hover();
	const grip = page.locator(`${itemRow(id)} [data-prompt-affordance="item-handle"] button`);
	await grip.waitFor();
	const at = await grip.boundingBox();
	if (at === null) throw new Error(`No layout for the grip of ${id}`);
	const point = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
	await page.mouse.move(point.x, point.y);
	await page.mouse.down();
	return point;
};

it("ghost is a compact token: rendered first line plus '+N more' — no line badge", () =>
	withFixture(FIXTURE, async (page) => {
		const from = await pressGrip(page, "item-2");
		// The press only ARMS the drag; the first past-threshold move lifts it.
		await page.mouse.move(from.x, from.y + 20, { steps: 4 });
		await ghost(page).waitFor();
		// Multi-line item (marker row + child row): first line + "+1 more".
		expect(await ghost(page).locator("span", { hasText: /^\+1 more$/ }).count()).toBe(1);
		expect(await ghost(page).textContent()).toContain("Second");
		// The old "N lines" badge is gone.
		expect(await page.locator("span", { hasText: /^\d+ lines?$/ }).count()).toBe(0);
		await page.mouse.up();
	}), 60_000);

it("clamps an overshot release to the nearest boundary: far below the list drops AFTER the last item", () =>
	withFixture(FIXTURE, async (page) => {
		const from = await pressGrip(page, "item-1");
		// Way past the document's bottom edge: a live drag still resolves to a slot.
		await page.mouse.move(from.x, 790, { steps: 10 });
		await indicator(page).waitFor();
		await page.mouse.up();
		await expect.poll(() => itemOrder(page)).toEqual(["item-2", "item-3", "item-1"]);
		// Still one change of one step: the clamp changes targeting only.
		expect(await changes(page)).toEqual([1]);
	}), 60_000);

it("Escape is the ONLY cancel: it drops the drag without committing", () =>
	withFixture(FIXTURE, async (page) => {
		const first = await box(page, itemRow("item-1"));
		const from = await pressGrip(page, "item-3");
		// Lift and aim at a real boundary (top of the list)…
		await page.mouse.move(from.x, first.y, { steps: 8 });
		await indicator(page).waitFor();
		// …then Escape: overlay gone, and the release commits nothing.
		await page.keyboard.press("Escape");
		await indicator(page).waitFor({ state: "detached" });
		expect(await ghost(page).count()).toBe(0);
		await page.mouse.up();
		expect(await changes(page)).toEqual([]);
		expect(await itemOrder(page)).toEqual(["item-1", "item-2", "item-3"]);
	}), 60_000);

it("the run's own edges never light an indicator; crossing a row flips to a real slot", () =>
	withFixture(FIXTURE, async (page) => {
		const first = await box(page, itemRow("item-1"));
		// Grab "Second" at its marker row's center and jiggle within its own band:
		// the nearest boundaries are the run's own dead edges, so no indicator.
		const from = await pressGrip(page, "item-2");
		await page.mouse.move(from.x, from.y + 6, { steps: 3 });
		await ghost(page).waitFor();
		expect(await indicator(page).count()).toBe(0);
		// Carrying the ghost's anchor onto "First"'s top boundary lights the slot-0 line.
		await page.mouse.move(from.x, first.y + 2, { steps: 6 });
		await indicator(page).waitFor();
		const line = await box(page, "[data-prompt-drop-indicator]");
		expect(Math.abs(line.y + line.height / 2 - first.y)).toBeLessThan(2);
		await page.mouse.up();
		await expect.poll(() => itemOrder(page)).toEqual(["item-2", "item-1", "item-3"]);
	}), 60_000);
