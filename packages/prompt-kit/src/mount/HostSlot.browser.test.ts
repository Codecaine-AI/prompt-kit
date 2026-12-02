// @vitest-environment node
/**
 * HostSlot in Chromium: while its element lives, the host's content shows in
 * it, and when the element goes the host gets its detach and the content
 * leaves with it. Showing the element again attaches again.
 */
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { withFixture } from "../testing/browser";
import "./HostSlot.ts";

const log = (page: Page) => page.getByTestId("log").textContent();

it("HostSlot lends its element to the host's content for as long as the element lives", () =>
	withFixture("mount/HostSlot.browser.fixture.ts", async (page) => {
		await expect.poll(() => page.getByTestId("slot").getByTestId("host-content").textContent()).toBe("host content for extra");
		expect(await log(page)).toBe("attach:extra");

		await page.getByTestId("toggle").click();
		await expect.poll(() => log(page)).toBe("attach:extra,detach:extra");
		expect(await page.getByTestId("slot").count()).toBe(0);
		expect(await page.getByTestId("host-content").count()).toBe(0);

		await page.getByTestId("toggle").click();
		await expect.poll(() => log(page)).toBe("attach:extra,detach:extra,attach:extra");
		await expect.poll(() => page.getByTestId("slot").getByTestId("host-content").count()).toBe(1);
	}));
