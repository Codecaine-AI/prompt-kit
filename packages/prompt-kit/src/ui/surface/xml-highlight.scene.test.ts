import { Locator } from "@effect/ui/testing";
import { Html } from "@effect/ui/html";
import { HtmlScene } from "@effect/ui/html/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import type { HighlightToken } from "./highlight-tokens";
import { JsonLine, tokenizeJsonLine } from "./json-highlight";
import { tokenizeXmlLine, XmlLine } from "./xml-highlight";

// A host that draws one line with each highlighter, as PromptView's cells do.
const HighlightHost = Html.component({
	name: "HighlightHost",
	props: Schema.Struct({ line: Schema.String }),
	model: Schema.Null,
	message: Schema.Never,
}).make({
	init: () => null,
	update: {},
	view: (h) =>
		h.div.children(
			h.p.key("xml").children(XmlLine(h, h.props.line)),
			h.p.key("json").children(JsonLine(h, h.props.line)),
		),
});

const cssName = (name: string) =>
	name.startsWith("--") ? name : name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** The drawn children of a node, as the tokens that would draw them. */
function drawnTokens(node: Locator.Node): ReadonlyArray<unknown> {
	return (node.children ?? []).map((child) => {
		if (child.tag === undefined) return child.text ?? "";
		const { style, ...attrs } = child.attrs ?? {};
		return { tag: child.tag, attrs, style: style ?? "", children: drawnTokens(child) };
	});
}

function expectedTokens(tokens: ReadonlyArray<HighlightToken>): ReadonlyArray<unknown> {
	return tokens.map((token) =>
		typeof token === "string"
			? token
			: {
					tag: token.tag,
					attrs: token.attrs ?? {},
					style: Object.entries(token.style ?? {})
						.map(([name, value]) => `${cssName(name)}:${value}`)
						.join(";"),
					children: expectedTokens(token.children),
				},
	);
}

const cells = (s: { readonly all: (locator: Locator.Locator) => ReadonlyArray<Locator.Node> }) => {
	const [xml, json] = s.all(Locator.tag("p"));
	if (xml === undefined || json === undefined) throw new Error("the host draws two cells");
	return { xml, json };
};

describe("XmlLine and JsonLine", () => {
	it.effect("scene: a dense chip line draws every keyed span, byte-exact", () =>
		Effect.gen(function* () {
			// The tokens of one tag hold several spans; each sibling list is keyed
			// by position, so a line with many chips draws without a key clash.
			const line = "<a>`x` {{v}} `y` plain {{tool:z}} tail</a> mid `q` {{w}} end";
			const s = yield* HtmlScene.make(HighlightHost, { line });
			expect(Locator.textOf(cells(s).xml)).toBe(line);
		}),
	);

	it.effect("scene: the drawn DOM is the token tree: tags, attributes, styles and text", () =>
		Effect.gen(function* () {
			for (const line of [
				'  <purpose audience="engineer">Use {{topic}} and {{tool:search}}</purpose>',
				"    Use `place_sticky` before `commit`, never after.",
				"<fragment",
				'  name="value"',
				"/>",
				"",
			]) {
				const s = yield* HtmlScene.make(HighlightHost, { line });
				expect(drawnTokens(cells(s).xml)).toEqual(expectedTokens(tokenizeXmlLine(line)));
			}
		}),
	);

	it.effect("scene: JSON lines draw data-json-token spans; other lines draw nothing", () =>
		Effect.gen(function* () {
			const line = '    "nested": [true, 1.5e3, null]';
			const s = yield* HtmlScene.make(HighlightHost, { line });
			const { json } = cells(s);
			expect(Locator.textOf(json)).toBe(line);
			expect(drawnTokens(json)).toEqual(expectedTokens(tokenizeJsonLine(line) ?? []));
			expect(
				Locator.all(json, Locator.attr("data-json-token")).map((node) => node.attrs?.["data-json-token"]),
			).toEqual(["key", "punctuation", "punctuation", "literal", "punctuation", "number", "punctuation", "literal", "punctuation"]);

			const prose = yield* HtmlScene.make(HighlightHost, { line: "plain prose" });
			expect(cells(prose).json.children ?? []).toEqual([]);
		}),
	);
});
