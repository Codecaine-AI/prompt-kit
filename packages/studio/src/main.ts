/**
 * The browser entry: reads the stored shell choices once, mounts the App on #root, and provides
 * platform Layers only. The design system loads in its order (guide/consume.md): fonts, tokens,
 * the agent-viewer host contract the Lab's colors read, then the shell layout.
 */
import "@codecaine-ai/design-system/fonts.css";
import "@codecaine-ai/design-system/tokens.css";
import "@codecaine-ai/design-system/host-contract.css";
import "@codecaine-ai/design-system/layout.css";
import "./index.css";
import { BrowserHost } from "@effect/ui/html";
import { Data, Effect, Layer } from "effect";
import { NARROW_VIEWPORT_QUERY } from "./_components/AppShell/constants";
import { shortcutLabel } from "./_components/AppShell/utils";
import { App, PromptLab, SIDEBAR_STORAGE_KEY } from "./App";
import { promptKeyFromPath } from "./shared/catalog";

const readStored = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // Storage is blocked (privacy settings, sandboxed iframe).
  }
};

// The browser is read here, before the first paint, so the App's init stays pure.
const stored = readStored(SIDEBAR_STORAGE_KEY);
const props = {
  pathname: window.location.pathname,
  // The stored choice, else the viewport: collapsed at 800px or less.
  initialCollapsed:
    stored === "collapsed" || stored === "expanded"
      ? stored === "collapsed"
      : typeof window.matchMedia === "function" && window.matchMedia(NARROW_VIEWPORT_QUERY).matches,
  // index.html sets data-theme before the first paint: the stored choice, else the OS.
  initialTheme: document.documentElement.dataset["theme"] === "dark" ? ("dark" as const) : ("light" as const),
  shortcut: shortcutLabel(navigator.userAgent),
};

// The Lab's chunk failed to load, such as after a rebuild replaced it. The browser keeps the
// failure, so only a reload recovers. One reload a minute at most, so a chunk that still fails
// shows the page's failure line, not a reload loop.
const RELOADED_KEY = "prompt-studio.preload-reload";
window.addEventListener("vite:preloadError", () => {
  try {
    if (Date.now() - Number(window.sessionStorage.getItem(RELOADED_KEY)) < 60_000) return;
    window.sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
  } catch {
    return; // Storage is blocked: no guard against a loop, so no reload.
  }
  window.location.reload();
});

// A prompt page starts loading the Lab's chunk now, beside the catalog and prompt reads.
if (promptKeyFromPath(props.pathname) !== null) void PromptLab.preload();

// Dev only: the DevTools client logs each session to the machine's DevTools server
// (EFFECT_UI_DEVTOOLS_SERVER, else port 4774). A build folds import.meta.env.DEV to false,
// so it drops devLayer, its error class and the import: a production build holds no DevTools client.
const devLayer = () => {
  class DevLayerUnavailable extends Data.TaggedError("DevLayerUnavailable")<{ readonly cause: unknown }> {}
  return Layer.unwrap(
    Effect.tryPromise({
      try: () => import("@effect/ui-devtools"),
      catch: (cause) => new DevLayerUnavailable({ cause }),
    }).pipe(
      Effect.map(({ DevTools }) =>
        DevTools.layer({ server: import.meta.env.EFFECT_UI_DEVTOOLS_SERVER ?? "http://127.0.0.1:4774" }),
      ),
    ),
  );
};
const DevLive = import.meta.env.DEV ? devLayer() : Layer.empty;

Layer.launch(BrowserHost.mount(App, props, document.getElementById("root")!).pipe(Layer.provide(DevLive))).pipe(
  Effect.runFork,
);
