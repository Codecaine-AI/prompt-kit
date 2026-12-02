// @vitest-environment node
// The typing commands whose check is the real focus and caret, in Chromium:
// tests/ui/editor/buffer/typing-commands.test.tsx asserted document.activeElement
// and selectionStart. The rest of each case is in typing-commands.scene.test.ts.
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";
import "./index";

const FIXTURE = "ui/editor/buffer/typing-commands.browser.fixture.ts";

/** Opens the fixture on `scenario` (see the fixture's SCENARIOS). */
const open = async (page: Page, scenario: string) => {
	await page.goto(`${page.url()}&scenario=${scenario}`);
	await page.waitForFunction(() => document.body.dataset["fixtureReady"] !== undefined);
	await page.locator("[data-prompt-flow-rows]").waitFor();
};

/** The host's document nodes. */
const documentNodes = async (page: Page): Promise<ReadonlyArray<{ type: string; content?: ReadonlyArray<unknown>; items?: ReadonlyArray<{ content: ReadonlyArray<unknown> }> }>> =>
	JSON.parse((await page.locator("[data-editor-host]").getAttribute("data-document")) ?? "[]");

const itemContents = async (page: Page, index: number) => (await documentNodes(page))[index]?.items?.map((item) => item.content);

/** The focused element: its tag, value and selection. */
const focused = (page: Page) =>
	page.evaluate(() => {
		const active = document.activeElement;
		return active instanceof HTMLTextAreaElement
			? { tag: "textarea", value: active.value, start: active.selectionStart, end: active.selectionEnd }
			: { tag: active?.tagName.toLowerCase() ?? "", value: "", start: -1, end: -1 };
	});

/** Pastes `text` into the focused editor, as the clipboard does. */
const paste = (page: Page, text: string) =>
	page.evaluate((text) => {
		const data = new DataTransfer();
		data.setData("text/plain", text);
		document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	}, text);

it("keeps the caret in a list chosen by clicking the slash menu", () =>
	withFixture(FIXTURE, async (page) => {
		await open(page, "empty-selected");
		await page.keyboard.press("/");
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "/", start: 1, end: 1 });
		await page.getByRole("option", { name: /^Bullets/ }).click();
		await expect.poll(async () => (await documentNodes(page))[0]?.type).toBe("bulletList");
		expect(await page.getByRole("listbox").count()).toBe(0);
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "", start: 0, end: 0 });
		await page.keyboard.type("First");
		await page.keyboard.press("Enter");
		await page.keyboard.type("Second");
		await expect.poll(() => itemContents(page, 0)).toEqual([["First"], ["Second"]]);
	}), 120_000);

it("autoformats - when Space starts editing a selected paragraph", () =>
	withFixture(FIXTURE, async (page) => {
		await open(page, "dash-selected");
		await page.keyboard.press("Space");
		await expect.poll(async () => (await documentNodes(page))[0]?.type).toBe("bulletList");
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "", start: 0, end: 0 });
	}), 120_000);

it("replaces selected text when pasting into a bullet and retains its suffix", () =>
	withFixture(FIXTURE, async (page) => {
		await open(page, "empty-selected");
		await page.keyboard.press("-");
		await page.keyboard.press("Space");
		await expect.poll(async () => (await documentNodes(page))[0]?.type).toBe("bulletList");
		await page.keyboard.type("prefix OLD suffix");
		await expect.poll(async () => (await focused(page)).value).toBe("prefix OLD suffix");
		await page.evaluate(() => (document.activeElement as HTMLTextAreaElement).setSelectionRange(7, 10));
		await paste(page, "- Alpha\n- Beta");
		await expect.poll(() => itemContents(page, 0)).toEqual([["prefix Alpha"], ["Beta suffix"]]);
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "Beta suffix", start: 4, end: 4 });
	}), 120_000);
