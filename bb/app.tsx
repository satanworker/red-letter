// bb-plugin-red-letter — a "Red Letter" page in bb: the app (built from web/ by web/build-bb.ts, served by server.ts)
// in a frame, so its Solid UI and styles stay its own. bb's URL keeps the open doc:
// /plugins/red-letter/docs/<vault>/<path>.
// "Add to chat" on a selection in the doc asks which chat, opens it beside the doc and puts the quote in its composer:
// comments are for people, the chat is for the agent.
import { useEffect, useMemo, useRef, useState } from "react";
import { ThreadChat, ThreadTitle, definePluginApp, experimental_useSidebarThreads as useSidebarThreads, useBbNavigate, useComposers } from "@get-bb/plugin-sdk/app";

const APP = "/api/v1/plugins/red-letter/http/app";
const row = "block w-full truncate rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted";

// What goes into the composer: where the words are from, then the words as a Markdown quote.
export const quoted = (doc: string, quote: string) => `From ${doc}:\n${quote.split("\n").map((l) => `> ${l}`).join("\n")}\n\n`;

function RedLetter({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const frame = useRef<HTMLIFrameElement>(null);
  const doc = subPath.split("/").map(decodeURIComponent).join("/");
  // the frame loads once, on the doc bb's URL named then; later ones are sent to it, so switching docs doesn't reload it
  const first = useRef(doc);
  const shown = useRef(doc);
  const [asking, setAsking] = useState<string | null>(null); // the quote waiting for a chat to be picked
  const [chat, setChat] = useState<string | null>(null); // the thread open beside the doc
  const [pending, setPending] = useState<{ threadId: string; text: string } | null>(null);
  const [filter, setFilter] = useState("");
  const { threads } = useSidebarThreads();
  const composers = useComposers();

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== frame.current?.contentWindow || typeof e.data?.doc !== "string") return;
      if (e.data.type === "red-letter:opened") {
        shown.current = e.data.doc;
        navigate.toPluginPanel("docs", { subPath: e.data.doc, replace: true });
      } else if (e.data.type === "red-letter:chat" && typeof e.data.quote === "string") {
        setFilter("");
        setAsking(quoted(e.data.doc, e.data.quote));
      }
    };
    addEventListener("message", onMessage);
    return () => removeEventListener("message", onMessage);
  }, [navigate]);
  useEffect(() => {
    if (doc && doc !== shown.current) frame.current?.contentWindow?.postMessage({ type: "red-letter:open", doc }, location.origin);
    shown.current = doc;
  }, [doc]);
  // the picked chat's composer appears a moment after the chat does
  useEffect(() => {
    const composer = pending && composers.find((c) => c.scope.kind === "thread" && c.scope.threadId === pending.threadId);
    if (!composer || !pending) return;
    composer.insert(pending.text, { at: "end", block: true });
    composer.focus();
    setPending(null);
  }, [composers, pending]);

  const choices = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return threads
      .filter((t) => !t.isHidden && !t.isArchived && t.id !== chat && t.displayTitle.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 30);
  }, [threads, filter, chat]);
  const addTo = (threadId: string) => {
    if (asking === null) return;
    setChat(threadId);
    setPending({ threadId, text: asking });
    setAsking(null);
  };
  const newChat = () => {
    // a new chat has no thread yet: bb's New thread screen takes the quote as its draft
    if (asking !== null) navigate.toCompose({ initialPrompt: asking, focusPrompt: true, split: true });
    setAsking(null);
  };

  return (
    <div className="relative flex h-full w-full">
      <iframe ref={frame} title="Red Letter" src={`${APP}${first.current ? `?doc=${encodeURIComponent(first.current)}` : ""}`} className="block h-full min-w-0 flex-1 border-0" />
      {chat && (
        <aside aria-label="Side chat" className="flex h-full w-[440px] shrink-0 flex-col border-l border-border bg-background">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm">
            <span className="min-w-0 flex-1 truncate font-medium">
              <ThreadTitle threadId={chat} />
            </span>
            <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => navigate.toThread(chat)}>
              Open thread
            </button>
            <button type="button" aria-label="Close side chat" className="px-1 text-muted-foreground hover:text-foreground" onClick={() => setChat(null)}>
              ×
            </button>
          </div>
          <div className="min-h-0 flex-1">
            <ThreadChat threadId={chat} variant="compact" />
          </div>
        </aside>
      )}
      {asking !== null && (
        <div className="absolute inset-0 z-10 flex items-start justify-center bg-black/20 pt-[15vh]" onClick={() => setAsking(null)}>
          <div
            role="dialog"
            aria-label="Add to chat"
            className="flex max-h-[60vh] w-[420px] flex-col gap-1 rounded-lg border border-border bg-background p-2 shadow-lg"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === "Escape" && setAsking(null)}
          >
            <input
              autoFocus
              aria-label="Find a chat"
              placeholder="Add to which chat?"
              className="rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <div className="min-h-0 overflow-auto">
              {chat && !filter && (
                <button type="button" className={row} onClick={() => addTo(chat)}>
                  <span className="text-muted-foreground">Open beside the doc: </span>
                  <ThreadTitle threadId={chat} />
                </button>
              )}
              {!filter && (
                <button type="button" className={row} onClick={newChat}>
                  + New chat
                </button>
              )}
              {choices.map((t) => (
                <button key={t.id} type="button" className={row} onClick={() => addTo(t.id)}>
                  <ThreadTitle threadId={t.id} />
                </button>
              ))}
              {choices.length === 0 && filter && <p className="px-2 py-1.5 text-sm text-muted-foreground">No chat matches.</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({ id: "red-letter", title: "Red Letter", icon: "MessageSquare", path: "docs", component: RedLetter });
});
