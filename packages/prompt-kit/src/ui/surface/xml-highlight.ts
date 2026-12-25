/**
 * Single source of truth for XML/Markdown syntax coloring shared by the
 * read-only Raw prompt view and the editable Agent XML flow.
 *
 * Syntax roles are prompt-scoped CSS variables with balanced fallbacks. The
 * leading indentation remains real text in the DOM (so copy/paste and the
 * renderer string are unchanged), while an inline-block gives each two-space
 * nesting level the rail-controlled visual indent width.
 *
 * `tokenizeXmlLine` is the pure highlighter: it returns the token tree.
 * `XmlLine` draws that tree in an Effect UI view.
 */
import type { Html } from "@effect/ui/html";

import { EDITOR_COLORS, promptEditorIndentForSpaces } from "./editor-surface";
import { HighlightTokens, type HighlightKind, type HighlightSpan, type HighlightToken } from "./highlight-tokens";

const TAG_REGEX =
	/<\/?([a-zA-Z_][\w_-]*)((?:\s+[a-zA-Z_][\w_-]*(?:=(?:'[^']*'|"[^"]*"|[^\s>]*))?)*)\s*(\/)?>/g;
const ATTR_REGEX = /([a-zA-Z_][\w_-]*)(?:=('[^']*'|"[^"]*"|[^\s>]*))?/g;
// Inline reading cues inside content: {{variable}} / {{ns:reference}} tokens
// (group 1) and `backtick` code spans (group 2).
const INLINE_TOKEN_REGEX = /\{\{([^{}]+)\}\}|`([^`]+)`/g;

// Backtick ticks dim to half strength only while chips are visible: the same
// chip-opacity token that paints the chip drives the ticks, so a host that
// zeroes it (classic preset) gets plain full-opacity text back. Any working
// chip opacity (≥ 0.005) saturates the clamp at the designed 0.5 dim.
const TICK_OPACITY =
	"calc(1 - clamp(0, var(--prompt-editor-inline-chip-opacity, 0.08) * 100, 0.5))";

const TAG_NAME_STYLE = {
	color: EDITOR_COLORS.syntaxTag,
	fontWeight: "var(--prompt-editor-tag-weight, 500)",
} as const;

const span = (
	kind: HighlightKind,
	children: ReadonlyArray<HighlightToken>,
	style?: Readonly<Record<string, string>>,
	attrs?: Readonly<Record<string, string>>,
): HighlightSpan => ({ tag: "span", kind, style, attrs, children });

const colored = (kind: HighlightKind, color: string, children: ReadonlyArray<HighlightToken>) =>
	span(kind, children, { color });

/** The leading-space span both highlighters draw: real spaces at the rail's indent width. */
export const indentSpan = (leading: string, attrs?: Readonly<Record<string, string>>): HighlightSpan =>
	span(
		"indent",
		[leading],
		{
			display: "inline-block",
			width: promptEditorIndentForSpaces(leading.length),
			overflow: "hidden",
			verticalAlign: "bottom",
			whiteSpace: "pre",
		},
		attrs,
	);

/** True when the text contains at least one XML-ish tag worth highlighting. */
export function hasXmlTags(content: string | null | undefined): boolean {
	return content ? /<\/?[a-zA-Z_][\w_-]*/.test(content) : false;
}

// Lines repeat across renders (every keystroke re-renders the unchanged
// lines), so tokens are kept by line. The cache is cleared when it fills.
const XML_CACHE_LIMIT = 4000;
const xmlCache = new Map<string, ReadonlyArray<HighlightToken>>();

/**
 * Highlight one rendered XML/Markdown line as tokens. Plain content,
 * variables, and references are handled too, so callers can use this
 * unconditionally. The tokens' text is the line, byte for byte.
 */
export function tokenizeXmlLine(line: string): ReadonlyArray<HighlightToken> {
	const cached = xmlCache.get(line);
	if (cached) return cached;
	const tokens = computeXmlTokens(line);
	if (xmlCache.size >= XML_CACHE_LIMIT) xmlCache.clear();
	xmlCache.set(line, tokens);
	return tokens;
}

/** Draws one highlighted XML/Markdown line, as the children of the caller's element. */
export const XmlLine = <M>(h: Html.H<M>, line: string) => HighlightTokens(h, tokenizeXmlLine(line));

function computeXmlTokens(line: string): ReadonlyArray<HighlightToken> {
	const leading = line.match(/^ */)?.[0] ?? "";
	const body = line.slice(leading.length);
	const result: Array<HighlightToken> = [];

	if (leading.length > 0) result.push(indentSpan(leading, { "aria-hidden": "true" }));

	const fragmentOpen = body.match(/^<([a-zA-Z_][\w_-]*)$/);
	if (fragmentOpen) {
		result.push(
			colored("punctuation", EDITOR_COLORS.syntaxPunctuation, [
				"<",
				span("tag-name", [fragmentOpen[1] ?? ""], TAG_NAME_STYLE),
			]),
		);
		return result;
	}
	if (body === "/>") {
		result.push(colored("punctuation", EDITOR_COLORS.syntaxPunctuation, ["/>"]));
		return result;
	}
	const fragmentAttribute = body.match(/^([a-zA-Z_:][\w:.-]*)(\s*=\s*)(["'][\s\S]*["'])$/);
	if (fragmentAttribute) {
		result.push(
			colored("attribute-name", EDITOR_COLORS.syntaxAttribute, [fragmentAttribute[1] ?? ""]),
			colored("punctuation", EDITOR_COLORS.syntaxPunctuation, [fragmentAttribute[2] ?? ""]),
			colored("attribute-value", EDITOR_COLORS.syntaxValue, [fragmentAttribute[3] ?? ""]),
		);
		return result;
	}

	const tagRegex = new RegExp(TAG_REGEX.source, TAG_REGEX.flags);
	let lastIndex = 0;
	let match: RegExpExecArray | null;

	while ((match = tagRegex.exec(body)) !== null) {
		if (match.index > lastIndex) {
			result.push(...inlineTokens(body.slice(lastIndex, match.index)));
		}

		const fullMatch = match[0];
		const tagName = match[1] ?? "";
		const attributes = match[2] ?? "";
		const isClosing = fullMatch.startsWith("</");
		const open = isClosing ? "</" : "<";
		// What follows the attributes: spaces and the slash of a self-closing tag.
		const tail = fullMatch.slice(open.length + tagName.length + attributes.length, -1);
		const formattedAttributes: Array<HighlightToken> = [];

		if (attributes.trim()) {
			const attrRegex = new RegExp(ATTR_REGEX.source, ATTR_REGEX.flags);
			let attrMatch: RegExpExecArray | null;
			let attrEnd = 0;
			while ((attrMatch = attrRegex.exec(attributes)) !== null) {
				const attrName = attrMatch[1] ?? "";
				const attrValue = attrMatch[2];
				const gap = attributes.slice(attrEnd, attrMatch.index);
				attrEnd = attrMatch.index + attrMatch[0].length;
				formattedAttributes.push(
					span("attribute", [
						...(gap ? [gap] : []),
						colored("attribute-name", EDITOR_COLORS.syntaxAttribute, [attrName]),
						...(attrValue === undefined
							? []
							: [colored("punctuation", EDITOR_COLORS.syntaxPunctuation, ["="])]),
						...(attrValue ? [colored("attribute-value", EDITOR_COLORS.syntaxValue, [attrValue])] : []),
					]),
				);
			}
			if (attrEnd < attributes.length) formattedAttributes.push(attributes.slice(attrEnd));
		}

		result.push(
			colored("punctuation", EDITOR_COLORS.syntaxPunctuation, [
				open,
				span("tag-name", [tagName], TAG_NAME_STYLE),
				...formattedAttributes,
				...(tail ? [tail] : []),
				">",
			]),
		);
		lastIndex = match.index + fullMatch.length;
	}

	if (lastIndex < body.length) {
		result.push(...inlineTokens(body.slice(lastIndex)));
	}

	return result.length === 0 ? [span("text", line === "" ? [] : [line])] : result;
}

function inlineTokens(text: string): Array<HighlightToken> {
	const result: Array<HighlightToken> = [];
	const tokenRegex = new RegExp(INLINE_TOKEN_REGEX.source, INLINE_TOKEN_REGEX.flags);
	let lastIndex = 0;
	let match: RegExpExecArray | null;

	while ((match = tokenRegex.exec(text)) !== null) {
		if (match.index > lastIndex) {
			result.push(span("text", [text.slice(lastIndex, match.index)]));
		}
		if (match[2] !== undefined) {
			// `code` span: the ticks AND the inner text stay in the DOM byte-for-
			// byte; the chip is paint only. Horizontal padding is cancelled by an
			// equal negative margin so the mono column grid never shifts, and the
			// ticks dim inside the chip instead of leaving the text.
			result.push(
				span(
					"code",
					[span("code-tick", ["`"], { opacity: TICK_OPACITY }), match[2], span("code-tick", ["`"], { opacity: TICK_OPACITY })],
					{
						color: EDITOR_COLORS.inlineCode,
						background: EDITOR_COLORS.inlineChipBg,
						borderRadius: "var(--ds-radius-base)",
						padding: "1px var(--ds-space-0-5)",
						marginInline: "calc(var(--ds-space-0-5) * -1)",
					},
				),
			);
		} else if (match[1]?.includes(":")) {
			result.push(colored("reference", EDITOR_COLORS.syntaxReference, [match[0]]));
		} else {
			result.push(
				span("variable", [match[0]], {
					color: EDITOR_COLORS.syntaxVariable,
					// Template variables get a chip tinted from their own ink; the
					// host dials it with one opacity token.
					background:
						"color-mix(in srgb, var(--prompt-editor-syntax-variable, #D9C578) calc(var(--prompt-editor-inline-chip-opacity, 0.08) * 100%), transparent)",
					borderRadius: "var(--ds-radius-base)",
					padding: "1px var(--ds-space-0-5)",
					marginInline: "calc(var(--ds-space-0-5) * -1)",
				}),
			);
		}
		lastIndex = match.index + match[0].length;
	}
	if (lastIndex < text.length) {
		result.push(span("text", [text.slice(lastIndex)]));
	}
	return result.length > 0 ? result : [span("text", [text])];
}
