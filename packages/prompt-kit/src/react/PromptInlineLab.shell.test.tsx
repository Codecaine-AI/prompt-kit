/**
 * The lab shell through the React wrapper: style settings, structure, the page
 * header, the view switcher, the config and preview zones, the outline, the
 * details zone, the state view, and undo/redo.
 */
import { afterEach, describe, expect, it } from "@effect/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { PromptDocument } from "../index";
import { PROMPT_STYLE_DEFAULTS, PROMPT_STYLE_STORAGE_KEY } from "../ui/style/prompt-style-settings";
import { click, clickButton, keyDown, renderLab, settle, typeInto } from "./lab-testing";
import { PromptInlineLab, type PromptInlineLabProps } from "./PromptInlineLab";

afterEach(() => {
	cleanup();
});

const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "controlled-style-test",
	nodes: [
		{ type: "paragraph", id: "paragraph-1", content: ["Hello"] },
		{
			type: "bulletList",
			id: "list-1",
			items: [
				{ type: "listItem", id: "item-1", content: ["First item"] },
				{ type: "listItem", id: "item-2", content: ["Second item"] },
			],
		},
	],
};

/** Section > list > items. */
const nestedPrompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "nested-scope-test",
	nodes: [
		{
			type: "section",
			tag: "steps",
			id: "sec-1",
			children: [
				{
					type: "bulletList",
					id: "list-1",
					items: [
						{ type: "listItem", id: "item-1", content: ["Step one"] },
						{ type: "listItem", id: "item-2", content: ["Step two"] },
					],
				},
			],
		},
	],
};

/** The lab's root section. */
const labRoot = () => document.querySelector<HTMLElement>("[data-lab-mode]")!;
/** The lab's markup: what the old static-markup checks read. */
const labMarkup = () => labRoot().outerHTML;
const rowText = (nodeId: string) =>
	document.querySelector<HTMLElement>(`[data-prompt-node-id="${nodeId}"] [data-prompt-row-text]`)!;
const viewButton = (id: string) => document.querySelector<HTMLButtonElement>(`[data-lab-view="${id}"]`)!;

/** Text of the draft's first paragraph node, for undo/redo assertions. */
function firstParagraphText(draft?: PromptDocument): string | undefined {
	const node = draft?.nodes.find((entry) => entry.type === "paragraph");
	if (!node || node.type !== "paragraph") return undefined;
	return node.content.map((part) => (typeof part === "string" ? part : "")).join("");
}

describe("PromptInlineLab style settings", () => {
	it("controlled settings apply without accessing persisted settings", async () => {
		const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const storageOperations: string[] = [];

		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				getItem(key: string) {
					storageOperations.push(`getItem:${key}`);
					return null;
				},
				setItem(key: string) {
					storageOperations.push(`setItem:${key}`);
				},
				removeItem(key: string) {
					storageOperations.push(`removeItem:${key}`);
				},
			},
		});

		try {
			await renderLab(<PromptInlineLab prompt={prompt} styleSettings={{ ...PROMPT_STYLE_DEFAULTS, fontSize: 17 }} />);

			expect(labRoot().style.getPropertyValue("--prompt-editor-font-size")).toBe("17px");
			// Controlled style settings must never read or write the persisted
			// style key. Other features (the page header's collapsed flag) may
			// touch storage, so only the style key is asserted here.
			expect(storageOperations.filter((operation) => operation.endsWith(`:${PROMPT_STYLE_STORAGE_KEY}`))).toEqual([]);
		} finally {
			if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
			else Reflect.deleteProperty(globalThis, "localStorage");
		}
	});
});

describe("PromptInlineLab structure", () => {
	it("renders zero top chrome and the dock: VIEW always, no inspector, no AGENT zone", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		const markup = labMarkup();

		// The dock replaces every strip of chrome: the VIEW switcher is always
		// present. The AGENT zone is gone — the manifest lives on the page header.
		expect(markup).toContain("data-lab-dock");
		expect(markup).not.toContain('data-lab-zone="agent"');
		expect(markup).toContain('data-lab-view="system"');
		expect(markup).toContain('data-lab-view="context"');
		// No state zone wired → no state view row.
		expect(markup).not.toContain('data-lab-view="state"');
		// Counts live in the active header and hover tooltips. Icons have labels.
		expect(markup).toContain("Estimated tokens in the system view");
		expect(markup).toContain('aria-label="Context"');
		expect(markup).toContain('data-lab-panel-state="rail"');

		// The old inspector is dissolved: no tabs, no collapse, no Inspect.
		expect(markup).not.toContain("Collapse inspector");
		expect(markup).not.toContain("Revisions");
		expect(markup).not.toContain(">Inspect<");
		// DETAILS mounts only when a node is selected — never in fresh markup.
		expect(markup).not.toContain('data-lab-zone="details"');

		// Save status is SILENT at rest — and no explicit save/reset controls anywhere.
		expect(markup).not.toContain("data-lab-autosave");
		expect(markup).not.toContain(">Save<");
		expect(markup).not.toContain("Reset draft");
	});

	it("the scroller spans the region and the content column centers inside it", async () => {
		// happy-dom lays nothing out: give the lab the width that keeps its dock in the margin.
		const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
		Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1440 });
		try {
			await renderLab(<PromptInlineLab prompt={prompt} />);
		} finally {
			if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
			else Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
		}

		// The document wrapper projects the style settings' Content width
		// verbatim as the content-width var (default 88ch), so each surface's
		// scroller spans to the dock while the text column caps inside it.
		const documentView = document.querySelector<HTMLElement>("[data-lab-document-view]")!;
		expect(documentView.style.getPropertyValue("--prompt-editor-content-width")).toBe("88ch");
		expect(documentView.style.maxWidth).toBe("");
		expect(labMarkup()).not.toMatch(/max-width:\s*88ch/);

		// The editor rows container LEFT-JUSTIFIES at the style rail's margins
		// inside the full-width scroller.
		const rows = document.querySelector<HTMLElement>("[data-prompt-flow-rows]")!;
		expect(rows.getAttribute("style")).toMatch(/margin-inline:\s*var\(--prompt-editor-margin-left, 0px\) auto/);
		expect(rows.getAttribute("style")).toMatch(/margin-top:\s*var\(--prompt-editor-margin-top, 0px\)/);
	});

	it("the floating history toggle swaps the headerless outline to revisions and back", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} revisionsZone={<div data-testid="revisions">rev-history</div>} />);

		// At rest the outline zone shows the outline; history is unmounted.
		expect(screen.queryByText("rev-history")).toBeNull();
		expect(document.querySelector("[data-lab-panel-history]")).toBeNull();
		const outlineZone = () => document.querySelector('[data-lab-zone="outline"]')!;
		expect(outlineZone().getAttribute("aria-label")).toBe("Outline");
		expect(outlineZone().querySelector("[data-lab-zone-header]")).toBeNull();
		await clickButton("Expand outline");
		const toggle = screen.getByRole("button", { name: "History" });
		expect(toggle.getAttribute("aria-pressed")).toBe("false");

		// The toggle swaps the ZONE BODY: revisions replace the outline, the
		// accessible label changes, and the rest of the zone stack stays put.
		await click(toggle);
		const historyView = document.querySelector("[data-lab-panel-history]")!;
		expect(historyView).toBeTruthy();
		expect(outlineZone().contains(historyView)).toBe(true);
		expect(screen.getByText("rev-history")).toBeTruthy();
		expect(historyView.contains(screen.getByText("rev-history"))).toBe(true);
		expect(outlineZone().getAttribute("aria-label")).toBe("Revision history");
		expect(document.querySelector("[data-lab-persistent-rail]")).toBeTruthy();

		// The same toggle returns the outline.
		await clickButton("History");
		expect(document.querySelector("[data-lab-panel-history]")).toBeNull();
		expect(screen.queryByText("rev-history")).toBeNull();
		expect(outlineZone().getAttribute("aria-label")).toBe("Outline");
		expect(outlineZone().querySelector("[data-lab-zone-header]")).toBeNull();
	});

	it("no revisionsZone → no history icon, no history view", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		const markup = labMarkup();
		expect(markup).not.toContain("data-lab-history-toggle");
		expect(markup).not.toContain("data-lab-panel-history");
	});
});

describe("PromptInlineLab page header", () => {
	const manifest = {
		name: "prompt-editor",
		model: "sonnet-4.5",
		description: "Edits prompts on request.",
		modelAliases: ["sonnet-4.5", "opus-4.5"],
		editable: true,
	};

	it("renders the bare title and a collapsible description — no model chip", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} manifest={manifest} onManifestSave={async () => ({ ok: true })} />);

		// The title is the agent's name ALONE, on the document — not a dock
		// zone, and no model badge beside it.
		const title = document.querySelector("[data-lab-page-title]")!;
		expect(title).toBeTruthy();
		expect(title.textContent).toBe("prompt-editor");
		expect(document.querySelector('[data-lab-zone="agent"]')).toBeNull();
		expect(document.querySelector("[data-lab-page-model]")).toBeNull();

		// The description shows, and the ▾ toggle folds it away (and back).
		expect(screen.getByText("Edits prompts on request.")).toBeTruthy();
		await clickButton("Collapse description");
		expect(screen.queryByText("Edits prompts on request.")).toBeNull();
		await clickButton("Expand description");
		expect(screen.getByText("Edits prompts on request.")).toBeTruthy();
	});

	it("clicking the description edits in place and saves through the manifest path", async () => {
		const saved: Array<{ model: string; description: string }> = [];
		await renderLab(
			<PromptInlineLab
				prompt={prompt}
				manifest={manifest}
				onManifestSave={async (patch) => {
					saved.push(patch);
					return { ok: true };
				}}
			/>,
		);

		await click(screen.getByText("Edits prompts on request."));
		const input = document.querySelector<HTMLTextAreaElement>("[data-lab-page-description-input]")!;
		expect(input).toBeTruthy();
		await typeInto(input, "Sharper description.");
		await keyDown(input, { key: "Enter" });

		await waitFor(() => {
			expect(saved).toEqual([{ model: "sonnet-4.5", description: "Sharper description." }]);
		});
		// The header shows the saved text at once, before the host passes it back.
		expect(screen.getByText("Sharper description.")).toBeTruthy();
	});
});

describe("PromptInlineLab dock view switcher", () => {
	it("switches surfaces and marks the active view", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} context={{ renderedContext: "<ctx>\nhello context\n</ctx>" }} />);

		expect(viewButton("system").getAttribute("aria-pressed")).toBe("true");
		expect(document.querySelector("[data-prompt-flow-rows]")).toBeTruthy();

		await click(viewButton("context"));
		expect(viewButton("context").getAttribute("aria-pressed")).toBe("true");
		expect(viewButton("system").getAttribute("aria-pressed")).toBe("false");
		// The context surface replaces the editor.
		expect(document.querySelector('[data-context-scroll="context"]')).toBeTruthy();
		expect(document.querySelector("[data-prompt-flow-rows]")).toBeNull();

		await click(viewButton("system"));
		expect(document.querySelector("[data-prompt-flow-rows]")).toBeTruthy();
	});

	it("the save status is silent until something needs attention", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} onSave={async () => ({ hash: "pk1-test" })} />);
		// Steady state: nothing to say, nothing rendered.
		expect(document.querySelector("[data-lab-autosave]")).toBeNull();

		// A draft edit makes the document dirty — the system row's subline
		// speaks until the autosave settles it.
		await click(rowText("paragraph-1"));
		const editor = document.querySelector<HTMLTextAreaElement>("[data-prompt-row-text] textarea")!;
		await typeInto(editor, "Hello there");
		const whisper = document.querySelector("[data-lab-autosave]");
		expect(whisper).toBeTruthy();
		expect(document.querySelector('[data-lab-view-subline="system"]')!.contains(whisper)).toBe(true);
	});
});

describe("PromptInlineLab config zone", () => {
	it("renders a read-only model inside the expanded panel", async () => {
		// With no config from the host, the zone is absent.
		const { rerender } = await renderLab(<PromptInlineLab prompt={prompt} />);
		expect(document.querySelector('[data-lab-zone="config"]')).toBeNull();
		expect(document.querySelector('[data-lab-view="config"]')).toBeNull();

		await rerender(<PromptInlineLab prompt={prompt} configZone={{ model: "gpt-5" }} />);

		await clickButton("Expand outline");
		const configZone = document.querySelector<HTMLElement>('[data-lab-zone="config"]')!;
		expect(document.querySelector("[data-lab-panel-content]")!.contains(configZone)).toBe(true);
		expect(within(configZone).getByText("Config")).toBeTruthy();
		expect(within(configZone).getByText("Model")).toBeTruthy();
		expect(within(configZone).getByText("gpt-5")).toBeTruthy();
		expect(within(configZone).queryByRole("combobox")).toBeNull();
		expect(document.querySelector('[data-lab-view="config"]')).toBeNull();
	});

	it("sends select changes to the host", async () => {
		const changes: string[] = [];
		await renderLab(
			<PromptInlineLab
				prompt={prompt}
				configZone={{
					model: "gpt-5",
					modelOptions: ["gpt-5", "gpt-5-mini"],
					onModelChange: (model) => changes.push(model),
				}}
			/>,
		);

		await clickButton("Expand outline");
		const configZone = document.querySelector<HTMLElement>('[data-lab-zone="config"]')!;
		const select = within(configZone).getByRole("combobox", { name: "Model" });
		expect((select as HTMLSelectElement).value).toBe("gpt-5");
		fireEvent.change(select, { target: { value: "gpt-5-mini" } });
		await settle();
		expect(changes).toEqual(["gpt-5-mini"]);
	});

	it("shows an unset label for a null model", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} configZone={{ model: null }} />);

		const configZone = document.querySelector<HTMLElement>('[data-lab-zone="config"]')!;
		expect(within(configZone).getByText("Not configured")).toBeTruthy();
	});
});

describe("PromptInlineLab preview and thinking controls", () => {
	it("context fixtures stay available across views and change context and tools together", async () => {
		const selections: string[] = [];
		const fixtures = [
			{ id: "B1", label: "B1 skincare" },
			{ id: "B2", label: "B2 availability" },
		];
		const props = (id: string) => ({
			prompt,
			contextFixtures: { fixtures, activeFixtureId: id, onFixtureSelect: (value: string) => selections.push(value) },
			context: { renderedContext: `<assignment>${id}</assignment>` },
			toolsZone: { renderedTools: `<tool>${id}_submit</tool>` },
		});
		const { rerender } = await renderLab(<PromptInlineLab {...props("B1")} />);
		await clickButton("Expand outline");
		const selector = () => screen.getByRole("combobox", { name: "Context fixture" });
		fireEvent.change(selector(), { target: { value: "B2" } });
		await settle();
		expect(selections).toEqual(["B2"]);
		await rerender(<PromptInlineLab {...props("B2")} />);
		await click(viewButton("context"));
		expect(document.querySelector('[data-context-scroll="context"]')?.textContent).toContain("B2");
		expect(document.querySelector('[data-context-scroll="context"]')?.textContent).not.toContain("B1");
		expect((selector() as HTMLSelectElement).value).toBe("B2");
		await click(viewButton("tools"));
		expect(document.querySelector('[data-context-scroll="tools"]')?.textContent).toContain("B2_submit");
		expect(selector()).toBeTruthy();
		await rerender(<PromptInlineLab prompt={prompt} />);
		expect(screen.queryByRole("combobox", { name: "Context fixture" })).toBeNull();
	});

	it("thinking is controlled by the host with supported options and save feedback", async () => {
		const changes: string[] = [];
		const config = {
			model: "test/model",
			thinking: "medium",
			thinkingOptions: ["low", "medium", "high"],
			onThinkingChange: (value: string) => changes.push(value),
		};
		const { rerender } = await renderLab(<PromptInlineLab prompt={prompt} configZone={config} />);
		await clickButton("Expand outline");
		const selector = () => screen.getByRole("combobox", { name: "Default thinking" }) as HTMLSelectElement;
		expect(Array.from(selector().options, (option) => option.value)).toEqual(["low", "medium", "high"]);
		fireEvent.change(selector(), { target: { value: "high" } });
		await settle();
		expect(changes).toEqual(["high"]);
		await rerender(<PromptInlineLab prompt={prompt} configZone={{ ...config, disabled: true, status: "Saving…" }} />);
		expect(selector().disabled).toBe(true);
		expect(selector().value).toBe("medium");
		expect(screen.getByRole("status").textContent).toBe("Saving…");
		await rerender(<PromptInlineLab prompt={prompt} configZone={{ ...config, error: "Save failed" }} />);
		expect(selector().value).toBe("medium");
		expect(screen.getByRole("alert").textContent).toBe("Save failed");
		await rerender(
			<PromptInlineLab prompt={prompt} configZone={{ ...config, thinking: "high", status: "Saved for future runs." }} />,
		);
		expect(selector().value).toBe("high");
		// Without a save callback, thinking shows as read-only text.
		await rerender(
			<PromptInlineLab prompt={prompt} configZone={{ model: "test/model", thinking: "medium", thinkingOptions: ["medium"] }} />,
		);
		expect(screen.getByText("Default thinking")).toBeTruthy();
		expect(screen.getByText("medium")).toBeTruthy();
		expect(screen.queryByRole("combobox", { name: "Default thinking" })).toBeNull();
	});
});

describe("PromptInlineLab dock outline", () => {
	it("tools outline labels and anchors follow the expanded display rows", async () => {
		const renderedTools = [
			"<available_tools>",
			'    <tool name="kv2_search" label="Search knowledge" use_when="Lookup is needed" />',
			"</available_tools>",
		].join("\n");
		await renderLab(<PromptInlineLab prompt={prompt} toolsZone={{ renderedTools }} />);
		await click(viewButton("tools"));

		const zone = document.querySelector<HTMLElement>('[data-lab-zone="outline"]')!;
		expect(within(zone).getByRole("button", { name: "kv2_search" })).toBeTruthy();
		expect(document.querySelector('[data-context-scroll="tools"] [data-prompt-row="1"]')).toHaveProperty(
			"textContent",
			"    <tool",
		);
	});

	it("system sections list in the OUTLINE zone and click scrolls the buffer", async () => {
		await renderLab(<PromptInlineLab prompt={nestedPrompt} />);
		await clickButton("Expand outline");

		const zone = document.querySelector<HTMLElement>('[data-lab-zone="outline"]');
		expect(zone).toBeTruthy();
		expect(zone!.textContent).toContain("steps");

		const scroller = document.querySelector<HTMLElement>('[data-prompt-flow-scroll="xml"]')!;
		const calls: Array<{ top?: number }> = [];
		Object.defineProperty(scroller, "scrollTo", {
			configurable: true,
			value: (options: { top?: number }) => {
				calls.push(options);
			},
		});

		await click(within(zone!).getByRole("button", { name: "steps" }));
		expect(calls.length).toBe(1);
		expect(within(zone!).getByRole("button", { name: "steps" }).getAttribute("aria-current")).toBe("location");
	});

	it("a sectionless prompt shows no OUTLINE zone", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		expect(document.querySelector('[data-lab-zone="outline"]')).toBeNull();
	});
});

describe("PromptInlineLab dock details", () => {
	it.each<{
		label: string;
		declarations: PromptInlineLabProps["declaredVariables"];
		diagnostic: boolean;
	}>([
		{ label: "unknown", declarations: "unknown", diagnostic: false },
		{ label: "explicitly empty", declarations: [], diagnostic: true },
		{ label: "default", declarations: undefined, diagnostic: true },
	])("has undeclared variable diagnostic $diagnostic with $label declarations", async ({ declarations, diagnostic }) => {
		const letter: PromptDocument = {
			kind: "prompt",
			schemaVersion: "prompt-kit/v1",
			id: "letter",
			nodes: [{ type: "paragraph", id: "body", content: ["Dear ", { type: "variable", name: "name" }] }],
		};
		const { container } = await renderLab(
			declarations === undefined ? (
				<PromptInlineLab prompt={letter} />
			) : (
				<PromptInlineLab prompt={letter} declaredVariables={declarations} />
			),
		);
		await click(container.querySelector('[data-prompt-node-id="body"] [data-prompt-row-text]')!);

		const details = within(container.querySelector<HTMLElement>('[data-lab-zone="details"]')!);
		const message = details.queryByText("Prompt references undeclared variable: name");
		expect(message !== null).toBe(diagnostic);
	});

	it("DETAILS follows the caret silently: an open editor mounts the zone with no selection chrome", async () => {
		await renderLab(<PromptInlineLab prompt={nestedPrompt} />);
		// The glass dock is always up; the DETAILS zone inside it is not.
		expect(document.querySelector("[data-lab-dock]")).toBeTruthy();
		expect(document.querySelector('[data-lab-zone="details"]')).toBeNull();

		// CARET-FIRST: clicking into a block opens its inline editor WITHOUT
		// selecting it — DETAILS derives its entry from the open edit
		// session's enclosing block instead.
		await click(rowText("sec-1"));
		const zone = document.querySelector('[data-lab-zone="details"]');
		expect(zone).toBeTruthy();
		expect(document.querySelector("[data-lab-dock]")!.contains(zone)).toBe(true);
		// The derivation paints NO selection chrome in the buffer: no accent
		// rail, no machine-readable selected stamps.
		expect(document.querySelector("[data-prompt-selection-rail]")).toBeNull();
		expect(document.querySelector("[data-prompt-row-selected]")).toBeNull();
		// The trimmed PromptFlowInspector content: the section's editable fields
		// (name + attributes), no selection summary and no diagnostics section
		// when the block has no issues.
		expect(zone!.textContent).toContain("Section");
		const nameInput = zone!.querySelector<HTMLInputElement>("input");
		expect(nameInput?.value).toBe("steps");
		expect(zone!.textContent).not.toContain("Selected");
		expect(zone!.textContent).not.toContain("Diagnostics");
	});
});

describe("PromptInlineLab state view", () => {
	const stateZone = (
		overrides: Partial<{
			activeFixtureId: string | null;
			renderedState: string | null;
			onFixtureSelect: (id: string) => void;
		}> = {},
	) => ({
		fixtures: [
			{ id: "empty-run", label: "empty-run" },
			{ id: "mid-session", label: "mid-session" },
		],
		activeFixtureId: "empty-run" as string | null,
		onFixtureSelect: () => {},
		renderedState: "<session_state>\nturn: 0\n</session_state>",
		...overrides,
	});

	it("the switcher gains a state row and the surface renders the state doc", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} stateZone={stateZone()} />);

		const stateButton = viewButton("state");
		expect(stateButton).toBeTruthy();
		await click(stateButton);

		const scroller = document.querySelector<HTMLElement>('[data-context-scroll="state"]');
		expect(scroller).toBeTruthy();
		expect(scroller!.textContent).toContain("turn: 0");
		// Read-only: no editor rows on the state surface.
		expect(document.querySelector("[data-prompt-flow-rows]")).toBeNull();
		// The state doc's sections map into the OUTLINE zone.
		expect(document.querySelector('[data-lab-zone="outline"]')?.textContent).toContain("session_state");
	});

	it("the FIXTURE zone lists fixtures, marks the active one, and fires onFixtureSelect", async () => {
		const picks: string[] = [];
		await renderLab(<PromptInlineLab prompt={prompt} stateZone={stateZone({ onFixtureSelect: (id) => picks.push(id) })} />);
		await click(viewButton("state"));

		const active = document.querySelector<HTMLButtonElement>('[data-lab-fixture="empty-run"]')!;
		expect(active.getAttribute("aria-pressed")).toBe("true");

		await click(document.querySelector('[data-lab-fixture="mid-session"]')!);
		expect(picks).toEqual(["mid-session"]);
	});

	it("a null renderedState shows the loading/none message", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} stateZone={stateZone({ renderedState: null })} />);
		await click(viewButton("state"));
		expect(screen.getByText("No rendered state for this fixture yet.")).toBeTruthy();
	});
});

describe("PromptInlineLab undo/redo", () => {
	it("⌘Z and ⌘⇧Z undo and redo an edit made on the editor surface", async () => {
		const drafts: PromptDocument[] = [];
		await renderLab(<PromptInlineLab prompt={prompt} onDraftChange={(next) => drafts.push(next)} />);

		// Click the paragraph row to open its inline editor, then type.
		const region = rowText("paragraph-1");
		expect(region).toBeTruthy();
		await click(region);
		const textarea = document.querySelector("textarea");
		expect(textarea).toBeTruthy();
		await typeInto(textarea!, "Hello world");
		expect(firstParagraphText(drafts.at(-1))).toBe("Hello world");

		// The shortcut is heard on the document (see TrackLab), so the event
		// is dispatched where focus actually sits while editing: the textarea.
		await keyDown(document.querySelector("textarea")!, { key: "z", metaKey: true });
		expect(firstParagraphText(drafts.at(-1))).toBe("Hello");

		await keyDown(document.querySelector("textarea")!, { key: "z", metaKey: true, shiftKey: true });
		expect(firstParagraphText(drafts.at(-1))).toBe("Hello world");
	});
});
