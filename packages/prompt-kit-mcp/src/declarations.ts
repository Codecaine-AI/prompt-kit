import { Data, Effect } from "effect";

/** A variables declaration that is neither an object nor an array of names. */
export class InvalidDeclarations extends Data.TaggedError("InvalidDeclarations")<{ readonly detail: string }> {
  override get message(): string { return this.detail; }
}

/** The declared variable names, sorted, or undefined when the declaration names none. */
export function normalizeDeclarations(
  declaration: Record<string, unknown> | undefined,
  kind: "agent" | "standalone" | undefined,
  invalidMessage: string,
): Effect.Effect<string[] | undefined, InvalidDeclarations> {
  if (declaration === undefined) return Effect.succeed(undefined);
  // An agent manifest supplies an authoritative empty set when variables are omitted.
  const value = kind === "agent"
    ? declaration.variables ?? {}
    : declaration.variables ?? declaration.declaredVariables;
  if (value === undefined) return Effect.succeed(undefined);
  if (Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0)) return Effect.succeed([...new Set(value as string[])].sort());
  if (value !== null && typeof value === "object" && !Array.isArray(value)) return Effect.succeed(Object.keys(value).sort());
  return Effect.fail(new InvalidDeclarations({ detail: invalidMessage }));
}
