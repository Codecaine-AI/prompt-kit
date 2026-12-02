import { Locator } from "@effect/ui/testing";
import { HtmlScene } from "@effect/ui/html/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { EDITOR_COLORS, EDITOR_METRICS } from "../surface/editor-surface";
import { ApplyStoredPromptStyle, PromptView } from "./PromptView";

const PROMPT = [
	"<system>", // 0: landmark open, depth 0
	"    intro prose", // 1: content, depth 1
	"", // 2: gap before a depth-1 open -> sub height
	"    <rules>", // 3: sub-landmark open, depth 1
	"        - keep it short", // 4: item, depth 2
	"", // 5: gap before content -> base height
	"        prose with an inline <look> mention", // 6: content, depth 2
	"    </rules>", // 7: close, depth 1
	"</system>", // 8: close, depth 0
	"", // 9: gap before a depth-0 open -> top height
	"<user>", // 10: landmark open, depth 0
	"    hi", // 11: content, depth 1
	"</user>", // 12: close, depth 0
].join("\n");

interface Rendered {
	readonly rows: ReadonlyArray<string>;
	readonly texts: ReadonlyArray<string>;
}

/** Static markup of a scene node, for checks on attributes and inline styles. */
function markup(node: Locator.Node): string {
	if (node.tag === undefined) return node.text ?? "";
	const attrs = Object.entries(node.attrs ?? {})
		.filter((entry): entry is [string, string] => entry[1] !== undefined)
		.map(([name, value]) => ` ${name}="${value}"`)
		.join("");
	return `<${node.tag}${attrs}>${(node.children ?? []).map(markup).join("")}</${node.tag}>`;
}

/**
 * Renders a prompt as PromptView draws it, with the persisted style mount
 * acknowledged, and returns each row's markup and its content cell's text.
 */
const renderView = (content: string) =>
	Effect.gen(function* () {
		const s = yield* HtmlScene.make(PromptView, { content, title: "Prompt" });
		s.expectMount(ApplyStoredPromptStyle());
		const rows = s.all(Locator.tag("tr"));
		return {
			rows: rows.map(markup),
			texts: rows.map((row) => {
				const cell = Locator.all(row, Locator.tag("td"))[1];
				return cell === undefined ? "" : Locator.textOf(cell);
			}),
		} satisfies Rendered;
	});

describe("PromptView structural treatments", () => {
	it.effect("an empty prompt says so; inheritStyle leaves the style mount out", () =>
		Effect.gen(function* () {
			const empty = yield* HtmlScene.make(PromptView, { content: null, title: "System Prompt" });
			empty.expectMount(ApplyStoredPromptStyle()).expect(Locator.text("No system prompt available")).toExist();

			// A host that projects its own style vars: no mount to acknowledge.
			const inherited = yield* HtmlScene.make(PromptView, { content: "<a>\n</a>", title: "Prompt", inheritStyle: true });
			expect(inherited.all(Locator.tag("tr")).length).toBe(2);
		}));

	it.effect("canonical four-space indentation keeps its previous padding", () =>
		Effect.gen(function* () {
			const { rows, texts } = yield* renderView(PROMPT);
			const lines = PROMPT.split("\n");
			expect(rows.length).toBe(lines.length);
			expect(rows[1]).toContain(
				`padding-left:calc(var(--ds-space-3) + calc(${indentTimes(2)}))`,
			);
			expect(rows[4]).toContain(
				`padding-left:calc(var(--ds-space-3) + calc(${indentTimes(4)}))`,
			);
			expect(rows[1]).toContain("text-indent:-4ch");
			expect(rows[4]).toContain("text-indent:-8ch");
			expect(texts[1]).toBe("    intro prose");
			expect(texts[4]).toBe("        - keep it short");
		}));

	it.effect("two-space JSON uses tag depth for base padding and keeps its shape", () =>
		Effect.gen(function* () {
			const { rows, texts } = yield* renderView(PROMPT);
			const { rows: jsonRows, texts: jsonRowsTexts } = yield* renderView(["<data>", "  {", '    "nested": true', "  }", "</data>"].join("\n"));
			const depthOnePadding =
				`padding-left:calc(var(--ds-space-3) + calc(${indentTimes(2)}))`;
			for (const row of jsonRows.slice(1, 4)) expect(row).toContain(depthOnePadding);
			for (const row of jsonRows.slice(1, 4)) expect(row).toContain("text-indent:-2ch");
			expect(jsonRowsTexts[1]).toBe("  {");
			expect(jsonRowsTexts[2]).toBe('    "nested": true');
			expect(jsonRowsTexts[3]).toBe("  }");
		}));

	it.effect("top-level open rows take the landmark color, scale, wash, and band padding", () =>
		Effect.gen(function* () {
			const { rows } = yield* renderView(PROMPT);
			for (const row of [rows[0], rows[10]]) {
				expect(row).toContain(
					`--prompt-editor-syntax-tag:${EDITOR_COLORS.syntaxTagLandmark}`,
				);
				expect(row).toContain(
					`font-size:calc(var(--prompt-editor-font-size, var(--ds-font-size-ui-sm)) * ${EDITOR_METRICS.landmarkFontScale})`,
				);
				// The landmark wash the editable surface paints on section starts.
				expect(row).toContain(
					`background-color:${EDITOR_COLORS.landmark}`,
				);
				// Both cells share the band padding, so gutter number and tag move
				// together and the row grows into a band.
				const bandCells =
					row?.match(/<td[^>]*>[\s\S]*?<\/td>/g)?.filter((cell) =>
						cell.includes(`padding-block:${EDITOR_METRICS.landmarkPad}`),
					) ?? [];
				expect(bandCells.length).toBe(2);
			}
		}));

	it.effect("second-level open rows take the sub-landmark tag color, no scale, no band", () =>
		Effect.gen(function* () {
			const { rows } = yield* renderView(PROMPT);
			const row = rows[3];
			expect(row).toContain(
				`--prompt-editor-syntax-tag:${EDITOR_COLORS.syntaxTagSublandmark}`,
			);
			expect(row).not.toContain("font-size:calc(");
			expect(row).not.toContain(
				`padding-block:${EDITOR_METRICS.landmarkPad}`,
			);
		}));

	it.effect("close rows mirror their opener's tier color, brackets included", () =>
		Effect.gen(function* () {
			const { rows } = yield* renderView(PROMPT);
			// Depth-0 closes speak the landmark ink (color only, no scale).
			for (const row of [rows[8], rows[12]]) {
				expect(row).toContain(
					`--prompt-editor-syntax-tag:${EDITOR_COLORS.syntaxTagLandmark}`,
				);
				expect(row).toContain(
					`--prompt-editor-syntax-punctuation:${EDITOR_COLORS.syntaxTagLandmark}`,
				);
				expect(row).not.toContain("font-size:calc(");
			}
			// Depth-1 closes speak the sub-landmark ink.
			expect(rows[7]).toContain(
				`--prompt-editor-syntax-tag:${EDITOR_COLORS.syntaxTagSublandmark}`,
			);
			expect(rows[7]).toContain(
				`--prompt-editor-syntax-punctuation:${EDITOR_COLORS.syntaxTagSublandmark}`,
			);
			// Open rows keep the stock punctuation variable.
			expect(rows[0]).not.toContain("--prompt-editor-syntax-punctuation:");
			expect(rows[3]).not.toContain("--prompt-editor-syntax-punctuation:");
		}));

	it.effect("only gaps that precede a section start take the tiered heights", () =>
		Effect.gen(function* () {
			const { rows, texts } = yield* renderView(PROMPT);
			expect(rows[9]).toContain(`height:${EDITOR_METRICS.gapHeightTop}`);
			expect(rows[2]).toContain(`height:${EDITOR_METRICS.gapHeightSub}`);
			// A paragraph break inside a section stays one line tall.
			expect(rows[5]).toContain(`height:${EDITOR_METRICS.gapHeightBase}`);
			// Non-gap rows never get an explicit height.
			expect(rows[0]).not.toContain("height:");
			// Empty spacers do not carry a text line box that can turn them into
			// selectable, full-height blank table rows.
			expect(texts[2]).toBe("");
			expect(texts[5]).toBe("");
			expect(texts[9]).toBe("");
		}));

	it.effect("three consecutive blanks render one gap at the strongest tier", () =>
		Effect.gen(function* () {
			const { rows } = yield* renderView(PROMPT);
			const { rows: collapsed } = yield* renderView(["<first>", "</first>", "", "", "", "<second>", "</second>"].join("\n"));

			expect(collapsed.length).toBe(5);
			expect(collapsed[2]).toContain('data-prompt-row="2"');
			expect(collapsed[2]).toContain(`height:${EDITOR_METRICS.gapHeightTop}`);
			expect(collapsed[3]).toContain('data-prompt-row="5"');

			const { rows: single } = yield* renderView("<first>\n</first>\n\nplain");
			expect(single.length).toBe(4);
			expect(single[2]).toContain('data-prompt-row="2"');
			expect(single[2]).toContain(`height:${EDITOR_METRICS.gapHeightBase}`);
		}));

	it.effect("blank lines inside fences are preserved verbatim", () =>
		Effect.gen(function* () {
			const { rows } = yield* renderView(PROMPT);
			const { rows: fenced } = yield* renderView("```text\nalpha\n\n\nbeta\n```");

			expect(fenced.length).toBe(6);
			expect(fenced[2]).toContain('data-prompt-row="2"');
			expect(fenced[3]).toContain('data-prompt-row="3"');
			expect(fenced[2]).not.toContain("height:");
			expect(fenced[3]).not.toContain("height:");
		}));

	it.effect("indented rows paint one guide stripe per enclosing container", () =>
		Effect.gen(function* () {
			const { rows } = yield* renderView(PROMPT);
			// Depth-1 row: ONE stripe, under the top-level container's own column.
			expect(rows[1]).toContain("background-position:calc(var(--ds-space-3) + 0px) 0");
			expect(rows[1]).not.toContain(
				`calc(var(--ds-space-3) + calc(${indentTimes(2)})) 0`,
			);
			// Depth-2 row: a second stripe under the depth-1 container's column —
			// never one at the row's own text column.
			expect(rows[4]).toContain("calc(var(--ds-space-3) + 0px) 0");
			expect(rows[4]).toContain(`calc(var(--ds-space-3) + calc(${indentTimes(2)})) 0`);
			expect(rows[4]).not.toContain(
				`calc(var(--ds-space-3) + calc(${indentTimes(4)})) 0`,
			);
			// Stripes honor the rail's show-guides toggle and the guide ink.
			expect(rows[1]).toContain("--prompt-editor-show-guides, 1");
			expect(rows[1]).toContain("--prompt-editor-guide");
			// Depth-0 rows have no guide layers.
			expect(rows[0]).not.toContain("background-image:linear-gradient");
			// Gap and close rows show one guide per open container around them:
			// depth-2 gap, depth-1 close, top-level close, top-level gap.
			const guideCount = (row: string) => row.match(/linear-gradient\(/g)?.length ?? 0;
			expect([5, 7, 8, 9].map((index) => guideCount(rows[index]!))).toEqual([2, 1, 0, 0]);
		}));

	it.effect("guide count and text base padding use the same classifier depth", () =>
		Effect.gen(function* () {
			const { rows, texts } = yield* renderView(PROMPT);
			const { rows: offsetRows, texts: offsetRowsTexts } = yield* renderView(["  <outer>", "    <inner>", "      value", "    </inner>", "  </outer>"].join("\n"));
			expect(offsetRows[2]).toContain(
				`padding-left:calc(var(--ds-space-3) + calc(${indentTimes(4)}))`,
			);
			expect(offsetRows[2]).toContain("calc(var(--ds-space-3) + 0px) 0");
			expect(offsetRows[2]).toContain(`calc(var(--ds-space-3) + calc(${indentTimes(2)})) 0`);
			expect(offsetRows[2]).toContain("text-indent:-6ch");
			expect(offsetRowsTexts[2]).toBe("      value");
		}));

	it.effect("fenced XML-looking lines get no structural treatment", () =>
		Effect.gen(function* () {
			const { rows } = yield* renderView(PROMPT);
			const { rows: fenced } = yield* renderView(["```", "<system>", "</system>", "```"].join("\n"));
			// The root projects persisted style vars; the ROWS must stay untreated.
			for (const row of fenced) {
				expect(row).not.toContain("--prompt-editor-syntax-tag:");
				expect(row).not.toContain("--prompt-editor-syntax-punctuation:");
				expect(row).not.toContain("font-size:calc(");
			}
		}));
});

function indentTimes(count: number): string {
	return Array.from({ length: count }, () => EDITOR_METRICS.indentWidth).join(
		" + ",
	);
}
