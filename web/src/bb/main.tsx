// The bb plugin's entry (build-bb.ts): the app itself, on the files of bb's Docs vaults instead of a GitHub repo,
// framed in bb by bb/app.tsx. No Automerge, hub, sign-in, bug reports or service worker.
import { createEffect, createRoot } from "solid-js";
import { render } from "solid-js/web";
import { App } from "../App.tsx";
import "../app.css";
import { listen } from "../listeners.ts";
import { navigateTo, openRoute, repo } from "../repo/repoStore.ts";

// bb names a doc "<owner>/<repo>/<path>" (its URL, the frame's ?doc=), which is the app's route for it too, short of
// the branch: the app adds the checkout's.
const routeOf = (doc: string) => `/${doc.split("/").map(encodeURIComponent).join("/")}`;

const first = new URLSearchParams(location.search).get("doc");
history.replaceState(null, "", first?.includes("/") ? routeOf(first) : "/");
render(() => <App />, document.getElementById("app")!);
listen();
void openRoute(new URL(location.href));

// The bb page keeps its URL on the open doc, and sends the doc to open when its own URL changes.
if (parent !== window) {
  createRoot(() => createEffect(() => repo.repo && repo.path && parent.postMessage({ type: "red-letter:opened", doc: `${repo.repo.full_name}/${repo.path}` }, location.origin)));
  addEventListener("message", (e) => {
    if (e.origin === location.origin && e.data?.type === "red-letter:open" && typeof e.data.doc === "string" && e.data.doc.includes("/")) navigateTo(routeOf(e.data.doc));
  });
}
