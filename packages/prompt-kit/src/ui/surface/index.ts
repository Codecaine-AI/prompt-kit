// The shared visual substrate every prompt surface sits on: metrics, palette,
// indentation maths, and the XML and JSON syntax highlighters. Each
// highlighter is a pure token function (tokenizeXmlLine, tokenizeJsonLine)
// plus an Effect UI view function that draws the tokens (XmlLine, JsonLine).
// Read-only views and the editable buffer both draw from here so a line looks
// identical in either. React hosts keep highlightXmlLine, which draws the
// same tokens as React elements (src/react).
export * from "./editor-surface";
export * from "./highlight-tokens";
export * from "./json-highlight";
export * from "./xml-highlight";
export { highlightXmlLine } from "../../react/highlightXmlLine";
