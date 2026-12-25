import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";

import {
	loadPromptStyleSettings,
	PROMPT_STYLE_DEFAULTS,
	PROMPT_STYLE_STORAGE_KEY,
	savePromptStyleSettings,
	type PromptStyleStorage,
} from "../../../src/ui/style/prompt-style-settings";
import {
	createPromptStyleSettingsStore,
	promptStyleSettingsStream,
	type PromptStyleEventSource,
} from "../../../src/ui/style/prompt-style-store";

function memoryStorage(): PromptStyleStorage & { entries: Map<string, string> } {
	const entries = new Map<string, string>();
	return {
		entries,
		getItem: (key) => entries.get(key) ?? null,
		setItem: (key, value) => {
			entries.set(key, value);
		},
		removeItem: (key) => {
			entries.delete(key);
		},
	};
}

type StorageListener = (event: { readonly key: string | null }) => void;

/** A window that another tab writes through. */
function otherTabs(): PromptStyleEventSource & { listeners: Set<StorageListener>; fire: (key: string | null) => void } {
	const listeners = new Set<StorageListener>();
	return {
		listeners,
		addEventListener: (_type, listener) => {
			listeners.add(listener);
		},
		removeEventListener: (_type, listener) => {
			listeners.delete(listener);
		},
		fire: (key) => {
			for (const listener of listeners) listener({ key });
		},
	};
}

describe("prompt style settings store", () => {
	it("loads the saved settings once and returns one object until they change", () => {
		const storage = memoryStorage();
		savePromptStyleSettings({ ...PROMPT_STYLE_DEFAULTS, fontSize: 18 }, storage);
		const store = createPromptStyleSettingsStore({ storage, events: null });

		const first = store.get();
		expect(first.fontSize).toBe(18);
		expect(store.get()).toBe(first);
	});

	it("update normalizes, saves in the stored format, and tells every listener", () => {
		const storage = memoryStorage();
		const store = createPromptStyleSettingsStore({ storage, events: null });
		let heard = 0;
		store.subscribe(() => heard++);
		store.subscribe(() => heard++);

		store.update({ ...PROMPT_STYLE_DEFAULTS, fontSize: 99 });

		expect(store.get().fontSize).toBe(24);
		expect(JSON.parse(storage.entries.get(PROMPT_STYLE_STORAGE_KEY) ?? "null")).toMatchObject({
			version: 3,
			settings: { fontSize: 24 },
		});
		expect(heard).toBe(2);
	});

	it("reset saves the defaults by removing the override", () => {
		const storage = memoryStorage();
		const store = createPromptStyleSettingsStore({ storage, events: null });
		store.update({ ...PROMPT_STYLE_DEFAULTS, fontSize: 18 });

		store.reset();

		expect(store.get()).toEqual(PROMPT_STYLE_DEFAULTS);
		expect(storage.entries.has(PROMPT_STYLE_STORAGE_KEY)).toBe(false);
	});

	it("hears another tab's save of its key, and ignores other keys", () => {
		const storage = memoryStorage();
		const tabs = otherTabs();
		const store = createPromptStyleSettingsStore({ storage, events: tabs });
		let heard = 0;
		const stop = store.subscribe(() => heard++);
		expect(store.get().fontSize).toBe(PROMPT_STYLE_DEFAULTS.fontSize);

		savePromptStyleSettings({ ...PROMPT_STYLE_DEFAULTS, fontSize: 20 }, storage);
		tabs.fire("some.other.key");
		expect(heard).toBe(0);
		tabs.fire(PROMPT_STYLE_STORAGE_KEY);
		expect(heard).toBe(1);
		expect(store.get().fontSize).toBe(20);

		stop();
		expect(tabs.listeners.size).toBe(0);
	});

	it("reads and updates from another tab's save made while nothing was subscribed", () => {
		const storage = memoryStorage();
		const store = createPromptStyleSettingsStore({ storage, events: otherTabs() });
		const stop = store.subscribe(() => {});
		store.get();
		stop();

		savePromptStyleSettings({ ...PROMPT_STYLE_DEFAULTS, fontSize: 20 }, storage);
		expect(store.get().fontSize).toBe(20);

		savePromptStyleSettings({ ...PROMPT_STYLE_DEFAULTS, fontSize: 22 }, storage);
		store.subscribe(() => {});
		store.update({ ...store.get(), marginLeft: 60 });
		expect(loadPromptStyleSettings(storage)).toMatchObject({ fontSize: 22, marginLeft: 60 });
	});

	it("keeps an update that storage could not save", () => {
		const blocked: PromptStyleStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
		const store = createPromptStyleSettingsStore({ storage: blocked, events: null });
		store.update({ ...PROMPT_STYLE_DEFAULTS, fontSize: 18 });
		expect(store.get().fontSize).toBe(18);
	});

	it.effect("the stream gives the current settings, then each change, and stops listening when it ends", () =>
		Effect.gen(function* () {
			const tabs = otherTabs();
			const store = createPromptStyleSettingsStore({ storage: memoryStorage(), events: tabs });
			const fiber = yield* promptStyleSettingsStream(store).pipe(
				Stream.take(2),
				Stream.runCollect,
				Effect.forkChild,
			);
			yield* Effect.yieldNow;
			store.update({ ...PROMPT_STYLE_DEFAULTS, lineHeight: 30 });
			const seen = yield* Fiber.join(fiber);
			expect(Array.from(seen, (settings) => settings.lineHeight)).toEqual([PROMPT_STYLE_DEFAULTS.lineHeight, 30]);
			expect(tabs.listeners.size).toBe(0);
		}),
	);
});
