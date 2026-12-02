// @vitest-environment node
// The section paths whose check is the real focus and selection, in Chromium:
// tests/ui/editor/buffer/section-ux.test.tsx asserted document.activeElement
// and the selected name. The rest of each case is in section-ux.scene.test.ts.
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../../../testing/browser";
import "./index";

const FIXTURE = "ui/editor/buffer/section-ux.browser.fixture.ts";

/** Opens the fixture on `scenario` (see SCENARIOS in typing-commands.browser.fixture.ts). */
const open = async (page: Page, scenario: string) => {
	await page.goto(`${page.url()}&scenario=${scenario}`);
	await page.waitForFunction(() => document.body.dataset["fixtureReady"] !== undefined);
	await page.locator("[data-prompt-flow-rows]").waitFor();
};

const documentNodes = async (page: Page): Promise<ReadonlyArray<unknown>> =>
	JSON.parse((await page.locator("[data-editor-host]").getAttribute("data-document")) ?? "[]");

/** The focused element: its tag, value and selection. */
const focused = (page: Page) =>
	page.evaluate(() => {
		const active = document.activeElement;
		return active instanceof HTMLTextAreaElement
			? { tag: "textarea", value: active.value, start: active.selectionStart, end: active.selectionEnd }
			: { tag: active?.tagName.toLowerCase() ?? "", value: "", start: -1, end: -1 };
	});

/** Hovers the section's open-tag row and clicks the block menu entry `label`. */
const blockMenu = async (page: Page, label: string) => {
	await page.locator('[data-prompt-node-id="section"][data-prompt-row-role="open"]').hover();
	await page.getByRole("button", { name: "Block handle and menu" }).click();
	await page.getByRole("button", { name: label }).click();
};

it("Add child opens an empty body editor ready for slash section", () =>
	withFixture(FIXTURE, async (page) => {
		await open(page, "section");
		await blockMenu(page, "Add child");
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "", start: 0, end: 0 });
		await page.keyboard.type("/section");
		await page.keyboard.press("Enter");
		await page.keyboard.type("details");
		await page.keyboard.press("Enter");
		await page.keyboard.type("Nested body");
		await expect.poll(async () => ((await documentNodes(page))[0] as { children?: ReadonlyArray<unknown> }).children?.[0]).toMatchObject({
			type: "section",
			tag: "details",
			children: [{ type: "paragraph", content: ["Nested body"] }],
		});
	}), 120_000);

it("Add subsection immediately selects its name and Enter moves into its empty body", () =>
	withFixture(FIXTURE, async (page) => {
		await open(page, "section");
		await blockMenu(page, "Add subsection");
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "section", start: 0, end: 7 });
		await page.keyboard.type("details");
		await page.keyboard.press("Enter");
		await expect.poll(() => focused(page)).toEqual({ tag: "textarea", value: "", start: 0, end: 0 });
		await page.keyboard.type("Inside subsection");
		await expect.poll(async () => ((await documentNodes(page))[0] as { children?: ReadonlyArray<unknown> }).children?.[0]).toMatchObject({
			type: "section",
			tag: "details",
			children: [{ type: "paragraph", content: ["Inside subsection"] }],
		});
	}), 120_000);
