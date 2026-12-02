/**
 * Color JSON-shaped lines without parsing or changing their source text.
 * `tokenizeJsonLine` is the pure highlighter; `JsonLine` draws its tokens in
 * an Effect UI view.
 */
import type { Html } from "@effect/ui/html";

import { EDITOR_COLORS } from "./editor-surface";
import { HighlightTokens, type HighlightKind, type HighlightToken } from "./highlight-tokens";
import { indentSpan } from "./xml-highlight";

type JsonKind = "key" | "string" | "punctuation" | "literal" | "number";

const JSON_COLORS: Readonly<Record<JsonKind, string>> = {
	key: EDITOR_COLORS.syntaxAttribute,
	string: EDITOR_COLORS.syntaxValue,
	punctuation: EDITOR_COLORS.syntaxPunctuation,
	literal: EDITOR_COLORS.syntaxTag,
	number: EDITOR_COLORS.inlineCode,
};

/** Tokens for a JSON-shaped line, or null when the line does not look like JSON. */
export function tokenizeJsonLine(line: string): ReadonlyArray<HighlightToken> | null {
	if (!/^\s*(?:["{}\[\]]|-?\d|true\b|false\b|null\b)/.test(line)) return null;
	const leading = line.match(/^ */)?.[0] ?? "";
	const body = line.slice(leading.length);
	const tokens = /"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b|[{}\[\],:]/g;
	const result: Array<HighlightToken> = [];
	if (leading) result.push(indentSpan(leading));
	let cursor = 0;
	for (const match of body.matchAll(tokens)) {
		const offset = match.index;
		if (offset > cursor) result.push(body.slice(cursor, offset));
		const token = match[0];
		const kind: JsonKind = token.startsWith('"')
			? /^\s*:/.test(body.slice(offset + token.length)) ? "key" : "string"
			: /^[{}\[\],:]$/.test(token) ? "punctuation"
			: /^(true|false|null)$/.test(token) ? "literal" : "number";
		result.push({
			tag: "span",
			kind: `json-${kind}` as HighlightKind,
			style: { color: JSON_COLORS[kind] },
			attrs: { "data-json-token": kind },
			children: [token],
		});
		cursor = offset + token.length;
	}
	if (cursor < body.length) result.push(body.slice(cursor));
	return result;
}

/** Draws a JSON-shaped line, or returns null when the line does not look like JSON. */
export const JsonLine = <M>(h: Html.H<M>, line: string) => {
	const tokens = tokenizeJsonLine(line);
	return tokens === null ? null : HighlightTokens(h, tokens);
};
