// Slice: quiet wayfinding column — one row per top-level section (and one
// indented row per depth-1 container inside it), names only: the column is a
// map of the document, and numeric/sparkline chrome pulled it toward being a
// chart. The active row tracks scroll position; click scrolls the editor to
// the section. Derived from the shared line model — purely presentational,
// never touches rendered text, hashes, or saves.
//
// The column is a margin of the document, not a pane rail: it shares the
// editor's background, type, and line grid, so a row occupies exactly one
// editor line and the first row sits on the buffer's first line. Nothing in
// it draws a border; spacing and the shared hairline do the separation.
import type { Html } from "@effect/ui/html";
import cn from "classnames";

import type { XmlLine } from "../../../document/render/line-model";
import { EDITOR_COLORS, EDITOR_METRICS } from "../../surface/editor-surface";

export interface OutlineSection {
	/** Row index (in the line model) of the section's opening tag. */
	row: number;
	/** Owning node id — stable identity for keys across edits. */
	nodeId: string;
	/** The section's `name` attribute when present, else its bare tag name. */
	label: string;
	/** Nesting depth of the open tag: 0 = landmark, 1 = indented child. */
	depth: number;
}

/** One editor line per row, never below a comfortable pointer target. */
const ROW_HEIGHT = `max(22px, ${EDITOR_METRICS.lineHeight})`;

/**
 * Wayfinding label for one open-tag line. A tag like `<phase name="plan">`
 * is named by its `name` attribute — five phases all labeled "phase" is no
 * map — falling back to the bare tag; non-section containers (example,
 * context usage) read the leading word out of their rendered tag text.
 */
export function outlineSectionLabel(line: XmlLine): string {
	const node = line.node;
	if (node.type === "section") {
		const name = node.attrs?.name;
		if (name !== null && name !== undefined) {
			const text = String(name).trim();
			if (text.length > 0) return text;
		}
		return node.tag;
	}
	return (
		line.text
			.trim()
			.replace(/^<\/?/, "")
			.replace(/\/?>$/, "")
			.split(/\s+/)[0] ?? ""
	);
}

/**
 * The outline column. `activeRow` is the row of the section at the top of the
 * viewport. A click on an entry sends `onSelect(section)`, and a click on the
 * column around the entries reaches nothing behind it.
 */
export const SectionOutline = <M>(
	h: Html.H<M>,
	{
		sections,
		activeRow,
		onSelect,
	}: {
		readonly sections: ReadonlyArray<OutlineSection>;
		readonly activeRow: number | null;
		readonly onSelect: (section: OutlineSection) => M;
	},
) =>
	h.nav
		.attr("aria-label", "Prompt sections")
		.class(
			"flex w-48 shrink-0 flex-col overflow-y-auto overscroll-contain pb-4 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-transparent [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar]:w-1.5 hover:[&::-webkit-scrollbar-thumb]:bg-foreground/15",
		)
		.style({
			background: EDITOR_COLORS.bg,
			borderLeft: `var(--ds-border-width-hairline) solid ${EDITOR_COLORS.guide}`,
			// Matches the buffer's top padding, so outline row 1 and editor
			// line 1 share a band.
			paddingTop: EDITOR_METRICS.lineHeight,
			fontFamily: EDITOR_METRICS.fontFamily,
			// Published as a variable because the wash is applied by a
			// Tailwind hover/focus utility on the rows below.
			"--prompt-outline-hover": EDITOR_COLORS.hoverBg,
		})
		// The column's own click stops here (React stopped its propagation).
		.on("click", () => undefined)
		.children(
			...sections.map((section) => {
				const active = section.row === activeRow;
				return h.button
					.key(`${section.nodeId}:${section.row}`)
					.attr("type", "button")
					.on("click", onSelect(section))
					.attr("aria-current", active ? "location" : undefined)
					.class(
						cn(
							"relative flex shrink-0 items-center gap-2 pr-3 text-left text-[length:var(--ds-font-size-ui-2xs)] leading-none transition-colors",
							"hover:bg-[var(--prompt-outline-hover)] focus-visible:bg-[var(--prompt-outline-hover)] focus-visible:outline-none",
							section.depth > 0 ? "pl-6" : "pl-3",
							active ? "text-foreground" : "text-muted-foreground/70 hover:text-foreground",
						),
					)
					.style({ height: ROW_HEIGHT })
					.attr("title", `<${section.label}>`)
					.children(
						// Sits ON the column's hairline rather than beside it: the
						// rule turns accent for this row instead of doubling.
						active &&
							h.span
								.attr("aria-hidden", "true")
								.class("absolute inset-y-0 -left-px w-0.5")
								.style({ background: EDITOR_COLORS.selectionAccent }),
						h.span.class("min-w-0 flex-initial truncate").children(section.label),
					);
			}),
		);
