import type { HighlightToken } from "../../../src/ui/surface/highlight-tokens";

const escape = (text: string) =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const cssName = (name: string) =>
	name.startsWith("--") ? name : name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/**
 * Static markup of a token tree, in the form a renderer writes it: attributes,
 * then `style` as `name:value` declarations joined by `;`.
 */
export function tokensToMarkup(tokens: ReadonlyArray<HighlightToken>): string {
	return tokens
		.map((token) => {
			if (typeof token === "string") return escape(token);
			const attrs = Object.entries(token.attrs ?? {}).map(([name, value]) => ` ${name}="${escape(value)}"`);
			const style = Object.entries(token.style ?? {})
				.map(([name, value]) => `${cssName(name)}:${value}`)
				.join(";");
			if (style) attrs.push(` style="${escape(style)}"`);
			return `<${token.tag}${attrs.join("")}>${tokensToMarkup(token.children)}</${token.tag}>`;
		})
		.join("");
}

/** The text of static markup, entities decoded. */
export function textFromMarkup(markup: string): string {
	return markup
		.replace(/<[^>]+>/g, "")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&#x27;", "'")
		.replaceAll("&amp;", "&");
}
