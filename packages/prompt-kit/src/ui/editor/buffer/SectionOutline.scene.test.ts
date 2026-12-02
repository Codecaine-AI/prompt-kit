import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import type { PromptBlockNode } from "../../../index";
import type { XmlLine } from "../../../document/render/line-model";
import { EDITOR_COLORS } from "../../surface/editor-surface";
import { SectionOutline, outlineSectionLabel, type OutlineSection } from "./SectionOutline";

const sections: OutlineSection[] = [
	{ row: 0, nodeId: "a", label: "purpose", depth: 0 },
	{ row: 12, nodeId: "b", label: "workflow", depth: 0 },
	{ row: 14, nodeId: "b1", label: "orientate", depth: 1 },
];

const OutlineHostMessage = UiSchema.TaggedEnum({ SelectedSection: { row: Schema.Number } });

// A host that draws the outline and keeps the row the user picked active.
const OutlineHost = Html.component({
	name: "OutlineHost",
	props: Schema.Struct({ initialActiveRow: Schema.NullOr(Schema.Number) }),
	model: Schema.Struct({ activeRow: Schema.NullOr(Schema.Number) }),
	message: OutlineHostMessage,
}).make({
	init: ($) => ({ activeRow: $.props.initialActiveRow }),
	update: { SelectedSection: ($, { row }) => $.evolve({ activeRow: row }) },
	view: (h, model) =>
		SectionOutline(h, {
			sections,
			activeRow: model.activeRow,
			onSelect: (section) => OutlineHostMessage.SelectedSection({ row: section.row }),
		}),
});

const outline = HtmlLocator.role("navigation", { name: "Prompt sections" });
const accent = Locator.attr("aria-hidden", "true");

describe("SectionOutline", () => {
	it.effect("renders section names only — no counts, no size bars", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(OutlineHost, { initialActiveRow: null });
			// The column is a map, not a chart: an entry's visible content is
			// exactly its name — no line-count digits, no sparkline chrome.
			const text = Locator.textOf(s.get(outline));
			expect(text).toBe("purposeworkfloworientate");
			expect(text).not.toMatch(/\d/);
			s.expect(HtmlLocator.role("button")).toHaveCount(3);
			// A click on the column itself reaches nothing behind it.
			s.click(outline).expectIgnored();
		}),
	);

	it.effect("depth-1 entries indent as children", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(OutlineHost, { initialActiveRow: null });
			s.expect(Locator.attr("title", "<orientate>")).toHaveAttribute("class", /(^|\s)pl-6(\s|$)/)
				.expect(Locator.attr("title", "<purpose>")).toHaveAttribute("class", /(^|\s)pl-3(\s|$)/);
		}),
	);

	it.effect("only the active entry speaks the selection accent", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(OutlineHost, { initialActiveRow: null });
			s.expect(accent).toBeAbsent()
				.expect(Locator.attr("aria-current")).toBeAbsent()
				.click(HtmlLocator.role("button", { name: "workflow" }))
				.expect(accent).toHaveStyle({ background: EDITOR_COLORS.selectionAccent })
				.expect(Locator.attr("aria-current", "location")).toHaveAttribute("title", "<workflow>")
				.expect(Locator.attr("aria-current")).toHaveCount(1);
		}),
	);
});

describe("outlineSectionLabel", () => {
	function openLine(node: PromptBlockNode, text: string): XmlLine {
		return {
			text,
			node,
			nodeId: node.id ?? "",
			depth: 1,
			role: "open",
			editable: false,
		};
	}

	function section(
		tag: string,
		attrs?: Record<string, string | number | boolean | null | undefined>,
	): PromptBlockNode {
		return attrs === undefined
			? { id: "s1", type: "section", tag, children: [] }
			: { id: "s1", type: "section", tag, attrs, children: [] };
	}

	it("named sections label by their name attribute, not the shared tag", () => {
		const line = openLine(section("phase", { name: "orientate" }), '    <phase name="orientate">');
		expect(outlineSectionLabel(line)).toBe("orientate");
	});

	it("unnamed sections fall back to the bare tag", () => {
		expect(outlineSectionLabel(openLine(section("purpose"), "<purpose>"))).toBe("purpose");
		// Blank or non-string names are no label either.
		expect(outlineSectionLabel(openLine(section("phase", { name: "  " }), '<phase name="  ">'))).toBe("phase");
		expect(outlineSectionLabel(openLine(section("phase", { name: null }), "<phase>"))).toBe("phase");
	});

	it("non-section containers read the leading word of their tag text", () => {
		const example: PromptBlockNode = {
			id: "e1",
			type: "example",
			children: [],
		};
		expect(outlineSectionLabel(openLine(example, '    <example title="good">'))).toBe("example");
	});
});
