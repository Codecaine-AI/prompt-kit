// Slice: the autosave state machine as plain data, for the lab's Model. It is
// createAutosaveController (./session/autosave-controller) without the timers
// and the Promise: debounced saves, at most one request in flight, and a
// queued save that becomes trailing work when its debounce expires during a
// request. The lab's `update` runs the wait and the save as Commands and feeds
// their results back in.
import { Schema } from "effect";

export const AutosaveState = Schema.Struct({
	/** A debounce is running. */
	timer: Schema.Boolean,
	/** A save is in flight. */
	saving: Schema.Boolean,
	/** A save starts as soon as the one in flight ends. */
	trailing: Schema.Boolean,
	/** There is a draft to save: it is dirty and valid. */
	latest: Schema.Boolean,
	/** Grows with every schedule and cancel: it names the draft a wait or a save was for. */
	revision: Schema.Number,
	/** The revision of the save in flight. */
	activeRevision: Schema.NullOr(Schema.Number),
	/** Grows when the document is swapped: results of an older generation are dropped. */
	generation: Schema.Number,
});
export type AutosaveState = typeof AutosaveState.Type;

/** What `update` must run after a transition. */
type AutosaveWork = "Wait" | "Save" | null;

export interface AutosaveStep {
	readonly state: AutosaveState;
	readonly work: AutosaveWork;
}

export const AUTOSAVE_DELAY_MS = 1_500;

export const idleAutosave = (generation: number): AutosaveState => ({
	timer: false,
	saving: false,
	trailing: false,
	latest: false,
	revision: 0,
	activeRevision: null,
	generation,
});

/** `pending` as the controller reported it: a debounce or trailing work. */
export const autosavePending = (state: AutosaveState): boolean => state.timer || state.trailing;

const same = (state: AutosaveState): AutosaveStep => ({ state, work: null });

/** Debounces a save of the current draft. */
export const scheduleAutosave = (state: AutosaveState): AutosaveStep => ({
	state: { ...state, revision: state.revision + 1, latest: true, timer: true, trailing: false },
	work: "Wait",
});

/** Clears queued work and supersedes any save already in flight. */
export const cancelAutosave = (state: AutosaveState): AutosaveStep =>
	!state.latest && !state.timer && !state.trailing
		? same(state)
		: same({ ...state, revision: state.revision + 1, latest: false, timer: false, trailing: false });

const startLatest = (state: AutosaveState): AutosaveStep => {
	const cleared = state.timer ? { ...state, timer: false } : state;
	if (!cleared.latest) return same(cleared);
	if (cleared.saving) return same({ ...cleared, trailing: true });
	return { state: { ...cleared, saving: true, activeRevision: cleared.revision, trailing: false }, work: "Save" };
};

/** The debounce of `revision` ended. */
export const autosaveWaited = (state: AutosaveState, revision: number): AutosaveStep =>
	!state.timer || revision !== state.revision ? same(state) : startLatest(state);

/** Runs the latest draft now: Cmd/Ctrl+S, and retry. */
export const flushAutosave = (state: AutosaveState): AutosaveStep => {
	if (!state.latest) return same(state);
	if (state.saving) {
		const cleared = state.timer ? { ...state, timer: false } : state;
		return same(state.revision !== state.activeRevision ? { ...cleared, trailing: true } : cleared);
	}
	return startLatest(state);
};

/** The save of `revision` ended. `isLatest` is whether the draft it saved is still the one to save. */
export const autosaveSettled = (state: AutosaveState, revision: number): { readonly isLatest: boolean } =>
	({ isLatest: state.latest && state.revision === revision });

/** After a save's result is applied: the next save, when one is trailing. */
export const finishAutosave = (state: AutosaveState): AutosaveStep => {
	const ended = { ...state, saving: false, activeRevision: null };
	return ended.trailing ? startLatest({ ...ended, trailing: false }) : same(ended);
};
