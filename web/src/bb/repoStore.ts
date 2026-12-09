// In place of ../repo/repoStore.ts in the bb plugin's build: the docs of bb's Docs vaults instead of a GitHub repo.
// A doc's id is "<vault>/<path>", as in bb's own Docs URLs.
import { createStore } from "solid-js/store";
import { openFile } from "../doc/docStore.ts";
import type { RepoInfo } from "../repo/repoService.ts";
import { errorText } from "../toast.ts";
import { HttpError, api, type User } from "./github.ts";

const [state, set] = createStore({
  user: null as User | null,
  docs: [] as string[],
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
    const [user, files] = await Promise.all([api<User>("whoami"), api<{ docs: string[] }>("files")]);
    set({ user, docs: files.docs });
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

export const showPanel = () => {};
export const ensurePullRequest = () => Promise.reject(new Error("No pull requests in bb"));
