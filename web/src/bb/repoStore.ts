// In place of ../repo/repoStore.ts in the bb plugin's build: the docs of bb's Docs vaults instead of a GitHub repo.
// A doc's id is "<vault>/<path>", as in bb's own Docs URLs.
import { createStore } from "solid-js/store";
import { plain } from "../comments/inline.ts";
import { editorView, openFile } from "../doc/docStore.ts";
import { cellSelection } from "../doc/tables.ts";
import type { RepoInfo } from "../repo/repoService.ts";
import { errorText } from "../toast.ts";
import { HttpError, api, type User } from "./github.ts";

const [state, set] = createStore({
  user: null as User | null,
  docs: [] as string[],
  vaults: [] as { id: string; name: string }[],
  filesHidden: localStorage.getItem("rl_files") === "hidden" || innerWidth < 900,
  panelHidden: localStorage.getItem("rl_panel") === "hidden",
  path: "", // the open doc's id
  message: "",
  branch: "",
  collaborators: [] as User[],
});
export const repo = state;

// The embedding bb page keeps its URL on the open doc and sends the doc to open when its own URL changes (bb/app.tsx).
const tellHost = (doc: string) => parent !== window && parent.postMessage({ type: "red-letter:opened", doc }, location.origin);

export async function openDoc(id: string) {
  const user = state.user;
  if (!user || id === state.path) return;
  const slash = id.indexOf("/");
  const vault = { full_name: id.slice(0, slash), node_id: "", default_branch: "", permissions: { push: true } } as RepoInfo;
  set({ path: id, message: "" });
  history.replaceState(null, "", `?doc=${encodeURIComponent(id)}${location.hash}`);
  tellHost(id);
  try {
    if (!(await openFile(vault, "", id.slice(slash + 1), user))) set("message", `${id} isn't in the vault.`);
  } catch (e) {
    set("message", `Couldn't open ${id}: ${errorText(e)}`);
  }
}

export async function start() {
  try {
    const [user, files] = await Promise.all([api<User>("whoami"), api<{ docs: string[]; vaults: { id: string; name: string }[] }>("files")]);
    set({ user, docs: files.docs, vaults: files.vaults });
  } catch (e) {
    return set("message", e instanceof HttpError ? e.message : errorText(e));
  }
  addEventListener("message", (e) => {
    if (e.origin === location.origin && e.data?.type === "red-letter:open" && typeof e.data.doc === "string") void openDoc(e.data.doc);
  });
  const first = new URLSearchParams(location.search).get("doc");
  if (first) void openDoc(first);
  else if (!state.docs.length) set("message", "No Markdown files in bb's Docs vaults yet.");
}

let asked = false;
export function loadCollaborators() {
  if (asked) return;
  asked = true;
  api<User[]>("people").then((people) => set("collaborators", people), () => (asked = false));
}

// A link in the doc to another doc of the vault opens it here; anything else is the browser's.
export function openDocLink(from: string, href: string): boolean {
  if (!href || href.startsWith("#") || href.startsWith("//") || /^[a-z][\w+.-]*:/i.test(href)) return false;
  const vault = state.path.slice(0, state.path.indexOf("/"));
  const path = decodeURIComponent(new URL(href, `x://x/${from.split("/").map(encodeURIComponent).join("/")}`).pathname.slice(1));
  if (!state.docs.includes(`${vault}/${path}`)) return false;
  void openDoc(`${vault}/${path}`);
  return true;
}

// "Add to chat" on a selection: its text, without comment markup, goes to the bb page around this app, which asks
// which chat and puts it in that chat's composer (bb/app.tsx). Comments are for people; this is for the agent.
export const addToChat =
  parent === window
    ? null
    : () => {
        const v = editorView();
        const sel = v && (v.state.field(cellSelection) ?? v.state.selection.main);
        const quote = v && sel ? plain(v.state.sliceDoc(sel.from, sel.to)).text.trim() : "";
        if (quote) parent.postMessage({ type: "red-letter:chat", doc: state.path, quote }, location.origin);
      };

export function toggleFiles() {
  set("filesHidden", (h) => !h);
  localStorage.setItem("rl_files", state.filesHidden ? "hidden" : "shown");
}
export function togglePanel() {
  set("panelHidden", (h) => !h);
  localStorage.setItem("rl_panel", state.panelHidden ? "hidden" : "shown");
}
// a comment clicked in the text: its card has to be in sight
export const showPanel = () => state.panelHidden && togglePanel();
export const ensurePullRequest = () => Promise.reject(new Error("No pull requests in bb"));
