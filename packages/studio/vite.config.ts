import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/postcss";
import { defineConfig, type Plugin, type UserConfig } from "vite";
import { createStudioApi, type StudioApiOptions } from "./server/studio-api";
import { readStudioConfig, type StudioSettings } from "./server/studio-config";

const STUDIO_DIR = dirname(fileURLToPath(import.meta.url));
/** The prompt-kit checkout: the default catalog. */
const PROMPT_KIT_DIR = resolve(STUDIO_DIR, "../..");
/**
 * Codecaine Core, which links prompt-kit, @codecaine-ai/annotations and
 * @codecaine-ai/design-system as workspaces. The dev server must be allowed to
 * serve their TS sources and font files, or it answers 403.
 */
const CORE_DIR = resolve(PROMPT_KIT_DIR, "..");


/** The catalog routes and the Prompt service proxy, in dev and preview alike. */
function studioApiPlugin(options: StudioApiOptions): Plugin {
  const api = createStudioApi(options);
  return {
    name: "prompt-kit-studio-api",
    configureServer(server) {
      server.middlewares.use(api);
    },
    configurePreviewServer(server) {
      server.middlewares.use(api);
    },
  };
}

/**
 * The studio's Vite config for one set of settings. The tests call it with
 * their own port and catalog, and with the Prompt service they started.
 * Without `service`, the studio starts the Prompt service itself.
 */
export function studioViteConfig(settings: StudioSettings, service?: StudioApiOptions["service"]): UserConfig {
  const port = settings.port;
  return {
  root: STUDIO_DIR,
  appType: "spa",
  // EFFECT_UI_DEVTOOLS_SERVER reaches the dev build as import.meta.env (see src/main.ts).
  envPrefix: ["VITE_", "EFFECT_UI_"],
  plugins: [studioApiPlugin({ workspace: resolve(settings.workspace ?? PROMPT_KIT_DIR), ...(service === undefined ? {} : { service }) })],
  css: { postcss: { plugins: [tailwindcss()] } },
  // The studio has no JSX. The package's recorded React host page (its replay runs on this config) does: compile it with the automatic runtime.
  esbuild: { jsx: "automatic" },
  // prompt-kit and annotations export TS source: compile them with the studio, never prebundle them.
  optimizeDeps: { exclude: ["@codecaine-ai/prompt-kit", "@codecaine-ai/annotations"] },
  // The proxy holds the Prompt service token: listen on loopback only.
  server: { host: "127.0.0.1", port, strictPort: true, fs: { allow: [CORE_DIR] } },
  preview: { host: "127.0.0.1", port, strictPort: true },
  };
}

// The environment (PROMPT_KIT_STUDIO_PORT, PROMPT_KIT_STUDIO_WORKSPACE) is read through Config when Vite loads the config.
export default defineConfig(() => studioViteConfig(readStudioConfig()));
