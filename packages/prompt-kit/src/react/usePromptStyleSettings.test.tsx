/**
 * The React hook over the shared settings store: it shows the store's
 * settings, writes through update and reset, and follows a change another
 * tab saved.
 */
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	PROMPT_STYLE_DEFAULTS,
	PROMPT_STYLE_STORAGE_KEY,
	loadPromptStyleSettings,
	savePromptStyleSettings,
} from "../ui/style/prompt-style-settings";
import { promptStyleSettingsStore } from "../ui/style/prompt-style-store";
import { usePromptStyleSettings } from "./usePromptStyleSettings";

beforeEach(() => {
	localStorage.clear();
	promptStyleSettingsStore.reset();
	localStorage.clear();
});
afterEach(cleanup);

function FontSize({ label }: { label: string }) {
	const { settings } = usePromptStyleSettings();
	return <output aria-label={label}>{settings.fontSize}</output>;
}

describe("usePromptStyleSettings", () => {
	it("returns the store's settings, with the store's own update and reset", () => {
		const { result, rerender } = renderHook(() => usePromptStyleSettings());
		expect(result.current.settings).toEqual(PROMPT_STYLE_DEFAULTS);
		expect(result.current.settings).toBe(promptStyleSettingsStore.get());
		const first = result.current;
		rerender();
		// Nothing changed: the same result, so a host's memo on it holds.
		expect(result.current).toBe(first);
		expect(result.current.update).toBe(promptStyleSettingsStore.update);
		expect(result.current.reset).toBe(promptStyleSettingsStore.reset);
	});

	it("update normalizes, saves and re-renders; reset goes back to the defaults", () => {
		const { result } = renderHook(() => usePromptStyleSettings());
		act(() => result.current.update({ ...PROMPT_STYLE_DEFAULTS, fontSize: 9999 }));
		const saved = loadPromptStyleSettings();
		expect(result.current.settings).toEqual(saved);
		// Out-of-range input is clamped by the normalizer, never stored raw.
		expect(saved.fontSize).toBeLessThan(9999);
		expect(saved.fontSize).not.toBe(PROMPT_STYLE_DEFAULTS.fontSize);

		act(() => result.current.reset());
		expect(result.current.settings).toEqual(PROMPT_STYLE_DEFAULTS);
		expect(loadPromptStyleSettings()).toEqual(PROMPT_STYLE_DEFAULTS);
	});

	it("every hook in the page shows one value", () => {
		render(
			<>
				<FontSize label="first" />
				<FontSize label="second" />
			</>,
		);
		const next = PROMPT_STYLE_DEFAULTS.fontSize + 2;
		act(() => promptStyleSettingsStore.update({ ...PROMPT_STYLE_DEFAULTS, fontSize: next }));
		expect(screen.getByLabelText("first").textContent).toBe(String(next));
		expect(screen.getByLabelText("second").textContent).toBe(String(next));
	});

	it("follows a change another tab saved, and ignores other storage keys", () => {
		const { result } = renderHook(() => usePromptStyleSettings());
		const next = PROMPT_STYLE_DEFAULTS.fontSize + 3;
		// Another tab writes storage; this tab only hears the `storage` event.
		savePromptStyleSettings({ ...PROMPT_STYLE_DEFAULTS, fontSize: next });
		act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "some.other.key" })));
		expect(result.current.settings.fontSize).toBe(PROMPT_STYLE_DEFAULTS.fontSize);
		act(() => void window.dispatchEvent(new StorageEvent("storage", { key: PROMPT_STYLE_STORAGE_KEY })));
		expect(result.current.settings.fontSize).toBe(next);
	});

	it("stops listening for other tabs when the last hook unmounts", () => {
		const { result, unmount } = renderHook(() => usePromptStyleSettings());
		const before = result.current.settings;
		unmount();
		savePromptStyleSettings({ ...PROMPT_STYLE_DEFAULTS, fontSize: PROMPT_STYLE_DEFAULTS.fontSize + 4 });
		window.dispatchEvent(new StorageEvent("storage", { key: PROMPT_STYLE_STORAGE_KEY }));
		// No listener is left, so the store still holds what it had.
		expect(promptStyleSettingsStore.get()).toBe(before);
	});
});
