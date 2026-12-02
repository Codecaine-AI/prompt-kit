// @vitest-environment node
// The DOM half of the structural-selection gestures, with real pointer travel:
// TrackPress's modifier guards, its native-selection clearing, and the mapping
// of a highlight inside one row into the inline editor.
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";
import "./index";

const FIXTURE = "ui/editor/buffer/structural-selection-interaction.browser.fixture.ts";

/** The node ids of the rows stamped selected (gap rows carry none). */
const selectedIds = (page: Page) =>
	page
		.locator("[data-prompt-row-selected]")
		.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-prompt-node-id") ?? "").filter((id) => id.length > 0));

const userSelect = (page: Page) =>
	page.locator("[data-prompt-flow-rows]").evaluate((rows) => (rows as HTMLElement).style.userSelect);

/** Counts `removeAllRanges` calls on the page's selection from now on. */
const countClears = (page: Page) =>
	page.evaluate(() => {
		const scope = globalThis as unknown as { clears: number };
		scope.clears = 0;
		const original = Selection.prototype.removeAllRanges;
		Selection.prototype.removeAllRanges = function (this: Selection) {
			scope.clears += 1;
			original.call(this);
		};
	});
const clears = (page: Page) => page.evaluate(() => (globalThis as unknown as { clears: number }).clears);

/** A point in character `index` of the row showing `text`: a quarter in, or at its right edge with `edge: "end"`. */
const charPoint = async (page: Page, text: string, index: number, edge: "start" | "end" = "start") => {
	const point = await page.evaluate(
		({ text, index, edge }) => {
			const content = [...document.querySelectorAll<HTMLElement>("[data-prompt-row-content]")].find(
				(candidate) => candidate.textContent === text,
			);
			if (content === undefined) return null;
			const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
			let offset = index;
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				const length = node.textContent?.length ?? 0;
				if (offset < length) {
					const range = document.createRange();
					range.setStart(node, offset);
					range.setEnd(node, offset + 1);
					const rect = range.getBoundingClientRect();
					return { x: edge === "end" ? rect.right - 0.5 : rect.left + rect.width / 4, y: rect.top + rect.height / 2 };
				}
				offset -= length;
			}
			return null;
		},
		{ text, index, edge },
	);
	if (point === null) throw new Error(`No row shows ${JSON.stringify(text)}`);
	return point;
};

const editorState = (page: Page) =>
	page.evaluate(() => {
		const textarea = document.querySelector("textarea");
		return textarea === null
			? null
			: { value: textarea.value, start: textarea.selectionStart, end: textarea.selectionEnd, focused: document.activeElement === textarea };
	});

it("crossing a boundary clears native selection and suppresses user-select ONLY while the gesture lives", () =>
	withFixture(FIXTURE, async (page) => {
		await page.locator("[data-prompt-flow-rows]").waitFor();
		await countClears(page);
		const start = await charPoint(page, "Xray", 0);
		const inside = await charPoint(page, "Xray", 3);
		const next = await charPoint(page, "Yankee", 2);
		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		await page.mouse.move(inside.x, inside.y, { steps: 4 });
		// Within-unit phase: the surface never touches the selection.
		expect(await clears(page)).toBe(0);
		expect(await userSelect(page)).toBe("");
		await page.mouse.move(next.x, next.y, { steps: 6 });
		// Structural phase: native selection cleared, user-select off…
		await expect.poll(() => userSelect(page)).toBe("none");
		await page.mouse.move(next.x + 4, next.y, { steps: 2 });
		await expect.poll(() => clears(page)).toBeGreaterThan(0);
		await page.mouse.up();
		// …and released with the gesture (the kept run needs no suppression).
		await expect.poll(() => userSelect(page)).toBe("");
		expect(await selectedIds(page)).toEqual(["para-x", "para-y"]);
	}), 120_000);

it("Cmd+click behaves as a PLAIN click (no ring), and Cmd+drag as a plain drag", () =>
	withFixture(FIXTURE, async (page) => {
		await page.locator("[data-prompt-flow-rows]").waitFor();
		// Cmd+click on text: no structural selection, and it enters edit exactly like plain.
		const x = await charPoint(page, "Xray", 1);
		await page.keyboard.down("Meta");
		await page.mouse.click(x.x, x.y);
		await page.keyboard.up("Meta");
		await expect.poll(() => editorState(page)).toMatchObject({ value: "Xray", focused: true });
		expect(await selectedIds(page)).toEqual([]);
		await page.keyboard.press("Escape");
		await expect.poll(() => editorState(page)).toBeNull();
		// Cmd+drag across a boundary selects the run — same as modifier-free.
		const from = await charPoint(page, "Zulu", 1);
		const to = await charPoint(page, "Whiskey", 1);
		await page.keyboard.down("Meta");
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 8 });
		await page.mouse.up();
		await page.keyboard.up("Meta");
		await expect.poll(() => selectedIds(page)).toEqual(["para-z", "para-w"]);
	}), 120_000);

it("a single-row highlight maps into the inline editor with the range selected", () =>
	withFixture(FIXTURE, async (page) => {
		await page.locator("[data-prompt-flow-rows]").waitFor();
		await countClears(page);
		// Drag over "ray": display offsets 1..4 of "Xray".
		const from = await charPoint(page, "Xray", 1);
		const to = await charPoint(page, "Xray", 3, "end");
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 6 });
		await page.mouse.up();
		// The editor opened over the row with the DRAGGED range selected.
		await expect.poll(() => editorState(page)).toEqual({ value: "Xray", start: 1, end: 4, focused: true });
		// The dead DOM highlight was retired in favor of the textarea's own.
		expect(await clears(page)).toBeGreaterThan(0);
		// No structural run came out of the within-unit gesture.
		expect(await selectedIds(page)).toEqual([]);
	}), 120_000);

it("an unmappable highlight (element-boundary endpoints) stays native: no editor opens", () =>
	withFixture(FIXTURE, async (page) => {
		await page.locator("[data-prompt-flow-rows]").waitFor();
		const from = await charPoint(page, "Xray", 0);
		const to = await charPoint(page, "Xray", 2);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 4 });
		// Element-node endpoints (the triple-click artifact shape).
		await page.evaluate(() => {
			const content = document.querySelector<HTMLElement>('[data-prompt-node-id="para-x"] [data-prompt-row-content]');
			if (content === null) return;
			document.getSelection()?.setBaseAndExtent(content, 0, content, 1);
		});
		await countClears(page);
		await page.mouse.up();
		await page.waitForTimeout(150);
		// No editor, no clearing: the native highlight stays alive…
		expect(await editorState(page)).toBeNull();
		expect(await clears(page)).toBe(0);
		expect(await page.evaluate(() => document.getSelection()?.isCollapsed)).toBe(false);
		// …and a later click on the text (no new press) keeps it that way: RowText's guard.
		await page.evaluate(() =>
			document.querySelector<HTMLElement>('[data-prompt-node-id="para-x"] [data-prompt-row-content]')?.click(),
		);
		await page.waitForTimeout(150);
		expect(await editorState(page)).toBeNull();
	}), 120_000);
