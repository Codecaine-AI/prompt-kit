// @vitest-environment node
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";
import "./index";

const FIXTURE = "ui/editor/buffer/index.browser.fixture.ts";

/** The host's document, as the text of each top-level paragraph. */
const paragraphs = async (page: Page): Promise<ReadonlyArray<string>> => {
	const json = await page.locator("[data-editor-host]").getAttribute("data-document");
	const nodes = JSON.parse(json ?? "[]") as ReadonlyArray<{ type: string; content?: ReadonlyArray<unknown> }>;
	return nodes.flatMap((node) => (node.type === "paragraph" ? [(node.content ?? []).join("")] : []));
};

/** The focused element: its tag, value and selection. */
const focused = (page: Page) =>
	page.evaluate(() => {
		const active = document.activeElement;
		return active instanceof HTMLTextAreaElement
			? { tag: "textarea", value: active.value, start: active.selectionStart, end: active.selectionEnd }
			: { tag: active?.tagName.toLowerCase() ?? "", value: "", start: -1, end: -1 };
	});

/**
 * A point a quarter into character `index` of the text row that renders
 * `text`: a click there lands the caret before that character.
 */
const charPoint = async (page: Page, text: string, index: number) => {
	const point = await page.evaluate(
		({ text, index }) => {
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

it("PromptFlowXml: caret clicks, typing, Enter, arrows, drag selection, highlight-to-edit, click below", () =>
	withFixture(FIXTURE, async (page) => {
		await page.locator("[data-prompt-flow-rows]").waitFor();
		expect(await page.locator("[data-prompt-flow-lead]").textContent()).toBe("Fixture title");

		// A click in the middle of a word opens the editor with the caret at that character.
		const beta = await charPoint(page, "Alpha beta gamma", 8);
		await page.mouse.click(beta.x, beta.y);
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "Alpha beta gamma", start: 8, end: 8 });
		expect(await page.locator("[data-editor-host]").getAttribute("data-edit-target")).toBe("p0");

		// Typing repaints the row and changes the document.
		await page.keyboard.type("X");
		await expect.poll(() => paragraphs(page)).toEqual(["Alpha beXta gamma", "Delta epsilon", "Zeta eta theta"]);
		expect((await focused(page)).value).toBe("Alpha beXta gamma");

		// Enter splits at the caret, and the new row holds the caret at its start.
		await page.keyboard.press("Enter");
		await expect.poll(() => paragraphs(page)).toEqual(["Alpha beX", "ta gamma", "Delta epsilon", "Zeta eta theta"]);
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "ta gamma", start: 0, end: 0 });

		// The arrows step between rows.
		await page.keyboard.press("ArrowUp");
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "Alpha beX", start: 9, end: 9 });
		await page.keyboard.press("ArrowDown");
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "ta gamma", start: 0, end: 0 });
		await page.keyboard.press("Escape");
		await expect.poll(() => page.locator("textarea").count()).toBe(0);

		// A plain drag across two blocks paints the selection ring, and Backspace deletes the run.
		const from = await charPoint(page, "Delta epsilon", 2);
		const to = await charPoint(page, "Zeta eta theta", 2);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 8 });
		await page.mouse.up();
		const ring = page.locator("[data-prompt-selection-ring]");
		await ring.waitFor();
		expect((await ring.boundingBox())?.height ?? 0).toBeGreaterThan(20);
		expect(await page.evaluate(() => document.getSelection()?.isCollapsed ?? true)).toBe(true);
		await page.keyboard.press("Backspace");
		await expect.poll(() => paragraphs(page)).toEqual(["Alpha beX", "ta gamma"]);
		expect(await ring.count()).toBe(0);

		// A highlight inside one row opens the editor with that range selected.
		const start = await charPoint(page, "ta gamma", 1);
		const end = await charPoint(page, "ta gamma", 5);
		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		await page.mouse.move(end.x, end.y, { steps: 6 });
		await page.mouse.up();
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "ta gamma", start: 1, end: 5 });
		await page.keyboard.press("Escape");
		await expect.poll(() => page.locator("textarea").count()).toBe(0);

		// The highlight left the click swallow armed, as React's did: no click used
		// it up, and a press outside the rows does not disarm it. The first click
		// below the last row is swallowed.
		const rows = await page.locator("[data-prompt-flow-rows]").boundingBox();
		if (rows === null) throw new Error("The rows have no layout");
		await page.mouse.click(rows.x + 80, rows.y + rows.height + 40);
		await page.waitForTimeout(100);
		expect((await focused(page)).tag).toBe("body");
		// The next click below the last row starts a paragraph there; it becomes part of the document on its first edit.
		await page.mouse.click(rows.x + 80, rows.y + rows.height + 40);
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "", start: 0, end: 0 });
		expect(await paragraphs(page)).toEqual(["Alpha beX", "ta gamma"]);
		await page.keyboard.type("New");
		await expect.poll(() => paragraphs(page)).toEqual(["Alpha beX", "ta gamma", "New"]);
	}), 120_000);

it("PromptFlowXml: a 200-paragraph document types as it renders", () =>
	withFixture(FIXTURE, async (page) => {
		await page.goto(`${page.url()}&scenario=long`);
		await page.waitForFunction(() => document.body.dataset["fixtureReady"] !== undefined);
		await page.locator("[data-prompt-flow-rows]").waitFor();
		expect(await page.locator('[data-prompt-row-role="content"]').count()).toBe(200);
		const row = page.locator('[data-prompt-node-id="p150"] [data-prompt-row-content]');
		await row.scrollIntoViewIfNeeded();
		await row.click();
		await expect.poll(async () => (await focused(page)).tag).toBe("textarea");
		const started = Date.now();
		await page.keyboard.type(" and more", { delay: 0 });
		await expect.poll(async () => (await paragraphs(page))[150]).toBe("Paragraph number 150 of the long document and more");
		const elapsed = Date.now() - started;
		console.log(`typed 9 keys into a 200-paragraph document in ${elapsed}ms`);
		expect(elapsed).toBeLessThan(5_000);
	}), 120_000);

/** Opens the fixture on `scenario`, with reduced motion on, as the recorded replays run. */
const open = async (page: Page, scenario: string) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto(`${page.url()}&scenario=${scenario}`);
	await page.waitForFunction(() => document.body.dataset["fixtureReady"] !== undefined);
	await page.locator("[data-prompt-flow-rows]").waitFor();
};

const menuEntries = (page: Page) => page.getByRole("button", { name: "Duplicate" }).count();

it("PromptFlowXml: a click on row text opens its editor in the click's own task", () =>
	withFixture(FIXTURE, async (page) => {
		await open(page, "short");
		// The press and the click arrive in one task, and only microtasks run
		// after them: no later task may be needed to open the editor.
		const delta = await charPoint(page, "Delta epsilon", 3);
		const opened = await page.evaluate(async ({ x, y }) => {
			const target = document.elementFromPoint(x, y);
			if (target === null) return null;
			const init: PointerEventInit = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: "mouse", isPrimary: true };
			target.dispatchEvent(new PointerEvent("pointerdown", init));
			target.dispatchEvent(new PointerEvent("pointerup", init));
			target.dispatchEvent(new PointerEvent("click", init));
			for (let turn = 0; turn < 200; turn++) await Promise.resolve();
			const active = document.activeElement;
			return active instanceof HTMLTextAreaElement ? { value: active.value, start: active.selectionStart } : null;
		}, delta);
		expect(opened).toEqual({ value: "Delta epsilon", start: 3 });
		await page.keyboard.press("Escape");
		await expect.poll(() => page.locator("textarea").count()).toBe(0);

		// With real input: the Escape that follows the click reaches the editor and closes it.
		const zeta = await charPoint(page, "Zeta eta theta", 5);
		await page.mouse.click(zeta.x, zeta.y);
		await page.keyboard.press("Escape");
		await page.locator("[data-prompt-flow-lead]").hover();
		await page.waitForTimeout(100);
		expect(await page.locator("textarea").count()).toBe(0);
	}), 120_000);

it("PromptFlowXml: a row that slides under a still pointer does not take the drag handle", () =>
	withFixture(FIXTURE, async (page) => {
		await open(page, "nested");
		// A short host, so the buffer scrolls.
		await page.evaluate(() => {
			const host = document.querySelector<HTMLElement>("[data-editor-host]");
			if (host !== null) host.style.height = "220px";
		});
		await page.locator('[data-prompt-node-id="example-text"] [data-prompt-row-content]').hover();
		await page.getByRole("button", { name: "Block handle and menu" }).click();
		// The pointer stays on the grip. In one task, the paragraph's row is
		// replaced under it and the buffer scrolls by one row (in the lab, the
		// new editor's focus scrolls it): a neighbor row is under the pointer.
		const scrolled = await page.evaluate(async () => {
			window.addEventListener("pointerover", () => (document.body.dataset["hitTested"] = ""), { capture: true, once: true });
			const entry = [...document.querySelectorAll("button")].find((button) => button.textContent === "Turn into bullets");
			const buffer = document.querySelector<HTMLElement>('[data-prompt-flow-scroll="xml"]');
			const row = document.querySelector<HTMLElement>('[data-prompt-node-id="example-text"]');
			if (entry === undefined || buffer === null || row === null) return null;
			const height = row.getBoundingClientRect().height;
			const before = buffer.scrollTop;
			entry.click();
			for (let turn = 0; turn < 200; turn++) await Promise.resolve();
			buffer.scrollTo({ top: before >= height ? before - height : before + height });
			return { by: Math.abs(buffer.scrollTop - before), height };
		});
		expect(scrolled?.by, "the buffer scrolled by one row").toBe(scrolled?.height);
		await expect.poll(async () => (await focused(page)).value).toBe("Editor: saves are faster.");
		// The browser hit-tests the still pointer again: it is over another row than the new item's.
		await page.waitForFunction(() => document.body.dataset["hitTested"] !== undefined);
		const under = await page.evaluate(() => ({
			item: document.querySelector('[data-prompt-row-role="item"] textarea')?.closest("[data-row-index]")?.getAttribute("data-row-index"),
			hovered: [...document.querySelectorAll("[data-row-index]:hover")].at(-1)?.getAttribute("data-row-index"),
		}));
		expect(under.item).toBeDefined();
		expect(under.hovered).toBeDefined();
		expect(under.hovered, "the pointer is over another row").not.toBe(under.item);
		// React's mouseenter never fired for that row: the handle is the new item's.
		expect(await page.getByRole("button", { name: "Item handle and menu" }).count()).toBe(1);
		expect(await page.getByRole("button", { name: "Block handle and menu" }).count()).toBe(0);
	}), 120_000);

it("PromptFlowXml: after a highlight opens the editor, the next click on a grip is swallowed once", () =>
	withFixture(FIXTURE, async (page) => {
		await open(page, "nested");
		// A highlight inside one row opens the editor on that range.
		const start = await charPoint(page, "Group them by area.", 6);
		const end = await charPoint(page, "Group them by area.", 10);
		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		await page.mouse.move(end.x, end.y, { steps: 6 });
		await page.mouse.up();
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "Group them by area.", start: 6, end: 10 });

		// React armed its click swallow at that release and no click used it up:
		// a grip keeps its own press, so its click is the one swallowed.
		await page.getByText("Tone:").hover();
		const grip = page.getByRole("button", { name: "Block handle and menu" });
		await grip.click();
		await page.waitForTimeout(100);
		expect(await menuEntries(page)).toBe(0);
		// Swallowed once: the next click opens the menu.
		await grip.click();
		await expect.poll(() => menuEntries(page)).toBe(1);
		await grip.click();
		await expect.poll(() => menuEntries(page)).toBe(0);

		// A press on row text is the surface's: it disarms the swallow, and its click opens the editor.
		const again = await charPoint(page, "Read the merged changes.", 5);
		const until = await charPoint(page, "Read the merged changes.", 11);
		await page.mouse.move(again.x, again.y);
		await page.mouse.down();
		await page.mouse.move(until.x, until.y, { steps: 6 });
		await page.mouse.up();
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "Read the merged changes.", start: 5, end: 11 });
		await page.getByText("Plain and direct.").click();
		await expect.poll(async () => (await focused(page)).value).toContain("Plain and direct.");
		await page.getByText("Group them by area.").hover();
		await page.getByRole("button", { name: "Item handle and menu" }).click();
		await expect.poll(() => menuEntries(page)).toBe(1);
	}), 120_000);
