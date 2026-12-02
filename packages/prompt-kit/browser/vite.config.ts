import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/postcss";
import { defineConfig } from "vite";

const HERE = dirname(fileURLToPath(import.meta.url));
/** Codecaine Core: the dev server serves the linked design-system and annotations sources from it. */
const CORE_DIR = resolve(HERE, "../../../..");

// The browser-check page. src/testing/browser.ts starts it on a free port in 4110-4115.
export default defineConfig({
	root: HERE,
	appType: "spa",
	css: { postcss: { plugins: [tailwindcss()] } },
	optimizeDeps: { exclude: ["@codecaine-ai/prompt-kit", "@codecaine-ai/annotations"] },
	server: { host: "127.0.0.1", strictPort: true, fs: { allow: [CORE_DIR] } },
});
