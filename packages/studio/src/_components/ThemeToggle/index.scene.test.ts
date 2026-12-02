import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { ApplyTheme, ThemeToggle } from "./index";

describe("ThemeToggle", () => {
  it.effect("switches to the other theme and stores it, with the other theme's icon", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ThemeToggle, { initialTheme: "light" });
      s.expect(HtmlLocator.role("button", { name: "Switch to the dark theme" })).toHaveAttributes({ type: "button", class: "ds-shell-button" })
        .expect(Locator.inside(HtmlLocator.role("button"), Locator.tag("svg"))).toHaveAttributes({ class: "lucide lucide-moon", "aria-hidden": "true" })
        .click(HtmlLocator.role("button", { name: "Switch to the dark theme" }))
        .expectExact(ApplyTheme);
      assert.deepStrictEqual(s.current.pending[0]?.command.args, { theme: "dark" });
      s.resolve(ApplyTheme, Component.noop)
        .expect(HtmlLocator.role("button", { name: "Switch to the light theme" })).toExist()
        .expect(Locator.inside(HtmlLocator.role("button"), Locator.tag("svg"))).toHaveAttributes({ class: "lucide lucide-sun" })
        .click(HtmlLocator.role("button", { name: "Switch to the light theme" }))
        .resolve(ApplyTheme, Component.noop)
        .expect(HtmlLocator.role("button", { name: "Switch to the dark theme" })).toExist();
    }),
  );
});
