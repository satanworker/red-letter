// The bb plugin's screen (bb/app.tsx shows it in bb): the vaults' docs, the open one in the editor, its comments.
// The editor, the comment panel and docStore are the app's own; what they stand on is swapped at build (build-bb.ts).
import { For, Show, createMemo } from "solid-js";
import { CommentsPanel } from "../comments/CommentsPanel.tsx";
import { selectThreads } from "../comments/commentsSelectors.ts";
import { commentThreads } from "../doc/commentMarks.ts";
import { Editor } from "../doc/Editor.tsx";
import { doc, editorState, focusEditor } from "../doc/docStore.ts";
import { Toasts } from "../Toasts.tsx";
import { listKeys, pressed, rowHover } from "../ui.tsx";
import { comments } from "./commentsStore.ts";
import { openDoc, repo } from "./repoStore.ts";

const none = () => [];

export function Screen() {
  const threads = createMemo(() => {
    doc.version;
    const state = editorState();
    return doc.session && state ? selectThreads(commentThreads(state), doc.session.doc.text, comments.text, comments.prThreads) : [];
  });
  const saved = () => (doc.status.error ? `Not saved: ${doc.status.error}` : doc.status.saving || doc.status.dirty ? "Saving…" : "Saved");
  return (
    <>
      <main class="relative flex h-screen min-h-0">
        <nav aria-label="Documents" class="w-52 shrink-0 overflow-auto border-r-[.5px] border-line bg-side px-2 py-3" onKeyDown={(e) => listKeys(e, "a")}>
          <For each={repo.docs}>
            {(id) => (
              <a
                href={`?doc=${encodeURIComponent(id)}`}
                title={id}
                aria-current={id === repo.path ? "page" : undefined}
                class={`block truncate rounded-md px-2 py-1 ${rowHover} ${id === repo.path ? pressed : ""}`}
                onClick={(e) => {
                  e.preventDefault();
                  void openDoc(id);
                }}
              >
                {id.slice(id.indexOf("/") + 1).replace(/\.md$/, "")}
              </a>
            )}
          </For>
        </nav>
        <div id="doc" class="group/doc relative flex min-h-0 flex-1 flex-col overflow-auto bg-bg [scrollbar-gutter:stable]">
          <Show when={doc.session} keyed fallback={<p class="mx-auto my-[20vh] max-w-[440px] px-6 text-[14px] text-muted">{repo.message || (repo.path ? "Opening…" : "Pick a document on the left.")}</p>}>
            {(s) => (
              <>
                <Editor session={s} marks={none} changes={none} threads={threads} />
                <div class="flex-1" />
                <div class="sticky bottom-0 z-[5] h-0">
                  <p role="status" class={`absolute right-0 bottom-0 flex h-6 items-center rounded-tl-xl border-t-[.4px] border-l-[.4px] border-rule bg-card px-3 font-light whitespace-nowrap ${doc.status.error ? "text-red" : "text-muted"}`}>
                    {saved()}
                  </p>
                </div>
              </>
            )}
          </Show>
        </div>
        <aside
          id="panel"
          aria-label="Comments"
          class="w-80 shrink-0 overflow-auto border-l-[.5px] border-line bg-side px-3 py-4"
          onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && !(e.target as Element).matches("input, textarea, select") && focusEditor()}
        >
          <Show when={doc.session} keyed>
            {(s) => (
              <div id="comments" class="flex flex-col gap-4">
                <CommentsPanel canComment={s.canWrite} threads={threads} />
              </div>
            )}
          </Show>
        </aside>
      </main>
      <Toasts />
    </>
  );
}
