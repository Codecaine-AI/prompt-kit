export type EnvClass = "path" | "port" | "secret" | "url" | "setting" | "passthrough" | "not-env";

export const classes: Readonly<Record<string, EnvClass | undefined>> = {
  HOME: "path", TMPDIR: "path", CODEX_HOME: "path", CLAUDE_CONFIG_DIR: "path",
  PI_CODING_AGENT_DIR: "path", CLAUDE_PROJECT_DIR: "path", CODECAINE_ACTION_LOG: "path",
  CODECAINE_ENV_FILE: "path", CODECAINE_PROMPTS_STATE_DIR: "path", PROMPT_KIT_STUDIO_WORKSPACE: "path",
  PROMPT_KIT_STUDIO_PORT: "port",
  CODECAINE_PROMPTS_TASK_IDLE_MS: "setting", CODECAINE_PROMPTS_TASK_MAX_AGE_MS: "setting",
  CODECAINE_PROMPTS_INSTALLER: "setting", T3CODE_THREAD_ID: "setting", AI_AGENT: "setting",
  BUN_OPTIONS: "setting", PATH: "passthrough",
  OPENAI_API_KEY: "secret", OPENAI_BASE_URL: "url",
};

export const livePorts = new Set([32063, 35931, 4172, 4173, 38531, 3773, 8080, 4150, 4803, 4840, 4850, 4860, 4890, 4891]);
