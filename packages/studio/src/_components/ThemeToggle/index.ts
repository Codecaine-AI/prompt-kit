/**
 * The topbar's light/dark switch. index.html sets the first theme before
 * paint, and main.ts passes it as the seed. A click switches `data-theme` on
 * <html> and stores the choice.
 */
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { Icon } from "../Icon";

const THEME_STORAGE_KEY = "prompt-studio.theme";

export const Theme = Schema.Literals(["light", "dark"]);
export type Theme = typeof Theme.Type;

const ThemeToggleMessage = UiSchema.TaggedEnum({ ClickedTheme: {} });

/** Writes the theme to <html> and stores it. Silent: with storage blocked the choice lasts until the page reloads. */
export class ApplyTheme extends Command.Service<ApplyTheme>()("studio/ApplyTheme", {
  args: { theme: Theme },
}) {
  static readonly layer = this.toLayer(({ theme }) =>
    Effect.sync(() => {
      document.documentElement.dataset["theme"] = theme;
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, theme);
      } catch {
        // Blocked storage: the choice lasts until the page reloads.
      }
    }),
  );
}

const other = (theme: Theme): Theme => (theme === "dark" ? "light" : "dark");

const ThemeToggleNoDeps = Html.component({
  name: "ThemeToggle",
  props: Schema.Struct({ initialTheme: Theme }),
  model: Schema.Struct({ theme: Theme }),
  message: ThemeToggleMessage,
}).make({
  init: ($) => ({ theme: $.props.initialTheme }),
  update: {
    ClickedTheme: ($) => {
      const theme = other($.model.theme);
      return $.evolve({ theme }).run(ApplyTheme.make({ theme }));
    },
  },
  view: (h, model) =>
    h.button
      .attr("type", "button")
      .class("ds-shell-button")
      .attr("aria-label", `Switch to the ${other(model.theme)} theme`)
      .on("click", ThemeToggleMessage.ClickedTheme())
      .children(Icon(h, model.theme === "dark" ? "Sun" : "Moon")),
});

export const ThemeToggle = ThemeToggleNoDeps.pipe(Component.provide(ApplyTheme.layer));
