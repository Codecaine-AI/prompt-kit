/** The persistent prompt rail, through the React wrapper: views, AI, folding and Escape. */
import { afterEach, describe, expect, it } from "@effect/vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import type { PromptDocument } from "../index";
import { clickButton, keyDown, renderLab, settle } from "./lab-testing";
import { PromptInlineLab } from "./PromptInlineLab";

afterEach(cleanup);

const prompt: PromptDocument = {
	kind: "prompt",
	schemaVersion: "prompt-kit/v1",
	id: "rail-test",
	nodes: [
		{
			type: "section",
			id: "workflow",
			tag: "workflow",
			children: [
				{ type: "section", id: "assess", tag: "assess", children: [{ type: "paragraph", id: "text", content: ["Read the scene."] }] },
				{ type: "section", id: "validate", tag: "validate", children: [{ type: "paragraph", id: "text-2", content: ["Check the result."] }] },
			],
		},
	],
};
const dock = () => document.querySelector<HTMLElement>("[data-lab-dock]")!;
const rail = () => document.querySelector<HTMLElement>("[data-lab-persistent-rail]")!;
const reserved = () =>
	document
		.querySelector<HTMLElement>('[style*="--prompt-editor-reserved-right"]')!
		.style.getPropertyValue("--prompt-editor-reserved-right");

describe("persistent prompt rail", () => {
	it("host-controlled navigation restores the view without remounting the lab", async () => {
		const requested: string[] = [];
		const props = { prompt, context: { renderedContext: "<context>Reference</context>" }, onViewChange: (view: string) => requested.push(view) };
		const { rerender } = await renderLab(<PromptInlineLab {...props} view="context" />);
		expect(document.querySelector('[data-lab-document-view="context"]')).toBeTruthy();
		await clickButton("Prompt");
		expect(requested).toEqual(["system"]);
		await rerender(<PromptInlineLab {...props} view="system" />);
		expect(document.querySelector('[data-lab-document-view="system"]')).toBeTruthy();
		await rerender(<PromptInlineLab {...props} view="context" />);
		expect(document.querySelector('[data-lab-document-view="context"]')).toBeTruthy();
		expect(dock().dataset["labPanelState"]).toBe("tree");
		await clickButton("AI");
		await rerender(<PromptInlineLab {...props} view="system" />);
		expect(document.querySelector('[data-lab-mode="annotate"]')).toBeTruthy();
		await rerender(<PromptInlineLab {...props} view="context" />);
		await rerender(<PromptInlineLab {...props} view="system" />);
		expect(document.querySelector('[data-lab-mode="annotate"]')).toBeNull();
	});

	it("starts collapsed and keeps a constant document footprint through tree and AI", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		const initialRail = rail();
		const footprint = reserved();
		expect(dock().style.width).toBe("44px");
		expect(screen.queryByRole("navigation", { name: "Document outline" })).toBeNull();
		await clickButton("Expand outline");
		expect(dock().style.width).toBe("252px");
		expect(screen.getByRole("navigation", { name: "Document outline" })).toBeTruthy();
		await clickButton("AI");
		expect(dock().style.width).toBe("520px");
		expect(rail()).toBe(initialRail);
		expect(reserved()).toBe(footprint);
		await clickButton("Edit");
		expect(dock().dataset["labPanelState"]).toBe("tree");
		await clickButton("Collapse outline");
		expect(dock().dataset["labPanelState"]).toBe("rail");
		expect(reserved()).toBe(footprint);
		await clickButton("AI");
		await clickButton("Edit");
		expect(dock().dataset["labPanelState"]).toBe("rail");
	});

	it("view icons expand the tree and return from system-only AI to the previous view", async () => {
		await renderLab(
			<PromptInlineLab prompt={prompt} context={{ renderedContext: "<context>Reference</context>" }} toolsZone={{ renderedTools: "<tool>Tool</tool>" }} />,
		);
		await clickButton("Context");
		expect(dock().dataset["labPanelState"]).toBe("tree");
		expect(document.querySelector('[data-context-scroll="context"]')).toBeTruthy();
		await clickButton("AI");
		expect(document.querySelector("[data-prompt-flow-rows]")).toBeTruthy();
		await clickButton("Edit");
		expect(document.querySelector('[data-context-scroll="context"]')).toBeTruthy();
		await clickButton("AI");
		await clickButton("Tools");
		expect(dock().dataset["labPanelState"]).toBe("tree");
		expect(document.querySelector('[data-context-scroll="tools"]')).toBeTruthy();
		expect(document.querySelector('[data-lab-mode="annotate"]')).toBeNull();
		await clickButton("Prompt");
		expect(document.querySelector('[data-lab-mode="edit"]')).toBeTruthy();
	});

	it("folded branches survive collapse, AI, and view switches", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} context={{ renderedContext: "<ctx>Reference</ctx>" }} />);
		await clickButton("Expand outline");
		await clickButton("Toggle workflow");
		expect(screen.queryByRole("button", { name: "assess" })).toBeNull();
		await clickButton("Collapse outline");
		await clickButton("Expand outline");
		await clickButton("AI");
		await clickButton("Edit");
		await clickButton("Context");
		await clickButton("Prompt");
		expect(screen.getByRole("button", { name: "Toggle workflow" }).getAttribute("aria-expanded")).toBe("false");
		await clickButton("Toggle workflow");
		expect(screen.getByRole("button", { name: "assess" })).toBeTruthy();
		const scroll = document.querySelector<HTMLElement>('[data-prompt-flow-scroll="xml"]')!;
		let scrolled = false;
		scroll.scrollTo = () => {
			scrolled = true;
		};
		await clickButton("validate");
		expect(scrolled).toBe(true);
		expect(screen.getByRole("button", { name: "validate" }).getAttribute("aria-current")).toBe("location");
	});

	it("Escape returns from AI before collapsing the tree and respects handled events", async () => {
		await renderLab(<PromptInlineLab prompt={prompt} />);
		await clickButton("Expand outline");
		await clickButton("AI");
		await keyDown(rail(), { key: "Escape" });
		expect(dock().dataset["labPanelState"]).toBe("tree");
		const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
		event.preventDefault();
		fireEvent(rail(), event);
		await settle();
		expect(dock().dataset["labPanelState"]).toBe("tree");
		await keyDown(rail(), { key: "Escape" });
		expect(dock().dataset["labPanelState"]).toBe("rail");
		await clickButton("AI");
		await clickButton("Collapse outline");
		expect(dock().dataset["labPanelState"]).toBe("rail");
		expect(document.querySelector('[data-lab-mode="annotate"]')).toBeNull();
	});

	it("host-provided views disappear safely, and closed content is not keyboard reachable", async () => {
		const { rerender } = await renderLab(<PromptInlineLab prompt={prompt} toolsZone={{ renderedTools: "<tool>Test</tool>" }} />);
		expect(within(rail()).getAllByRole("button")).toHaveLength(5);
		expect(screen.queryByRole("button", { name: "workflow" })).toBeNull();
		await clickButton("Tools");
		await rerender(<PromptInlineLab prompt={prompt} />);
		expect(screen.queryByRole("button", { name: "Tools" })).toBeNull();
		expect(screen.getByRole("button", { name: "Prompt" }).getAttribute("aria-pressed")).toBe("true");
	});
});
