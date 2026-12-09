// bb-plugin-red-letter — a "Red Letter" page in bb: the app (built from web/ by web/build-bb.ts, served by server.ts)
// in a frame, so its Solid UI and styles stay its own. bb's URL keeps the open doc:
// /plugins/red-letter/docs/<owner>/<repo>/<path>.
// "Add to chat" on a selection in the doc asks which chat, opens it as a tab in bb's side panel and puts the quote in
// its composer: comments are for people, the chat is for the agent. The side panel's "+" opens a chat too.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ThreadChat,
  ThreadTitle,
  definePluginApp,
  experimental_useAppPanel as useAppPanel,
  experimental_useSidebarThreads as useSidebarThreads,
  useBbNavigate,
  useComposer,
  useComposers,
} from "@get-bb/plugin-sdk/app";

const APP = "/api/v1/plugins/red-letter/http/app";
const PANEL = "red-letter";
const chatTab = { id: "chat", context: { kind: "nav-panel", panelId: PANEL }, availability: "action" } as const;
const row = "block w-full truncate rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted";

// What goes into the composer: where the words are from, then the words as a Markdown quote.
export const quoted = (doc: string, quote: string) => `From ${doc}:\n${quote.split("\n").map((l) => `> ${l}`).join("\n")}\n\n`;

// Recent chats to pick one from, found by title.
function ChatPicker({ onPick, onNew }: { onPick: (threadId: string, title: string) => void; onNew?: () => void }) {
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
        {onNew && !filter && (
          <button type="button" className={row} onClick={onNew}>
            + New chat
          </button>
        )}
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

// A chat beside the doc, in bb's side panel. Opened from the panel's "+" it asks which one first.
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

// The app in a frame. doc: the doc to show ("<owner>/<repo>/<path>", "" for the app's own start page); the frame loads once
// and later docs are sent to it, so switching doesn't reload it.
function Frame({ doc, onOpened, onChat }: { doc: string; onOpened?: (doc: string) => void; onChat: (text: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const first = useRef(doc);
  const shown = useRef(doc);
  const handlers = useRef({ onOpened, onChat });
  handlers.current = { onOpened, onChat };
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== frame.current?.contentWindow || typeof e.data?.doc !== "string") return;
      if (e.data.type === "red-letter:opened") {
        shown.current = e.data.doc;
        handlers.current.onOpened?.(e.data.doc);
      } else if (e.data.type === "red-letter:chat" && typeof e.data.quote === "string") handlers.current.onChat(quoted(e.data.doc, e.data.quote));
    };
    addEventListener("message", onMessage);
    return () => removeEventListener("message", onMessage);
  }, []);
  useEffect(() => {
    if (doc && doc !== shown.current) frame.current?.contentWindow?.postMessage({ type: "red-letter:open", doc }, location.origin);
    shown.current = doc;
  }, [doc]);
  return <iframe ref={frame} title="Red Letter" src={`${APP}${first.current ? `?doc=${encodeURIComponent(first.current)}` : ""}`} className="block h-full w-full border-0" />;
}

// The page: bb's URL keeps the open doc. "Add to chat" asks which chat and opens it in the side panel.
function RedLetter({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const panel = useAppPanel();
  const doc = subPath.split("/").map(decodeURIComponent).join("/");
  const [asking, setAsking] = useState<string | null>(null); // the quote waiting for a chat to be picked
  const [pending, setPending] = useState<{ threadId: string; text: string } | null>(null);
  const composers = useComposers();
  // the picked chat's composer appears a moment after its tab does
  useEffect(() => {
    const composer = pending && composers.find((c) => c.scope.kind === "thread" && c.scope.threadId === pending.threadId);
    if (!composer || !pending) return;
    composer.insert(pending.text, { at: "end", block: true });
    composer.focus();
    setPending(null);
  }, [composers, pending]);

  const addTo = (threadId: string, title: string) => {
    if (asking === null) return;
    panel.openTab({ tab: chatTab, params: { threadId }, title });
    setPending({ threadId, text: asking });
    setAsking(null);
  };
  const newChat = () => {
    // a new chat has no thread yet: bb's New thread screen takes the quote as its draft
    if (asking !== null) navigate.toCompose({ initialPrompt: asking, focusPrompt: true, split: true });
    setAsking(null);
  };

  return (
    <div className="relative h-full w-full">
      <Frame doc={doc} onOpened={(d) => navigate.toPluginPanel("docs", { subPath: d, replace: true })} onChat={setAsking} />
      {asking !== null && (
        <div className="absolute inset-0 z-10 flex items-start justify-center bg-black/20 pt-[15vh]" onClick={() => setAsking(null)}>
          <div
            role="dialog"
            aria-label="Add to chat"
            className="flex max-h-[60vh] w-[420px] flex-col rounded-lg border border-border bg-background p-2 shadow-lg"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === "Escape" && setAsking(null)}
          >
            <ChatPicker onPick={addTo} onNew={newChat} />
          </div>
        </div>
      )}
    </div>
  );
}

// A doc beside a thread's chat, in the thread's side panel (its "+"), as bb's Docs opens one there. "Add to chat" is
// this thread's composer: no asking.
function DocTab({ params }: { threadId: string; params?: unknown }) {
  const composer = useComposer();
  const given = (params as { doc?: unknown } | undefined)?.doc;
  return (
    <Frame
      doc={typeof given === "string" ? given : ""}
      onChat={(text) => {
        composer.insert(text, { at: "end", block: true });
        composer.focus();
      }}
    />
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({ id: PANEL, title: "Red Letter", icon: "MessageSquare", path: "docs", component: RedLetter });
  app.slots.experimental_tab({ context: chatTab.context, availability: "action", id: chatTab.id, title: "Chat", icon: "MessageSquare", component: ChatTab, layout: "flush" });
  app.slots.experimental_tab({ context: { kind: "thread" }, availability: "action", id: "doc", title: "Red Letter", icon: "MessageSquare", component: DocTab, layout: "flush" });
});
