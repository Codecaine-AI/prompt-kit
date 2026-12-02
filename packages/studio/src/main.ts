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
import { Effect, Layer } from "effect";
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

Layer.launch(BrowserHost.mount(App, props, document.getElementById("root")!)).pipe(Effect.runFork);
