/**
 * The design-system app shell: the sidebar with its toggle and nav, the
 * topbar with the page title and actions, and the main lane. The shell owns
 * the sidebar state and its Mod+\ shortcut. main.ts reads the stored choice
 * (else the viewport: collapsed at 800px or less) and passes it as the seed.
 * Only an explicit choice is stored, so the viewport default stays live.
 */
import { Command, Component, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { Sidebar } from "./_components/Sidebar";
import { NavSection } from "./_components/Sidebar/types";
import { Topbar } from "./_components/Topbar";
import { isToggleShortcut } from "./utils";

/** Content measure of `.ds-main`. Absent: the default (`wide`). */
const Lane = Schema.Literals(["text", "code", "wide", "full"]);

const AppShellProps = Schema.Struct({
  appName: Schema.String,
  /** Nav config, usually passed through `resolveNav(sections, pathname)`. */
  sections: Schema.Array(NavSection),
  /** Page title: the topbar `h1`. */
  title: Schema.String,
  lane: Schema.optionalKey(Lane),
  /** localStorage key for the sidebar state. Use `<app>.sidebar`. */
  storageKey: Schema.String,
  /** The sidebar state on the first render: the stored choice, else the viewport. */
  initialCollapsed: Schema.Boolean,
  /** Toggle shortcut for the tooltip: ⌘\ or Ctrl+\. */
  shortcut: Schema.String,
});

const AppShellMessage = UiSchema.TaggedEnum({
  ClickedToggleSidebar: {},
  PressedSidebarShortcut: {},
});

/** Stores the sidebar choice. Silent: with storage blocked the choice lasts until the page reloads. */
export class StoreSidebarState extends Command.Service<StoreSidebarState>()("studio/StoreSidebarState", {
  args: { key: Schema.String, collapsed: Schema.Boolean },
}) {
  static readonly layer = this.toLayer(({ key, collapsed }) =>
    Effect.sync(() => {
      try {
        window.localStorage.setItem(key, collapsed ? "collapsed" : "expanded");
      } catch {
        // Blocked or full: the choice lasts until the page reloads.
      }
    }),
  );
}

const AppShellDef = Html.component({
  name: "AppShell",
  props: AppShellProps,
  model: Schema.Struct({ collapsed: Schema.Boolean }),
  message: AppShellMessage,
  slots: ["actions", "main"],
});

const toggled = ($: { readonly model: { readonly collapsed: boolean }; readonly props: { readonly storageKey: string } }) =>
  StoreSidebarState.make({ key: $.props.storageKey, collapsed: !$.model.collapsed });

export const AppShellNoDeps = AppShellDef.make({
  init: ($) => ({ collapsed: $.props.initialCollapsed }),
  update: {
    ClickedToggleSidebar: ($) => $.evolve({ collapsed: !$.model.collapsed }).run(toggled($)),
    PressedSidebarShortcut: ($) => $.evolve({ collapsed: !$.model.collapsed }).run(toggled($)),
  },
  subscriptions: () => [
    HtmlSubscription.onDocument(
      "keydown",
      (key) =>
        !key.defaultPrevented && !key.repeat && isToggleShortcut({ key: key.key, code: key.code, metaKey: key.meta, ctrlKey: key.ctrl, altKey: key.alt, shiftKey: key.shift })
          ? AppShellMessage.PressedSidebarShortcut()
          : undefined,
      { preventDefault: true },
    ),
  ],
  view: (h, model) =>
    h.div
      .class("ds-shell")
      .attr("data-sidebar", model.collapsed ? "collapsed" : "expanded")
      .attr("data-inspector", "closed")
      .children(
        h.a.class("ds-skip-link").attr("href", "#ds-main").children("Skip to content"),
        Sidebar(h, {
          id: "ds-sidebar",
          appName: h.props.appName,
          sections: h.props.sections,
          collapsed: model.collapsed,
          onToggle: AppShellMessage.ClickedToggleSidebar(),
          shortcut: h.props.shortcut,
        }),
        h.div.class("ds-workspace").children(
          Topbar(h, { title: h.props.title, actions: [h.slots.actions] }),
          h.main.class("ds-main").id("ds-main").attr("tabindex", "-1").attr("data-lane", h.props.lane).children(h.slots.main),
        ),
      ),
});

export const AppShell = AppShellNoDeps.pipe(Component.provide(StoreSidebarState.layer));
