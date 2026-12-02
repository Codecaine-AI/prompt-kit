// generated from src/ui/lab/index.tsx@3805013654cbf8dbb92ade3fb212c3c76915c673169274927935707f210df6f6
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

function formatSaveTime(value: Date): string {
  return value.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

export const AutosaveWhisper = <M>(h: Html.H<M>, {
  dirty,
  errorCount,
  hasSave,
  pending,
  saving,
  saveErrors,
  lastSavedAt,
  retryDisabled,
  onRetry,
  exceptionalOnly = false,
}: {
  dirty: boolean;
  errorCount: number;
  hasSave: boolean;
  pending: boolean;
  saving: boolean;
  saveErrors: string[];
  lastSavedAt?: Date;
  retryDisabled: boolean;
  onRetry: () => M;
  /** Silence as the healthy state: render nothing when plainly saved. */
  exceptionalOnly?: boolean;
}) => {
  if (exceptionalOnly && !dirty) return null;
  let body: View.Input<M>;
  if (dirty && errorCount > 0) {
    body = (
      h.span.class("text-destructive/70").children("unsaved — ", viewChild(errorCount), " ", viewChild(errorCount === 1 ? "error" : "errors"))
    );
  } else if (dirty && hasSave && (pending || saving)) {
    body = h.span.class("text-muted-foreground/70").children("saving…");
  } else if (dirty && saveErrors.length > 0) {
    const firstLine = saveErrors[0]?.split(/\r?\n/, 1)[0] ?? "Save failed";
    body = (
      h.span.class("text-destructive").attr("title", viewAttr(firstLine)).children("save failed —", " ", h.button.attr("type", "button").on("click", onRetry).disabled(Boolean(retryDisabled)).class("pointer-events-auto underline underline-offset-2 hover:text-destructive/80 disabled:cursor-not-allowed disabled:no-underline").children("retry"))
    );
  } else if (dirty) {
    body = h.span.class("text-muted-foreground/70").children("unsaved");
  } else {
    body = (
      h.span.class("text-muted-foreground/70").children("saved", viewChild(lastSavedAt ? ` ${formatSaveTime(lastSavedAt)}` : ""))
    );
  }
  return (
    h.span.attr("data-lab-autosave", "").class("pointer-events-auto select-none whitespace-nowrap text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-normal)]").children(viewChild(body))
  );
}
