/**
 * The Schema the style components take their settings through. Settings are
 * plain JSON, so they encode as themselves. The check is the kind only,
 * because props pass on every render: normalizePromptStyleSettings is the full
 * check, and the store applies it to everything it loads or saves.
 */
import { Schema } from "effect";

import type { PromptStyleSettings } from "./prompt-style-settings";

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** Prompt style settings as a component prop. */
export const PromptStyleSettingsSchema = Schema.declare(
	(value: unknown): value is PromptStyleSettings =>
		isRecord(value) &&
		typeof value["fontFamily"] === "string" &&
		typeof value["fontSize"] === "number" &&
		typeof value["showGuides"] === "boolean",
	{ identifier: "PromptStyleSettings" },
);
