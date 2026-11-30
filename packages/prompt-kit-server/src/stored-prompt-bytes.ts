import {
  CANONICAL_DOCUMENT_KEY_ORDER,
  type PromptDocument,
} from "@codecaine-ai/prompt-kit";

interface Field {
  key: string;
  start: number;
  valueStart: number;
  end: number;
}

/**
 * Update changed schema fields in a noncanonical envelope. Leave unrelated
 * fields, including extensions the document model drops, in their raw form.
 */
export function editStoredEnvelope(bytes: string, before: PromptDocument, after: PromptDocument): string {
  const changes = new Map<string, string | undefined>();
  for (const key of CANONICAL_DOCUMENT_KEY_ORDER) {
    const replacement = JSON.stringify(after[key]);
    // Generated node IDs reserve the prompt's ID. Renaming the prompt must
    // retain any IDs the previous prompt ID caused the model to generate.
    if ((key === "nodes" && before.id !== after.id) || JSON.stringify(before[key]) !== replacement) {
      changes.set(key, replacement);
    }
  }
  if (changes.size === 0) return bytes;

  const fields = readFields(bytes);
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  let lastRetained: Field | undefined;
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]!;
    if (changes.has(field.key) && changes.get(field.key) === undefined) {
      const first = field;
      while (index + 1 < fields.length && changes.has(fields[index + 1]!.key) &&
        changes.get(fields[index + 1]!.key) === undefined) index++;
      const next = fields[index + 1];
      edits.push({
        start: next ? first.start : (lastRetained?.end ?? first.start),
        end: next ? next.start : fields[index]!.end,
        replacement: "",
      });
      continue;
    }
    const replacement = changes.get(field.key);
    if (replacement !== undefined) edits.push({ start: field.valueStart, end: field.end, replacement });
    lastRetained = field;
  }
  const existing = new Set(fields.map(({ key }) => key));
  const added = [...changes].flatMap(([key, value]) => !existing.has(key) && value !== undefined
    ? [`${JSON.stringify(key)}: ${value}`] : []);
  // A validated prompt always has retained envelope fields.
  if (added.length && lastRetained) {
    edits.push({ start: lastRetained.end, end: lastRetained.end, replacement: `, ${added.join(", ")}` });
  }
  for (const { start, end, replacement } of edits.sort((a, b) => b.start - a.start || b.end - a.end)) {
    bytes = bytes.slice(0, start) + replacement + bytes.slice(end);
  }
  return bytes;
}

// Input has already passed JSON.parse and prompt shape validation. String
// tokens are indivisible, so their quotes and punctuation cannot affect depth.
function readFields(bytes: string): Field[] {
  const fields: Field[] = [];
  let depth = 0;
  let key: string | undefined;
  let start = 0;
  let valueStart: number | undefined;
  let end = 0;
  for (const { 0: token, index } of bytes.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\],:]|[^{}\[\],:"\s]+/gs)) {
    if (depth === 1) {
      if (key !== undefined && valueStart !== undefined && (token === "," || token === "}")) {
        fields.push({ key, start, valueStart, end });
        key = undefined;
        valueStart = undefined;
      } else if (key === undefined && token !== "}") {
        key = JSON.parse(token);
        start = index;
      } else if (valueStart === undefined && token !== ":") {
        valueStart = index;
      }
    }
    if (token === "{" || token === "[") depth++;
    if (token === "}" || token === "]") depth--;
    end = index + token.length;
  }
  return fields;
}
