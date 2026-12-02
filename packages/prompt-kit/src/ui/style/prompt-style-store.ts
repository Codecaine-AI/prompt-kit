/**
 * The prompt style settings of this browser, as a store with no framework in
 * it: read the current settings, change them, and hear every change, from
 * this tab or, through the `storage` event, from another tab.
 *
 * - React wraps it with `useSyncExternalStore(store.subscribe, store.get)`:
 *   `get` returns one object until the settings change.
 * - Effect UI reads it through `promptStyleSettingsStream`, in a Mount or a
 *   Subscription.
 *
 * The settings live under PROMPT_STYLE_STORAGE_KEY in the format that
 * savePromptStyleSettings writes. Nothing touches storage until the first
 * `get`, `update` or `reset`.
 */
import { Effect, Queue, Stream } from "effect";

import {
	loadPromptStyleSettings,
	normalizePromptStyleSettings,
	PROMPT_STYLE_DEFAULTS,
	PROMPT_STYLE_STORAGE_KEY,
	savePromptStyleSettings,
	type PromptStyleSettings,
	type PromptStyleStorage,
} from "./prompt-style-settings";

export interface PromptStyleSettingsStore {
	/** The current settings: the same object until they change. */
	readonly get: () => PromptStyleSettings;
	/** Normalize, save and publish new settings. */
	readonly update: (next: PromptStyleSettings) => void;
	/** Save and publish the defaults. */
	readonly reset: () => void;
	/** Hear every change. Returns the call that stops it. */
	readonly subscribe: (listener: () => void) => () => void;
}

/** Where `storage` events arrive: a window. */
export interface PromptStyleEventSource {
	addEventListener(type: "storage", listener: (event: { readonly key: string | null }) => void): void;
	removeEventListener(type: "storage", listener: (event: { readonly key: string | null }) => void): void;
}

export interface PromptStyleSettingsStoreOptions {
	/** Default: the browser's localStorage, when there is one. */
	readonly storage?: PromptStyleStorage | undefined;
	/** Default: globalThis, when it takes event listeners. `null` hears no other tab. */
	readonly events?: PromptStyleEventSource | null | undefined;
}

const defaultEvents = (): PromptStyleEventSource | null => {
	const candidate = globalThis as unknown as Partial<PromptStyleEventSource>;
	return typeof candidate.addEventListener === "function" && typeof candidate.removeEventListener === "function"
		? (candidate as PromptStyleEventSource)
		: null;
};

export function createPromptStyleSettingsStore(
	options: PromptStyleSettingsStoreOptions = {},
): PromptStyleSettingsStore {
	const listeners = new Set<() => void>();
	let current: PromptStyleSettings | undefined;
	let events: PromptStyleEventSource | null = null;

	const publish = (next: PromptStyleSettings) => {
		current = next;
		for (const listener of [...listeners]) listener();
	};
	const onStorage = (event: { readonly key: string | null }) => {
		if (event.key !== PROMPT_STYLE_STORAGE_KEY) return;
		publish(loadPromptStyleSettings(options.storage));
	};

	return {
		get: () => (current ??= loadPromptStyleSettings(options.storage)),
		update: (next) => {
			const normalized = normalizePromptStyleSettings(next);
			savePromptStyleSettings(normalized, options.storage);
			publish(normalized);
		},
		reset: () => {
			const defaults = { ...PROMPT_STYLE_DEFAULTS };
			savePromptStyleSettings(defaults, options.storage);
			publish(defaults);
		},
		subscribe: (listener) => {
			listeners.add(listener);
			if (listeners.size === 1) {
				events = options.events === undefined ? defaultEvents() : options.events;
				events?.addEventListener("storage", onStorage);
			}
			return () => {
				if (!listeners.delete(listener) || listeners.size > 0) return;
				events?.removeEventListener("storage", onStorage);
				events = null;
			};
		},
	};
}

/** The store of this browser's settings, shared by every prompt surface in the page. */
export const promptStyleSettingsStore: PromptStyleSettingsStore = createPromptStyleSettingsStore();

/** The current settings, then each change, for as long as the stream runs. */
export const promptStyleSettingsStream = (
	store: PromptStyleSettingsStore = promptStyleSettingsStore,
): Stream.Stream<PromptStyleSettings> =>
	Stream.callback<PromptStyleSettings>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				Queue.offerUnsafe(queue, store.get());
				return store.subscribe(() => Queue.offerUnsafe(queue, store.get()));
			}),
			(unsubscribe) => Effect.sync(unsubscribe),
		),
	);
