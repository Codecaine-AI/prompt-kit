import { defineConfig } from "vitest/config";

// The package suite: the headless model tests under tests/, the Story and
// Scene tests beside each Effect UI component under src/, and the browser
// checks (*.browser.test.ts), which drive Chromium one file at a time so their
// Vite pages do not race for the ports 4110-4115.
export default defineConfig({
	test: {
		// Bun runs vitest on dev-01, which has no Node. Bun cannot start vitest's fork workers.
		pool: "threads",
		projects: [
			{
				extends: true,
				test: {
					name: "unit",
					include: ["tests/**/*.test.{ts,tsx}", "src/**/*.test.{ts,tsx}"],
					exclude: ["src/**/*.browser.test.{ts,tsx}"],
					environment: "happy-dom",
					// Some model tests take seconds when every file runs at once.
					testTimeout: 15_000,
				},
			},
			{
				extends: true,
				test: {
					name: "browser",
					include: ["src/**/*.browser.test.{ts,tsx}"],
					environment: "node",
					fileParallelism: false,
					testTimeout: 120_000,
				},
			},
		],
	},
});
