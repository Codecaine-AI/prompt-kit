import { checkPlaceIds, type PlaceTestElement } from "@codecaine-ai/design-system/place";
import { Component } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { resolveNav } from "./_components/Sidebar/utils";
import { AppShellNoDeps, StoreSidebarState } from "./index";

const sections = resolveNav(
  [
    {
      id: "letters",
      label: "Letters",
      showHeading: true,
      items: [
        { id: "letters/draft", label: "Draft letter", href: "/p/letters/draft", icon: "FileText", dividerAfter: true, place: { kind: "prompt", id: "letters/draft" } },
        {
          id: "letters/kit",
          label: "Letter kit",
          href: "/p/letters/kit",
          icon: "FileText",
          children: [{ id: "letters/kit/intro", label: "Intro", href: "/p/letters/kit/intro", place: { kind: "prompt", id: "letters/kit/intro" } }],
        },
      ],
    },
    { id: "help", label: "Help", placement: "end", items: [{ id: "help", label: "Help", href: "/help", icon: "FileText" }] },
  ],
  "/p/letters/kit/intro",
);

const props = {
  appName: "Prompt Studio",
  sections,
  title: "Intro",
  lane: "full" as const,
  storageKey: "prompt-studio.sidebar",
  initialCollapsed: false,
  shortcut: "Ctrl+\\",
};
const Slots = (h: Html.H<never>) => ({ actions: h.button.attr("type", "button").children("Theme"), main: h.p("Body") });
const toggle = HtmlLocator.role("button", { name: "Toggle sidebar" });

describe("AppShell", () => {
  it.effect("draws the sidebar nav: a headed section, the current page, its parent and a subnav", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppShellNoDeps, props, { slots: Slots });
      const letters = HtmlLocator.role("navigation", { name: "Letters" });
      s.expect(Locator.attr("data-sidebar", "expanded")).toHaveAttributes({ class: "ds-shell", "data-inspector": "closed" })
        .expect(HtmlLocator.role("link", { name: "Skip to content" })).toHaveAttributes({ href: "#ds-main", class: "ds-skip-link" })
        .expect(HtmlLocator.role("complementary", { name: "Sidebar" })).toHaveAttributes({ id: "ds-sidebar" })
        .expect(Locator.inside(letters, Locator.tag("p"))).toHaveText("Letters")
        .expect(HtmlLocator.role("link", { name: "Draft letter" })).toHaveAttributes({ href: "/p/letters/draft", class: "ds-nav-item", "aria-current": false, "data-active": false, title: false })
        .expect(HtmlLocator.role("link", { name: "Letter kit" })).toHaveAttributes({ "aria-current": false, "data-active": "true" })
        .expect(Locator.inside(HtmlLocator.role("group", { name: "Letter kit" }), HtmlLocator.role("link", { name: "Intro" }))).toHaveAttributes({ class: "ds-subnav-item", "aria-current": "page" })
        .expect(Locator.tag("hr")).toHaveAttributes({ class: "ds-sidebar-divider" })
        .expect(HtmlLocator.role("navigation", { name: "Help" })).toHaveAttributes({ "data-placement": "end", "aria-labelledby": false })
        .expect(HtmlLocator.role("heading", { level: 1 })).toHaveText("Intro")
        .expect(HtmlLocator.role("main")).toHaveAttributes({ id: "ds-main", tabindex: "-1", "data-lane": "full" })
        .expect(Locator.inside(HtmlLocator.role("main"), Locator.tag("p"))).toHaveText("Body")
        .expect(HtmlLocator.role("button", { name: "Theme" })).toExist();
    }),
  );

  it.effect("names a nav row with the record it opens, and leaves a row with no record unnamed", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppShellNoDeps, props, { slots: Slots });
      s.expect(HtmlLocator.role("link", { name: "Draft letter" })).toHaveAttributes({ id: "prompt:letters/draft" })
        .expect(HtmlLocator.role("link", { name: "Intro" })).toHaveAttributes({ id: "prompt:letters/kit/intro" })
        .expect(HtmlLocator.role("link", { name: "Letter kit" })).toHaveAttributes({ id: false })
        .expect(Locator.inside(HtmlLocator.role("navigation", { name: "Help" }), HtmlLocator.role("link", { name: "Help" }))).toHaveAttributes({ id: false });
      assert.deepStrictEqual(checkPlaceIds(s.root as PlaceTestElement), []);
    }),
  );

  it.effect("collapses to the icon rail on a click and on Mod+\\, and stores each choice", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppShellNoDeps, props, { slots: Slots });
      s.expect(toggle).toHaveAttributes({ "aria-expanded": "true", "aria-controls": "ds-sidebar", "aria-keyshortcuts": "Meta+\\ Control+\\", title: "Collapse sidebar (Ctrl+\\)" })
        .click(toggle)
        .expectExact(StoreSidebarState);
      assert.deepStrictEqual(s.current.pending[0]?.command.args, { key: "prompt-studio.sidebar", collapsed: true });
      s.resolve(StoreSidebarState, Component.noop)
        .expect(Locator.attr("data-sidebar", "collapsed")).toExist()
        .expect(toggle).toHaveAttributes({ "aria-expanded": "false", title: "Expand sidebar (Ctrl+\\)" })
        // In the rail the label is hidden, so the row carries a native tooltip.
        .expect(HtmlLocator.role("link", { name: "Draft letter" })).toHaveAttributes({ title: "Draft letter" })
        .fireDocument("keydown", { key: "\\", code: "Backslash", ctrl: true });
      assert.isTrue(s.defaultPrevented);
      assert.deepStrictEqual(s.current.pending[0]?.command.args, { key: "prompt-studio.sidebar", collapsed: false });
      s.resolve(StoreSidebarState, Component.noop)
        .expect(Locator.attr("data-sidebar", "expanded")).toExist()
        // Alt or Shift held is a different shortcut, and a key a control already took is left alone.
        .fireDocument("keydown", { key: "\\", code: "Backslash", ctrl: true, alt: true })
        .expectIgnored()
        .fireDocument("keydown", { key: "\\", code: "Backslash", meta: true, defaultPrevented: true })
        .expectIgnored()
        .expect(Locator.attr("data-sidebar", "expanded")).toExist();
    }),
  );
});
