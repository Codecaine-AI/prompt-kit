// @vitest-environment node
/**
 * The mount entry in Chromium, in a React 19 host under StrictMode: mount,
 * update and unmount leave no listener, timer, animation frame, fiber or DOM
 * node behind, over one cycle and over 50. Props reach the view without a
 * remount, the view's events reach the host's callback, and the host's React
 * content shows in the view's host slot (HostSlot) and leaves with it.
 */
import { expect, it } from "@effect/vitest";
import type { Page } from "playwright";
import { probe, withFixture } from "../testing/browser";
import "./HostSlot.ts";

const FIXTURE = "react/PromptKitMount.browser.fixture.tsx";
const host = (page: Page, call: string, arg?: string) =>
	page.evaluate(([call, arg]) => (globalThis as any).__host[call](arg), [call, arg] as const);

const settled = async (page: Page) => {
	// Every fiber of the mount has ended once its Scope closed.
	await expect.poll(async () => (await probe(page)).fibers, { timeout: 5000 }).toBe(0);
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))));
};

it("the mount entry mounts, updates and unmounts with no leak", () =>
	withFixture(FIXTURE, async (page) => {
		const base = await probe(page);

		await host(page, "mount", "first");
		await page.getByTestId("press").waitFor();
		await expect.poll(async () => Number(await page.getByTestId("ticks").textContent())).toBeGreaterThan(2);
		await expect.poll(() => page.getByTestId("react-slot").textContent()).toBe("React content for first");
		// No wrapper: the view's root is a child of the host's element, right after the mount's anchor.
		expect(
			await page.evaluate(() => {
				const view = document.querySelector("[data-testid='probe']")!;
				return [view.parentElement?.id, view.previousElementSibling?.tagName, view.previousElementSibling?.hasAttribute("data-prompt-kit-mount")];
			}),
		).toEqual(["root", "TEMPLATE", true]);
		const mounted = await probe(page);
		expect(mounted.fibers).toBeGreaterThan(0);
		expect(mounted.listeners).toBeGreaterThan(base.listeners);

		// New props reach the view in place: its Model (the presses) and its nodes stay.
		await page.getByTestId("press").click();
		await page.evaluate(() => ((document.querySelector("[data-testid='press']") as any).__marker = "same"));
		await host(page, "update", "second");
		await expect.poll(() => page.getByTestId("press").textContent()).toBe("second · 1");
		expect(await page.evaluate(() => (document.querySelector("[data-testid='press']") as any).__marker)).toBe("same");
		await expect.poll(() => page.getByTestId("react-slot").textContent()).toBe("React content for second");
		expect(await host(page, "events")).toEqual(["Pressed:first"]);

		await host(page, "unmount");
		await settled(page);
		const one = await probe(page);
		expect(one).toEqual({ ...base, fibers: 0 });
		expect(await page.getByTestId("probe").count()).toBe(0);
		expect(await page.getByTestId("react-slot").count()).toBe(0);

		for (let cycle = 0; cycle < 50; cycle++) {
			await host(page, "mount", `cycle ${cycle}`);
			await page.getByTestId("press").waitFor();
			await page.mouse.move(10 + cycle, 10);
			await host(page, "update", `cycle ${cycle} b`);
			await expect.poll(() => page.getByTestId("press").textContent()).toBe(`cycle ${cycle} b · 0`);
			await host(page, "unmount");
		}
		await settled(page);
		expect(await probe(page)).toEqual({ ...base, fibers: 0 });
	}), 120_000);
