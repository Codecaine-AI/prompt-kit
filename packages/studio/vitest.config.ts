import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vitest/config";

/**
 * prompt-kit-mcp, which the studio API imports, reads Bun's `import.meta.dir`. Vitest's module
 * runner has no such field, so each module gets its own folder written in.
 */
const bunImportMetaDir = (): Plugin => ({
  name: "studio:bun-import-meta-dir",
  transform(code, id) {
    if (!/import\.meta\.dir\b/.test(code)) return null;
    return { code: code.replace(/import\.meta\.dir\b/g, JSON.stringify(dirname(id.split("?")[0] ?? id))), map: null };
  },
});


// The studio's tests: the API and proxy tests under server/, and the Story, Scene and Play tests
// beside each Effect UI component under src/.
export default defineConfig({
  plugins: [bunImportMetaDir()],
  test: {
    include: ["server/**/*.test.ts", "src/**/*.test.ts"],
    // Bun runs vitest on dev-01, which has no Node. Bun cannot start vitest's fork workers.
    pool: "threads",
  },
});
