/** The text a caller sees for a failure: an Error's message, else the value as text. */
export const messageOf = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause);

/** True for a filesystem error that says the path does not exist. */
export const isMissing = (cause: unknown): boolean => (cause as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

/** True for an object that is not an array. */
export const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
