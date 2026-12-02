/**
 * The icons prompt-kit draws: the lucide glyphs it used through lucide-react
 * 0.563 (ISC license, https://lucide.dev), as data, drawn by one view
 * function. The output matches lucide-react's: a 24px grid stroked with
 * currentColor, the classes `lucide lucide-<name>`, and aria-hidden unless the
 * caller names the icon.
 */
import type { Html } from "@effect/ui/html";

type Part = readonly ["path" | "circle" | "rect", Readonly<Record<string, string>>];

const glyphs = {
	ArrowLeft: { file: "arrow-left", parts: [["path",{"d":"m12 19-7-7 7-7"}],["path",{"d":"M19 12H5"}]] },
	ArrowUp: { file: "arrow-up", parts: [["path",{"d":"m5 12 7-7 7 7"}],["path",{"d":"M12 19V5"}]] },
	Braces: { file: "braces", parts: [["path",{"d":"M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1"}],["path",{"d":"M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1"}]] },
	Check: { file: "check", parts: [["path",{"d":"M20 6 9 17l-5-5"}]] },
	ChevronDown: { file: "chevron-down", parts: [["path",{"d":"m6 9 6 6 6-6"}]] },
	ChevronRight: { file: "chevron-right", parts: [["path",{"d":"m9 18 6-6-6-6"}]] },
	Copy: { file: "copy", parts: [["rect",{"width":"14","height":"14","x":"8","y":"8","rx":"2","ry":"2"}],["path",{"d":"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"}]] },
	CornerDownRight: { file: "corner-down-right", parts: [["path",{"d":"m15 10 5 5-5 5"}],["path",{"d":"M4 4v7a4 4 0 0 0 4 4h12"}]] },
	FileText: { file: "file-text", parts: [["path",{"d":"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"}],["path",{"d":"M14 2v5a1 1 0 0 0 1 1h5"}],["path",{"d":"M10 9H8"}],["path",{"d":"M16 13H8"}],["path",{"d":"M16 17H8"}]] },
	GripVertical: { file: "grip-vertical", parts: [["circle",{"cx":"9","cy":"12","r":"1"}],["circle",{"cx":"9","cy":"5","r":"1"}],["circle",{"cx":"9","cy":"19","r":"1"}],["circle",{"cx":"15","cy":"12","r":"1"}],["circle",{"cx":"15","cy":"5","r":"1"}],["circle",{"cx":"15","cy":"19","r":"1"}]] },
	History: { file: "history", parts: [["path",{"d":"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"}],["path",{"d":"M3 3v5h5"}],["path",{"d":"M12 7v5l4 2"}]] },
	IndentDecrease: { file: "list-indent-decrease", parts: [["path",{"d":"M21 5H11"}],["path",{"d":"M21 12H11"}],["path",{"d":"M21 19H11"}],["path",{"d":"m7 8-4 4 4 4"}]] },
	IndentIncrease: { file: "list-indent-increase", parts: [["path",{"d":"M21 5H11"}],["path",{"d":"M21 12H11"}],["path",{"d":"M21 19H11"}],["path",{"d":"m3 8 4 4-4 4"}]] },
	List: { file: "list", parts: [["path",{"d":"M3 5h.01"}],["path",{"d":"M3 12h.01"}],["path",{"d":"M3 19h.01"}],["path",{"d":"M8 5h13"}],["path",{"d":"M8 12h13"}],["path",{"d":"M8 19h13"}]] },
	ListOrdered: { file: "list-ordered", parts: [["path",{"d":"M11 5h10"}],["path",{"d":"M11 12h10"}],["path",{"d":"M11 19h10"}],["path",{"d":"M4 4h1v5"}],["path",{"d":"M4 9h2"}],["path",{"d":"M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02"}]] },
	ListTree: { file: "list-tree", parts: [["path",{"d":"M8 5h13"}],["path",{"d":"M13 12h8"}],["path",{"d":"M13 19h8"}],["path",{"d":"M3 10a2 2 0 0 0 2 2h3"}],["path",{"d":"M3 5v12a2 2 0 0 0 2 2h3"}]] },
	MessageSquare: { file: "message-square", parts: [["path",{"d":"M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"}]] },
	Pencil: { file: "pencil", parts: [["path",{"d":"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"}],["path",{"d":"m15 5 4 4"}]] },
	Plus: { file: "plus", parts: [["path",{"d":"M5 12h14"}],["path",{"d":"M12 5v14"}]] },
	RotateCcw: { file: "rotate-ccw", parts: [["path",{"d":"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"}],["path",{"d":"M3 3v5h5"}]] },
	SlidersHorizontal: { file: "sliders-horizontal", parts: [["path",{"d":"M10 5H3"}],["path",{"d":"M12 19H3"}],["path",{"d":"M14 3v4"}],["path",{"d":"M16 17v4"}],["path",{"d":"M21 12h-9"}],["path",{"d":"M21 19h-5"}],["path",{"d":"M21 5h-7"}],["path",{"d":"M8 10v4"}],["path",{"d":"M8 12H3"}]] },
	Sparkles: { file: "sparkles", parts: [["path",{"d":"M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"}],["path",{"d":"M20 2v4"}],["path",{"d":"M22 4h-4"}],["circle",{"cx":"4","cy":"20","r":"2"}]] },
	SquareCode: { file: "square-code", parts: [["path",{"d":"m10 9-3 3 3 3"}],["path",{"d":"m14 15 3-3-3-3"}],["rect",{"x":"3","y":"3","width":"18","height":"18","rx":"2"}]] },
	Tag: { file: "tag", parts: [["path",{"d":"M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"}],["circle",{"cx":"7.5","cy":"7.5","r":".5","fill":"currentColor"}]] },
	Trash2: { file: "trash-2", parts: [["path",{"d":"M10 11v6"}],["path",{"d":"M14 11v6"}],["path",{"d":"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"}],["path",{"d":"M3 6h18"}],["path",{"d":"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"}]] },
	TriangleAlert: { file: "triangle-alert", parts: [["path",{"d":"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"}],["path",{"d":"M12 9v4"}],["path",{"d":"M12 17h.01"}]] },
	Type: { file: "type", parts: [["path",{"d":"M12 4v16"}],["path",{"d":"M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2"}],["path",{"d":"M9 20h6"}]] },
	Wrench: { file: "wrench", parts: [["path",{"d":"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z"}]] },
	X: { file: "x", parts: [["path",{"d":"M18 6 6 18"}],["path",{"d":"m6 6 12 12"}]] },
} as const satisfies Record<string, { readonly file: string; readonly parts: ReadonlyArray<Part> }>;

export type IconName = keyof typeof glyphs;

export interface IconOptions {
	/** Width and height in px. Default 24. */
	readonly size?: number | undefined;
	readonly strokeWidth?: number | undefined;
	readonly className?: string | undefined;
	/** An accessible name. Without one the icon is aria-hidden. */
	readonly label?: string | undefined;
}

/** lucide-react's two name classes: its kebab-case of the PascalCase name, and the file name ("trash2" and "trash-2"). */
const nameClasses = (file: string): ReadonlyArray<string> => {
	const pascal = file.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("");
	const kebab = pascal.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
	return kebab === file ? [`lucide-${file}`] : [`lucide-${kebab}`, `lucide-${file}`];
};

const Part = <M>(h: Html.H<M>, [tag, attrs]: Part) => (tag === "path" ? h.path : tag === "circle" ? h.circle : h.rect).attrs(attrs);

/** One icon. The control around it carries the name, unless `label` is given. */
export const Icon = <M>(h: Html.H<M>, name: IconName, options: IconOptions = {}) => {
	const glyph = glyphs[name];
	const size = String(options.size ?? 24);
	const svg = h.svg
		.attrs({
			xmlns: "http://www.w3.org/2000/svg",
			width: size,
			height: size,
			viewBox: "0 0 24 24",
			fill: "none",
			stroke: "currentColor",
			"stroke-width": String(options.strokeWidth ?? 2),
			"stroke-linecap": "round",
			"stroke-linejoin": "round",
		})
		.class("lucide", ...nameClasses(glyph.file), options.className);
	return (options.label === undefined ? svg.attr("aria-hidden", "true") : svg.attr("aria-label", options.label))
		.children(...glyph.parts.map((part, index) => Part(h, part).key(String(index))));
};
