/**
 * The React highlightXmlLine draws the pure highlighter's tokens. These
 * checks hold it to the React highlighter it replaced (the oracle below is
 * that implementation, verbatim): the same markup for every line shape, and
 * the same tree for a host that walks `props.children`, as trace-viewer's
 * DocFigure does.
 */
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EDITOR_COLORS, promptEditorIndentForSpaces } from "../ui/surface/editor-surface";
import { highlightXmlLine } from "./highlightXmlLine";

// ---------------------------------------------------------------------------
// The oracle: the React highlighter before the flip
// (git 28f2330:packages/prompt-kit/src/ui/surface/xml-highlight.tsx).
// ---------------------------------------------------------------------------

const TAG_REGEX =
	/<\/?([a-zA-Z_][\w_-]*)((?:\s+[a-zA-Z_][\w_-]*(?:=(?:'[^']*'|"[^"]*"|[^\s>]*))?)*)\s*(\/)?>/g;
const ATTR_REGEX = /([a-zA-Z_][\w_-]*)(?:=('[^']*'|"[^"]*"|[^\s>]*))?/g;
const INLINE_TOKEN_REGEX = /\{\{([^{}]+)\}\}|`([^`]+)`/g;
const TICK_OPACITY =
	"calc(1 - clamp(0, var(--prompt-editor-inline-chip-opacity, 0.08) * 100, 0.5))";

function oracleHighlightXmlLine(line: string): React.ReactNode {
	const leading = line.match(/^ */)?.[0] ?? "";
	const body = line.slice(leading.length);
	const result: React.ReactNode[] = [];
	let keyIndex = 0;

	if (leading.length > 0) {
		result.push(
			<span
				key={keyIndex++}
				aria-hidden="true"
				style={{
					display: "inline-block",
					width: promptEditorIndentForSpaces(leading.length),
					overflow: "hidden",
					verticalAlign: "bottom",
					whiteSpace: "pre",
				}}
			>
				{leading}
			</span>,
		);
	}

	const fragmentOpen = body.match(/^<([a-zA-Z_][\w_-]*)$/);
	if (fragmentOpen) {
		result.push(
			<span key={keyIndex} style={{ color: EDITOR_COLORS.syntaxPunctuation }}>
				{"<"}
				<span style={{ color: EDITOR_COLORS.syntaxTag, fontWeight: "var(--prompt-editor-tag-weight, 500)" }}>
					{fragmentOpen[1]}
				</span>
			</span>,
		);
		return <>{result}</>;
	}
	if (body === "/>") {
		result.push(
			<span key={keyIndex} style={{ color: EDITOR_COLORS.syntaxPunctuation }}>
				/&gt;
			</span>,
		);
		return <>{result}</>;
	}
	const fragmentAttribute = body.match(
		/^([a-zA-Z_:][\w:.-]*)(\s*=\s*)(["'][\s\S]*["'])$/,
	);
	if (fragmentAttribute) {
		result.push(
			<span key={keyIndex++} style={{ color: EDITOR_COLORS.syntaxAttribute }}>
				{fragmentAttribute[1]}
			</span>,
			<span key={keyIndex++} style={{ color: EDITOR_COLORS.syntaxPunctuation }}>
				{fragmentAttribute[2]}
			</span>,
			<span key={keyIndex} style={{ color: EDITOR_COLORS.syntaxValue }}>
				{fragmentAttribute[3]}
			</span>,
		);
		return <>{result}</>;
	}

	const tagRegex = new RegExp(TAG_REGEX.source, TAG_REGEX.flags);
	let lastIndex = 0;
	let match: RegExpExecArray | null;

	while ((match = tagRegex.exec(body)) !== null) {
		if (match.index > lastIndex) {
			result.push(...oracleInlineTokens(body.slice(lastIndex, match.index), keyIndex));
			keyIndex += countInlinePieces(body.slice(lastIndex, match.index));
		}

		const fullMatch = match[0];
		const tagName = match[1];
		const attributes = match[2] || "";
		const isClosing = fullMatch.startsWith("</");
		const isSelfClosing = fullMatch.endsWith("/>");
		const formattedAttributes: React.ReactNode[] = [];

		if (attributes.trim()) {
			const attrRegex = new RegExp(ATTR_REGEX.source, ATTR_REGEX.flags);
			let attrMatch: RegExpExecArray | null;
			while ((attrMatch = attrRegex.exec(attributes)) !== null) {
				const attrName = attrMatch[1];
				const attrValue = attrMatch[2];
				formattedAttributes.push(
					<span key={keyIndex++}>
						{" "}
						<span style={{ color: EDITOR_COLORS.syntaxAttribute }}>
							{attrName}
						</span>
						{attrValue && (
							<>
								<span style={{ color: EDITOR_COLORS.syntaxPunctuation }}>
									=
								</span>
								<span style={{ color: EDITOR_COLORS.syntaxValue }}>
									{attrValue}
								</span>
							</>
						)}
					</span>,
				);
			}
		}

		result.push(
			<span key={keyIndex++} style={{ color: EDITOR_COLORS.syntaxPunctuation }}>
				{"<"}
				{isClosing && "/"}
				<span style={{ color: EDITOR_COLORS.syntaxTag, fontWeight: "var(--prompt-editor-tag-weight, 500)" }}>
					{tagName}
				</span>
				{formattedAttributes}
				{isSelfClosing && " /"}
				{">"}
			</span>,
		);
		lastIndex = match.index + fullMatch.length;
	}

	if (lastIndex < body.length) {
		result.push(...oracleInlineTokens(body.slice(lastIndex), keyIndex));
	}

	return result.length === 0 ? <span>{line}</span> : <>{result}</>;
}

function oracleInlineTokens(text: string, firstKey: number): React.ReactNode[] {
	const result: React.ReactNode[] = [];
	const tokenRegex = new RegExp(INLINE_TOKEN_REGEX.source, INLINE_TOKEN_REGEX.flags);
	let key = firstKey;
	let lastIndex = 0;
	let match: RegExpExecArray | null;

	while ((match = tokenRegex.exec(text)) !== null) {
		if (match.index > lastIndex) {
			result.push(<span key={key++}>{text.slice(lastIndex, match.index)}</span>);
		}
		if (match[2] !== undefined) {
			result.push(
				<span
					key={key++}
					style={{
						color: EDITOR_COLORS.inlineCode,
						background: EDITOR_COLORS.inlineChipBg,
						borderRadius: "var(--ds-radius-base)",
						padding: "1px var(--ds-space-0-5)",
						marginInline: "calc(var(--ds-space-0-5) * -1)",
					}}
				>
					<span style={{ opacity: TICK_OPACITY }}>`</span>
					{match[2]}
					<span style={{ opacity: TICK_OPACITY }}>`</span>
				</span>,
			);
		} else {
			const isReference = match[1]?.includes(":");
			result.push(
				<span
					key={key++}
					style={
						isReference
							? { color: EDITOR_COLORS.syntaxReference }
							: {
									color: EDITOR_COLORS.syntaxVariable,
									background: `color-mix(in srgb, var(--prompt-editor-syntax-variable, #D9C578) calc(var(--prompt-editor-inline-chip-opacity, 0.08) * 100%), transparent)`,
									borderRadius: "var(--ds-radius-base)",
									padding: "1px var(--ds-space-0-5)",
									marginInline: "calc(var(--ds-space-0-5) * -1)",
								}
					}
				>
					{match[0]}
				</span>,
			);
		}
		lastIndex = match.index + match[0].length;
	}
	if (lastIndex < text.length) {
		result.push(<span key={key++}>{text.slice(lastIndex)}</span>);
	}
	return result.length > 0 ? result : [<span key={key}>{text}</span>];
}

function countInlinePieces(text: string): number {
	const matches = text.match(INLINE_TOKEN_REGEX)?.length ?? 0;
	return Math.max(1, matches * 2 + 1);
}

// ---------------------------------------------------------------------------
// What a host that walks the tree sees
// ---------------------------------------------------------------------------

type Walked = string | { readonly type: unknown; readonly style: unknown; readonly ariaHidden: unknown; readonly children: ReadonlyArray<Walked> };

/**
 * The tree as a `props.children` walker reads it: fragments and arrays are
 * flattened, `false`/`null`/`undefined` holes are dropped, and neighbouring
 * strings are one string, since React writes them as one run of text.
 */
function walk(node: ReactNode): Array<Walked> {
	const out: Array<Walked> = [];
	const push = (item: Walked) => {
		const last = out[out.length - 1];
		if (typeof item === "string" && typeof last === "string") out[out.length - 1] = last + item;
		else if (item !== "") out.push(item);
	};
	const visit = (value: ReactNode) => {
		if (typeof value === "string" || typeof value === "number") return push(String(value));
		if (Array.isArray(value)) return value.forEach(visit);
		if (!isValidElement(value)) return;
		const element = value as ReactElement<{ children?: ReactNode; style?: unknown; "aria-hidden"?: unknown }>;
		if (typeof element.type !== "string") return visit(element.props.children);
		push({
			type: element.type,
			style: element.props.style,
			ariaHidden: element.props["aria-hidden"],
			children: walk(element.props.children),
		});
	};
	visit(node);
	return out;
}

/** trace-viewer's DocFigure reads the line back from the tree with this walk. */
function reactNodeText(node: ReactNode): string {
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(reactNodeText).join("");
	if (isValidElement<{ children?: ReactNode }>(node)) return reactNodeText(node.props.children);
	return "";
}

const LINES: ReadonlyArray<readonly [name: string, line: string]> = [
	["an empty line", ""],
	["plain text", "Answer in one sentence."],
	["indented text", "    Keep it short."],
	["an open tag", "<rules>"],
	["an indented open tag with attributes", '  <rule id="r1" kind=\'hard\' on>'],
	["a closing tag", "</rules>"],
	["a self-closing tag", '<tool name="search" />'],
	["a self-closing tag with no space", "<br/>"],
	["a tag with text on both sides", "before <b>bold</b> after"],
	["a fragment open", "    <tool"],
	["a fragment close", "    />"],
	["an attribute fragment", '        name="search the web"'],
	["an attribute fragment with spaced equals", "description = 'a b'"],
	["a variable", "Hello {{user_name}}, welcome."],
	["a reference", "See {{state:plan}} first."],
	["a code span", "Call `run()` twice."],
	["mixed inline cues", "  Use `x` with {{a}} and {{ns:b}} in <i>text</i> end"],
	["entities and angle brackets in text", "a < b && c > d"],
	["only spaces", "   "],
];

describe("highlightXmlLine (React)", () => {
	it.each(LINES)("draws %s with the markup of the React highlighter", (_name, line) => {
		expect(renderToStaticMarkup(highlightXmlLine(line))).toBe(renderToStaticMarkup(oracleHighlightXmlLine(line)));
	});

	it.each(LINES)("gives a tree walker %s as the React highlighter did", (_name, line) => {
		const tree = highlightXmlLine(line);
		// Each span, its inline style and its children, in order.
		expect(walk(tree)).toEqual(walk(oracleHighlightXmlLine(line)));
		// DocFigure keeps the highlighted line only when its text is the line.
		expect(reactNodeText(tree)).toBe(reactNodeText(oracleHighlightXmlLine(line)));
	});

	it("keeps the line's text byte for byte, except where the React highlighter normalized a tag", () => {
		for (const [, line] of LINES) {
			const expected = line === "<br/>" ? "<br />" : line;
			expect(reactNodeText(highlightXmlLine(line))).toBe(expected);
		}
	});

	it("returns one bare span for an empty line and a fragment of keyed spans otherwise", () => {
		const empty = highlightXmlLine("") as ReactElement<{ children?: ReactNode }>;
		expect(empty.type).toBe("span");
		expect(empty.props.children).toBe("");
		const filled = highlightXmlLine("  <a>x</a>") as ReactElement<{ children?: ReactNode }>;
		expect(typeof filled.type).not.toBe("string");
		const children = filled.props.children as Array<ReactElement>;
		expect(children.map((child) => child.type)).toEqual(["span", "span", "span", "span"]);
		expect(new Set(children.map((child) => child.key)).size).toBe(children.length);
	});
});
