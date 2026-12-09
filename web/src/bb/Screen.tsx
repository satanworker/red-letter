// The bb plugin's screen (bb/app.tsx shows it in bb): the vaults' docs, the open one in the editor, its comments.
// The editor, the comment panel and docStore are the app's own; what they stand on is swapped at build (build-bb.ts).
// The header is the site's (EditorScreen): the files toggle over the sidebar, the wordmark, the save state and the
// comments toggle over the panel.
import { For, Show, createMemo, type JSX } from "solid-js";
import { CommentsPanel } from "../comments/CommentsPanel.tsx";
import { selectThreads } from "../comments/commentsSelectors.ts";
import { commentThreads } from "../doc/commentMarks.ts";
import { Editor } from "../doc/Editor.tsx";
import { doc, editorState, focusEditor } from "../doc/docStore.ts";
import { keyLabel } from "../palette/keys.ts";
import { Toasts } from "../Toasts.tsx";
import { FolderIcon, Logo, SidebarIcon, iconBtn, listKeys, pressed, rowHover } from "../ui.tsx";
import { comments } from "./commentsStore.ts";
import { openDoc, repo, toggleFiles, togglePanel } from "./repoStore.ts";

const none = () => [];

// The docs of one vault as folders: { "plans": { "q1.md": "<doc id>" }, "readme.md": "<doc id>" }
type Tree = { [name: string]: Tree | string };
export function treeOf(docs: string[], vault: string): Tree {
  const root: Tree = {};
  for (const id of docs) {
    if (!id.startsWith(`${vault}/`)) continue;
    const parts = id.slice(vault.length + 1).split("/");
    let at = root;
    for (const dir of parts.slice(0, -1)) at = (at[dir] ??= {}) as Tree;
    at[parts.at(-1)!] = id;
  }
  return root;
}

const folder = "flex cursor-pointer list-none items-center gap-1.5 truncate rounded-md px-2 py-1";
function Folder(props: { tree: Tree; depth: number; prefix: string }): JSX.Element {
  // folders first, then docs, each by name
  const names = () => Object.keys(props.tree).sort((a, b) => Number(typeof props.tree[a] === "string") - Number(typeof props.tree[b] === "string") || a.localeCompare(b));
  return (
    <For each={names()}>
      {(name) => {
        const node = props.tree[name]!;
        return typeof node === "string" ? (
          <a
            href={`?doc=${encodeURIComponent(node)}`}
            title={node}
            aria-current={node === repo.path ? "page" : undefined}
            style={{ "padding-left": `${8 + props.depth * 14}px` }}
            class={`block truncate rounded-md py-1 pr-2 ${rowHover} ${node === repo.path ? pressed : ""}`}
            onClick={(e) => {
              e.preventDefault();
              void openDoc(node);
            }}
          >
            {name.replace(/\.md$/, "")}
          </a>
        ) : (
          <details open={props.depth === 0 || repo.path.startsWith(`${props.prefix}${name}/`)}>
            <summary class={`${folder} ${rowHover}`} style={{ "padding-left": `${8 + props.depth * 14}px` }}>
              <FolderIcon />
              <span class="truncate">{name}</span>
            </summary>
            <Folder tree={node} depth={props.depth + 1} prefix={`${props.prefix}${name}/`} />
          </details>
        );
      }}
    </For>
  );
}

export function Screen() {
  const threads = createMemo(() => {
    doc.version;
    const state = editorState();
    return doc.session && state ? selectThreads(commentThreads(state), doc.session.doc.text, comments.text, comments.prThreads) : [];
  });
  const saved = () => (doc.status.error ? `Not saved: ${doc.status.error}` : doc.status.saving ? "Saving…" : doc.status.dirty ? "Unsaved changes" : "Saved");
  return (
    <div class="flex h-screen flex-col">
      <header class="relative z-[3] flex h-[35px] shrink-0 items-center whitespace-nowrap bg-side shadow-figma outline-[.5px] -outline-offset-[.5px] outline-line">
        <span class={`flex shrink-0 items-center self-stretch border-r-[.5px] border-line pl-[9.5px] ${repo.filesHidden ? "w-[38px]" : "w-60"}`}>
          <button class={iconBtn} title={`${repo.filesHidden ? "Show files" : "Hide files"} (${keyLabel("Mod-\\")})`} aria-label={repo.filesHidden ? "Show files" : "Hide files"} aria-controls="files" onClick={toggleFiles}>
            <SidebarIcon closed={repo.filesHidden} />
          </button>
        </span>
        {/* the wordmark links home on the site; here there is no other page */}
        <span class="flex min-w-0 flex-1 justify-center" onClick={(e) => e.preventDefault()}>
          <Logo />
        </span>
        <div class={`flex shrink-0 items-center justify-end gap-3 self-stretch border-l-[.5px] border-line pr-[9.5px] pl-3 ${repo.panelHidden ? "" : "min-w-80"}`}>
          <Show when={doc.session}>
            <span role="status" class={doc.status.error ? "text-red" : "text-muted"}>
              {saved()}
            </span>
          </Show>
          <button class={iconBtn} title={`${repo.panelHidden ? "Show comments" : "Hide comments"} (${keyLabel("Mod-Shift-\\")})`} aria-label={repo.panelHidden ? "Show comments" : "Hide comments"} aria-controls="panel" onClick={togglePanel}>
            <SidebarIcon closed={repo.panelHidden} right />
          </button>
        </div>
      </header>
      <main class="relative flex min-h-0 flex-1">
        <nav id="files" aria-label="Documents" hidden={repo.filesHidden} class="w-60 shrink-0 overflow-auto border-r-[.5px] border-line bg-side px-2 py-3" onKeyDown={(e) => listKeys(e, "a, summary")}>
          <For each={repo.vaults}>
            {(v) => (
              <section class="mb-3">
                <h2 class="px-2 pb-1 text-[11px] font-medium tracking-wide text-faint uppercase">{v.name}</h2>
                <Folder tree={treeOf(repo.docs, v.id)} depth={0} prefix={`${v.id}/`} />
              </section>
            )}
          </For>
        </nav>
        <div id="doc" class="group/doc relative flex min-h-0 flex-1 flex-col overflow-auto bg-bg [scrollbar-gutter:stable]">
          <Show when={doc.session} keyed fallback={<p class="mx-auto my-[20vh] max-w-[440px] px-6 text-[14px] text-muted">{repo.message || (repo.path ? "Opening…" : "Pick a document on the left.")}</p>}>
            {(s) => (
              <>
                <Editor session={s} marks={none} changes={none} threads={threads} />
                <div class="flex-1" />
              </>
            )}
          </Show>
        </div>
        <aside
          id="panel"
          aria-label="Comments"
          hidden={repo.panelHidden}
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
    </div>
  );
}
