// bb-plugin-red-letter — a "Red Letter" page in bb: the app (built from web/ by web/build-bb.ts, served by server.ts)
// in a frame, so its Solid UI and styles stay its own. bb's URL keeps the open doc:
// /plugins/red-letter/docs/<owner>/<repo>/<path>.
// "Add to chat" on the full page starts a new chat with the quote, the doc beside it in the New thread screen's side
// panel; in a side panel it goes to the chat that panel is beside. Comments are for people, the chat for the agent.
// Company docs bb opens (a link in a chat, a file in a tree) open here too, as the file opener for .md.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ThreadChat,
  ThreadTitle,
  definePluginApp,
  experimental_useAppPanel as useAppPanel,
  experimental_useSidebarThreads as useSidebarThreads,
  experimental_useThread as useThread,
  useBbNavigate,
  useComposer,
  useComposers,
  type PluginFileOpenerProps,
} from "@get-bb/plugin-sdk/app";

const APP = "/api/v1/plugins/red-letter/http/app";
const API = "/api/v1/plugins/red-letter/http/";
const PANEL = "red-letter";
const chatTab = { id: "chat", context: { kind: "nav-panel", panelId: PANEL }, availability: "action" } as const;
// a doc beside a chat: a thread's side panel, or the New thread screen's (the same id resolves to its panel action)
const docTab = { id: "doc", context: { kind: "thread" }, availability: "action" } as const;
const row = "block w-full truncate rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted";

// What goes into the composer: where the words are from, then the words as a Markdown quote.
export const quoted = (doc: string, quote: string) => `From ${doc}:\n${quote.split("\n").map((l) => `> ${l}`).join("\n")}\n\n`;
const titleOf = (doc: string) => doc.split("/").pop() || "Red Letter";

// Recent chats to pick one from, found by title.
function ChatPicker({ onPick }: { onPick: (threadId: string, title: string) => void }) {
  const [filter, setFilter] = useState("");
  const { threads } = useSidebarThreads();
  const choices = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return threads
      .filter((t) => !t.isHidden && !t.isArchived && t.displayTitle.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 30);
  }, [threads, filter]);
  return (
    <div className="flex min-h-0 flex-col gap-1">
      <input autoFocus aria-label="Find a chat" placeholder="Which chat?" className="rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div className="min-h-0 overflow-auto">
        {choices.map((t) => (
          <button key={t.id} type="button" className={row} onClick={() => onPick(t.id, t.displayTitle)}>
            <ThreadTitle threadId={t.id} />
          </button>
        ))}
        {choices.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">No chat matches.</p>}
      </div>
    </div>
  );
}

// A chat beside the doc, in the Red Letter page's side panel (its "+"): asks which one first.
function ChatTab({ params }: { subPath: string; params?: unknown }) {
  const given = (params as { threadId?: unknown } | undefined)?.threadId;
  const [threadId, setThreadId] = useState(typeof given === "string" ? given : null);
  if (!threadId) {
    return (
      <div className="flex h-full flex-col p-3">
        <ChatPicker onPick={setThreadId} />
      </div>
    );
  }
  return <ThreadChat threadId={threadId} variant="compact" />;
}

// One app frame for the whole bb window. A Frame borrows it and hands it back when it goes, and it is moved between
// them with moveBefore, which keeps a frame's page where appendChild would load it again: the page, a side panel and
// the next page all show the same running app, open doc, scroll and undo included. A second Frame showing at the
// same time gets a frame of its own. Without moveBefore (older browsers) the move reloads it, as before.
// The app says "red-letter:ready" once it listens; the doc wanted by then is sent to it.
let shared: HTMLIFrameElement | null = null;
let lent: object | null = null;
const moveInto = (to: Element, f: HTMLIFrameElement) => {
  const m = (to as Element & { moveBefore?: (n: Node, ref: Node | null) => void }).moveBefore;
  if (m && f.isConnected) m.call(to, f, null);
  else to.appendChild(f);
};
const parking = () => {
  let p = document.getElementById("red-letter-parking");
  if (!p) {
    p = Object.assign(document.createElement("div"), { id: "red-letter-parking", inert: true });
    p.setAttribute("aria-hidden", "true");
    // laid out (not display:none) so the editor's measurements stay right while it waits
    p.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:600px;visibility:hidden;pointer-events:none";
    document.body.appendChild(p);
  }
  return p;
};
const makeFrame = (doc: string) => {
  const f = document.createElement("iframe");
  f.title = "Red Letter";
  f.src = `${APP}${doc ? `?doc=${encodeURIComponent(doc)}` : ""}`;
  f.style.cssText = "display:block;width:100%;height:100%;border:0";
  f.dataset.doc = f.dataset.src = doc;
  return f;
};
const show = (f: HTMLIFrameElement, doc: string) => {
  if (!doc || doc === f.dataset.doc) return;
  f.dataset.doc = doc;
  f.contentWindow?.postMessage({ type: "red-letter:open", doc }, location.origin);
};
addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.data?.type !== "red-letter:ready") return;
  const f = Array.from(document.querySelectorAll<HTMLIFrameElement>("iframe[data-doc]")).find((x) => x.contentWindow === e.source);
  // only a doc other than the one it was loaded with: sending that again would start opening it over
  if (f?.dataset.doc && f.dataset.doc !== f.dataset.src) f.contentWindow?.postMessage({ type: "red-letter:open", doc: f.dataset.doc }, location.origin);
});

// The app, showing doc ("<owner>/<repo>/<path>", "" for whatever it has open).
function Frame({ doc, onOpened, onChat }: { doc: string; onOpened?: (doc: string) => void; onChat: (doc: string, quote: string) => void }) {
  const slot = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const handlers = useRef({ onOpened, onChat });
  handlers.current = { onOpened, onChat };
  useLayoutEffect(() => {
    const me = {};
    const f = lent ? makeFrame(doc) : (shared ??= makeFrame(doc));
    if (f === shared) lent = me;
    frame.current = f;
    moveInto(slot.current!, f);
    show(f, doc);
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== f.contentWindow || typeof e.data?.doc !== "string") return;
      if (e.data.type === "red-letter:opened") {
        f.dataset.doc = e.data.doc;
        handlers.current.onOpened?.(e.data.doc);
      } else if (e.data.type === "red-letter:chat" && typeof e.data.quote === "string") handlers.current.onChat(e.data.doc, e.data.quote);
    };
    addEventListener("message", onMessage);
    return () => {
      removeEventListener("message", onMessage);
      if (lent === me) {
        lent = null;
        moveInto(parking(), f);
      } else f.remove();
    };
  }, []);
  useEffect(() => {
    if (frame.current) show(frame.current, doc);
  }, [doc]);
  return <div ref={slot} className="h-full w-full" />;
}

// The doc to open beside the chat that full-page "Add to chat" starts: in the New thread screen's side panel, then
// in the new thread's once it is sent (bb may not carry the panel over). Cleared once used, or after a while.
let beside: { doc: string; at: number; composed: boolean } | null = null;

// The page: bb's URL keeps the open doc. "Add to chat" starts a new chat with the quote, the doc beside it.
function RedLetter({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const doc = subPath.split("/").map(decodeURIComponent).join("/");
  return (
    <Frame
      doc={doc}
      onOpened={(d) => {
        localStorage.setItem(lastKey(d), d);
        navigate.toPluginPanel("docs", { subPath: d, replace: true });
      }}
      onChat={(d, quote) => {
        beside = { doc: d, at: Date.now(), composed: false };
        navigate.toCompose({ initialPrompt: quoted(d, quote), focusPrompt: true });
      }}
    />
  );
}

// The last doc open in each repo ("<owner>/<repo>" -> doc), in this browser: switching back to a repo lands there.
const repoOf = (doc: string) => doc.split("/").slice(0, 2).join("/");
const lastKey = (doc: string) => `red-letter:last:${repoOf(doc).toLowerCase()}`;

// In place of bb's thread list while the Red Letter page is open: the repos to switch between, the company docs
// first. The docs of the one open are the app's own file list.
// Drawn at once from the list last seen (kept in this browser), refreshed behind it each time it shows.
type RepoRow = { name: string; title: string };
const REPOS_KEY = "red-letter:repos";
let knownRepos: RepoRow[] | null = (() => {
  try {
    return JSON.parse(localStorage.getItem(REPOS_KEY) ?? "null") as RepoRow[] | null;
  } catch {
    return null;
  }
})();
function Repos({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const [repos, setRepos] = useState(knownRepos);
  useEffect(() => {
    let live = true;
    fetch(`${API}repos`)
      .then((r) => (r.ok ? (r.json() as Promise<RepoRow[]>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((rows) => {
        knownRepos = rows;
        localStorage.setItem(REPOS_KEY, JSON.stringify(rows));
        if (live) setRepos(rows);
      })
      .catch(() => live && setRepos((r) => r ?? [])); // keep what's shown; nothing shown: an empty list, not "Loading…" forever
    return () => void (live = false);
  }, []);
  const open = repoOf(subPath.split("/").map(decodeURIComponent).join("/")).toLowerCase();
  const go = (name: string) => {
    const doc = localStorage.getItem(lastKey(name)) ?? name;
    navigate.toPluginPanel("docs", { subPath: doc });
  };
  return (
    <nav aria-label="Projects" className="flex h-full flex-col gap-0.5 overflow-auto p-2">
      <p className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">Projects</p>
      {repos === null && <p className="px-2 py-1.5 text-sm text-muted-foreground">Loading…</p>}
      {repos?.map((r) => (
        <button
          key={r.name}
          type="button"
          aria-current={r.name.toLowerCase() === open ? "page" : undefined}
          className={`${row} ${r.name.toLowerCase() === open ? "bg-muted font-medium" : ""}`}
          title={r.name}
          onClick={() => go(r.name)}
        >
          {r.title}
          <span className="block truncate text-xs text-muted-foreground">{r.name}</span>
        </button>
      ))}
    </nav>
  );
}

// A doc beside a chat (a thread's or the New thread screen's side panel, opened by its "+", by full-page "Add to
// chat" or as the opener of a company .md file). "Add to chat" goes into that screen's composer: no asking.
function DocBeside({ doc }: { doc: string }) {
  const composers = useComposers();
  const main = useComposer();
  return (
    <Frame
      doc={doc}
      onChat={(d, quote) => {
        // the panel's own screen: a thread's composer, or the New thread screen's
        const c = composers.find((x) => x.scope.kind === main.scope.kind && (x.scope.kind !== "thread" || (main.scope.kind === "thread" && x.scope.threadId === main.scope.threadId))) ?? main;
        c.insert(quoted(d, quote), { at: "end", block: true });
        c.focus();
      }}
    />
  );
}
const docParam = (params: unknown) => {
  const d = (params as { doc?: unknown } | null | undefined)?.doc;
  return typeof d === "string" ? d : "";
};

// Mounted in every thread and New thread composer, drawing nothing: opens the doc full-page "Add to chat" asked for
// in this screen's side panel. On the New thread screen first; then in the thread that screen makes, which is the
// one made after the ask.
function OpenBeside() {
  const composer = useComposer();
  const panel = useAppPanel();
  const threadId = composer.scope.kind === "thread" ? composer.scope.threadId : "";
  const thread = useThread(threadId);
  const createdAt = thread.status === "ready" ? thread.thread.createdAt : null;
  useEffect(() => {
    if (!beside || Date.now() - beside.at > 30 * 60_000) return void (beside = null);
    const b = beside;
    const open = () => panel.openTab({ tab: docTab, params: { doc: b.doc }, title: titleOf(b.doc) });
    if (composer.scope.kind === "new-thread" && !b.composed) {
      if (open()) b.composed = true;
    } else if (composer.scope.kind === "thread" && b.composed && createdAt !== null && createdAt >= b.at) {
      open();
      beside = null;
    }
  }, [composer.scope.kind, createdAt]);
  return null;
}

// bb opening a .md file: Red Letter when it's a company doc, bb's preview otherwise.
function DocOpener({ path, source, Original }: PluginFileOpenerProps) {
  const [doc, setDoc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    // in a thread bb names the environment, not the project (projectId is null then)
    const where: Record<string, string> = source.kind !== "workspace" ? {} : source.environmentId ? { environmentId: source.environmentId } : source.projectId ? { projectId: source.projectId } : {};
    const q = new URLSearchParams({ path, ...where });
    if (source.kind === "thread-storage") return void setDoc(null);
    let live = true;
    fetch(`${API}locate?${q}`)
      .then((r) => r.json() as Promise<{ doc: string | null }>)
      .then((r) => live && setDoc(r.doc ?? null), () => live && setDoc(null));
    return () => void (live = false);
  }, [path, source.kind, source.projectId, source.environmentId]);
  if (doc === undefined) return null;
  return doc ? <DocBeside doc={doc} /> : <Original />;
}

export default definePluginApp((app) => {
  app.slots.navPanel({ id: PANEL, title: "Red Letter", icon: "red-letter/logo", path: "docs", component: RedLetter, experimental_sidebar: Repos });
  app.slots.experimental_tab({ context: chatTab.context, availability: "action", id: chatTab.id, title: "Chat", icon: "red-letter/logo", component: ChatTab, layout: "flush" });
  app.slots.experimental_tab({ ...docTab, title: "Red Letter", icon: "red-letter/logo", component: ({ params }) => <DocBeside doc={docParam(params)} />, layout: "flush" });
  app.slots.experimental_newThreadPanelAction({ id: docTab.id, title: "Red Letter", icon: "red-letter/logo", component: ({ params }) => <DocBeside doc={docParam(params)} /> });
  app.slots.fileOpener({ id: "doc", title: "Red Letter", extensions: ["md"], component: DocOpener });
  app.composer.customize({ id: "doc-beside", scopes: ["thread", "new-thread"], banners: [{ id: "open-beside", chrome: "bare", component: OpenBeside }] });
});
