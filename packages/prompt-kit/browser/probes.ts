/**
 * Leak probe for the browser checks, installed before any fixture loads: it
 * counts live event listeners.
 */
const listeners = new Map<EventTarget, Map<string, Set<unknown>>>();
const key = (type: string, options: boolean | AddEventListenerOptions | undefined) =>
	`${type}:${typeof options === "boolean" ? options : options?.capture === true}`;

const add = EventTarget.prototype.addEventListener;
const remove = EventTarget.prototype.removeEventListener;
EventTarget.prototype.addEventListener = function (type, listener, options) {
	if (listener !== null) {
		const byType = listeners.get(this) ?? new Map<string, Set<unknown>>();
		listeners.set(this, byType);
		const set = byType.get(key(type, options)) ?? new Set();
		byType.set(key(type, options), set);
		set.add(listener);
		const signal = typeof options === "object" ? options.signal : undefined;
		signal?.addEventListener("abort", () => set.delete(listener));
	}
	return add.call(this, type, listener, options);
};
EventTarget.prototype.removeEventListener = function (type, listener, options) {
	listeners.get(this)?.get(key(type, options))?.delete(listener);
	return remove.call(this, type, listener, options);
};

/** Listeners on live targets: a node counts while it is in the document, window and document always. */
const liveListeners = () => {
	let count = 0;
	for (const [target, byType] of listeners) {
		const live = target === window || target === document || (target instanceof Node && target.isConnected);
		if (!live) continue;
		for (const set of byType.values()) count += set.size;
	}
	return count;
};

(globalThis as { __probe?: unknown }).__probe = { counts: () => ({ listeners: liveListeners() }) };
