// @vitest-environment node
// The group drag's pointer loop on the real surface: a real shift-click
// selection, a real grip press past the lift threshold, the group ghost and
// the dimmed rows.
import { expect, it } from "@effect/vitest";
import { withFixture } from "../../../testing/browser";
import "./drag-controller";

const itemRow = (id: string) => `[data-prompt-node-id="${id}"][data-prompt-row-role="item"]`;

it("ghost carries the whole group: first selected line plus '+N more' across the extents", () =>
	withFixture("ui/editor/buffer/item-group-drag.browser.fixture.ts", async (page) => {
		// Anchor on "Bravo"'s marker, then shift-click "Delta".
		await page.locator(`${itemRow("item-b")} .tabular-nums`).click();
		await page.locator(`${itemRow("item-d")} [data-prompt-row-content]`).click({ modifiers: ["Shift"] });
		await page.locator(`${itemRow("item-d")}[data-prompt-row-selected]`).waitFor();

		await page.locator(itemRow("item-c")).hover();
		const grip = page.locator(`${itemRow("item-c")} [data-prompt-affordance="item-handle"] button`);
		await grip.waitFor();
		const at = await grip.boundingBox();
		if (at === null) throw new Error("No layout for the grip");
		await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
		await page.mouse.down();
		// The press only ARMS the drag; the ghost lifts past the travel threshold.
		await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2 + 20, { steps: 4 });

		const ghost = page.locator(".prompt-editor-surface.fixed");
		await ghost.waitFor();
		// Group extents: item-b, item-c, para-c, item-d = 4 rows → "+3 more".
		expect(await ghost.locator("span", { hasText: /^\+3 more$/ }).count()).toBe(1);
		// The ghost's visible line is the FIRST selected item's.
		expect(await ghost.textContent()).toContain("Bravo");
		// Every group row dims as lifted out; rows outside the group do not.
		for (const id of ["item-b", "item-c", "para-c", "item-d"]) {
			expect(await page.locator(`[data-prompt-node-id="${id}"]`).first().evaluate((row) => (row as HTMLElement).style.opacity)).toContain(
				"var(--prompt-editor-drag-opacity",
			);
		}
		expect(await page.locator(itemRow("item-a")).evaluate((row) => (row as HTMLElement).style.opacity)).toBe("");
		expect(await page.locator(itemRow("item-e")).evaluate((row) => (row as HTMLElement).style.opacity)).toBe("");
		await page.keyboard.press("Escape");
		await page.mouse.up();
	}), 60_000);
