// Slice: the lab dock — the stack of quiet zones that lives in the document's
// right margin (VIEW · FIXTURE · OUTLINE · DETAILS · COMMENTS; the agent
// manifest moved onto the page header and HISTORY became the glass panel's
// temporary view). Zones are hairline-separated with uppercase micro-headers; the
// dock carries NO box chrome of its own in the wide layout (it is furniture in
// the margin), and degrades to a bordered right column when the lab is too
// narrow to keep a margin. Purely presentational — stateless view functions;
// the lab shell composes the zones and owns every piece of state.
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { EDITOR_COLORS } from "../../surface/editor-surface";
import type { OutlineSection } from "../../editor/buffer/SectionOutline";
import { Icon } from "../../icons";
import type { LabFixture } from "../page/StateSurface";

/**
 * The dock's view switcher vocabulary. `state` appears only when the host
 * supplies a `stateZone`; `tools` only with a `toolsZone`.
 */
export const LabView = Schema.Literals(["system", "context", "state", "tools"]);
export type LabView = typeof LabView.Type;

/** One switcher row: the view plus its estimated token count. */
export const PanelViewEntry = Schema.Struct({ id: LabView, tokens: Schema.Number });
export type PanelViewEntry = typeof PanelViewEntry.Type;

/**
 * One dock zone: micro-header (uppercase, letter-spaced, faint) over a quiet
 * body. The optional `action` rides the header's right edge in normal case —
 * the ANNOTATE toggle and the open-request count live there.
 */
export const PanelZone = <M, C extends View.Children<M>, A extends View.Children<M> = []>(
	h: Html.H<M>,
	options: {
		readonly id: string;
		readonly label: string;
		readonly action?: A | undefined;
		readonly children: C;
	},
) =>
	h.section
		.attr("data-lab-zone", options.id)
		.class("border-b border-border/60 last:border-b-0")
		.children(
			// The stamp is the ambient hook: annotate mode tints every zone
			// micro-header (and the hairlines above) toward the mode's hue from
			// one stylesheet — see AmbientWash.
			h.div
				.attr("data-lab-zone-header", "")
				.class(
					"flex items-center gap-2 pb-1.5 pt-2 text-[length:var(--ds-font-size-micro)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro)] text-muted-foreground transition-colors",
				)
				.children(
					h.span(options.label),
					options.action !== undefined &&
						h.span
							.class("ml-auto flex items-center gap-2 normal-case tracking-[var(--ds-letter-spacing-normal)]")
							.children(options.action),
				),
			h.div.class("pb-3").children(options.children),
		);

/**
 * The view switcher: a vertical list — deliberately larger and airier than
 * the outline below it, so the two lists never read as one. The active view
 * is brighter with a thin left accent; each row carries its token count
 * right-aligned in small muted text (the counts that used to ride the old
 * statusbar tabs). `rowSublines` holds per-row status lines (the system
 * row's exceptional save states).
 */
export const PanelViewSwitcher = <M>(
	h: Html.H<M>,
	options: {
		readonly views: ReadonlyArray<PanelViewEntry>;
		readonly active: LabView;
		readonly onSelect: (view: LabView) => M;
		readonly rowSublines?: Partial<Record<LabView, View.Input<M>>> | undefined;
	},
) =>
	h.div.class("flex flex-col").children(
		options.views.map((entry) => {
			const current = entry.id === options.active;
			const subline = options.rowSublines?.[entry.id];
			return h.div
				.key(entry.id)
				.class("flex flex-col")
				.children(
					h.button
						.attr("type", "button")
						.attr("data-lab-view", entry.id)
						.attr("aria-pressed", current ? "true" : "false")
						.on("click", options.onSelect(entry.id))
						.class(
							"flex w-full items-baseline gap-2 border-l py-1 pl-3 pr-1 text-left text-[length:var(--ds-font-size-ui-sm)] tracking-[var(--ds-letter-spacing-normal)] transition-colors",
							current ? "text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
						)
						.style({ borderLeftColor: current && EDITOR_COLORS.selectionAccent })
						.children(
							h.span(entry.id),
							h.span
								.class("ml-auto text-[length:var(--ds-font-size-micro)] tabular-nums text-muted-foreground/50")
								.attr("title", `Estimated tokens in the ${entry.id} view`)
								.children(entry.tokens.toLocaleString()),
						),
					subline !== undefined &&
						subline !== null &&
						subline !== false &&
						h.div
							.attr("data-lab-view-subline", entry.id)
							.class(
								"border-l border-transparent pb-1 pl-3 text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-normal)]",
							)
							.children(subline),
				);
		}),
	);

// Fixed height keeps each row's SVG rail coordinates exact.
const OUTLINE_ROW_HEIGHT = 25;
// Outer hairline x-coordinate, centered on a physical pixel.
const OUTLINE_RAIL_X0 = 4.5;
// Horizontal distance from the outer rail to the descendant rail.
const OUTLINE_RAIL_JOG = 12;
// Bend radius; set to zero for square corners.
const OUTLINE_JOG_RADIUS = 6;
// Radius of the marker on the displayed active row.
const OUTLINE_DOT_RADIUS = 2.5;
// Space before the depth-zero chevron slot.
const OUTLINE_GUTTER = 8;
// Horizontal offset added for each outline depth.
const OUTLINE_INDENT = 12;
// Inner rail x-coordinate beside active descendants.
const OUTLINE_RAIL_X1 = OUTLINE_RAIL_X0 + OUTLINE_RAIL_JOG;
// Duration of the accent window and dot sliding between rows.
const OUTLINE_MOTION_MS = 160;
// Ease-out cubic; matches the reference TOC, no overshoot.
const OUTLINE_MOTION_EASE = "cubic-bezier(0.33, 1, 0.68, 1)";

const format = (value: number) => String(Math.round(value * 1000) / 1000);

function outlineRailGeometry(depths: ReadonlyArray<number>, baseDepth: number) {
	const h = OUTLINE_ROW_HEIGHT;
	const x0 = OUTLINE_RAIL_X0;
	const x1 = OUTLINE_RAIL_X1;
	const jog = OUTLINE_RAIL_JOG;
	const radius = Math.max(0, Math.min(OUTLINE_JOG_RADIUS, jog / 2, (h / 2 - 1) / 2));
	const jogs: Array<{ rowBottom: number; direction: "out" | "in" }> = [];

	for (let position = 0; position < depths.length - 1; position++) {
		if (depths[position] !== baseDepth || (depths[position + 1] ?? baseDepth) <= baseDepth) continue;
		let lastDescendant = position + 1;
		while (lastDescendant + 1 < depths.length && (depths[lastDescendant + 1] ?? baseDepth) > baseDepth) lastDescendant++;
		jogs.push(
			{ rowBottom: (position + 1) * h, direction: "out" },
			{ rowBottom: (lastDescendant + 1) * h, direction: "in" },
		);
		position = lastDescendant;
	}

	const parts = [`M ${format(x0)} 0`];
	for (const event of jogs) {
		const yb = event.rowBottom;
		if (radius === 0) {
			parts.push(`V ${format(yb)} H ${format(event.direction === "out" ? x1 : x0)}`);
		} else if (event.direction === "out") {
			parts.push(
				`V ${format(yb - 2 * radius)}`,
				`A ${format(radius)} ${format(radius)} 0 0 0 ${format(x0 + radius)} ${format(yb - radius)}`,
				`H ${format(x1 - radius)}`,
				`A ${format(radius)} ${format(radius)} 0 0 1 ${format(x1)} ${format(yb)}`,
			);
		} else {
			parts.push(
				`V ${format(yb - 2 * radius)}`,
				`A ${format(radius)} ${format(radius)} 0 0 1 ${format(x1 - radius)} ${format(yb - radius)}`,
				`H ${format(x0 + radius)}`,
				`A ${format(radius)} ${format(radius)} 0 0 0 ${format(x0)} ${format(yb)}`,
			);
		}
	}
	parts.push(`V ${format(depths.length * h)}`);

	const extra = Math.PI * radius + jog - 4 * radius;
	const jogsAbove = (position: number) =>
		jogs.reduce((count, event) => count + (event.rowBottom <= position * h ? 1 : 0), 0);
	const top = Array.from({ length: depths.length + 1 }, (_, position) => position * h + jogsAbove(position) * extra);
	const centre = depths.map((_, position) => position * h + h / 2 + jogsAbove(position) * extra);

	return { d: parts.join(" "), total: depths.length * h + jogs.length * extra, top, centre };
}

/** React's rule for a unitless number in a style: its plain string. */
const num = (value: number) => String(value);

/**
 * Scroll-spy marks the active row; clicking a label scrolls to that section.
 * A faint hairline at X0 jogs to X1 beside every expanded top-level block's
 * visible descendants. The active block — the current row's top-level ancestor
 * plus visible descendants — is an accent dash window over that single path.
 * A dot marks the current row (or folded ancestor) and slides along the path.
 * CSS transitions animate stroke-dasharray/dashoffset using OUTLINE_MOTION_MS
 * and OUTLINE_MOTION_EASE; `reducedMotion` disables them (the host follows
 * `(prefers-reduced-motion: reduce)` with `HtmlSubscription.onMediaQuery`),
 * while visible-set changes remount the moving paths (their keys carry the
 * visible rows). OUTLINE_JOG_RADIUS=0 gives square corners.
 */
export const PanelOutlineList = <M>(
	h: Html.H<M>,
	options: {
		readonly sections: ReadonlyArray<OutlineSection>;
		readonly activeRow: number | null;
		readonly onSelect: (section: OutlineSection) => M;
		readonly collapsedIds?: ReadonlySet<string> | undefined;
		readonly onToggle?: ((section: OutlineSection) => M) | undefined;
		readonly reducedMotion?: boolean | undefined;
	},
) => {
	const { sections, activeRow, collapsedIds, onToggle } = options;
	const hiddenDepths: Array<number> = [];
	const visible = sections.map((section, index) => {
		while (hiddenDepths.length > 0 && section.depth <= (hiddenDepths[hiddenDepths.length - 1] ?? -1)) hiddenDepths.pop();
		const rowVisible = hiddenDepths.length === 0;
		const hasChildren = (sections[index + 1]?.depth ?? -1) > section.depth;
		if (hasChildren && collapsedIds?.has(section.nodeId) === true) hiddenDepths.push(section.depth);
		return rowVisible;
	});
	const activeIndex = activeRow === null ? -1 : sections.findIndex((section) => section.row === activeRow);
	const activeDepth = sections[activeIndex]?.depth ?? 0;
	let displayIndex = activeIndex >= 0 && visible[activeIndex] === true ? activeIndex : -1;
	if (activeIndex >= 0 && displayIndex < 0) {
		for (let index = activeIndex - 1; index >= 0; index--) {
			if (visible[index] === true && (sections[index]?.depth ?? Infinity) < activeDepth) {
				displayIndex = index;
				break;
			}
		}
	}
	const baseDepth = sections.reduce((minimum, section) => Math.min(minimum, section.depth), Infinity);
	let rootIndex = displayIndex;
	if (displayIndex >= 0) {
		for (let index = displayIndex; index >= 0; index--) {
			if ((sections[index]?.depth ?? Infinity) <= baseDepth) {
				rootIndex = index;
				break;
			}
		}
	}
	let lastBlockIndex = rootIndex;
	if (rootIndex >= 0) {
		const rootDepth = sections[rootIndex]?.depth ?? 0;
		for (let index = rootIndex + 1; index < sections.length; index++) {
			if ((sections[index]?.depth ?? -Infinity) <= rootDepth) break;
			if (visible[index] === true) lastBlockIndex = index;
		}
	}
	const visibleSections = sections.filter((_, index) => visible[index] === true);
	const visibleIndices = sections.flatMap((_, index) => (visible[index] === true ? [index] : []));
	const visiblePositions = new Map(visibleIndices.map((index, position) => [index, position]));
	const geometry = outlineRailGeometry(
		visibleSections.map((section) => section.depth),
		baseDepth,
	);
	const rootV = visiblePositions.get(rootIndex);
	const lastV = visiblePositions.get(lastBlockIndex);
	const displayV = visiblePositions.get(displayIndex);
	const activeStart = rootV === undefined ? 0 : (geometry.top[rootV] ?? 0);
	const activeEnd = lastV === undefined ? 0 : (geometry.top[lastV + 1] ?? 0);
	const activeLen = activeEnd - activeStart;
	const dotPos = displayV === undefined ? 0 : (geometry.centre[displayV] ?? 0);
	const railKey = visibleSections.map((section) => `${section.nodeId}:${section.row}`).join("|");
	const reduced = options.reducedMotion === true;
	const railTransition = reduced
		? "none"
		: `stroke-dasharray ${OUTLINE_MOTION_MS}ms ${OUTLINE_MOTION_EASE}, stroke-dashoffset ${OUTLINE_MOTION_MS}ms ${OUTLINE_MOTION_EASE}`;
	const dotTransition = reduced ? "none" : `stroke-dashoffset ${OUTLINE_MOTION_MS}ms ${OUTLINE_MOTION_EASE}`;
	const total = format(geometry.total);

	return h.nav
		.attr("aria-label", "Document outline")
		.class("relative flex flex-col")
		.children(
			visibleIndices.length > 0 &&
				h.svg
					.attrs({
						"aria-hidden": "true",
						class: "pointer-events-none absolute left-0 top-0 overflow-visible",
						width: num(OUTLINE_RAIL_X1 + OUTLINE_DOT_RADIUS + 2),
						height: num(visibleIndices.length * OUTLINE_ROW_HEIGHT),
						"shape-rendering": "geometricPrecision",
					})
					.children(
						h.path.key("rail").attrs({
							d: geometry.d,
							fill: "none",
							stroke: EDITOR_COLORS.guide,
							"stroke-width": "1",
							"stroke-linecap": "butt",
						}),
						displayIndex >= 0 &&
							// Remount moving paths when collapse/expand changes the visible geometry.
							h.path
								.key(`accent:${railKey}`)
								.attrs({
									d: geometry.d,
									fill: "none",
									stroke: EDITOR_COLORS.selectionAccent,
									"stroke-width": "1",
									"stroke-linecap": "butt",
									pathLength: total,
								})
								.style({
									strokeDasharray: `${activeLen} ${geometry.total}`,
									strokeDashoffset: num(-activeStart),
									transition: railTransition,
								}),
						displayIndex >= 0 &&
							h.path
								.key(`dot:${railKey}`)
								.attrs({
									d: geometry.d,
									fill: "none",
									stroke: EDITOR_COLORS.selectionAccent,
									"stroke-width": num(2 * OUTLINE_DOT_RADIUS),
									"stroke-linecap": "round",
									pathLength: total,
								})
								.style({
									strokeDasharray: `0 ${geometry.total}`,
									strokeDashoffset: num(-dotPos),
									transition: dotTransition,
								}),
					),
			sections.map((section, index) => {
				const hidden = visible[index] !== true;
				const hasChildren = (sections[index + 1]?.depth ?? -1) > section.depth;
				const collapsed = hasChildren && collapsedIds?.has(section.nodeId) === true;
				const current = section.row === activeRow;
				// A folded parent still indicates that the current section is inside it.
				let containsActive = false;
				if (collapsed && activeRow !== null) {
					for (let i = index + 1; i < sections.length && (sections[i]?.depth ?? -Infinity) > section.depth; i++) {
						if (sections[i]?.row === activeRow) containsActive = true;
					}
				}
				return h.div
					.key(`${section.nodeId}:${section.row}`)
					.attr("hidden", hidden ? "" : undefined)
					.attr("data-lab-outline-row", section.nodeId)
					.class("relative items-center")
					.style({
						display: hidden ? "none" : "flex",
						height: `${OUTLINE_ROW_HEIGHT}px`,
						paddingLeft: `${OUTLINE_GUTTER + section.depth * OUTLINE_INDENT}px`,
					})
					.children(
						hasChildren && onToggle !== undefined
							? h.button
									.attr("type", "button")
									.attr("aria-label", `Toggle ${section.label}`)
									.attr("aria-expanded", collapsed ? "false" : "true")
									.on("click", onToggle(section))
									.class(
										"flex h-6 w-4 shrink-0 items-center justify-center text-muted-foreground/50 transition-colors hover:text-foreground",
									)
									.children(
										Icon(h, "ChevronDown", { size: 12 }).style({ transform: collapsed && "rotate(-90deg)" }),
									)
							: h.span.attr("aria-hidden", "true").class("w-4 shrink-0"),
						h.button
							.attr("type", "button")
							.on("click", options.onSelect(section))
							.attr("aria-current", current ? "location" : undefined)
							.attr("title", `<${section.label}>${containsActive ? " (contains current section)" : ""}`)
							.class(
								"min-w-0 flex-1 truncate rounded-[var(--ds-radius-base)] py-1 pr-1 text-left text-[length:var(--ds-font-size-ui-2xs)] leading-[var(--ds-space-4)] transition-colors hover:bg-foreground/5",
								index === displayIndex ? "text-foreground" : "text-muted-foreground hover:text-foreground",
							)
							.style(reduced ? { transition: "none" } : { transitionDuration: `${OUTLINE_MOTION_MS}ms` })
							.children(section.label),
					);
			}),
		);
};

/**
 * The FIXTURE list for the state view: selectable, the active fixture marked
 * with the same left accent the switcher uses.
 */
export const PanelFixtureList = <M>(
	h: Html.H<M>,
	options: {
		readonly fixtures: ReadonlyArray<LabFixture>;
		readonly activeFixtureId: string | null;
		readonly onSelect: (id: string) => M;
	},
) =>
	options.fixtures.length === 0
		? h.p
				.class(
					"pl-3 text-[length:var(--ds-font-size-ui-2xs)] leading-[var(--ds-line-height-reading)] text-muted-foreground/60",
				)
				.children("No fixtures.")
		: h.div.class("flex flex-col").children(
				options.fixtures.map((fixture) => {
					const current = fixture.id === options.activeFixtureId;
					return h.button
						.key(fixture.id)
						.attr("type", "button")
						.attr("data-lab-fixture", fixture.id)
						.attr("aria-pressed", current ? "true" : "false")
						.on("click", options.onSelect(fixture.id))
						.class(
							"border-l py-0.5 pl-3 pr-2 text-left text-[length:var(--ds-font-size-ui-xs)] transition-colors",
							current ? "text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
						)
						.style({ borderLeftColor: current && EDITOR_COLORS.selectionAccent })
						.children(h.span.class("block truncate").children(fixture.label));
				}),
			);
