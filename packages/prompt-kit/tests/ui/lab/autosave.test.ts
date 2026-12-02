// The lab's autosave state machine holds to createAutosaveController, the controller it replaces in the lab's Model.
import { describe, expect, it } from "@effect/vitest";
import {
	autosavePending,
	autosaveSettled,
	autosaveWaited,
	cancelAutosave,
	finishAutosave,
	flushAutosave,
	idleAutosave,
	scheduleAutosave,
	type AutosaveState,
	type AutosaveStep,
} from "../../../src/ui/lab/autosave";
import { createAutosaveController } from "../../../src/ui/lab/session/autosave-controller";

type Op = "schedule" | "cancel" | "flush" | "timer" | "resolve";

/** The controller on a manual clock, with its saves resolved by hand. */
const controllerRig = () => {
	let timer: (() => void) | undefined;
	const saves: Array<() => void> = [];
	const latest: Array<boolean> = [];
	let started = 0;
	const controller = createAutosaveController<number, string>({
		save: () => {
			started += 1;
			return new Promise((resolve) => saves.push(() => resolve("ok")));
		},
		scheduler: {
			setTimeout: (callback) => {
				timer = callback;
				return callback;
			},
			clearTimeout: () => {
				timer = undefined;
			},
		},
		onSuccess: (_result, completion) => latest.push(completion.isLatest),
	});
	return {
		controller,
		started: () => started,
		latest,
		fire: () => {
			const run = timer;
			timer = undefined;
			run?.();
		},
		resolve: async () => {
			saves.shift()?.();
			await Promise.resolve();
			await Promise.resolve();
		},
	};
};

/** The same ops on the data machine: what `update` does with each step. */
const machineRig = () => {
	let state: AutosaveState = idleAutosave(0);
	let started = 0;
	let waiting: number | undefined;
	const running: Array<number> = [];
	const latest: Array<boolean> = [];
	const apply = (step: AutosaveStep) => {
		state = step.state;
		if (step.work === "Wait") waiting = state.revision;
		if (step.work === "Save") {
			started += 1;
			running.push(state.revision);
		}
	};
	return {
		state: () => state,
		started: () => started,
		latest,
		schedule: () => apply(scheduleAutosave(state)),
		cancel: () => apply(cancelAutosave(state)),
		flush: () => apply(flushAutosave(state)),
		fire: () => {
			if (waiting === undefined) return;
			const revision = waiting;
			waiting = undefined;
			apply(autosaveWaited(state, revision));
		},
		resolve: () => {
			const revision = running.shift();
			if (revision === undefined) return;
			latest.push(autosaveSettled(state, revision).isLatest);
			apply(finishAutosave(state));
		},
	};
};

const SCRIPTS: ReadonlyArray<readonly [string, ReadonlyArray<Op>]> = [
	["one edit saves after the debounce", ["schedule", "timer", "resolve"]],
	["edits within the debounce save once", ["schedule", "schedule", "schedule", "timer", "resolve"]],
	["an edit during a save becomes trailing work", ["schedule", "timer", "schedule", "timer", "resolve", "resolve"]],
	["flush skips the debounce", ["schedule", "flush", "resolve", "flush"]],
	["flush during a save of an older draft queues the latest", ["schedule", "timer", "schedule", "flush", "resolve", "resolve"]],
	["flush during a save of the same draft adds nothing", ["schedule", "flush", "flush", "resolve"]],
	["cancel drops the queued save", ["schedule", "cancel", "timer", "flush"]],
	["cancel during a save supersedes it", ["schedule", "timer", "cancel", "resolve", "flush"]],
	["retry after a save re-attempts the latest", ["schedule", "timer", "resolve", "flush", "resolve"]],
];

describe("autosave state machine", () => {
	it.each(SCRIPTS)("%s: pending, saving, saves started and latest flags match the controller", async (_name, script) => {
		const controller = controllerRig();
		const machine = machineRig();
		for (const op of script) {
			if (op === "schedule") {
				controller.controller.schedule(1);
				machine.schedule();
			} else if (op === "cancel") {
				controller.controller.cancelPending();
				machine.cancel();
			} else if (op === "flush") {
				controller.controller.flush();
				machine.flush();
			} else if (op === "timer") {
				controller.fire();
				machine.fire();
			} else {
				await controller.resolve();
				machine.resolve();
			}
			const expected = controller.controller.getState();
			expect({ pending: autosavePending(machine.state()), saving: machine.state().saving }, op).toEqual(expected);
			expect(machine.started(), op).toBe(controller.started());
			expect(machine.latest, op).toEqual(controller.latest);
		}
	});

	it("a wait for an older revision starts nothing", () => {
		const first = scheduleAutosave(idleAutosave(0));
		const second = scheduleAutosave(first.state);
		expect(autosaveWaited(second.state, first.state.revision)).toEqual({ state: second.state, work: null });
		expect(autosaveWaited(second.state, second.state.revision).work).toBe("Save");
	});
});
