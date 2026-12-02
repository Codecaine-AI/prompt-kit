/**
 * The autosave whisper: the draft's save state as small text in the glass
 * panel: `unsaved`, `unsaved — 2 errors`, `saving…`, `save failed — retry`.
 * Silence is the healthy state: a saved draft draws nothing. No box, no
 * border; only the retry link takes pointer events.
 */
import type { Html } from "@effect/ui/html";

export interface AutosaveWhisperOptions<M> {
	/** The draft differs from the saved baseline. */
	readonly dirty: boolean;
	/** Validation errors in the draft: a draft with any is not saved. */
	readonly errorCount: number;
	/** A save is queued. */
	readonly pending: boolean;
	/** A save is in flight. */
	readonly saving: boolean;
	readonly saveErrors: ReadonlyArray<string>;
	readonly retryDisabled: boolean;
	readonly onRetry: M;
}

export const AutosaveWhisper = <M>(h: Html.H<M>, options: AutosaveWhisperOptions<M>) => {
	const { dirty, errorCount, pending, saving, saveErrors } = options;
	if (!dirty) return null;
	const body =
		errorCount > 0
			? h.span.class("text-destructive/70").children(`unsaved — ${errorCount} ${errorCount === 1 ? "error" : "errors"}`)
			: pending || saving
				? h.span.class("text-muted-foreground/70").children("saving…")
				: saveErrors.length > 0
					? h.span
							.class("text-destructive")
							.attr("title", saveErrors[0]?.split(/\r?\n/, 1)[0] ?? "Save failed")
							.children(
								"save failed — ",
								h.button
									.attr("type", "button")
									.on("click", options.onRetry)
									.disabled(options.retryDisabled)
									.class(
										"pointer-events-auto underline underline-offset-2 hover:text-destructive/80 disabled:cursor-not-allowed disabled:no-underline",
									)
									.children("retry"),
							)
					: h.span.class("text-muted-foreground/70").children("unsaved");
	return h.span
		.attr("data-lab-autosave", "")
		.class(
			"pointer-events-auto select-none whitespace-nowrap text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-normal)]",
		)
		.children(body);
};
