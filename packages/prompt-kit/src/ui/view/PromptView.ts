/**
 * Read-only prompt rendering: the same gutter, highlighting, and indentation
 * as the editable buffer, with no interaction.
 */
import { Component, Mount } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";

import { promptStyleVars } from "../style/prompt-style-settings";
import { promptStyleSettingsStream } from "../style/prompt-style-store";
import {
	EDITOR_COLORS,
	EDITOR_METRICS,
	PROMPT_EDITOR_COLLAPSED_GUTTER_WIDTH,
	PROMPT_EDITOR_ROOT_CLASS,
	promptEditorGutterWidth,
	promptEditorIndentForDepth,
} from "../surface/editor-surface";
import { JsonLine } from "../surface/json-highlight";
import { XmlLine } from "../surface/xml-highlight";
import {
	classifyRenderedLines,
	collapseRenderedGapRuns,
	renderedLineBaseSpaces,
	type RenderedDisplayLine,
	type RenderedLineInfo,
} from "./rendered-line-model";

const PromptViewSize = Schema.Literals(["sm", "md", "lg"]);
type PromptViewSize = typeof PromptViewSize.Type;

const PromptViewProps = Schema.Struct({
	content: Schema.NullOr(Schema.String),
	title: Schema.String,
	/** Render without the outer rounded/background container, for nesting inside a bordered host (e.g. a file card). */
	bare: Schema.optionalKey(Schema.Boolean),
	/** Line number of the first row. Kept for callers: line numbers are retired, so nothing shows it. */
	startLine: Schema.optionalKey(Schema.Number),
	/** Text size for the prompt body. Defaults to "sm" (extra-small). */
	size: Schema.optionalKey(PromptViewSize),
	/**
	 * Inherit `--prompt-editor-*` variables from an ancestor surface instead of
	 * applying the persisted style settings locally. Hosts that already project
	 * live style vars (e.g. the prompt lab) pass true.
	 */
	inheritStyle: Schema.optionalKey(Schema.Boolean),
	/** Color JSON payloads while preserving their text and indentation. */
	highlightJson: Schema.optionalKey(Schema.Boolean),
});
type PromptViewProps = typeof PromptViewProps.Type;

/**
 * Projects the browser's saved style settings onto the root as
 * `--prompt-editor-*` properties, and follows every change, from this tab or
 * another, until the element goes. The properties leave with it.
 */
export const ApplyStoredPromptStyle = Mount.make("ApplyStoredPromptStyle", {}, (node: HTMLElement) => {
	const applied = new Set<string>();
	return Stream.runForEach(promptStyleSettingsStream(), (settings) =>
		Effect.sync(() => {
			for (const [name, value] of Object.entries(promptStyleVars(settings))) {
				node.style.setProperty(name, value);
				applied.add(name);
			}
		}),
	).pipe(
		Effect.ensuring(
			Effect.sync(() => {
				for (const name of applied) node.style.removeProperty(name);
			}),
		),
		Effect.as(Component.noop),
	);
});

/** Base padding before the indent area of a content cell. */
const CONTENT_CELL_PAD = "var(--ds-space-3)";

/**
 * Guide stripe ink, gated by the same numeric show-guides token the style
 * rail projects (defaults on, matching the editable surface's guides).
 */
const GUIDE_STRIPE = `color-mix(in srgb, ${EDITOR_COLORS.guide} calc(var(--prompt-editor-show-guides, 1) * 100%), transparent)`;

type Style = Readonly<Record<string, string>>;

/**
 * Indent guides for one row: a 1px vertical stripe per ENCLOSING container,
 * painted as background layers on the content cell. Rendered prompts indent
 * four spaces per level and the surface maps two spaces to one indent width,
 * so the container at level k opened its tag — and owns its guide — at
 * k × 2 × indentWidth into the indent area. A row at depth d sits inside the
 * containers at levels 0..d-1, so its stripes land at those columns: the
 * first guide runs under the top-level tag itself, and no stripe ever touches
 * the row's own first glyph.
 */
function guideBackground(depth: number): Style | undefined {
	if (depth <= 0) return undefined;
	const images: string[] = [];
	const positions: string[] = [];
	for (let level = 0; level < depth; level++) {
		images.push(`linear-gradient(${GUIDE_STRIPE}, ${GUIDE_STRIPE})`);
		positions.push(`calc(${CONTENT_CELL_PAD} + ${promptEditorIndentForDepth(2 * level)}) 0`);
	}
	return {
		backgroundImage: images.join(", "),
		backgroundPosition: positions.join(", "),
		backgroundSize: "var(--ds-border-width-hairline) 100%",
		backgroundRepeat: "no-repeat",
	};
}

/**
 * Blank-line row height. Big seams mark where a SECTION starts, nothing else:
 * only a gap that directly precedes an open tag takes a tiered height — the
 * full chapter break before a top-level open, roughly half before a depth-1
 * one. Every other blank line (paragraph breaks, gaps before closes or
 * deeper opens) stays one line tall.
 */
function gapRowHeight(info: RenderedLineInfo): string {
	if (info.gapBeforeOpenDepth === 0) return EDITOR_METRICS.gapHeightTop;
	if (info.gapBeforeOpenDepth === 1) return EDITOR_METRICS.gapHeightSub;
	return EDITOR_METRICS.gapHeightBase;
}

/**
 * Row-scoped variable overrides for structural roles. Top-level open tags
 * read as landmarks (tint plus the clearest purple) and second-level ones as
 * sub-landmarks; each close tag mirrors its opener's tier color — brackets
 * included — so a section ends in the same ink it started with. Overriding
 * the syntax vars on the row keeps the highlighter untouched — its spans
 * consume the same variables.
 */
function rowRoleStyle(info: RenderedLineInfo | undefined): Style | undefined {
	if (!info) return undefined;
	if (info.role === "close") {
		if (info.depth === 0) {
			return {
				"--prompt-editor-syntax-tag": EDITOR_COLORS.syntaxTagLandmark,
				"--prompt-editor-syntax-punctuation": EDITOR_COLORS.syntaxTagLandmark,
			};
		}
		if (info.depth === 1) {
			return {
				"--prompt-editor-syntax-tag": EDITOR_COLORS.syntaxTagSublandmark,
				"--prompt-editor-syntax-punctuation": EDITOR_COLORS.syntaxTagSublandmark,
			};
		}
		// Deeper closes match their openers by simply using the stock tag ink.
		return undefined;
	}
	if (info.role === "open" && info.depth === 0) {
		return {
			"--prompt-editor-syntax-tag": EDITOR_COLORS.syntaxTagLandmark,
			// The landmark wash the editable surface paints on section starts.
			backgroundColor: EDITOR_COLORS.landmark,
		};
	}
	if (info.role === "open" && info.depth === 1) {
		return { "--prompt-editor-syntax-tag": EDITOR_COLORS.syntaxTagSublandmark };
	}
	if (info.role === "gap") {
		return { height: gapRowHeight(info) };
	}
	return undefined;
}

const PROMPT_VIEW_SIZE: Record<PromptViewSize, { fontSize: string; lineHeight: string }> = {
	// Standalone fallbacks under --prompt-editor-font-size/-line-height (the
	// lab always sets both). 16px maps to the nearest size token (decision 65);
	// the 22px line box has no equal token and stays.
	sm: { fontSize: "var(--ds-font-size-ui-sm)", lineHeight: "22px" },
	md: { fontSize: "var(--ds-font-size-ui-lg)", lineHeight: "var(--ds-space-5)" },
	lg: { fontSize: "var(--ds-font-size-ui-lg)", lineHeight: "var(--ds-space-6)" },
};

interface PromptRows {
	readonly lines: ReadonlyArray<string>;
	readonly baseSpaces: ReadonlyArray<number>;
	readonly displayLines: ReadonlyArray<RenderedDisplayLine>;
}

// The line model of a content string, kept by content: a parent re-render
// with the same prompt reuses it. The cache is cleared when it fills.
const ROWS_CACHE_LIMIT = 32;
const rowsCache = new Map<string, PromptRows>();

function promptRows(content: string): PromptRows {
	const cached = rowsCache.get(content);
	if (cached) return cached;
	const lines = content.split("\n");
	const infos = classifyRenderedLines(content);
	const rows: PromptRows = {
		lines,
		baseSpaces: renderedLineBaseSpaces(lines, infos),
		displayLines: collapseRenderedGapRuns(infos),
	};
	if (rowsCache.size >= ROWS_CACHE_LIMIT) rowsCache.clear();
	rowsCache.set(content, rows);
	return rows;
}

const PromptViewDef = Html.component({
	name: "PromptView",
	props: PromptViewProps,
	model: Schema.Null,
	message: Schema.Never,
});

export const PromptView = PromptViewDef.make({
	init: () => null,
	update: {},
	view: (h) => {
		const { content, title, bare = false, size = "sm", inheritStyle = false, highlightJson = false } = h.props;
		const root = (className: string) => {
			const element = h.div.class(PROMPT_EDITOR_ROOT_CLASS, className);
			return inheritStyle ? element : element.onMount(ApplyStoredPromptStyle());
		};

		if (!content) {
			return root("p-4 text-[length:var(--ds-font-size-ui-lg)] text-muted-foreground").children(
				`No ${title.toLowerCase()} available`,
			);
		}

		const { lines, baseSpaces: lineBaseSpaces, displayLines } = promptRows(content);
		const gutterWidth = promptEditorGutterWidth(PROMPT_EDITOR_COLLAPSED_GUTTER_WIDTH);
		const typeSize = PROMPT_VIEW_SIZE[size];

		return root("relative w-full overflow-hidden").children(
			h.div
				.class("w-full overflow-auto", !bare && "rounded-[var(--ds-radius-base)]")
				.style({ backgroundColor: EDITOR_COLORS.bg, color: EDITOR_COLORS.fg })
				.children(
					h.table
						.class("w-full table-auto border-separate border-spacing-0")
						.style({
							fontFamily: EDITOR_METRICS.fontFamily,
							fontSize: `var(--prompt-editor-font-size, ${typeSize.fontSize})`,
							lineHeight: `var(--prompt-editor-line-height, ${typeSize.lineHeight})`,
							letterSpacing: EDITOR_METRICS.letterSpacing,
							maxWidth: EDITOR_METRICS.contentWidth,
						})
						.children(
							h.tbody.children(
								displayLines.map(({ sourceIndex: index, info }) => {
									const line = lines[index] ?? "";
									const depth = info.depth;
									const baseSpaces = lineBaseSpaces[index] ?? 0;
									const isLandmark = info.role === "open" && info.depth === 0;
									const cell = line ? ((highlightJson ? JsonLine(h, line) : null) ?? XmlLine(h, line)) : null;
									return (
										h.tr
											.key(String(index))
											// Scroll anchor: a host with a wayfinding column (the lab's
											// CONTEXT surface) addresses a row by its zero-based line
											// index. Attribute only — nothing styles off it.
											.attr("data-prompt-row", String(index))
											.style({ border: "0", boxShadow: "none", ...rowRoleStyle(info) } as Html.Style)
											.children(
												// Line numbers retired (2026-08-04 audit): the gutter cell
												// keeps row geometry and the landmark band only.
												h.td.key("gutter").class("select-none align-top").style({
													minWidth: gutterWidth,
													width: gutterWidth,
													background: "transparent",
													border: "0",
													boxShadow: "none",
													color: "transparent",
													paddingInline: "0",
													// Landmark band: both cells share the block padding so
													// the row grows into a tinted band around the open tag.
													paddingBlock: isLandmark ? EDITOR_METRICS.landmarkPad : "0",
												}),
												h.td
													.key("content")
													.class("w-full pr-4")
													.style({
														backgroundColor: "transparent",
														border: "0",
														boxShadow: "none",
														whiteSpace: "pre-wrap",
														wordBreak: "break-word",
														// Landmark rows read a notch larger and share the
														// gutter cell's band padding, keeping number and tag
														// on one baseline inside the band.
														paddingBlock: isLandmark ? EDITOR_METRICS.landmarkPad : "0",
														// Classifier depth owns the base indent, matching the
														// guide geometry. The shared literal baseline is
														// offset while excess whitespace stays in the text.
														paddingLeft: `calc(${CONTENT_CELL_PAD} + ${promptEditorIndentForDepth(2 * depth)})`,
														textIndent: baseSpaces > 0 ? `-${baseSpaces}ch` : undefined,
														fontSize: isLandmark
															? `calc(var(--prompt-editor-font-size, ${typeSize.fontSize}) * ${EDITOR_METRICS.landmarkFontScale})`
															: undefined,
														...guideBackground(depth),
													})
													.children(cell),
											)
									);
								}),
							),
						),
				),
		);
	},
});
