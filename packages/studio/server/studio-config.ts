import { Config, Effect, Option } from "effect";

/**
 * The studio's environment, read once when vite.config.ts loads:
 *
 *   PROMPT_KIT_STUDIO_PORT       the dev and preview port (default 4860)
 *   PROMPT_KIT_STUDIO_WORKSPACE  the folder whose catalog the studio lists (default: the prompt-kit checkout)
 *
 * A bad port fails the config load with a ConfigError.
 */
const StudioConfig = Config.all({
  port: Config.Port("PROMPT_KIT_STUDIO_PORT").pipe(Config.withDefault(4860)),
  workspace: Config.option(Config.String("PROMPT_KIT_STUDIO_WORKSPACE")),
});

export type StudioSettings = { readonly port: number; readonly workspace: string | undefined };

/** Reads the studio's environment. vite.config.ts is its one caller. */
export const readStudioConfig = (): StudioSettings => {
  const { port, workspace } = Effect.runSync(StudioConfig);
  return { port, workspace: Option.getOrUndefined(workspace) };
};
