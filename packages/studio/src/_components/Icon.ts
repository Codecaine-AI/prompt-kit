/**
 * The lucide glyphs the studio draws (lucide-react 0.563, ISC license,
 * https://lucide.dev), as data, drawn by one view function. The output
 * matches lucide-react's: a 24px grid stroked with currentColor, the classes
 * `lucide lucide-<name>`, and aria-hidden: the control around the icon
 * carries the name.
 */
import type { Html } from "@effect/ui/html";

type Part = readonly ["path" | "circle", Readonly<Record<string, string>>];

const glyphs = {
  FileText: { file: "file-text", parts: [["path", { d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" }], ["path", { d: "M14 2v5a1 1 0 0 0 1 1h5" }], ["path", { d: "M10 9H8" }], ["path", { d: "M16 13H8" }], ["path", { d: "M16 17H8" }]] },
  Moon: { file: "moon", parts: [["path", { d: "M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401" }]] },
  Sun: { file: "sun", parts: [["circle", { cx: "12", cy: "12", r: "4" }], ["path", { d: "M12 2v2" }], ["path", { d: "M12 20v2" }], ["path", { d: "m4.93 4.93 1.41 1.41" }], ["path", { d: "m17.66 17.66 1.41 1.41" }], ["path", { d: "M2 12h2" }], ["path", { d: "M20 12h2" }], ["path", { d: "m6.34 17.66-1.41 1.41" }], ["path", { d: "m19.07 4.93-1.41 1.41" }]] },
} as const satisfies Record<string, { readonly file: string; readonly parts: ReadonlyArray<Part> }>;

export type IconName = keyof typeof glyphs;
export const ICON_NAMES = Object.keys(glyphs) as ReadonlyArray<IconName>;

/** One aria-hidden icon, as lucide-react draws `<Name aria-hidden="true" />`. */
export const Icon = <M>(h: Html.H<M>, name: IconName) => {
  const glyph = glyphs[name];
  return h.svg
    .attrs({
      xmlns: "http://www.w3.org/2000/svg",
      width: "24",
      height: "24",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .class("lucide", `lucide-${glyph.file}`)
    .children(...(glyph.parts as ReadonlyArray<Part>).map(([tag, attrs], index) => (tag === "path" ? h.path : h.circle).attrs(attrs).key(String(index))));
};
