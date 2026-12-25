import { describe, expect, it } from "@effect/vitest"

import { EDITOR_COLORS } from "../../../src/ui/surface/editor-surface";
import { tokenizeXmlLine } from "../../../src/ui/surface/xml-highlight";
import { textFromMarkup, tokensToMarkup } from "./token-markup";

/**
 * Inline chips (backtick code spans, {{variable}} tokens) are paint only: the
 * DOM text of a highlighted line must stay byte-identical to the input, and
 * the chip treatment must ride on the shared surface tokens.
 */
describe("xml-highlight inline chips", () => {
	it("backtick spans keep the line byte-exact", () => {
		const line = "    Use `place_sticky` before `commit`, never after.";
		expect(textFromMarkup(render(line))).toBe(line);
	});

	it("backtick spans render as inline-code chips with dimmed ticks", () => {
		const markup = render("Run `ls` now");
		expect(markup).toContain("--prompt-editor-inline-code");
		expect(markup).toContain("--prompt-editor-inline-chip-bg");
		expect(markup).toContain(`color:${EDITOR_COLORS.inlineCode}`);
		expect(markup).toContain(`background:${EDITOR_COLORS.inlineChipBg}`);
		// The tick characters stay in the text, dimmed inside the chip — but
		// only while chips are visible: the dim rides the chip-opacity token,
		// so zeroing it (classic) restores full-opacity plain ticks.
		expect(markup).toContain(
			'<span style="opacity:calc(1 - clamp(0, var(--prompt-editor-inline-chip-opacity, 0.08) * 100, 0.5))">`</span>',
		);
	});

	it("variable tokens keep their ink and gain a color-mix chip", () => {
		const markup = render("Use {{topic}} here");
		expect(markup).toContain("--prompt-editor-syntax-variable");
		expect(markup).toContain(
			"color-mix(in srgb, var(--prompt-editor-syntax-variable, #D9C578) calc(var(--prompt-editor-inline-chip-opacity, 0.08) * 100%), transparent)",
		);
	});

	it("reference tokens keep the reference ink without a variable chip", () => {
		const markup = render("Call {{tool:search}} first");
		expect(markup).toContain(`color:${EDITOR_COLORS.syntaxReference}`);
		expect(markup).not.toContain("color-mix");
	});

	it("mixed tag + chip + variable line stays byte-exact", () => {
		const line =
			'  <hint level="2">Run `ls -la` with {{path}} and {{tool:search}} via `bun test`</hint>';
		const markup = render(line);
		expect(textFromMarkup(markup)).toBe(line);
		expect(markup).toContain("--prompt-editor-inline-code");
		expect(markup).toContain("--prompt-editor-syntax-tag");
	});

	it("tags keep their own spacing, slash and equals signs", () => {
		for (const line of [
			"Use <br/> here",
			"Use <br /> here",
			"<a  b='1'>x",
			"<a b='1' >x",
			"<a b=>x",
			"<a b='x'c>",
			"<a href=x/>",
			"</a >",
		]) {
			expect(textFromMarkup(render(line))).toBe(line);
		}
	});

	it("unclosed ticks and empty spans render as plain text", () => {
		for (const line of ["a ` stray tick", "``", "```ts"]) {
			const markup = render(line);
			expect(textFromMarkup(markup)).toBe(line);
			expect(markup).not.toContain("--prompt-editor-inline-code");
		}
	});
});

function render(line: string): string {
	return tokensToMarkup(tokenizeXmlLine(line));
}
