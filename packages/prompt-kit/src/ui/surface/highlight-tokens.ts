/**
 * The token tree a syntax highlighter returns, and the view function that
 * draws it. A highlighter is pure: it returns text and spans, and every span
 * carries the whole of its DOM (tag, inline style, attributes, children), so
 * any renderer draws the same markup from it. The text of the tree, read in
 * order, is the input line byte for byte.
 */
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

/** What a span marks. Renderers draw from `style` and `attrs`; `kind` names the role for tests and tools. */
export type HighlightKind =
	| "indent"
	| "punctuation"
	| "tag-name"
	| "attribute"
	| "attribute-name"
	| "attribute-value"
	| "text"
	| "code"
	| "code-tick"
	| "variable"
	| "reference"
	| "json-key"
	| "json-string"
	| "json-punctuation"
	| "json-literal"
	| "json-number";

export interface HighlightSpan {
	/** Always a `span`. */
	readonly tag: "span";
	readonly kind: HighlightKind;
	/** Inline CSS with camelCase names, as a React `style` or an Effect UI `.style(...)` takes it. */
	readonly style?: Readonly<Record<string, string>> | undefined;
	/** Other attributes, such as `aria-hidden` and `data-json-token`. */
	readonly attrs?: Readonly<Record<string, string>> | undefined;
	readonly children: ReadonlyArray<HighlightToken>;
}

/** A text run or a span. */
export type HighlightToken = string | HighlightSpan;

/** The text of tokens, in order. */
export function highlightTokensText(tokens: ReadonlyArray<HighlightToken>): string {
	let text = "";
	for (const token of tokens) {
		text += typeof token === "string" ? token : highlightTokensText(token.children);
	}
	return text;
}

const Span = <M>(h: Html.H<M>, span: HighlightSpan) =>
	h.span
		.attrs(span.attrs ?? {})
		.style((span.style ?? {}) as Html.Style)
		.children(HighlightTokens(h, span.children));

/** Draws tokens as the children of an element: `h.td.children(HighlightTokens(h, tokens))`. */
export const HighlightTokens = <M>(
	h: Html.H<M>,
	tokens: ReadonlyArray<HighlightToken>,
): ReadonlyArray<View.Content<M> | string> =>
	tokens.map((token, index) =>
		typeof token === "string" ? token : Span(h, token).key(String(index)),
	);
