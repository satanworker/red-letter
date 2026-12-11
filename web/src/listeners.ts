// The page's global listeners, which only dispatch store actions: navigation without page loads, the workspace's keys,
// polling when the page is looked at again, unsaved text on leaving. Wired once by each entry (main.tsx, bb/main.tsx).
import { leavingWithUnsaved, tick } from "./doc/docStore.ts";
import { keysOf, runKeys } from "./palette/commands.ts";
import { palette, togglePalette } from "./palette/paletteStore.ts";
import { navigateTo, openInBackground, openRoute, repo } from "./repo/repoStore.ts";

export function listen() {
  // Same-document navigation: links, back/forward and navigateTo() switch files without reloading the page.
  // The OAuth callback stays a page load: it's where GitHub sends the browser.
  window.navigation?.addEventListener("navigate", (e) => {
    const url = new URL(e.destination.url);
    if (!e.canIntercept || e.hashChange || e.downloadRequest !== null || url.pathname === "/auth/callback") return;
    // history.replaceState fires one too (sameDocument, not a traversal): openRoute fixing the URL of the file it's
    // already opening. Opening it again made the first open stale, and that one alone starts background sync.
    if (e.navigationType !== "traverse" && e.destination.sameDocument) return;
    // focusReset manual: the browser's default puts focus on <body> once the file has opened, out of the file tree a
    // keyboard user opened it from (or the doc, switching tabs by key: setView hands focus to the next editor)
    e.intercept({ handler: () => openRoute(url), focusReset: "manual" });
  });
  // Without the Navigation API (older Safari): back/forward and plain clicks on the app's links (the file tree, tabs) go
  // through navigateTo's history API fallback instead of loading the page. A #part of this page stays the browser's.
  if (!window.navigation) {
    addEventListener("popstate", () => void openRoute(new URL(location.href)));
    addEventListener("click", (e) => {
      const a = e.target instanceof Element ? e.target.closest("a") : null;
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !a || a.target || a.hasAttribute("download")) return;
      if (a.origin !== location.origin || a.pathname === "/auth/callback" || (a.pathname === location.pathname && a.search === location.search)) return;
      e.preventDefault();
      navigateTo(a.pathname + a.search + a.hash);
    });
  }
  // ⌘/Ctrl+click on a link into a repo: a background tab here, not a new browser tab. A plain click opens its tab.
  addEventListener("click", (e) => {
    const a = e.target instanceof Element ? e.target.closest("a") : null;
    if (!(e.metaKey || e.ctrlKey) || !a || a.target || a.origin !== location.origin || repo.screen !== "workspace") return;
    if (a.pathname.split("/").filter(Boolean).length < 2) return; // the logo: the landing page has no tabs
    e.preventDefault();
    openInBackground(a.pathname);
  });
  addEventListener("focus", () => tick());
  // The workspace's keys (palette/commands.ts), from anywhere: captured before the editor, which would otherwise take
  // them. While the palette is open only ⌘K (closing it) is global; its other keys are its own.
  addEventListener(
    "keydown",
    (e) => {
      if (repo.screen !== "workspace" || !(e.ctrlKey || e.metaKey || e.altKey || e.key === "F6")) return; // typing: none of ours
      const keys = keysOf(e);
      if (keys === "Mod-k") togglePalette();
      else if (palette.open || !runKeys(keys)) return;
      e.preventDefault();
      e.stopPropagation();
    },
    { capture: true },
  );
  addEventListener("online", () => tick(true)); // queued comments and failed saves go out as soon as the network is back
  addEventListener("visibilitychange", () => !document.hidden && tick()); // a hidden tab stops polling; shown again, it catches up
  addEventListener("beforeunload", (e) => {
    if (leavingWithUnsaved()) e.preventDefault();
  });
}
