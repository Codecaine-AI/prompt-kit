// Read-mode inline rendering of prose rows, as
// tests/ui/editor/buffer/read-mode-inline.test.tsx checked it on the React
// surface: the serialized model text escapes entities (`&lt;state&gt;`), but
// the DISPLAY decodes them — matching what edit mode shows — and gives inline
// `<tag>` tokens the tag treatment and backtick spans the code-chip treatment
// (ticks stay visible). Verbatim rows (code blocks) keep the model text
// byte-for-byte.
import { Locator } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { PromptBlockNode } from "../../../document/nodes/types";
import "./index";
import { clickRow, editorScene, editorValue, promptOf, rowOf, type EditorScene } from "./testing";

const nodes: ReadonlyArray<PromptBlockNode> = [
	{
		type: "section",
		tag: "context",
		id: "sec-1",
		children: [
			{ type: "paragraph", id: "para-1", content: ["Update <state> via `npm test` & retry"] },
			{
				type: "bulletList",
				id: "list-1",
				items: [{ type: "listItem", id: "item-1", content: ["Close </view> after `a < b`"] }],
			},
			{ type: "codeBlock", id: "code-1", language: "ts", code: "if (a &lt; b) { render(); }" },
		],
	},
];

const renderFlow = () => editorScene(promptOf(...nodes));

const rowTextRegion = (s: EditorScene, nodeId: string): Locator.Node =>
	s.get(Locator.inside(rowOf(nodeId), Locator.attr("data-prompt-row-text")));

/** Every element under `node`, itself included, in document order. */
const descendants = (node: Locator.Node): ReadonlyArray<Locator.Node> => [
	node,
	...(node.children ?? []).flatMap((child) => (child.tag === undefined ? [] : descendants(child))),
];

const spansOf = (region: Locator.Node) => descendants(region).filter((node) => node !== region && node.tag === "span");

/** The inline style declarations of `node`, by CSS name. */
const styleOf = (node: Locator.Node): Readonly<Record<string, string>> =>
	Object.fromEntries(
		(node.attrs?.["style"] ?? "")
			.split(";")
			.filter((declaration) => declaration.includes(":"))
			.map((declaration) => {
				const colon = declaration.indexOf(":");
				return [declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim()];
			}),
	);

const TAG_WEIGHT = "var(--prompt-editor-tag-weight, 500)";

describe("read-mode prose rows decode entities", () => {
	it.effect("scene: a paragraph shows <state>, not &lt;state&gt;", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			const text = Locator.textOf(rowTextRegion(s, "para-1"));
			expect(text).toContain("<state>");
			expect(text).not.toContain("&lt;");
			// The decoded ampersand too — & displays as itself.
			expect(text).toContain("& retry");
			expect(text).not.toContain("&amp;");
		}));

	it.effect("scene: an item row shows a decoded closing tag inline", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			const text = Locator.textOf(rowTextRegion(s, "item-1"));
			expect(text).toContain("</view>");
			expect(text).not.toContain("&lt;");
		}));

	it.effect("scene: a code-block row is verbatim: a literal &lt; stays four characters", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			// The content row of the code block (between the fences).
			const rows = s.all(Locator.inside(rowOf("code-1"), Locator.attr("data-prompt-row-text")));
			const contentRow = rows.find((row) => Locator.textOf(row).includes("render"));
			expect(contentRow).toBeDefined();
			expect(Locator.textOf(contentRow as Locator.Node)).toContain("a &lt; b");
		}));
});

describe("read-mode inline tag + code-chip treatments", () => {
	it.effect("scene: an inline <tag> token takes the tag treatment (one token span, bold name)", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			const spans = spansOf(rowTextRegion(s, "para-1"));
			// The whole token renders as ONE span ("<" + name + ">")…
			const token = spans.find((span) => Locator.textOf(span) === "<state>");
			expect(token).toBeDefined();
			// …with the tag-name span inside carrying the highlight's 500 fallback weight.
			const tagName = descendants(token as Locator.Node).find((span) => span.tag === "span" && Locator.textOf(span) === "state");
			expect(tagName).toBeDefined();
			expect(descendants(token as Locator.Node).some((node) => styleOf(node)["font-weight"] === TAG_WEIGHT)).toBe(true);
		}));

	it.effect("scene: an inline closing tag in an ITEM row takes the same treatment", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			const spans = spansOf(rowTextRegion(s, "item-1"));
			const token = spans.find((span) => Locator.textOf(span) === "</view>");
			expect(token).toBeDefined();
			const tagName = spans.find((span) => Locator.textOf(span) === "view");
			expect(tagName).toBeDefined();
			expect(descendants(token as Locator.Node).some((node) => styleOf(node)["font-weight"] === TAG_WEIGHT)).toBe(true);
		}));

	it.effect("scene: backtick spans chip with the ticks still visible (muted, not hidden)", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			const chip = spansOf(rowTextRegion(s, "para-1")).find((span) => Locator.textOf(span) === "`npm test`");
			expect(chip).toBeDefined();
			const style = styleOf(chip as Locator.Node);
			// The chip's paint-only treatment: rounded, padded (margin cancels it).
			expect(style["border-radius"]).toBe("var(--ds-radius-base)");
			expect(style["padding"]).toBe("1px var(--ds-space-0-5)");
			// Both ticks remain in the DOM, dimmed rather than removed.
			const ticks = spansOf(chip as Locator.Node).filter((span) => Locator.textOf(span) === "`");
			expect(ticks).toHaveLength(2);
			for (const tick of ticks) expect(styleOf(tick)["opacity"] ?? "").not.toBe("");
		}));

	it.effect("scene: an item's decoded backtick span chips too — even with a < inside", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			const chip = spansOf(rowTextRegion(s, "item-1")).find((span) => Locator.textOf(span) === "`a < b`");
			expect(chip).toBeDefined();
			expect(styleOf(chip as Locator.Node)["border-radius"]).toBe("var(--ds-radius-base)");
		}));
});

describe("edit mode stays raw", () => {
	it.effect("scene: clicking a prose row opens a plain textarea with the editable source text", () =>
		Effect.gen(function* () {
			const s = yield* renderFlow();
			// The display text React clicked is the row's content: a pre-wrap block.
			s.expect(
				Locator.inside(
					Locator.and(rowOf("para-1"), Locator.attr("data-row-index")),
					Locator.inside(Locator.attr("data-prompt-row-text"), Locator.and(Locator.tag("div"), Locator.className("whitespace-pre-wrap"), Locator.attr("data-prompt-row-content"))),
				),
			).toHaveCount(1);
			clickRow(s, "para-1");
			// The editable value is the model's inline text — the same decoded
			// characters the read view now shows, unstyled.
			expect(editorValue(s)).toBe("Update <state> via `npm test` & retry");
		}));
});
