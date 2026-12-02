// Slice: a stand-in for the editor surface's row DOM, built straight from the
// line model — for the targeting tests and browser checks, which need stamped
// rows without mounting the editor. It follows XmlRow's stamp contract: every
// row carries `data-row-index`; non-gap rows carry `data-prompt-node-id` (the
// item's own id on item rows), `data-prompt-parent-node-id` and
// `data-prompt-row-role`; the visible text sits in `[data-prompt-row-text]`.
// Display matches the surface where the targeting math cares: leading indent
// is dropped, prose and item rows show XML entities decoded, an inline tag's
// `<` and `>` are their own text nodes, and verbatim rows (code, raw, tags)
// show the model text as is.

import {
	decodeXmlEntities,
	lineRendersDecodedEntities,
	type XmlLine,
} from "../../../document/render/line-model";

/** The text nodes one decoded row displays. */
function decodedSegments(text: string): string[] {
	const segments: string[] = [];
	for (const part of text.split(/(`[^`]*`)/)) {
		if (part.length === 0) continue;
		if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
			segments.push("`", decodeXmlEntities(part.slice(1, -1)), "`");
			continue;
		}
		for (const piece of decodeXmlEntities(part).split(/([<>])/)) {
			if (piece.length > 0) segments.push(piece);
		}
	}
	return segments.filter((segment) => segment.length > 0);
}

/** Appends one stamped row per line to `container`, in line order. */
export function appendStampedRows(container: HTMLElement, lines: readonly XmlLine[]): void {
	const doc = container.ownerDocument;
	lines.forEach((line, index) => {
		const row = doc.createElement("div");
		row.setAttribute("data-row-index", String(index));
		row.setAttribute("data-prompt-row-role", line.role);
		if (line.role !== "gap") {
			row.setAttribute("data-prompt-node-id", line.itemId ?? line.nodeId);
			if (line.parentNodeId !== undefined) row.setAttribute("data-prompt-parent-node-id", line.parentNodeId);
		}
		const gutter = doc.createElement("span");
		gutter.setAttribute("aria-hidden", "true");
		gutter.textContent = String(index + 1);
		const region = doc.createElement("div");
		region.setAttribute("data-prompt-row-text", "");
		const shown = line.text.trimStart();
		const segments = lineRendersDecodedEntities(line) ? decodedSegments(shown) : shown.length > 0 ? [shown] : [];
		for (const segment of segments) region.append(doc.createTextNode(segment));
		row.append(gutter, region);
		container.append(row);
	});
}
