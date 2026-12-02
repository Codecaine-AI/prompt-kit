/**
 * The React hook that hosts imported before the flip: this browser's prompt
 * style settings, kept current with every change from this tab or another.
 * It reads the shared settings store (src/ui/style/prompt-style-store.ts), so
 * every hook and every Effect UI surface in the page sees one value.
 *
 * Wave 5 deletes this file with the mount entry.
 */
import { useMemo, useSyncExternalStore } from "react";
import type { PromptStyleSettings } from "../ui/style/prompt-style-settings";
import { promptStyleSettingsStore } from "../ui/style/prompt-style-store";

export interface UsePromptStyleSettingsResult {
	settings: PromptStyleSettings;
	update(next: PromptStyleSettings): void;
	reset(): void;
}

/**
 * Owns viewer-only prompt presentation preferences and keeps browser tabs in
 * sync through the shared storage entry.
 */
export function usePromptStyleSettings(): UsePromptStyleSettingsResult {
	const store = promptStyleSettingsStore;
	const settings = useSyncExternalStore(store.subscribe, store.get, store.get);
	return useMemo(() => ({ settings, update: store.update, reset: store.reset }), [settings, store]);
}
