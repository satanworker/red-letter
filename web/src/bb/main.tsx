// The bb plugin's entry (build-bb.ts): the app itself, on the files of bb's Docs vaults instead of a GitHub repo,
// framed in bb by bb/app.tsx. No hub (docs sync through the plugin server), sign-in, bug reports or service worker.
// Automerge is its /slim build (build-bb.ts): the wasm loads first, and nothing may call Automerge at module load.
import { initializeWasm } from "@automerge/automerge";
import wasmUrl from "@automerge/automerge/automerge.wasm" with { type: "file" };
import { createEffect, createRoot } from "solid-js";
import { render } from "solid-js/web";
import { App } from "../App.tsx";
import "../app.css";
import { listen } from "../listeners.ts";
import { fixtureRepo, navigateTo, openRoute, repo } from "../repo/repoStore.ts";
import { setAway } from "../syncEngine/bb.ts";
import { api } from "./github.ts";

await initializeWasm(wasmUrl);

// bb names a doc "<owner>/<repo>/<path>" (its URL, the frame's ?doc=), which is the app's route for it too, short of
// the branch: the app adds the checkout's.
const routeOf = (doc: string) => `/${doc.split("/").map(encodeURIComponent).join("/")}`;

// No doc given: the company docs repo, which the plugin lists first; the other repos are a click away.
const first = new URLSearchParams(location.search).get("doc") || (await api<{ name: string }[]>("repos").catch(() => []))[0]?.name;
history.replaceState(null, "", first?.includes("/") ? routeOf(first) : "/");
render(() => <App />, document.getElementById("app")!);
listen();
void openRoute(new URL(location.href));

// bb/app.tsx moves this one running app between the full page and narrow side panels. Narrow, the files and comments
// make way for the doc, as an app started there would; wide again, they are as the user left them. (fixtureRepo: the
// store's setter that doesn't save the choice.)
let narrow = innerWidth < 900;
addEventListener("resize", () => {
  if (narrow === (narrow = innerWidth < 900)) return;
  fixtureRepo({ filesHidden: narrow || localStorage.getItem("rl_files") === "hidden", panelHidden: narrow || localStorage.getItem("rl_panel") === "hidden" });
});

// The site's dark styles answer to the OS (@media (prefers-color-scheme: dark), in app.css, Tailwind's dark: and the
// diagrams' own <style>); in bb they answer to bb's theme, whatever the OS. Chromium doesn't pass a frame element's
// color-scheme to that query, so each such rule is switched on ("all") or off ("not all") here, new sheets included.
let dark = false;
const darkRules = new Set<CSSMediaRule>();
const scanned = new WeakSet<CSSStyleSheet>();
const collect = (rules: CSSRuleList) => {
  for (const r of Array.from(rules)) {
    if (r instanceof CSSMediaRule && /prefers-color-scheme:\s*dark/.test(r.media.mediaText)) darkRules.add(r);
    if ("cssRules" in r) collect((r as CSSGroupingRule).cssRules); // nested: @layer, Tailwind's rules
  }
};
const followTheme = () => {
  for (const sheet of Array.from(document.styleSheets)) {
    if (scanned.has(sheet)) continue;
    scanned.add(sheet);
    try {
      collect(sheet.cssRules);
    } catch {} // another origin's sheet (the font's): nothing of ours in it
  }
  for (const r of darkRules) r.media.mediaText = dark ? "all" : "not all";
};
if (parent !== window)
  new MutationObserver((ms) => ms.some((m) => Array.from(m.addedNodes).some((n) => n.nodeName.toLowerCase() === "style" || n.nodeName.toLowerCase() === "link" || (n instanceof Element && n.querySelector("style")))) && followTheme()).observe(document, { childList: true, subtree: true });

// bb's colours, not the site's: each of the app's colour tokens (../app.css) set from the bb page's theme variable
// that plays its part, again whenever bb's theme changes. Tokens with no bb counterpart (highlights, code, the red
// of deletions' background) keep the site's, light or dark as bb is (followTheme above).
const fromBb: Record<string, string> = {
  bg: "background", side: "sidebar", card: "background", bg2: "accent",
  fg: "foreground", muted: "muted-foreground", faint: "muted-foreground",
  mark: "border", line: "input", rule: "border", hover: "accent", on: "muted", red: "destructive",
};
if (parent !== window) {
  const bb = parent.document.documentElement;
  const theme = () => {
    const cs = getComputedStyle(bb), root = document.documentElement.style;
    for (const [token, name] of Object.entries(fromBb)) {
      const v = cs.getPropertyValue(`--${name}`).trim();
      if (v) root.setProperty(`--${token}`, v);
      else root.removeProperty(`--${token}`);
    }
    dark = bb.classList.contains("dark");
    root.colorScheme = dark ? "dark" : "light"; // light-dark() (code colours) and the browser's own controls
    followTheme();
  };
  theme();
  new MutationObserver(theme).observe(bb, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
}

// The bb page keeps its URL on the open doc, and sends the doc to open when its own URL changes.
if (parent !== window) {
  createRoot(() => createEffect(() => repo.repo && repo.path && parent.postMessage({ type: "red-letter:opened", doc: `${repo.repo.full_name}/${repo.path}` }, location.origin)));
  addEventListener("message", (e) => {
    if (e.origin === location.origin && e.data?.type === "red-letter:open" && typeof e.data.doc === "string" && e.data.doc.includes("/")) navigateTo(routeOf(e.data.doc));
  });
  // the frame may have been moved to another doc's place while this loaded: the page answers with the doc it wants
  parent.postMessage({ type: "red-letter:ready" }, location.origin);
}

// Away (GLOSSARY.md): Red Letter isn't on the person's screen. bb moves the frame off-screen while it shows something
// else (bb/app.tsx), and the browser hides a tab in the background or behind another window. The sync engine then
// lets its socket go, and takes it up again on return. A second's grace: bb moves the frame through off-screen on its
// way between the full page and a side panel.
let inView = true, leaving = 0;
const look = () => {
  clearTimeout(leaving);
  if (inView && !document.hidden) setAway(false);
  else leaving = window.setTimeout(() => setAway(true), 1000);
};
new IntersectionObserver((seen) => {
  inView = seen.at(-1)!.isIntersecting;
  look();
}).observe(document.documentElement);
addEventListener("visibilitychange", look);
