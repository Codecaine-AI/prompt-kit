/**
 * The lab root's logic as Stories: what each message does to the Model, which
 * Commands it runs and which events it emits. Nothing runs in a Story, so a
 * Subscription's message is delivered by hand after the props change that
 * lists it.
 */
import { Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptAnnotationTarget } from "../../annotations/schema";
import type { PromptDocument } from "../../document/nodes/types";
import { updatePromptBlockNodeByIdWithStep } from "../editor/transactions";
import { PROMPT_STYLE_DEFAULTS } from "../style/prompt-style-settings";
import { labOf, type PromptLabProps } from "./lab-model";
import {
	AddAnnotation,
	MintAnnotationId,
	PromptLabEvents,
	PromptLabMessage,
	PromptLabNoDeps,
	ReadStyleSettings,
	ReplyToAnnotation,
	ResolveAnnotation,
	SaveDraft,
	SaveManifest,
	WaitBeforeSave,
} from "./PromptLab";
import type { PromptEditProposal, PromptEditRequest } from "./session/prompt-edit-session";

const Message = PromptLabMessage;
const Events = PromptLabEvents;

const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "story-doc",
	nodes: [
		{
			type: "section",
			id: "workflow",
			tag: "workflow",
			children: [
				{ type: "paragraph", id: "intro", content: ["Read the scene."] },
				{ type: "paragraph", id: "outro", content: ["Check the result."] },
			],
		},
	],
};

const styled = { styleSettings: PROMPT_STYLE_DEFAULTS } as const;
const base: PromptLabProps = { prompt, ...styled };
const saving: PromptLabProps = { ...base, canSave: true };

/** An edit of one paragraph, as the editor reports it. */
const edit = (from: PromptDocument, id: string, text: string, documentVersion?: number) => {
	const result = updatePromptBlockNodeByIdWithStep(from, id, (node) =>
		node.type === "paragraph" ? { ...node, content: [text] } : node,
	);
	if (result.step === undefined) throw new Error("the edit changed nothing");
	return Message.RequestedPromptChangeEditor({
		prompt: result.prompt,
		steps: [result.step],
		...(documentVersion === undefined ? {} : { documentVersion }),
	});
};

/** A lab whose save of the edit "First." is in flight. */
const savingFirst = Effect.gen(function* () {
	const s = yield* Story.make(PromptLabNoDeps, saving);
	const original = s.model.history.present;
	s.send(edit(original, "intro", "First."));
	const sent = s.model.history.present;
	s.emitted(Events.ChangedDraft({ prompt: sent }));
	const { revision, generation } = s.model.autosave;
	s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision, generation })).keepPending(SaveDraft);
	const press = (shortcut: "Undo" | "Redo") => {
		s.send(Message.PressedShortcut({ shortcut })).emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
	};
	const waited = () => {
		const now = s.model.autosave;
		s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision: now.revision, generation: now.generation }));
	};
	return { s, original, sent, press, waited, succeeded: Message.SucceededSaveDraft({ revision, generation }), revision, generation };
});

const textOf = (document: PromptDocument, id: string): string => JSON.stringify(document).split(`"id":"${id}"`)[1] ?? "";

const nodeTarget = (nodeId: string): PromptAnnotationTarget => ({ kind: "prompt-node", docId: prompt.id, nodeId });

const request = (alias: string, fields: Partial<PromptEditRequest> = {}): PromptEditRequest => ({
	alias,
	annotationId: `annotation-${alias}`,
	author: "you",
	status: "open",
	body: `note ${alias}`,
	target: nodeTarget("intro"),
	...fields,
});

const proposal = (alias: string): PromptEditProposal => ({
	requestAlias: alias,
	transactionId: `txn-${alias}`,
	changedIds: ["intro"],
	summary: "Tighten the line",
	renderedBefore: "",
	renderedAfter: "",
	steps: [],
});

const session = (
	requests: ReadonlyArray<PromptEditRequest>,
	fields: Partial<NonNullable<PromptLabProps["session"]>> = {},
): NonNullable<PromptLabProps["session"]> => ({ requests, proposals: [], ...fields });

describe("PromptLab: the draft and autosave", () => {
	it.effect("a lab with no controlled style reads the saved settings once; a controlled one reads nothing", () =>
		Effect.gen(function* () {
			const free = yield* Story.make(PromptLabNoDeps, { prompt });
			free.expectExact(ReadStyleSettings).resolve(
				ReadStyleSettings,
				Message.CompletedReadStyleSettings({ settings: { ...PROMPT_STYLE_DEFAULTS, fontSize: 15 } }),
			);
			assert.strictEqual(labOf(free.model, { prompt }).styleSettings.fontSize, 15);
			const controlled = yield* Story.make(PromptLabNoDeps, base);
			controlled.expectNone();
			assert.strictEqual(labOf(controlled.model, base).styleSettings, PROMPT_STYLE_DEFAULTS);
		}));

	it.effect("an edit becomes the draft and tells the host; without a save endpoint nothing is scheduled", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, base);
			s.send(edit(s.model.history.present, "intro", "Read the room."));
			assert.include(textOf(s.model.history.present, "intro"), "Read the room.");
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present })).expectNone();
			assert.isTrue(labOf(s.model, base).dirty);
			assert.isUndefined(labOf(s.model, base).promptStatus);
		}));

	it.effect("a dirty, valid draft saves after the debounce and becomes the saved baseline", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, saving);
			s.send(edit(s.model.history.present, "intro", "Read the room.")).expectExact(WaitBeforeSave);
			const draft = s.model.history.present;
			s.emitted(Events.ChangedDraft({ prompt: draft }));
			assert.strictEqual(labOf(s.model, saving).promptStatus, "Unsaved changes");
			const { revision, generation } = s.model.autosave;
			s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision, generation })).expectExact(SaveDraft);
			assert.deepStrictEqual(s.pending[0]?.command.args, { prompt: draft, revision, generation });
			assert.strictEqual(labOf(s.model, saving).promptStatus, "Saving");
			s.resolve(SaveDraft, Message.SucceededSaveDraft({ revision, generation })).expectNone();
			assert.isFalse(labOf(s.model, saving).dirty);
			assert.isUndefined(labOf(s.model, saving).promptStatus);
			// Undo history survives the save: undoing past it makes the draft dirty again.
			s.send(Message.PressedShortcut({ shortcut: "Undo" }));
			assert.isTrue(labOf(s.model, saving).dirty);
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			// A newer schedule made the wait stale: its end starts nothing.
			s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision, generation })).expectNone();
		}));

	it.effect("a failed save shows its errors, and retry saves the same draft again", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, saving);
			s.send(edit(s.model.history.present, "intro", "Read the room."));
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			const { revision, generation } = s.model.autosave;
			s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision, generation }))
				.resolve(SaveDraft, Message.FailedSaveDraft({ revision, generation, errors: ["Disk full", "Try later"] }));
			assert.deepStrictEqual(s.model.saveErrors, ["Disk full", "Try later"]);
			assert.strictEqual(labOf(s.model, saving).promptStatus, "Save failed");
			assert.isTrue(labOf(s.model, saving).dirty);
			s.send(Message.ClickedRetrySave()).expectExact(SaveDraft);
			s.resolve(SaveDraft, Message.SucceededSaveDraft({ revision, generation }));
			assert.deepStrictEqual(s.model.saveErrors, []);
			assert.isFalse(labOf(s.model, saving).dirty);
		}));

	it.effect("an edit during a save stays dirty and saves next: one request in flight", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, saving);
			s.send(edit(s.model.history.present, "intro", "First."));
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			const first = s.model.autosave;
			s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision: first.revision, generation: first.generation }));
			// The second edit lands while the first save is in flight.
			s.keepPending(SaveDraft).send(edit(s.model.history.present, "intro", "Second."));
			const second = s.model.history.present;
			s.emitted(Events.ChangedDraft({ prompt: second }));
			const later = s.model.autosave;
			s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision: later.revision, generation: later.generation }));
			assert.isTrue(s.model.autosave.trailing);
			s.expectExact(SaveDraft);
			// The first save's answer is not for the current draft: it stays dirty, and the trailing save starts.
			s.resolve(SaveDraft, Message.SucceededSaveDraft({ revision: first.revision, generation: first.generation }));
			assert.isTrue(labOf(s.model, saving).dirty);
			s.expectExact(SaveDraft);
			assert.strictEqual((s.pending[0]?.command.args as { prompt: PromptDocument }).prompt, second);
			s.resolve(SaveDraft, Message.SucceededSaveDraft({ revision: later.revision, generation: later.generation }));
			assert.isFalse(labOf(s.model, saving).dirty);
		}));

	it.effect("an undo during a save leaves the draft dirty against what was sent, and the undone draft saves next", () =>
		Effect.gen(function* () {
			const { s, original, press, waited, succeeded } = yield* savingFirst;
			press("Undo");
			s.resolve(SaveDraft, succeeded);
			assert.isTrue(labOf(s.model, saving).dirty);
			s.expectExact(WaitBeforeSave);
			waited();
			s.expectExact(SaveDraft);
			assert.deepStrictEqual((s.pending[0]?.command.args as { prompt: PromptDocument }).prompt, original);
			const { revision, generation } = s.model.autosave;
			s.resolve(SaveDraft, Message.SucceededSaveDraft({ revision, generation })).expectNone();
			assert.isFalse(labOf(s.model, saving).dirty);
		}));

	it.effect("an undo and a redo during a save end on the draft that was sent: nothing more saves", () =>
		Effect.gen(function* () {
			const { s, press, waited, succeeded } = yield* savingFirst;
			press("Undo");
			press("Redo");
			waited();
			assert.isTrue(s.model.autosave.trailing);
			s.resolve(SaveDraft, succeeded).expectNone();
			assert.isFalse(labOf(s.model, saving).dirty);
			assert.isUndefined(labOf(s.model, saving).promptStatus);
		}));

	it.effect("a save that ends while a newer edit waits keeps that one wait", () =>
		Effect.gen(function* () {
			const { s, succeeded } = yield* savingFirst;
			s.send(edit(s.model.history.present, "intro", "Second."));
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			const { revision, generation } = s.model.autosave;
			s.keepPending(WaitBeforeSave).resolve(SaveDraft, succeeded).expectExact(WaitBeforeSave);
			s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision, generation })).expectExact(SaveDraft);
			s.resolve(SaveDraft, Message.SucceededSaveDraft({ revision, generation })).expectNone();
		}));

	it.effect("an undo to the saved baseline clears the errors of a failed save", () =>
		Effect.gen(function* () {
			const { s, press, revision, generation } = yield* savingFirst;
			s.resolve(SaveDraft, Message.FailedSaveDraft({ revision, generation, errors: ["Disk full"] }));
			press("Undo");
			assert.isFalse(labOf(s.model, saving).dirty);
			assert.deepStrictEqual(s.model.saveErrors, []);
			assert.isUndefined(labOf(s.model, saving).promptStatus);
		}));

	it.effect("a save that fails after its edit was undone shows no error", () =>
		Effect.gen(function* () {
			const { s, press, revision, generation } = yield* savingFirst;
			press("Undo");
			s.resolve(SaveDraft, Message.FailedSaveDraft({ revision, generation, errors: ["Disk full"] })).expectNone();
			assert.isFalse(labOf(s.model, saving).dirty);
			assert.deepStrictEqual(s.model.saveErrors, []);
		}));

	it.effect("a draft with a validation error is not saved until it is valid again", () =>
		Effect.gen(function* () {
			const strict: PromptLabProps = { ...saving, declaredVariables: [] };
			const s = yield* Story.make(PromptLabNoDeps, strict);
			const broken = updatePromptBlockNodeByIdWithStep(s.model.history.present, "intro", (node) =>
				node.type === "paragraph" ? { ...node, content: ["Hello ", { type: "variable", name: "missing" }] } : node,
			);
			s.send(Message.RequestedPromptChangeEditor({ prompt: broken.prompt, steps: [broken.step!] })).expectNone();
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			assert.strictEqual(labOf(s.model, strict).errorCount, 1);
			assert.strictEqual(labOf(s.model, strict).promptStatus, "Validation errors");
			// Cmd+S does not push an invalid draft through either.
			s.send(Message.PressedShortcut({ shortcut: "Save" })).expectNone();
			s.send(edit(s.model.history.present, "intro", "Hello there.")).expectExact(WaitBeforeSave);
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			const { revision, generation } = s.model.autosave;
			s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision, generation }))
				.resolve(SaveDraft, Message.SucceededSaveDraft({ revision, generation }));
		}));

	it.effect("Cmd+S saves the pending draft at once, and only in the system view", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, { ...saving, context: { renderedContext: "<ctx>Text</ctx>" } });
			s.send(edit(s.model.history.present, "intro", "Read the room."));
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			s.send(Message.RequestedViewPanel({ view: "context" })).emitted(Events.RequestedView({ view: "context" }));
			s.send(Message.PressedShortcut({ shortcut: "Save" })).expectExact(WaitBeforeSave);
			s.send(Message.RequestedViewPanel({ view: "system" })).emitted(Events.RequestedView({ view: "system" }));
			s.send(Message.PressedShortcut({ shortcut: "Save" })).expectHas(SaveDraft);
			assert.isFalse(s.model.autosave.timer);
			const { revision, generation } = s.model.autosave;
			// The debounce that was running ends later and starts no second save.
			s.keepPending(SaveDraft).resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision, generation }));
			s.expectExact(SaveDraft).resolve(SaveDraft, Message.SucceededSaveDraft({ revision, generation }));
		}));

	it.effect("undo and redo walk the draft and tell the host each time; outside the system view they do nothing", () =>
		Effect.gen(function* () {
			const props: PromptLabProps = { ...base, context: { renderedContext: "<ctx>Text</ctx>" } };
			const s = yield* Story.make(PromptLabNoDeps, props);
			const original = s.model.history.present;
			s.send(edit(original, "intro", "Read the room."));
			const edited = s.model.history.present;
			s.emitted(Events.ChangedDraft({ prompt: edited }));
			s.send(Message.PressedShortcut({ shortcut: "Undo" }));
			assert.include(textOf(s.model.history.present, "intro"), "Read the scene.");
			assert.isFalse(labOf(s.model, props).dirty);
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			// Nothing left to undo: no draft change, no event.
			s.send(Message.PressedShortcut({ shortcut: "Undo" }));
			s.send(Message.PressedShortcut({ shortcut: "Redo" }));
			assert.include(textOf(s.model.history.present, "intro"), "Read the room.");
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			s.send(Message.RequestedViewPanel({ view: "context" })).emitted(Events.RequestedView({ view: "context" }));
			const before = s.model.history;
			s.send(Message.PressedShortcut({ shortcut: "Undo" }));
			assert.strictEqual(s.model.history, before);
		}));

	it.effect("a title or description edit is a draft change with its own undo entry", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, base);
			s.send(Message.RequestedPromptChangeEditor({ prompt: { ...s.model.history.present, title: "Scene reader" } }));
			assert.strictEqual(s.model.history.present.title, "Scene reader");
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			// The same metadata again changes nothing and tells nobody.
			s.send(Message.RequestedPromptChangeEditor({ prompt: { ...s.model.history.present } }));
			s.send(Message.PressedShortcut({ shortcut: "Undo" }));
			assert.isUndefined(s.model.history.present.title);
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
		}));
});

describe("PromptLab: the host's document", () => {
	const other: PromptDocument = {
		...prompt,
		nodes: [{ type: "paragraph", id: "intro", content: ["A new document."] }],
	};

	it.effect("the prompt Subscription is listed only while the host's document is not the one the draft started from", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, base);
			assert.notInclude(s.subscriptions, "prompt");
			s.props({ ...base, prompt: other });
			assert.include(s.subscriptions, "prompt");
			s.subscription("prompt", Message.ChangedPrompt());
			assert.notInclude(s.subscriptions, "prompt");
		}));

	it.effect("the same content in a new object is no change: the draft and its undo history stay", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, base);
			s.send(edit(s.model.history.present, "intro", "Read the room."));
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			const history = s.model.history;
			const echo: PromptDocument = JSON.parse(JSON.stringify(prompt));
			s.props({ ...base, prompt: echo }).subscription("prompt", Message.ChangedPrompt());
			assert.strictEqual(s.model.history, history);
			assert.strictEqual(s.model.source, echo);
		}));

	it.effect.each([{ when: "after the save ends" }, { when: "before the save ends" }])(
		"the draft the lab saved, handed back $when, is no change: undo and a later edit stay",
		({ when }) =>
			Effect.gen(function* () {
				const { s, sent, press, succeeded, revision, generation } = yield* savingFirst;
				if (when === "after the save ends") s.resolve(SaveDraft, succeeded);
				s.send(edit(s.model.history.present, "outro", "Later."));
				s.emitted(Events.ChangedDraft({ prompt: s.model.history.present })).keepPending(WaitBeforeSave);
				const { history } = s.model;
				const echo: PromptDocument = JSON.parse(JSON.stringify(sent));
				s.props({ ...saving, prompt: echo }).subscription("prompt", Message.ChangedPrompt());
				assert.strictEqual(s.model.history, history);
				assert.notInclude(s.subscriptions, "prompt");
				press("Undo");
				press("Undo");
				assert.include(textOf(s.model.history.present, "intro"), "Read the scene.");
				if (when === "before the save ends") s.resolve(SaveDraft, succeeded);
				s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision, generation })).expectNone();
			}),
	);

	it.effect("the draft of a save that a new document ended is an outside change when the host hands it back", () =>
		Effect.gen(function* () {
			const { s, sent, succeeded } = yield* savingFirst;
			s.props({ ...saving, prompt: other }).subscription("prompt", Message.ChangedPrompt());
			s.resolve(SaveDraft, succeeded).expectNone();
			assert.isFalse(labOf(s.model, saving).dirty);
			s.props({ ...saving, prompt: sent }).subscription("prompt", Message.ChangedPrompt());
			assert.deepStrictEqual(s.model.history.present, sent);
		}));

	it.effect("a new document restarts the draft, keeps the selection and the pin whose node survived, and drops a running save", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, saving);
			s.send(edit(s.model.history.present, "outro", "Changed."));
			s.emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			s.keepPending(WaitBeforeSave)
				.send(Message.RequestedTabPanel({ tab: "ai" }))
				.send(Message.PickedNodeTargeting({ nodeId: "intro" }));
			const { revision, generation } = s.model.autosave;
			s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision, generation }));
			s.keepPending(SaveDraft).props({ ...saving, prompt: other }).subscription("prompt", Message.ChangedPrompt());
			assert.strictEqual(s.model.history.present.nodes.length, 1);
			assert.isFalse(labOf(s.model, { ...saving, prompt: other }).dirty);
			assert.strictEqual(s.model.selectedNodeId, "intro");
			assert.strictEqual(s.model.annotationTarget?.nodeId, "intro");
			assert.deepStrictEqual(s.model.saveErrors, []);
			// The save of the document before the swap answers late: it is ignored.
			s.resolve(SaveDraft, Message.FailedSaveDraft({ revision, generation, errors: ["too late"] }));
			assert.deepStrictEqual(s.model.saveErrors, []);
			assert.isFalse(s.model.autosave.saving);
			// A selection whose node is gone clears.
			s.props({ ...saving, prompt }).subscription("prompt", Message.ChangedPrompt());
			s.send(Message.RequestedClearPinTargeting()).send(Message.PickedNodeTargeting({ nodeId: "outro" }));
			s.props({ ...saving, prompt: other }).subscription("prompt", Message.ChangedPrompt());
			assert.isNull(s.model.selectedNodeId);
			assert.isNull(s.model.annotationTarget);
		}));
});

/** Every order of `items`. */
const orders = <A>(items: ReadonlyArray<A>): ReadonlyArray<ReadonlyArray<A>> =>
	items.length < 2
		? [items]
		: items.flatMap((item, at) => orders(items.filter((_, index) => index !== at)).map((rest): ReadonlyArray<A> => [item, ...rest]));

/** Acknowledges what a step emitted and leaves its work pending, so that the next message can come at once. */
const goOn = (s: Story.Steps<typeof PromptLabNoDeps>) => {
	const [first, ...rest] = s.current.emitted;
	if (first !== undefined) s.emitted(first, ...rest);
	if (s.pending.some(({ command }) => command.name === "WaitBeforeSave")) s.keepPending(WaitBeforeSave);
	if (savesOf(s) > 0) s.keepPending(SaveDraft);
};

/** How many saves are on their way to the host. */
const savesOf = (s: Story.Steps<typeof PromptLabNoDeps>): number =>
	s.pending.filter(({ command }) => command.name === "lab/SaveDraft").length;

/** Ends the work that is left with answers for the document before the version. */
const endWork = (s: Story.Steps<typeof PromptLabNoDeps>, { revision, generation }: { readonly revision: number; readonly generation: number }) => {
	if (s.pending.some(({ command }) => command.name === "WaitBeforeSave")) {
		s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision, generation }));
		goOn(s);
	}
	if (savesOf(s) > 0) s.resolve(SaveDraft, Message.SucceededSaveDraft({ revision, generation }));
	goOn(s);
};

describe("PromptLab: a new version that the lab has not taken yet", () => {
	const next: PromptDocument = { ...prompt, nodes: [{ type: "paragraph", id: "intro", content: ["A new version."] }] };

	// The host's hash moves with the prop, and the lab hears of the prop a moment later.
	it.effect.each(orders(["the version", "a key", "Undo", "Cmd+S", "the end of the wait"]).map((order) => ({ order, name: order.join(", ") })))(
		"$name: no save sends the old document after the version came",
		({ order }) =>
			Effect.gen(function* () {
				const s = yield* Story.make(PromptLabNoDeps, saving);
				s.send(edit(s.model.history.present, "intro", "First."));
				goOn(s);
				s.send(edit(s.model.history.present, "outro", "Second."));
				goOn(s);
				const old = s.model;
				const { revision, generation } = old.autosave;
				const steps = {
					"the version": () => s.props({ ...saving, prompt: next }),
					// The editor still shows the old document until the lab renders the new one.
					"a key": () => s.send(edit(old.history.present, "outro", "Third.", old.documentVersion)),
					Undo: () => s.send(Message.PressedShortcut({ shortcut: "Undo" })),
					"Cmd+S": () => s.send(Message.PressedShortcut({ shortcut: "Save" })),
					"the end of the wait": () => s.send(Message.CompletedWaitBeforeSave({ revision, generation })),
				};
				let came = false;
				let before = 0;
				for (const step of order) {
					steps[step as keyof typeof steps]();
					goOn(s);
					if (step === "the version") {
						came = true;
						before = savesOf(s);
					}
					if (came) assert.strictEqual(savesOf(s), before);
				}
				if (s.subscriptions.includes("prompt")) s.subscription("prompt", Message.ChangedPrompt());
				assert.strictEqual(s.model.history.present.nodes.length, 1);
				assert.include(textOf(s.model.history.present, "intro"), "A new version.");
				assert.isFalse(labOf(s.model, { ...saving, prompt: next }).dirty);
				goOn(s);
				endWork(s, { revision, generation });
				assert.strictEqual(savesOf(s), 0);
			}),
	);

	it.effect("a key on the old document changes nothing for a host with no save", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, base);
			const key = edit(s.model.history.present, "outro", "Third.", s.model.documentVersion);
			s.props({ ...base, prompt: next }).send(key);
			assert.include(textOf(s.model.history.present, "intro"), "A new version.");
			assert.strictEqual(s.model.history.undo.length, 0);
		}));

	it.effect("a save that ends then starts no trailing save of the old document", () =>
		Effect.gen(function* () {
			const { s, sent, succeeded } = yield* savingFirst;
			s.send(edit(sent, "outro", "Second."));
			goOn(s);
			s.send(Message.PressedShortcut({ shortcut: "Save" }));
			goOn(s);
			assert.isTrue(s.model.autosave.trailing);
			s.props({ ...saving, prompt: next }).resolve(SaveDraft, succeeded);
			assert.strictEqual(savesOf(s), 0);
			assert.include(textOf(s.model.history.present, "intro"), "A new version.");
			endWork(s, s.model.autosave);
		}));
});

describe("PromptLab: views and the AI tab", () => {
	const views: PromptLabProps = {
		...base,
		context: { renderedContext: "<ctx>Text</ctx>" },
		stateZone: { fixtures: [{ id: "f1", label: "First" }], activeFixtureId: "f1", renderedState: "<state>One</state>" },
	};

	it.effect("a view pick shows the view and asks the host; a host-controlled view wins", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, views);
			s.send(Message.RequestedViewPanel({ view: "context" })).emitted(Events.RequestedView({ view: "context" }));
			assert.strictEqual(labOf(s.model, views).activeView, "context");
			const controlled = { ...views, view: "system" as const };
			s.props(controlled);
			assert.strictEqual(labOf(s.model, controlled).activeView, "system");
		}));

	it.effect("a retracted state zone falls back to the system view", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, views);
			s.send(Message.RequestedViewPanel({ view: "state" })).emitted(Events.RequestedView({ view: "state" }));
			assert.strictEqual(labOf(s.model, views).activeView, "state");
			assert.deepStrictEqual(labOf(s.model, views).dockViews.map((entry) => entry.id), ["system", "context", "state"]);
			const { stateZone: _stateZone, ...retracted } = views;
			assert.strictEqual(labOf(s.model, retracted).activeView, "system");
			assert.deepStrictEqual(labOf(s.model, retracted).dockViews.map((entry) => entry.id), ["system", "context"]);
		}));

	it.effect("the AI tab annotates the system prompt and returns to the view it was opened from", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, views);
			s.send(Message.RequestedViewPanel({ view: "context" })).emitted(Events.RequestedView({ view: "context" }));
			s.send(Message.RequestedTabPanel({ tab: "ai" })).emitted(Events.RequestedView({ view: "system" }));
			assert.strictEqual(s.model.mode, "annotate");
			assert.isTrue(labOf(s.model, views).annotateActive);
			s.send(Message.RequestedTabPanel({ tab: "edit" })).emitted(Events.RequestedView({ view: "context" }));
			assert.strictEqual(s.model.mode, "edit");
			assert.strictEqual(labOf(s.model, views).activeView, "context");
		}));

	it.effect("entering AI adopts the selected node as the target, and closes a parked History view", () =>
		Effect.gen(function* () {
			const props: PromptLabProps = { ...base, revisions: "slot" };
			const s = yield* Story.make(PromptLabNoDeps, props);
			s.send(Message.RequestedSelectNodeEditor({ nodeId: "outro" })).send(Message.PressedHistoryToggle());
			assert.isTrue(labOf(s.model, props).panelHistory);
			assert.isNull(s.model.annotationTarget);
			s.send(Message.RequestedTabPanel({ tab: "ai" }));
			assert.deepStrictEqual(s.model.annotationTarget, nodeTarget("outro"));
			assert.isFalse(s.model.panelHistory);
			s.send(Message.RequestedTabPanel({ tab: "edit" })).emitted(Events.RequestedView({ view: "system" }));
			assert.isNull(s.model.annotationTarget);
		}));

	it.effect("leaving the system view by host navigation ends the AI mode for good", () =>
		Effect.gen(function* () {
			const controlled: PromptLabProps = { ...views, view: "system" };
			const s = yield* Story.make(PromptLabNoDeps, controlled);
			assert.include(s.subscriptions, "system-view:true");
			s.send(Message.RequestedTabPanel({ tab: "ai" })).send(Message.PickedNodeTargeting({ nodeId: "intro" }));
			s.props({ ...controlled, view: "context" });
			assert.include(s.subscriptions, "system-view:false");
			s.subscription("system-view:false", Message.LeftSystemView());
			assert.strictEqual(s.model.mode, "edit");
			assert.isNull(s.model.annotationTarget);
			s.props(controlled);
			assert.isFalse(labOf(s.model, controlled).annotateActive);
		}));

	it.effect("Escape leaves the AI mode first, then folds the outline", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, base);
			s.send(Message.RequestedExpandedPanel({ expanded: true })).send(Message.RequestedTabPanel({ tab: "ai" }));
			s.send(Message.PressedShortcut({ shortcut: "Escape" })).emitted(Events.RequestedView({ view: "system" }));
			assert.strictEqual(s.model.mode, "edit");
			assert.isTrue(s.model.outlineExpanded);
			s.send(Message.PressedShortcut({ shortcut: "Escape" }));
			assert.isFalse(s.model.outlineExpanded);
		}));

	it.effect("the History view exists only with a revisions zone: losing it closes the view", () =>
		Effect.gen(function* () {
			const props: PromptLabProps = { ...base, revisions: "host" };
			const s = yield* Story.make(PromptLabNoDeps, props);
			s.send(Message.PressedHistoryToggle());
			assert.isTrue(labOf(s.model, props).panelHistory);
			assert.notInclude(s.subscriptions, "lost-revisions");
			s.props(base);
			assert.isFalse(labOf(s.model, base).panelHistory);
			assert.include(s.subscriptions, "lost-revisions");
			s.subscription("lost-revisions", Message.LostRevisions());
			assert.isFalse(s.model.panelHistory);
			s.props(props);
			assert.isFalse(labOf(s.model, props).panelHistory);
		}));

	it.effect("an outline click marks its row at once and asks for a pinned scroll; folds are kept per view", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, views);
			s.send(Message.ClickedOutlineSection({ row: 0 }));
			assert.strictEqual(s.model.outlineActiveRow, 0);
			assert.deepStrictEqual(s.model.scroll, { view: "system", row: 0, pin: true, click: 1 });
			s.send(Message.ClickedOutlineSection({ row: 0 }));
			assert.strictEqual(s.model.scroll?.click, 2);
			s.send(Message.ToggledOutlineSection({ nodeId: "workflow" }));
			assert.isTrue(labOf(s.model, views).collapsedOutline.has("workflow"));
			s.send(Message.RequestedViewPanel({ view: "context" })).emitted(Events.RequestedView({ view: "context" }));
			assert.strictEqual(labOf(s.model, views).collapsedOutline.size, 0);
			s.send(Message.RequestedViewPanel({ view: "system" })).emitted(Events.RequestedView({ view: "system" }));
			assert.isTrue(labOf(s.model, views).collapsedOutline.has("workflow"));
			s.send(Message.ToggledOutlineSection({ nodeId: "workflow" }));
			assert.strictEqual(labOf(s.model, views).collapsedOutline.size, 0);
		}));

	it.effect("fixture and config picks go to the host", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, views);
			s.send(Message.ClickedFixture({ id: "f2" })).emitted(Events.RequestedFixture({ id: "f2" }));
			s.send(Message.PickedContextFixture({ id: "c1" })).emitted(Events.RequestedContextFixture({ id: "c1" }));
			s.send(Message.PickedModel({ model: "opus" })).emitted(Events.RequestedModel({ model: "opus" }));
			s.send(Message.PickedThinking({ thinking: "high" })).emitted(Events.RequestedThinking({ thinking: "high" }));
		}));
});

describe("PromptLab: the page header", () => {
	const manifest = { name: "reader", model: "sonnet", description: "Reads scenes.", modelAliases: [], editable: true };
	const props: PromptLabProps = { ...base, manifest, canSaveManifest: true };

	it.effect("a new description shows at once and saves both manifest fields", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, props);
			s.send(Message.RequestedSaveDescriptionHeader({ description: "Reads rooms." })).expectExact(SaveManifest);
			assert.deepStrictEqual(s.pending[0]?.command.args, { model: "sonnet", description: "Reads rooms." });
			assert.strictEqual(labOf(s.model, props).manifestDescription, "Reads rooms.");
			// One save at a time.
			s.keepPending(SaveManifest).send(Message.RequestedSaveDescriptionHeader({ description: "Again." })).expectExact(SaveManifest);
			s.resolve(SaveManifest, Message.SucceededSaveManifest());
			assert.isFalse(s.model.manifestSaving);
			// The host passes the saved manifest back: its value is the one shown.
			const saved = { ...props, manifest: { ...manifest, description: "Reads rooms, well." } };
			assert.strictEqual(labOf(s.model, saved).manifestDescription, "Reads rooms, well.");
		}));

	it.effect("the original description saves again after another one was saved, before the host's manifest changes", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, props);
			s.send(Message.RequestedSaveDescriptionHeader({ description: "Reads rooms." })).resolve(SaveManifest, Message.SucceededSaveManifest());
			s.send(Message.RequestedSaveDescriptionHeader({ description: "Reads scenes." })).expectExact(SaveManifest);
			assert.deepStrictEqual(s.pending[0]?.command.args, { model: "sonnet", description: "Reads scenes." });
			// A failed save leaves the last saved description as the one to compare with.
			s.resolve(SaveManifest, Message.FailedSaveManifest({ reason: "Disk full" }));
			s.send(Message.RequestedSaveDescriptionHeader({ description: "Reads scenes." })).expectExact(SaveManifest);
			s.resolve(SaveManifest, Message.SucceededSaveManifest());
			// What the host holds now is not saved twice.
			s.send(Message.RequestedSaveDescriptionHeader({ description: "Reads scenes." })).expectNone();
		}));

	it.effect("a failed manifest save shows why, until the host's manifest changes", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, props);
			s.send(Message.RequestedSaveDescriptionHeader({ description: "Reads rooms." }))
				.resolve(SaveManifest, Message.FailedSaveManifest({ reason: "name is taken; try another" }));
			assert.strictEqual(labOf(s.model, props).manifestEdit?.error, "name is taken; try another");
			const changed = { ...props, manifest: { ...manifest, model: "opus" } };
			assert.isNull(labOf(s.model, changed).manifestEdit);
			assert.strictEqual(labOf(s.model, changed).manifestDescription, "Reads scenes.");
		}));

	it.effect("the same description, or a host with no manifest save, saves nothing", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(PromptLabNoDeps, props);
			s.send(Message.RequestedSaveDescriptionHeader({ description: "Reads scenes." })).expectNone();
			const readOnly = yield* Story.make(PromptLabNoDeps, { ...base, manifest });
			readOnly.send(Message.RequestedSaveDescriptionHeader({ description: "Other." })).expectNone();
			assert.isFalse(labOf(readOnly.model, { ...base, manifest }).canSaveManifest);
		}));
});

describe("PromptLab: annotate mode and the queue", () => {
	const annotating = (props: PromptLabProps) =>
		Effect.map(Story.make(PromptLabNoDeps, props), (s) => s.send(Message.RequestedTabPanel({ tab: "ai" })));

	it.effect("a picked node is selected and pinned in AI mode; in edit mode a selection pins nothing", () =>
		Effect.gen(function* () {
			const edit = yield* Story.make(PromptLabNoDeps, base);
			edit.send(Message.RequestedSelectNodeEditor({ nodeId: "intro" }));
			assert.strictEqual(edit.model.selectedNodeId, "intro");
			assert.isNull(edit.model.annotationTarget);
			const s = yield* annotating(base);
			s.send(Message.PickedNodeTargeting({ nodeId: "intro" }));
			assert.deepStrictEqual(s.model.annotationTarget, nodeTarget("intro"));
			assert.strictEqual(labOf(s.model, base).inline.content[0]?.kind, "composer");
			s.send(Message.RequestedCancelComposer());
			assert.isNull(s.model.annotationTarget);
			assert.isNull(s.model.selectedNodeId);
			assert.lengthOf(labOf(s.model, base).inline.content, 0);
		}));

	it.effect("a dragged range pins the range and selects its node; a document range selects none", () =>
		Effect.gen(function* () {
			const s = yield* annotating(base);
			const range = { kind: "prompt-range" as const, docId: prompt.id, nodeId: "intro", start: 0, end: 4, quote: "Read" };
			s.send(Message.PickedRangeTargeting({ target: range }));
			assert.strictEqual(s.model.selectedNodeId, "intro");
			assert.deepStrictEqual(s.model.annotationTarget, range);
			s.send(Message.PickedRangeTargeting({ target: { ...range, nodeId: prompt.id } }));
			assert.isNull(s.model.selectedNodeId);
			assert.isTrue(labOf(s.model, base).inline.content[0]?.kind === "composer");
		}));

	it.effect("with no session a filed note lands in the annotation store, with its target fingerprinted", () =>
		Effect.gen(function* () {
			const s = yield* annotating(base);
			s.send(Message.PickedNodeTargeting({ nodeId: "intro" }))
				.send(Message.RequestedFileComposer({ body: "Shorter.", disposition: "batch" }))
				.expectExact(AddAnnotation);
			const args = s.pending[0]?.command.args as { target: PromptAnnotationTarget; body: string };
			assert.strictEqual(args.body, "Shorter.");
			assert.strictEqual(args.target.nodeId, "intro");
			assert.isString(args.target.fingerprint);
			assert.isNull(s.model.annotationTarget);
			s.resolve(AddAnnotation, Component.noop);
		}));

	it.effect("a session that files gets the note with an id the lab minted", () =>
		Effect.gen(function* () {
			const props: PromptLabProps = { ...base, session: session([], { canFileRequest: true, canSendRequest: true }) };
			const s = yield* annotating(props);
			s.send(Message.PickedNodeTargeting({ nodeId: "intro" }))
				.send(Message.RequestedFileComposer({ body: "Shorter.", disposition: "batch" }))
				.expectExact(MintAnnotationId);
			const filing = (s.pending[0]?.command.args as { filing: { target: PromptAnnotationTarget | null; body: string; disposition: "batch" } }).filing;
			s.resolve(MintAnnotationId, Message.CompletedMintAnnotationId({ annotationId: "minted-1", filing, dismiss: null }));
			s.emitted(Events.RequestedFileRequest({ annotationId: "minted-1", ...filing }));
			assert.strictEqual(filing.target?.nodeId, "intro");
			// The rail's document input files a global note the same way.
			s.send(Message.RequestedFileGlobalQueue({ body: "Whole document." })).expectExact(MintAnnotationId);
			assert.deepStrictEqual(s.pending[0]?.command.args, {
				filing: { disposition: "global", target: null, body: "Whole document." },
				dismiss: null,
			});
			s.resolve(
				MintAnnotationId,
				Message.CompletedMintAnnotationId({
					annotationId: "minted-global",
					filing: { disposition: "global", target: null, body: "Whole document." },
					dismiss: null,
				}),
			).emitted(Events.RequestedFileRequest({ annotationId: "minted-global", disposition: "global", target: null, body: "Whole document." }));
		}));

	it.effect("a session that only sends gets the target and the body; a global note has no target", () =>
		Effect.gen(function* () {
			const props: PromptLabProps = { ...base, session: session([], { canSendRequest: true }) };
			const s = yield* annotating(props);
			s.send(Message.PickedNodeTargeting({ nodeId: "intro" })).send(Message.RequestedFileComposer({ body: "Shorter.", disposition: "batch" }));
			assert.lengthOf(s.current.emitted, 1);
			const sent = s.current.emitted[0];
			assert.strictEqual(sent?._tag, "RequestedSendRequest");
			if (sent?._tag === "RequestedSendRequest") {
				assert.strictEqual(sent.target?.nodeId, "intro");
				s.emitted(sent);
			}
			s.send(Message.RequestedFileGlobalQueue({ body: "Whole document." }))
				.emitted(Events.RequestedSendRequest({ target: null, body: "Whole document." }));
			// A session with neither door files nothing from the rail.
			const mute = yield* annotating({ ...base, session: session([]) });
			mute.send(Message.RequestedFileGlobalQueue({ body: "Whole document." })).expectNone();
		}));

	it.effect("a margin bubble reopens its note in the composer; saving refiles it and dismisses the original", () =>
		Effect.gen(function* () {
			const queued = request("R1", { target: nodeTarget("outro"), disposition: "batch" });
			const props: PromptLabProps = { ...base, session: session([queued], { canFileRequest: true }) };
			const s = yield* annotating(props);
			s.send(Message.RequestedSelectMarginRail({ nodeId: "outro", threadKey: "annotation-R1" }));
			assert.strictEqual(s.model.editingRequestAlias, "R1");
			assert.deepStrictEqual(labOf(s.model, props).inline.content[0], {
				kind: "composer",
				slot: "insert0",
				documentTarget: false,
				initialValue: "note R1",
			});
			s.send(Message.RequestedFileComposer({ body: "note R1, reworded", disposition: "batch" })).expectExact(MintAnnotationId);
			const filing = { disposition: "batch" as const, target: queued.target, body: "note R1, reworded" };
			assert.deepStrictEqual(s.pending[0]?.command.args, { filing, dismiss: "annotation-R1" });
			assert.isNull(s.model.editingRequestAlias);
			s.resolve(MintAnnotationId, Message.CompletedMintAnnotationId({ annotationId: "minted-2", filing, dismiss: "annotation-R1" }))
				.emitted(Events.RequestedFileRequest({ annotationId: "minted-2", ...filing }))
				.emitted(Events.RequestedDismissRequest({ annotationId: "annotation-R1" }));
		}));

	it.effect("a drag over another block leaves the open edit of a queued note on its own block", () =>
		Effect.gen(function* () {
			const queued = request("R1", { target: nodeTarget("outro"), disposition: "batch" });
			const s = yield* annotating({ ...base, session: session([queued], { canFileRequest: true }) });
			s.send(Message.RequestedSelectMarginRail({ nodeId: "outro", threadKey: "annotation-R1" }));
			const before = s.model;
			s.send(
				Message.PickedRangeTargeting({
					target: { kind: "prompt-range", docId: prompt.id, nodeId: "intro", start: 0, end: 4, quote: "Read" },
				}),
			);
			assert.deepStrictEqual(s.model, before);
		}));

	it.effect.each([{ way: "the AI tab closes" }, { way: "the host leaves the system view" }])("the edit of a queued note ends when $way: the next note is a new one on its own block", ({ way }) =>
		Effect.gen(function* () {
			const queued = request("R1", { target: nodeTarget("outro"), disposition: "batch" });
			const props: PromptLabProps = { ...base, view: "system", session: session([queued], { canFileRequest: true }) };
			const s = yield* annotating(props);
			s.send(Message.RequestedSelectMarginRail({ nodeId: "outro", threadKey: "annotation-R1" }));
			if (way === "the AI tab closes") {
				s.send(Message.RequestedTabPanel({ tab: "edit" })).emitted(Events.RequestedView({ view: "system" }));
			} else {
				s.props({ ...props, view: "context" }).subscription("system-view:false", Message.LeftSystemView()).props(props);
			}
			s.send(Message.RequestedSelectNodeEditor({ nodeId: "intro" })).send(Message.RequestedTabPanel({ tab: "ai" }));
			assert.strictEqual(s.model.annotationTarget?.nodeId, "intro");
			const composer = labOf(s.model, props).inline.content[0];
			assert.isTrue(composer?.kind === "composer" && composer.initialValue === undefined);
			s.send(Message.RequestedFileComposer({ body: "Shorter.", disposition: "batch" })).expectExact(MintAnnotationId);
			const args = s.pending[0]?.command.args as { filing: { target: PromptAnnotationTarget; body: string; disposition: "batch" }; dismiss: string | null };
			assert.strictEqual(args.filing.target.nodeId, "intro");
			assert.isNull(args.dismiss);
			s.resolve(MintAnnotationId, Message.CompletedMintAnnotationId({ annotationId: "minted-4", ...args }))
				.emitted(Events.RequestedFileRequest({ annotationId: "minted-4", ...args.filing }));
		}));

	it.effect("a note filed before the lab takes a new version goes to the block it was written on", () =>
		Effect.gen(function* () {
			const props: PromptLabProps = { ...base, session: session([], { canFileRequest: true }) };
			const s = yield* annotating(props);
			s.send(Message.PickedNodeTargeting({ nodeId: "outro" }));
			s.props({ ...props, prompt: { ...prompt, nodes: [{ type: "paragraph", id: "intro", content: ["A new version."] }] } }).send(Message.RequestedFileComposer({ body: "Shorter.", disposition: "batch" }));
			const args = s.pending.at(-1)?.command.args as { filing: { target: PromptAnnotationTarget | null; body: string } };
			assert.strictEqual(args.filing.body, "Shorter.");
			assert.strictEqual(args.filing.target?.nodeId, "outro");
			const filing = args.filing as { target: PromptAnnotationTarget; body: string; disposition: "batch" };
			s.resolve(MintAnnotationId, Message.CompletedMintAnnotationId({ annotationId: "minted-5", filing, dismiss: null }))
				.emitted(Events.RequestedFileRequest({ annotationId: "minted-5", ...filing }));
		}));

	it.effect("Apply launches the queued notes without a staged proposal, in order, until the queue drains", () =>
		Effect.gen(function* () {
			const requests = [request("R1"), request("R2", { target: nodeTarget("outro") }), request("R3", { status: "applied" })];
			const props: PromptLabProps = { ...base, session: session(requests, { proposals: [proposal("R1")] }) };
			const s = yield* annotating(props);
			assert.isNull(labOf(s.model, props).requestQueue.activeAlias);
			s.send(Message.RequestedApplyQueue()).emitted(Events.RequestedApplyQueue({ annotationIds: ["annotation-R2"] }));
			assert.isTrue(s.model.applyingQueue);
			assert.strictEqual(labOf(s.model, props).requestQueue.activeAlias, "R2");
			assert.notInclude(s.subscriptions, "drained-queue");
			// The host stages R2's proposal: nothing is left to run.
			const drained: PromptLabProps = { ...base, session: session(requests, { proposals: [proposal("R1"), proposal("R2")] }) };
			s.props(drained);
			assert.include(s.subscriptions, "drained-queue");
			s.subscription("drained-queue", Message.DrainedQueue());
			assert.isFalse(s.model.applyingQueue);
			// With nothing to run, Apply asks for nothing.
			s.send(Message.RequestedApplyQueue());
			assert.isFalse(s.model.applyingQueue);
		}));

	it.effect.each([
		{ end: "ends", staged: [proposal("R1")] },
		{ end: "fails to start", staged: [] },
	])("a queue that runs when its session $end goes back to rest, and Apply works again", ({ staged }) =>
		Effect.gen(function* () {
			const requests = [request("R1"), request("R2", { target: nodeTarget("outro") })];
			const running: PromptLabProps = { ...base, session: session(requests, { proposals: staged, sessionEpoch: 0 }) };
			const s = yield* annotating(running);
			s.send(Message.RequestedApplyQueue()).emitted(Events.RequestedApplyQueue({ annotationIds: staged.length > 0 ? ["annotation-R2"] : ["annotation-R1", "annotation-R2"] }));
			assert.notInclude(s.subscriptions, "ended-session");
			const ended: PromptLabProps = { ...base, session: session(requests, { sessionEpoch: 1 }) };
			s.props(ended);
			assert.include(s.subscriptions, "ended-session");
			s.subscription("ended-session", Message.EndedSession());
			assert.notInclude(s.subscriptions, "ended-session");
			assert.isTrue(labOf(s.model, ended).requestQueue.canApply);
			s.send(Message.RequestedApplyQueue()).emitted(Events.RequestedApplyQueue({ annotationIds: ["annotation-R1", "annotation-R2"] }));
			assert.isTrue(s.model.applyingQueue);
		}));

	it.effect("the end of a session keeps the open tab, the pinned target and an unsaved edit", () =>
		Effect.gen(function* () {
			const live: PromptLabProps = { ...base, session: session([request("R1")], { sessionEpoch: 0 }) };
			const s = yield* annotating(live);
			s.send(edit(s.model.history.present, "outro", "Changed.")).emitted(Events.ChangedDraft({ prompt: s.model.history.present }));
			s.send(Message.PickedNodeTargeting({ nodeId: "intro" }));
			const before = s.model;
			s.props({ ...base, session: session([request("R1")], { sessionEpoch: 1 }) }).subscription("ended-session", Message.EndedSession());
			assert.deepStrictEqual({ ...s.model, sessionEpoch: 0 }, { ...before, sessionEpoch: 0 });
		}));

	it.effect("a note being edited stays the same note when a session renumbers the aliases", () =>
		Effect.gen(function* () {
			const first = request("R1");
			const second = request("R2", { target: nodeTarget("outro") });
			const s = yield* annotating({ ...base, session: session([first, second], { canFileRequest: true }) });
			s.send(Message.RequestedSelectMarginRail({ nodeId: "outro", threadKey: "annotation-R2" }));
			// The first note is gone, so the note being edited is R1 now, and R2 is another one.
			const renumbered: PromptLabProps = {
				...base,
				session: session([{ ...second, alias: "R1" }, request("R2", { annotationId: "annotation-new" })], { canFileRequest: true }),
			};
			s.props(renumbered);
			const composer = labOf(s.model, renumbered).inline.content[0];
			assert.strictEqual(composer?.kind === "composer" ? composer.initialValue : undefined, "note R2");
			s.send(Message.RequestedFileComposer({ body: "note R2, reworded", disposition: "batch" })).expectExact(MintAnnotationId);
			const filing = { disposition: "batch" as const, target: second.target, body: "note R2, reworded" };
			assert.deepStrictEqual(s.pending[0]?.command.args, { filing, dismiss: "annotation-R2" });
			s.resolve(MintAnnotationId, Message.CompletedMintAnnotationId({ annotationId: "minted-2", filing, dismiss: "annotation-R2" }))
				.emitted(Events.RequestedFileRequest({ annotationId: "minted-2", ...filing }))
				.emitted(Events.RequestedDismissRequest({ annotationId: "annotation-R2" }));
		}));

	it.effect("an edited note whose request is gone is filed as a new note, never dropped", () =>
		Effect.gen(function* () {
			const note = request("R1", { target: nodeTarget("outro") });
			const s = yield* annotating({ ...base, session: session([note], { canFileRequest: true }) });
			s.send(Message.RequestedSelectMarginRail({ nodeId: "outro", threadKey: "annotation-R1" }));
			s.props({ ...base, session: session([], { canFileRequest: true }) });
			s.send(Message.RequestedFileComposer({ body: "note R1, reworded", disposition: "batch" })).expectExact(MintAnnotationId);
			const args = s.pending[0]?.command.args as { filing: { body: string; target: { nodeId: string } }; dismiss: string | null };
			assert.strictEqual(args.filing.body, "note R1, reworded");
			assert.strictEqual(args.filing.target.nodeId, "outro");
			assert.isNull(args.dismiss);
			assert.isNull(s.model.annotationTarget);
			s.resolve(MintAnnotationId, Message.CompletedMintAnnotationId({ annotationId: "minted-3", filing: { disposition: "batch", target: args.filing.target as PromptAnnotationTarget, body: "note R1, reworded" }, dismiss: null })).emitted(Events.RequestedFileRequest({ annotationId: "minted-3", disposition: "batch", target: args.filing.target as PromptAnnotationTarget, body: "note R1, reworded" }));
		}));

	it.effect("a queue card selects its node, scrolls to its first row and lights its block; session actions go to the host", () =>
		Effect.gen(function* () {
			const props: PromptLabProps = { ...base, session: session([request("R1", { target: nodeTarget("outro") })]) };
			const s = yield* annotating(props);
			s.send(Message.RequestedFocusTargetQueue({ nodeId: "outro" }));
			assert.strictEqual(s.model.selectedNodeId, "outro");
			assert.deepStrictEqual(s.model.scroll, { view: "system", row: 3, pin: false, click: 1 });
			s.send(Message.RequestedHighlightQueue({ nodeId: "outro" }));
			assert.include(labOf(s.model, props).commentTickCss, "!important");
			s.send(Message.RequestedHighlightMarginRail({ nodeId: null }));
			assert.notInclude(labOf(s.model, props).commentTickCss, "!important");
			s.send(Message.RequestedDismissQueue({ runId: "annotation-R1" })).emitted(Events.RequestedDismissRequest({ annotationId: "annotation-R1" }));
			s.send(Message.RequestedReplyQueue({ alias: "R1", body: "Yes." })).emitted(Events.RequestedReplyToRequest({ alias: "R1", body: "Yes." }));
			s.send(Message.RequestedReplyThreadBar({ alias: "R1", body: "No." })).emitted(Events.RequestedReplyToRequest({ alias: "R1", body: "No." }));
			s.send(Message.RequestedUndoQueue({ alias: "R1" })).emitted(Events.RequestedUndo({ alias: "R1" }));
			s.send(Message.ClickedAccept({ alias: "R1" })).emitted(Events.RequestedAccept({ alias: "R1" }));
			s.send(Message.ClickedReject({ alias: "R1" })).emitted(Events.RequestedReject({ alias: "R1" }));
			s.send(Message.ClickedAcceptAll()).emitted(Events.RequestedAcceptAll());
			s.send(Message.ClickedDiscardDraft()).emitted(Events.RequestedDiscardDraft());
		}));

	it.effect("the annotations pane resolves and replies through the store, and the store's changes feed the bubbles", () =>
		Effect.gen(function* () {
			const s = yield* annotating(base);
			assert.include(s.subscriptions, "annotations:0");
			s.send(Message.RequestedResolvePane({ annotationId: "a1" })).expectExact(ResolveAnnotation).resolve(ResolveAnnotation, Component.noop);
			s.send(Message.RequestedReplyPane({ annotationId: "a1", author: "you", body: "Done." }))
				.expectExact(ReplyToAnnotation)
				.resolve(ReplyToAnnotation, Component.noop);
			s.subscription(
				"annotations:0",
				Message.ChangedAnnotations({
					annotations: {
						schemaVersion: 1,
						annotations: [
							{ id: "a1", target: nodeTarget("outro"), body: "Tighten.", intent: "agent-request", author: "you", status: "open", createdAt: "2026-01-01T00:00:00.000Z" },
							{ id: "a2", target: nodeTarget(prompt.id), body: "Whole.", intent: "agent-request", author: "you", status: "open", createdAt: "2026-01-01T00:00:00.000Z" },
						],
					},
				}),
			);
			// A node note groups on its block's first row; a document note grows no bubble.
			assert.deepStrictEqual(labOf(s.model, base).commentGroups, [
				{ nodeId: "outro", row: 3, threads: [{ key: "a1", label: "you", body: "Tighten.", agent: false }] },
			]);
			// A host that swaps its store gets a new listener.
			s.props({ ...base, annotationsEpoch: 1 });
			assert.include(s.subscriptions, "annotations:1");
			s.send(Message.RequestedSelectNodePane({ nodeId: "outro" }));
			assert.deepStrictEqual(s.model.annotationTarget, nodeTarget("outro"));
		}));
});
