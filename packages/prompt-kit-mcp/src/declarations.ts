export function normalizeDeclarations(
  declaration: Record<string, unknown> | undefined,
  kind: "agent" | "standalone" | undefined,
  invalidMessage: string,
): string[] | undefined {
  if (declaration === undefined) return undefined;
  // An agent manifest supplies an authoritative empty set when variables are omitted.
  const value = kind === "agent"
    ? declaration.variables ?? {}
    : declaration.variables ?? declaration.declaredVariables;
  if (value === undefined) return undefined;
  if (Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0)) return [...new Set(value)].sort();
  if (value !== null && typeof value === "object" && !Array.isArray(value)) return Object.keys(value).sort();
  throw new Error(invalidMessage);
}
