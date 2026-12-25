/**
 * The lab root's view as Scenes: what it draws itself, what it passes to its
 * children, and what it does with their events. A child is a leaf here: its
 * own view is checked in its own tests.
 */
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Scene } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptDocument } from "../../document/nodes/types";
import { HostSlot } from "../../mount/HostSlot";
import { PromptFlowXml } from "../editor/buffer";
import { PromptFlowInspector } from "../editor/inspector";
import { updatePromptBlockNodeByIdWithStep } from "../editor/transactions";
import { PROMPT_STYLE_DEFAULTS } from "../style/prompt-style-settings";
import { AttachStyleSheet } from "./annotate/AmbientWash";
import { InlineComposer } from "./annotate/InlineComposer";
import { InlineThreadBar } from "./annotate/InlineReviewBars";
import { PanelQueue, PanelQueueEvents } from "./annotate/PanelQueue";
import { PromptTargeting, PromptTargetingEvents } from "./annotate/PromptTargeting";
import { RightMarginRail } from "./annotate/RightMarginRail";
import { FadeInView } from "./glass/FadeInView";
import { GlassPanel, GlassPanelEvents } from "./glass/GlassPanel";
import { RailButton, RailButtonEvents } from "./glass/RailButton";
import { initialLabModel, labOf, type PromptLabProps } from "./lab-model";
import { ContextSurface } from "./page/ContextSurface";
import { PromptPageHeader } from "./page/PageHeader";
import { ANNOTATE_CURSOR_CSS, LabAnnotationsPane, PromptLabEvents, PromptLabMessage, PromptLabNoDeps, SaveDraft, WaitBeforeSave } from "./PromptLab";
import type { PromptEditProposal, PromptEditRequest } from "./session/prompt-edit-session";
import { LabSignal, TrackLab } from "./TrackLab";

const Message = PromptLabMessage;
const Events = PromptLabEvents;

const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "scene-doc",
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

const base: PromptLabProps = { prompt, styleSettings: PROMPT_STYLE_DEFAULTS };

type LabScene = HtmlScene.Steps<typeof PromptLabNoDeps>;

/** Acknowledges the two Mounts every lab view starts: the root's, and the document view's fade. */
const mounted = (s: LabScene): LabScene => s.mounted(TrackLab, LabSignal.Resized({ wide: true })).mounted(FadeInView);

const labScene = (props: PromptLabProps) => Effect.map(HtmlScene.make(PromptLabNoDeps, props), mounted);

type AnyChild = Parameters<typeof Scene.children>[1];

/** The props the lab passes to its one child of `component`. */
const childProps = (s: LabScene, component: object): unknown => {
	const [child, ...rest] = Scene.children(s.view, component as AnyChild);
	assert.isDefined(child, "the child is not in the view");
	assert.lengthOf(rest, 0);
	return child?.props;
};
const has = (s: LabScene, component: object): boolean => Scene.children(s.view, component as AnyChild).length > 0;

interface ViewElement {
	readonly attrs?: Readonly<Record<string, string>>;
	readonly mount?: unknown;
	readonly children?: ReadonlyArray<ViewElement>;
}
const findElement = (node: ViewElement, attr: string): ViewElement | undefined =>
	node.attrs?.[attr] !== undefined ? node : (node.children ?? []).map((child) => findElement(child, attr)).find((found) => found !== undefined);

/**
 * Acknowledges the stylesheets annotate mode attaches: the ambient wash (its
 * text is the wash's own), the annotate cursor, and the comment ticks when
 * `props` has commented blocks.
 */
const annotateSheets = (s: LabScene, props: PromptLabProps): LabScene => {
	const wash = findElement(s.view as unknown as ViewElement, "data-lab-ambient-wash");
	assert.isDefined(wash?.mount, "the ambient wash is not in the view");
	s.expectMount(wash?.mount as never).expectMount(AttachStyleSheet({ name: "annotate-cursor", css: ANNOTATE_CURSOR_CSS }));
	const ticks = labOf({ ...initialLabModel(props), mode: "annotate" }, props).commentTickCss;
	return ticks === "" ? s : s.expectMount(AttachStyleSheet({ name: "comment-ticks", css: ticks }));
};

const request = (alias: string, fields: Partial<PromptEditRequest> = {}): PromptEditRequest => ({
	alias,
	annotationId: `annotation-${alias}`,
	author: "you",
	status: "open",
	body: `note ${alias}`,
	target: { kind: "prompt-node", docId: prompt.id, nodeId: "intro" },
	...fields,
});

const proposal = (alias: string): PromptEditProposal => ({
	requestAlias: alias,
	transactionId: `txn-${alias}`,
	changedIds: ["intro"],
	summary: "Tighten the line",
	renderedBefore: "<workflow>\n    Read the scene.\n\n    Check the result.\n</workflow>",
	renderedAfter: "<workflow>\n    Read it.\n\n    Check the result.\n</workflow>",
	steps: [],
});

const root = Locator.tag("section").pipe(Locator.and(Locator.attr("data-lab-mode")));

describe("PromptLab", () => {
	it.effect("draws no chrome above the document: the editor, and the glass panel beside it", () =>
		Effect.gen(function* () {
			const s = yield* labScene({ ...base, className: "host-class" });
			s.expect(root).toHaveAttribute("data-lab-mode", "edit");
			assert.include(s.get(root).attrs?.["class"], "@container relative flex h-full min-h-0 flex-1 flex-col bg-card host-class");
			s.expect(Locator.attr("data-lab-document-view", "system")).toExist();
			s.expect(Locator.attr("data-prompt-draft-banner")).toBeAbsent();
			const editor = childProps(s, PromptFlowXml) as {
				readonly prompt: PromptDocument;
				readonly targeting?: boolean;
				readonly hasLead?: boolean;
				readonly stagedRegions?: unknown;
				readonly inlineInserts?: unknown;
			};
			assert.strictEqual(editor.prompt.id, "scene-doc");
			assert.isFalse(editor.targeting);
			assert.isFalse(editor.hasLead);
			assert.isUndefined(editor.stagedRegions);
			assert.isUndefined(editor.inlineInserts);
			const panel = childProps(s, GlassPanel) as { readonly tab: string; readonly expanded: boolean; readonly views: ReadonlyArray<{ id: string }> };
			assert.strictEqual(panel.tab, "edit");
			assert.isFalse(panel.expanded);
			assert.deepStrictEqual(panel.views.map((view) => view.id), ["system", "context"]);
			assert.isFalse(has(s, PromptPageHeader));
			assert.isFalse(has(s, PromptFlowInspector));
		}));

	it.effect("reserves only the rail's width beside the document, and caps the column while the lab is wide", () =>
		Effect.gen(function* () {
			const props: PromptLabProps = { ...base, styleSettings: { ...PROMPT_STYLE_DEFAULTS, panelInset: 30, contentWidth: 120 } };
			const s = yield* labScene(props);
			s.expect(Locator.attr("data-lab-document-view")).toHaveStyle({ "--prompt-editor-content-width": "120ch" });
			assert.include(s.get(root).attrs?.["style"] ?? "", "--prompt-editor-font-family");
			const field = s.all(Locator.tag("div")).find((node) => (node.attrs?.["style"] ?? "").includes("--prompt-editor-reserved-right"));
			assert.include(field?.attrs?.["style"], "--prompt-editor-reserved-right:86px");
			// Narrow: the column is full-bleed.
			s.mounted(TrackLab, LabSignal.Resized({ wide: false }))
				.expect(Locator.attr("data-lab-document-view"))
				.toHaveStyle({ "--prompt-editor-content-width": false });
		}));

	it.effect("the manifest is the document's page header, in the editor's lead slot", () =>
		Effect.gen(function* () {
			const manifest = { name: "reader", model: "sonnet", description: "Reads scenes.", modelAliases: [], editable: true };
			const s = yield* labScene({ ...base, manifest, canSaveManifest: true });
			assert.deepStrictEqual(childProps(s, PromptPageHeader), { name: "reader", description: "Reads scenes.", editable: true });
			assert.isTrue((childProps(s, PromptFlowXml) as { hasLead?: boolean }).hasLead);
			const readOnly = yield* labScene({ ...base, manifest });
			assert.isFalse((childProps(readOnly, PromptPageHeader) as { editable: boolean }).editable);
		}));

	it.effect("the caret's block mounts DETAILS without selecting it; a selection wins over the caret", () =>
		Effect.gen(function* () {
			const s = yield* labScene(base);
			s.expect(Locator.attr("data-lab-zone", "details")).toBeAbsent();
			s.childEmit(PromptFlowXml, { _tag: "ChangedEditTarget", nodeId: "intro" });
			s.expect(Locator.attr("data-lab-zone", "details")).toExist();
			assert.strictEqual((childProps(s, PromptFlowInspector) as { selectedEntry: { id: string } }).selectedEntry.id, "intro");
			assert.isUndefined((childProps(s, PromptFlowXml) as { selectedNodeId?: string }).selectedNodeId);
			s.childEmit(PromptFlowXml, { _tag: "RequestedSelectNode", nodeId: "outro" });
			assert.strictEqual((childProps(s, PromptFlowInspector) as { selectedEntry: { id: string } }).selectedEntry.id, "outro");
			assert.strictEqual((childProps(s, PromptFlowXml) as { selectedNodeId?: string }).selectedNodeId, "outro");
		}));

	it.effect("a new version reaches the editor and the DETAILS panel with one version number", () =>
		Effect.gen(function* () {
			const s = yield* labScene(base);
			s.childEmit(PromptFlowXml, { _tag: "RequestedSelectNode", nodeId: "outro" });
			const versions = () => [PromptFlowXml, PromptFlowInspector].map((child) => (childProps(s, child) as { documentVersion?: number }).documentVersion);
			assert.deepStrictEqual(versions(), [0, 0]);
			const next = { ...base.prompt, nodes: [...base.prompt.nodes, { type: "paragraph" as const, id: "added", content: ["Added."] }] };
			s.props({ ...base, prompt: next }).subscription("prompt", PromptLabMessage.ChangedPrompt());
			assert.deepStrictEqual(versions(), [1, 1]);
		}));

	it.effect("an edit from the editor is the next document it gets, and the save state whispers in the panel", () =>
		Effect.gen(function* () {
			const s = yield* labScene({ ...base, canSave: true });
			s.expect(Locator.attr("data-lab-autosave")).toBeAbsent();
			const edited = updatePromptBlockNodeByIdWithStep((childProps(s, PromptFlowXml) as { prompt: PromptDocument }).prompt, "intro", (node) =>
				node.type === "paragraph" ? { ...node, content: ["Read the room."] } : node,
			);
			s.childEmit(PromptFlowXml, { _tag: "RequestedPromptChange", prompt: edited.prompt, steps: [edited.step!] });
			// The editor's own document object comes back: what it derived for it is reused.
			assert.strictEqual((childProps(s, PromptFlowXml) as { prompt: PromptDocument }).prompt, edited.prompt);
			s.emitted(Events.ChangedDraft({ prompt: edited.prompt }));
			s.expect(Locator.attr("data-lab-autosave")).toHaveText("saving…");
			assert.strictEqual((childProps(s, GlassPanel) as { promptStatus?: string }).promptStatus, "Unsaved changes");
			// The first schedule of a fresh lab.
			const revision = 1;
			const generation = 0;
			s.resolve(WaitBeforeSave, Message.CompletedWaitBeforeSave({ revision, generation }))
				.resolve(SaveDraft, Message.FailedSaveDraft({ revision, generation, errors: ["Disk full\nmore"] }));
			s.expect(Locator.text("Disk full")).toExist();
			s.expect(Locator.attr("data-lab-autosave")).toHaveText("save failed — retry");
			assert.strictEqual(s.get(Locator.inside(Locator.attr("data-lab-autosave"), Locator.attr("title"))).attrs?.["title"], "Disk full");
			s.click(HtmlLocator.role("button", { name: "retry" }))
				.resolve(SaveDraft, Message.SucceededSaveDraft({ revision, generation }));
			s.expect(Locator.attr("data-lab-autosave")).toBeAbsent();
		}));

	it.effect("the AI tab turns the editor into a targeting surface and the panel into the annotations pane", () =>
		Effect.gen(function* () {
			const s = yield* labScene(base);
			assert.isFalse((childProps(s, PromptTargeting) as { active: boolean }).active);
			s.childEmit(GlassPanel, GlassPanelEvents.RequestedTab({ tab: "ai" }));
			annotateSheets(s, base).expect(root).toHaveAttribute("data-lab-mode", "annotate");
			assert.isTrue((childProps(s, PromptTargeting) as { active: boolean }).active);
			assert.isTrue((childProps(s, PromptFlowXml) as { targeting?: boolean }).targeting);
			assert.strictEqual((childProps(s, GlassPanel) as { tab: string }).tab, "ai");
			assert.deepStrictEqual(
				(({ canRunAgent, canUndoPatch }) => ({ canRunAgent, canUndoPatch }))(
					childProps(s, LabAnnotationsPane) as { canRunAgent: boolean; canUndoPatch: boolean },
				),
				{ canRunAgent: false, canUndoPatch: false },
			);
			assert.deepStrictEqual(childProps(s, RightMarginRail), { groups: [] });
			assert.isFalse(has(s, PanelQueue));
			// A picked node opens the composer in the editor's first insert slot, above that node's row.
			s.childEmit(PromptTargeting, PromptTargetingEvents.PickedNode({ nodeId: "outro" }));
			assert.deepStrictEqual((childProps(s, PromptFlowXml) as { inlineInserts?: unknown }).inlineInserts, [
				{ key: "composer", row: 3, slot: "insert0", align: "ring" },
			]);
			assert.deepStrictEqual(childProps(s, InlineComposer), { documentTarget: false });
			assert.strictEqual((childProps(s, PromptTargeting) as { pinned: { nodeId: string } | null }).pinned?.nodeId, "outro");
			s.childEmit(PromptTargeting, PromptTargetingEvents.RequestedClearPin());
			assert.isFalse(has(s, InlineComposer));
		}));

	it.effect("a session puts its queue in the panel, its proposals in the document and its waiting threads above their rows", () =>
		Effect.gen(function* () {
			const session = {
				requests: [request("R1"), request("R2", { status: "waiting", target: { kind: "prompt-node", docId: prompt.id, nodeId: "outro" }, thread: [{ author: "agent", body: "Which result?" }] })],
				proposals: [proposal("R1")],
				undoableAlias: "R0",
				canReplyToRequest: true,
			} satisfies NonNullable<PromptLabProps["session"]>;
			const props: PromptLabProps = { ...base, session };
			const s = yield* labScene(props);
			// Both modes: the draft banner, the diff with its action bar, the amber thread bar.
			s.expect(Locator.inside(Locator.attr("data-prompt-draft-banner"), Locator.tag("span"))).toHaveText("1 change staged, nothing saved");
			const editor = childProps(s, PromptFlowXml) as { stagedRegions?: ReadonlyArray<{ key: string; bar?: string }>; inlineInserts?: ReadonlyArray<object> };
			assert.deepStrictEqual(editor.stagedRegions?.map(({ key, bar }) => ({ key, bar })), [{ key: "proposal:txn-R1", bar: "bar0" }]);
			assert.deepStrictEqual(editor.inlineInserts, [{ key: "thread:R2", row: 3, slot: "insert0" }]);
			assert.deepStrictEqual(childProps(s, InlineThreadBar), { alias: "R2", author: "you", message: "Which result?" });
			s.expect(Locator.attr("data-prompt-proposal-bar", "R1")).toExist();
			s.click(HtmlLocator.role("button", { name: "Accept R1" })).emitted(Events.RequestedAccept({ alias: "R1" }));
			s.click(HtmlLocator.role("button", { name: "Accept all" })).emitted(Events.RequestedAcceptAll());
			s.click(HtmlLocator.role("button", { name: "Discard draft" })).emitted(Events.RequestedDiscardDraft());
			annotateSheets(s.childEmit(GlassPanel, GlassPanelEvents.RequestedTab({ tab: "ai" })), props);
			const queue = childProps(s, PanelQueue) as { applying: boolean; undoableAlias?: string; canFileGlobal?: boolean; canReply?: boolean; canDismiss?: boolean; targetLabels?: object };
			assert.deepStrictEqual(
				{ applying: queue.applying, undoableAlias: queue.undoableAlias, canFileGlobal: queue.canFileGlobal, canReply: queue.canReply, canDismiss: queue.canDismiss },
				{ applying: false, undoableAlias: "R0", canFileGlobal: true, canReply: true, canDismiss: false },
			);
			// Rows label by their nearest outlined ancestor.
			assert.deepStrictEqual(queue.targetLabels, { intro: "workflow", outro: "workflow" });
			assert.isFalse(has(s, LabAnnotationsPane));
			assert.lengthOf((childProps(s, RightMarginRail) as { groups: ReadonlyArray<{ nodeId: string }> }).groups, 2);
			s.childEmit(PanelQueue, PanelQueueEvents.RequestedApply()).emitted(Events.RequestedApplyQueue({ annotationIds: ["annotation-R2"] }));
			assert.isTrue((childProps(s, PanelQueue) as { applying: boolean }).applying);
			assert.isTrue((childProps(s, GlassPanel) as { busy?: boolean }).busy);
		}));

	it.effect("another view replaces the editor with its read-only surface and keeps the panel", () =>
		Effect.gen(function* () {
			const props: PromptLabProps = { ...base, context: { renderedContext: "<ctx>\n  Text\n</ctx>" }, toolsZone: { renderedTools: "<tool name=\"read\" />" } };
			const s = yield* labScene(props);
			s.childEmit(GlassPanel, GlassPanelEvents.RequestedView({ view: "context" })).emitted(Events.RequestedView({ view: "context" }));
			s.expectMount(FadeInView({ view: "context" })).expect(Locator.attr("data-lab-document-view", "context")).toExist();
			assert.deepStrictEqual(childProps(s, ContextSurface), { context: props.context, showOutline: false });
			assert.isFalse(has(s, PromptFlowXml));
			assert.strictEqual((childProps(s, GlassPanel) as { activeView: string }).activeView, "context");
			s.childEmit(GlassPanel, GlassPanelEvents.RequestedExpanded({ expanded: true }));
			s.expect(HtmlLocator.role("navigation", { name: "Document outline" })).toHaveText("ctx");
			s.childEmit(GlassPanel, GlassPanelEvents.RequestedView({ view: "tools" })).emitted(Events.RequestedView({ view: "tools" }));
			s.expectMount(FadeInView({ view: "tools" })).expect(Locator.attr("data-context-scroll", "tools")).toExist();
		}));

	it.effect("the root's Mount hears the view, its outline rows and what Escape would do", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(PromptLabNoDeps, base);
			s.expectMount(TrackLab({ view: "system", rows: [0], scroll: null, system: true, escape: "None" })).mounted(FadeInView);
			s.childEmit(GlassPanel, GlassPanelEvents.RequestedExpanded({ expanded: true }))
				.expectMount(TrackLab({ view: "system", rows: [0], scroll: null, system: true, escape: "Outline" }));
			s.click(HtmlLocator.role("button", { name: "workflow" }))
				.expectMount(TrackLab({ view: "system", rows: [0], scroll: { view: "system", row: 0, pin: true, click: 1 }, system: true, escape: "Outline" }))
				.expect(HtmlLocator.role("button", { name: "workflow" }))
				.toHaveAttribute("aria-current", "location");
			annotateSheets(s.childEmit(GlassPanel, GlassPanelEvents.RequestedTab({ tab: "ai" })), base);
			s.expectMount(TrackLab({ view: "system", rows: [0], scroll: { view: "system", row: 0, pin: true, click: 1 }, system: true, escape: "Mode" }));
			// An open composer owns Escape: the lab leaves the key alone.
			s.childEmit(PromptTargeting, PromptTargetingEvents.PickedNode({ nodeId: "intro" }))
				.expectMount(TrackLab({ view: "system", rows: [0], scroll: { view: "system", row: 0, pin: true, click: 1 }, system: true, escape: "None" }));
			s.mounted(TrackLab, LabSignal.Spied({ row: null }));
		}));

	it.effect("the history toggle swaps the outline for the host's revisions: a slot for Effect UI, a host slot for React", () =>
		Effect.gen(function* () {
			const none = yield* labScene(base);
			none.childEmit(GlassPanel, GlassPanelEvents.RequestedExpanded({ expanded: true }));
			none.expect(Locator.attr("data-lab-history-toggle")).toBeAbsent();
			const slotted = yield* Effect.map(
				HtmlScene.make(PromptLabNoDeps, { ...base, revisions: "slot" }, { slots: (h) => ({ revisions: h.p("Revision 3") }) }),
				mounted,
			);
			slotted.expect(HtmlLocator.role("region", { name: "Outline" })).toExist();
			slotted.childEmit(RailButton, RailButtonEvents.Pressed()).expectMount(HostSlot({ name: "revisions" }));
			slotted.expect(HtmlLocator.role("region", { name: "Revision history" })).toExist();
			slotted.expect(Locator.attr("data-lab-panel-history")).toHaveText("Revision 3");
			slotted.expect(HtmlLocator.role("navigation", { name: "Document outline" })).toBeAbsent();
			slotted.childEmit(RailButton, RailButtonEvents.Pressed()).expect(HtmlLocator.role("navigation", { name: "Document outline" })).toExist();
			const hosted = yield* labScene({ ...base, revisions: "host" });
			hosted.childEmit(GlassPanel, GlassPanelEvents.RequestedExpanded({ expanded: true }));
			hosted.childEmit(RailButton, RailButtonEvents.Pressed()).expectMount(HostSlot({ name: "revisions" }));
			assert.deepStrictEqual(
				(({ tip, pressed }) => ({ tip, pressed }))(childProps(hosted, RailButton) as { tip: string; pressed?: boolean }),
				{ tip: "Back to outline", pressed: true },
			);
			hosted.expect(Locator.attr("data-lab-panel-history")).toHaveText("");
		}));
});
