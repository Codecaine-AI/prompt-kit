import type { SectionNode } from "../nodes/types";
import { escapeXmlAttribute } from "./escaping";

export function renderOpenTag(
  tag: string,
  attrs?: SectionNode["attrs"],
): string {
  const renderedAttrs = Object.entries(attrs ?? {})
    .filter((entry): entry is [string, string | number | boolean] => {
      const value = entry[1];
      return value !== null && value !== undefined;
    })
    .map(([key, value]) => `${key}="${escapeXmlAttribute(String(value))}"`);

  if (renderedAttrs.length === 0) return `<${tag}>`;
  return `<${tag} ${renderedAttrs.join(" ")}>`;
}
