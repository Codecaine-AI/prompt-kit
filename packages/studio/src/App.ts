/**
 * Prompt Studio: the app shell with one nav section per catalog project, and the Lab on the prompt
 * the URL names. The studio has no router: a link reloads the page, so main.ts passes the path once.
 */
import { Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppShell } from "./_components/AppShell";
import { resolveNav } from "./_components/AppShell/_components/Sidebar/utils";
import type { NavSection } from "./_components/AppShell/_components/Sidebar/types";
import { Theme, ThemeToggle } from "./_components/ThemeToggle";
import { GetCatalog } from "./queries/GetCatalog";
import { GetPrompt } from "./queries/GetPrompt";
import { promptHref, promptKeyFromPath, type StudioPrompt } from "./shared/catalog";

/** The localStorage key of the sidebar state. main.ts reads it, and the shell writes it. */
export const SIDEBAR_STORAGE_KEY = "prompt-studio.sidebar";

/** The prompt page, in a chunk of its own: the index page never loads the Lab. */
export const PromptLab = Component.lazy("PromptLab", () => import("./_components/PromptLab/index").then((module) => module.PromptLab));

const AppProps = Schema.Struct({
  /** The page's path: `/`, or `/p/<prompt key>`. */
  pathname: Schema.String,
  initialCollapsed: Schema.Boolean,
  initialTheme: Theme,
  /** Shortcut text for the sidebar button's tooltip: ⌘\ or Ctrl+\. */
  shortcut: Schema.String,
});

/** One nav section per catalog project, one row per prompt. A row's place is the prompt's catalog key: the prompt `id` repeats across projects. */
function navSections(prompts: ReadonlyArray<StudioPrompt>, selected: StudioPrompt | undefined): NavSection[] {
  const projects = new Map<string, { id: string; label: string; showHeading: true; items: NavSection["items"][number][] }>();
  for (const prompt of prompts) {
    let section = projects.get(prompt.projectId);
    if (!section) {
      section = { id: prompt.projectId, label: prompt.projectName, showHeading: true, items: [] };
      projects.set(prompt.projectId, section);
    }
    section.items.push({ id: prompt.key, label: prompt.title, href: promptHref(prompt.key), icon: "FileText", current: prompt === selected, place: { kind: "prompt", id: prompt.key } });
  }
  return [...projects.values()];
}

const Message = <M>(h: Html.H<M>, text: string, danger = false) =>
  h.p.class("studio-message").attr("data-tone", danger ? "danger" : undefined).children(text);

export const AppNoDeps = Html.component({
  name: "App",
  props: AppProps,
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
  queries: {
    catalog: { query: GetCatalog, args: () => ({}) },
    // The prompt the URL names, read beside the catalog: the prompt page shows it from the same
    // cache entry, so its read never waits for the page's chunk.
    prompt: {
      query: GetPrompt,
      args: ({ props }) => {
        const key = promptKeyFromPath(props.pathname);
        return key === null ? undefined : { key };
      },
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { pathname } = h.props;
    const key = promptKeyFromPath(pathname);
    const catalog = h.queries.catalog;
    const prompts = AsyncResult.isSuccess(catalog) ? catalog.value.prompts : undefined;
    const selected = prompts?.find((prompt) => prompt.key === key);
    const sections = navSections(prompts ?? [], selected);
    const main = AsyncResult.isFailure(catalog)
      ? Message(h, Option.match(AsyncResult.error(catalog), { onNone: () => "The catalog did not load.", onSome: (error) => error.message }), true)
      : prompts === undefined
        ? Message(h, "Loading the catalog…")
        : key !== null
          ? PromptLab(h, { key, props: { promptKey: key }, fallback: (result) => Message(h, result._tag === "Failure" ? "Couldn't load the Lab. Reload to try again." : "Loading the prompt…", result._tag === "Failure") })
          : Message(h, prompts.length > 0 ? "Choose a prompt in the sidebar to open it in the Lab." : "The catalog has no prompts.");
    return AppShell(h, {
      props: {
        appName: "Prompt Studio",
        storageKey: SIDEBAR_STORAGE_KEY,
        sections: selected ? sections : resolveNav(sections, pathname),
        title: selected?.title ?? "Prompts",
        lane: "full",
        initialCollapsed: h.props.initialCollapsed,
        shortcut: h.props.shortcut,
      },
      slots: {
        actions: ThemeToggle(h, { props: { initialTheme: h.props.initialTheme } }),
        main,
      },
    });
  },
});

export const App = AppNoDeps.pipe(Component.provide(Layer.mergeAll(GetCatalog.layer, GetPrompt.layer)));
