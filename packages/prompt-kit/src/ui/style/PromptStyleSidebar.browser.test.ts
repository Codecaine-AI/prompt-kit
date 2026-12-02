// @vitest-environment node
import { expect, it } from "@effect/vitest";

import { probe, withFixture } from "../../testing/browser";

it("PromptStyleSidebar resizes from a drag of its edge, and a floating one closes on Escape", () =>
	withFixture("ui/style/PromptStyleSidebar.browser.fixture.ts", async (page) => {
		const aside = page.getByRole("complementary", { name: "Prompt style settings" });
		const handle = page.getByRole("separator", { name: "Resize style sidebar" });
		await handle.waitFor();
		expect((await aside.boundingBox())?.width).toBe(340);

		// Drag the edge 60px left: the sidebar grows to 400px.
		const box = (await handle.boundingBox())!;
		const x = box.x + box.width / 2;
		const y = box.y + box.height / 2;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x - 30, y);
		await page.mouse.move(x - 60, y);
		await page.mouse.up();
		await page.waitForFunction(() => document.querySelector('[role="separator"]')?.getAttribute("aria-valuenow") === "400");
		expect((await aside.boundingBox())?.width).toBe(400);

		// A drag past the limit stops at the maximum.
		const wide = (await handle.boundingBox())!;
		await page.mouse.move(wide.x + 2, y);
		await page.mouse.down();
		await page.mouse.move(wide.x - 400, y);
		await page.mouse.up();
		await page.waitForFunction(() => document.querySelector('[role="separator"]')?.getAttribute("aria-valuenow") === "520");

		// The rail inside asks the host for new settings, and shows what the host keeps.
		await page.getByRole("slider", { name: "Font size" }).fill("18");
		await page.getByText("18.0px").waitFor();

		// The pointer listeners leave with the handle.
		const before = await probe(page);
		await page.getByRole("button", { name: "Float" }).click({ force: true });
		// The scrim and the rail's close button share the name, as in React.
		await page.getByRole("button", { name: "Close style sidebar" }).first().waitFor();
		await page.keyboard.press("Escape");
		await aside.waitFor({ state: "detached" });
		const after = await probe(page);
		expect(after.listeners).toBeLessThan(before.listeners);
	}), 60_000);
