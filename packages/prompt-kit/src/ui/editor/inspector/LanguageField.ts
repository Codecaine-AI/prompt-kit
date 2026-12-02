// Slice: the code-block language control — the word that follows the opening
// fence.
import type { Html } from "@effect/ui/html";
import { CODE_LANGUAGES, fenceHint } from "./languages";

const LANGUAGE_LIST_ID = "prompt-code-languages";

/**
 * A list-backed input rather than a select: the common languages are one click
 * away, but the field still accepts any word, because the fence is free text
 * and the list will never be complete. Empty clears it to a bare fence.
 * `onChange` gets the raw value; the caller normalizes it with
 * `normalizeLanguage`.
 */
export const LanguageField = <M>(
	h: Html.H<M>,
	options: {
		readonly language: string | undefined;
		readonly onChange: (value: string) => M;
	},
) =>
	h.div.class("flex flex-col gap-1.5").children(
		h.label
			.attr("for", "prompt-code-language")
			.class("text-[length:var(--ds-font-size-micro)] uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-muted-foreground")
			.children("language"),
		h.input
			.id("prompt-code-language")
			.attr("list", LANGUAGE_LIST_ID)
			.value(options.language ?? "")
			.attr("placeholder", "none")
			.attr("spellcheck", "false")
			.on("input", ({ value }) => options.onChange(value))
			.class("h-8 rounded-[var(--ds-radius-base)] border border-border bg-background px-2 text-[length:var(--ds-font-size-ui-xs)] text-foreground outline-none placeholder:text-muted-foreground/40 focus:border-status-success"),
		h.datalist.id(LANGUAGE_LIST_ID).children(
			CODE_LANGUAGES.map((language) => h.option.key(language).attr("value", language)),
		),
		h.p
			.class("font-mono text-[length:var(--ds-font-size-ui-2xs)] leading-[var(--ds-line-height-reading)] text-muted-foreground")
			.children(fenceHint(options.language)),
	);
