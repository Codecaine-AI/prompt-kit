/**
 * Leak probes for the browser checks, installed before any fixture loads:
 * live event listeners, live timers and animation frames, and the DOM node
 * count. A fixture adds its own fiber and Scope counts.
 */
type Counts = { listeners: number; allListeners: number; timers: number; frames: number; domNodes: number; fibers: number };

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

const timers = new Set<number>();
const realSetTimeout = window.setTimeout.bind(window);
const realClearTimeout = window.clearTimeout.bind(window);
const realSetInterval = window.setInterval.bind(window);
const realClearInterval = window.clearInterval.bind(window);
window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: Array<unknown>) => {
	const id: number = realSetTimeout(
		(...inner: Array<unknown>) => {
			timers.delete(id);
			if (typeof handler === "function") handler(...inner);
		},
		timeout,
		...args,
	);
	timers.add(id);
	return id;
}) as typeof window.setTimeout;
window.clearTimeout = ((id?: number) => {
	if (id !== undefined) timers.delete(id);
	realClearTimeout(id);
}) as typeof window.clearTimeout;
window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: Array<unknown>) => {
	const id = realSetInterval(handler, timeout, ...args);
	timers.add(id);
	return id;
}) as typeof window.setInterval;
window.clearInterval = ((id?: number) => {
	if (id !== undefined) timers.delete(id);
	realClearInterval(id);
}) as typeof window.clearInterval;

const frames = new Set<number>();
const realRequestFrame = window.requestAnimationFrame.bind(window);
const realCancelFrame = window.cancelAnimationFrame.bind(window);
window.requestAnimationFrame = (callback) => {
	const id = realRequestFrame((time) => {
		frames.delete(id);
		callback(time);
	});
	frames.add(id);
	return id;
};
window.cancelAnimationFrame = (id) => {
	frames.delete(id);
	realCancelFrame(id);
};

/** Listeners on live targets: a node counts while it is in the document, window and document always. */
const liveListeners = () => {
	let count = 0;
	for (const [target, byType] of listeners) {
		if (reactContainer(target)) continue;
		const live = target === window || target === document || (target instanceof Node && target.isConnected);
		if (!live) continue;
		for (const set of byType.values()) count += set.size;
	}
	return count;
};

/**
 * React's own containers: a root or a portal container, which React marks and
 * listens on for every event type, and never stops listening on.
 */
const reactContainer = (target: EventTarget) => Object.keys(target).some((key) => key.startsWith("_reactListening"));

/** Every listener not yet removed, on any target but AbortSignals, React's containers and the excluded ones. */
const excluded = new Set<EventTarget>();
const allListeners = () => {
	let count = 0;
	for (const [target, byType] of listeners) {
		if (target instanceof AbortSignal || excluded.has(target) || reactContainer(target)) continue;
		for (const set of byType.values()) count += set.size;
	}
	return count;
};

/** Fiber starts and ends, for a mount that provides `fiberMetrics` as Metric.FiberRuntimeMetrics. */
let fibersStarted = 0;
let fibersEnded = 0;
const fiberMetrics = {
	recordFiberStart: () => void fibersStarted++,
	recordFiberEnd: () => void fibersEnded++,
};

const counts = (): Counts => ({
	listeners: liveListeners(),
	allListeners: allListeners(),
	fibers: fibersStarted - fibersEnded,
	timers: timers.size,
	frames: frames.size,
	domNodes: document.getElementsByTagName("*").length,
});

(globalThis as { __probe?: unknown }).__probe = { counts, fiberMetrics, exclude: (target: EventTarget) => excluded.add(target) };
