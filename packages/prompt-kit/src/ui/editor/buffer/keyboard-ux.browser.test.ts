// @vitest-environment node
// The editor keys whose check is the real focus and caret, in Chromium:
// tests/ui/editor/buffer/keyboard-ux.test.tsx asserted document.activeElement
// and selectionStart. The rest of each case is in keyboard-ux.scene.test.ts.
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";
import "./index";

const FIXTURE = "ui/editor/buffer/keyboard-ux.browser.fixture.ts";

/** Opens the fixture on `scenario` (see SCENARIOS in typing-commands.browser.fixture.ts). */
const open = async (page: Page, scenario: string) => {
	await page.goto(`${page.url()}&scenario=${scenario}`);
	await page.waitForFunction(() => document.body.dataset["fixtureReady"] !== undefined);
	await page.locator("[data-prompt-flow-rows]").waitFor();
};

/** The host's document nodes, as each node's content. */
const contents = async (page: Page): Promise<ReadonlyArray<unknown>> =>
	(JSON.parse((await page.locator("[data-editor-host]").getAttribute("data-document")) ?? "[]") as ReadonlyArray<{ content?: unknown }>).map(
		(node) => node.content,
	);

/** The focused element: its tag, value and selection. */
const focused = (page: Page) =>
	page.evaluate(() => {
		const active = document.activeElement;
		return active instanceof HTMLTextAreaElement
			? { tag: "textarea", value: active.value, start: active.selectionStart, end: active.selectionEnd }
			: { tag: active?.tagName.toLowerCase() ?? "", value: "", start: -1, end: -1 };
	});

/** A point a quarter into character `index` of the text row that renders `text`: a click there seats the caret before it. */
const charPoint = async (page: Page, text: string, index: number) => {
	const point = await page.evaluate(
		({ text, index }) => {
			const content = [...document.querySelectorAll<HTMLElement>("[data-prompt-row-content]")].find((candidate) => candidate.textContent === text);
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
					return { x: rect.left + rect.width / 4, y: rect.top + rect.height / 2 };
				}
				offset -= length;
			}
			return null;
		},
		{ text, index },
	);
	if (point === null) throw new Error(`No row shows ${JSON.stringify(text)}`);
	return point;
};

const edit = async (page: Page, text: string, index: number) => {
	const point = await charPoint(page, text, index);
	await page.mouse.click(point.x, point.y);
	await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: text, start: index, end: index });
};

it("Enter replaces selected text and focuses the new paragraph", () =>
	withFixture(FIXTURE, async (page) => {
		await open(page, "alpha-old-beta");
		await edit(page, "Alpha OLD Beta", 6);
		await page.evaluate(() => (document.activeElement as HTMLTextAreaElement).setSelectionRange(6, 9));
		await page.keyboard.press("Enter");
		await expect.poll(() => contents(page)).toEqual([["Alpha "], [" Beta"]]);
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: " Beta", start: 0, end: 0 });
	}), 120_000);

it("host undo of Enter retains a typing caret", () =>
	withFixture(FIXTURE, async (page) => {
		await open(page, "alphabeta");
		await edit(page, "AlphaBeta", 5);
		await page.keyboard.press("Enter");
		await expect.poll(async () => (await focused(page)).value).toBe("Beta");
		await page.getByRole("button", { name: "Undo" }).click();
		await expect.poll(() => contents(page)).toEqual([["AlphaBeta"]]);
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "AlphaBeta", start: 5, end: 5 });
	}), 120_000);

it('Backspace carries paragraph text into a bullet with prefix "Existing " and focuses the join', () =>
	withFixture(FIXTURE, async (page) => {
		await open(page, "bullet-join");
		await edit(page, "A diagram is a visual argument", 0);
		await page.keyboard.press("Backspace");
		await expect.poll(async () => (await contents(page)).length).toBe(1);
		await expect.poll(() => focused(page)).toEqual({
			tag: "textarea",
			value: "Existing A diagram is a visual argument",
			start: 9,
			end: 9,
		});
	}), 120_000);
