// @vitest-environment node
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";
import "./index";

// The root's host: three paragraphs, "Alpha beta gamma", "Delta epsilon", "Zeta eta theta".
const FIXTURE = "ui/editor/buffer/index.browser.fixture.ts";
const ORIGINAL = ["Alpha beta gamma", "Delta epsilon", "Zeta eta theta"];

/** The host's document, as the text of each top-level paragraph. */
const paragraphs = async (page: Page): Promise<ReadonlyArray<string>> => {
	const json = await page.locator("[data-editor-host]").getAttribute("data-document");
	const nodes = JSON.parse(json ?? "[]") as ReadonlyArray<{ type: string; content?: ReadonlyArray<unknown> }>;
	return nodes.flatMap((node) => (node.type === "paragraph" ? [(node.content ?? []).join("")] : []));
};

/** The focused element's tag and, for the editor, its value. */
const focused = (page: Page) =>
	page.evaluate(() => {
		const active = document.activeElement;
		return active instanceof HTMLTextAreaElement ? { tag: "textarea", value: active.value } : { tag: active?.tagName.toLowerCase() ?? "", value: "" };
	});

/** A click on the scroller well below the last row (React's `clientY: 1000`). */
const clickBelow = async (page: Page) => {
	const scroller = page.locator('[data-prompt-flow-scroll="xml"]');
	const box = await scroller.boundingBox();
	if (box === null) throw new Error("the scroller is not laid out");
	await page.mouse.click(box.x + 80, box.y + box.height - 24);
};

// The focus half of the scene case of the same name, on blocks instead of sections.
it("clicking the end boundary starts typing outside the existing sections", () =>
	withFixture(FIXTURE, async (page) => {
		await page.getByRole("button", { name: "Insert text at end" }).click();
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "" });
		await page.keyboard.type("Outside");
		await expect.poll(() => paragraphs(page)).toEqual([...ORIGINAL, "Outside"]);
	}), 60_000);

// The real-layout and focus half of the scene case of the same name.
it("repeated below clicks reuse the empty paragraph, then insert after typing", () =>
	withFixture(FIXTURE, async (page) => {
		await clickBelow(page);
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "" });
		await clickBelow(page);
		await clickBelow(page);
		// The writing position stays local until its first edit, and is reused.
		// Each click's hit test is a Command, so the editor settles a moment
		// after the last click: wait for it, then read the document.
		await expect.poll(() => page.locator("textarea").count()).toBe(1);
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "" });
		expect(await paragraphs(page)).toEqual(ORIGINAL);
		await page.keyboard.type("Written");
		await expect.poll(() => paragraphs(page)).toEqual([...ORIGINAL, "Written"]);
		await clickBelow(page);
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "" });
		expect(await paragraphs(page)).toEqual([...ORIGINAL, "Written"]);
	}), 60_000);
