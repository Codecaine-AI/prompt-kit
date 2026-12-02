/**
 * The React `highlightXmlLine` that hosts imported before the flip. It draws
 * the token tree of the pure highlighter (tokenizeXmlLine) as React elements:
 * the same spans, styles and text as the React highlighter gave, so a host
 * that walks `props.children` reads the line back byte for byte.
 *
 * Wave 5 deletes this file with the mount entry.
 */
import { createElement, Fragment, type ReactNode } from "react";
import type { HighlightToken } from "../ui/surface/highlight-tokens";
import { tokenizeXmlLine } from "../ui/surface/xml-highlight";

const nodes = (tokens: ReadonlyArray<HighlightToken>): Array<ReactNode> =>
	tokens.map((token, index) =>
		typeof token === "string"
			? token
			: createElement("span", { key: index, ...token.attrs, style: token.style }, ...nodes(token.children)),
	);

/**
 * Highlight one rendered XML/Markdown line. Plain content, variables, and
 * references are handled too, so callers can use this unconditionally.
 */
export function highlightXmlLine(line: string): ReactNode {
	// An empty line is one bare span, as before.
	if (line === "") return <span>{line}</span>;
	return <Fragment>{nodes(tokenizeXmlLine(line))}</Fragment>;
}
