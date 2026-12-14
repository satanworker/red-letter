// CodeMirror 6 (live preview) bound to the Automerge text. CodeMirror owns its DOM; Solid only mounts it and
// pushes decorations (a draft's changes, conflicts, comment highlights) when the doc or the comments change.
import { Compartment, EditorState, StateEffect, StateField, Transaction, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, showTooltip, type DecorationSet, type Tooltip, type TooltipView } from "@codemirror/view";
import { Show, createEffect, createMemo, createSignal, on, onCleanup, onMount, type Accessor } from "solid-js";
import { render } from "solid-js/web";
import { comments, targetPr } from "../comments/commentsStore.ts";
import type { Thread } from "../comments/inline.ts";
import { createMentions } from "../comments/Mentions.tsx";
import { keyLabel } from "../palette/keys.ts";
import { AtIcon, TipArrow, btn } from "../ui.tsx";
import { cancelComment, closeThread, commentable, doc, focusEditor, insertImages, isReading, openThread, setView, startComment, submitComment } from "./docStore.ts";
import { commentMarks, commentParses } from "./commentMarks.ts";
import { headingField } from "./headings.ts";
import { flashField } from "./flash.ts";
import { keepPlace } from "./keepPlace.ts";
import { openDocLink, showPanel } from "../repo/repoStore.ts";
import { addToChat } from "./chat.ts";
import { imageUrl } from "./images.ts";
import { docLink } from "./links.ts";
import { editorExtensions, readingMode, tasksWritable } from "./livePreview.ts";
import { cellSelection } from "./tables.ts";
import { automergeSync } from "./sync.ts";
import type { Region } from "./regions.ts";
import type { AgentMark, Session } from "../syncEngine/contract.ts";

class DelWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly by: string,
    readonly block = false,
  ) {
    super();
  }
  eq(o: DelWidget) {
    return o.text === this.text && o.by === this.by && o.block === this.block;
  }
  toDOM() {
    const el = document.createElement("del");
    // a removed paragraph at the start of a line (which may be a heading): its own block of body text, not the
    // heading's size; one removed inside a sentence stays inline, or it would split the sentence
    el.className = this.block ? "rl-del rl-del-block" : "rl-del";
    el.textContent = this.text;
    el.title = `removed ${this.by}`;
    return el;
  }
}

const setDecos = StateEffect.define<DecorationSet>();
const decoField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(d, tr) {
    d = d.map(tr.changes);
    for (const e of tr.effects) if (e.is(setDecos)) d = e.value;
    return d;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// Remote changes (peers, agent replays) must not land on the local undo stack: one Ctrl-Z must never revert
// someone else's edit. sync.ts dispatches them without a userEvent; local typing always has one.
const remoteNotUndoable = EditorState.transactionExtender.of((tr) =>
  tr.docChanged && !tr.annotation(Transaction.userEvent) ? { annotations: Transaction.addToHistory.of(false) } : null,
);

// Figma 22:561: selecting text shows the "Add a comment" pill (#1); pushing it turns the pill into the comment box in
// place (#2). The comment shows in the side panel only once it's sent. One `create` per editor makes CodeMirror keep
// the same tooltip DOM, and a half-written comment, across doc and selection updates.
function commentTooltip() {
  const create = (view: EditorView): TooltipView => {
    const dom = document.createElement("div");
    dom.className = "sel-tip flex flex-col items-center";
    const dispose = render(() => <SelectionTip />, dom);
    let cellRect = new DOMRect();
    return {
      dom,
      // inside a table the position is the whole widget's edge: sit on the selected text instead (as last seen in
      // the cell: once the comment box has focus, the page selection is in the box)
      get getCoords() {
        if (!view.state.field(cellSelection)) return undefined;
        return () => {
          const s = getSelection();
          if (s?.rangeCount && !dom.contains(s.anchorNode)) cellRect = s.getRangeAt(0).getBoundingClientRect();
          return cellRect;
        };
      },
      destroy: () => {
        dispose();
        if (doc.composing) cancelComment(); // the selection went away under a draft
      },
    };
  };
  const make = (state: EditorState): Tooltip | null => {
    const sel = state.field(cellSelection) ?? state.selection.main;
    return commentable(state, sel) ? { pos: sel.from, end: sel.to, above: true, create } : null;
  };
  return StateField.define<Tooltip | null>({
    create: make,
    update: (t, tr) => (tr.docChanged || tr.selection || tr.state.field(cellSelection) !== tr.startState.field(cellSelection) ? make(tr.state) : t),
    provide: (f) => showTooltip.from(f),
  });
}

const pill = "group relative cursor-pointer rounded-xl bg-card px-5 py-2 font-sans text-[12px] leading-4 text-fg shadow-figma backdrop-blur-[2px]";
function SelectionTip() {
  return (
    <>
      <Show
        when={doc.composing}
        fallback={
          // Figma 129:1318 "Add a comment"; pushed (140:2587) shows a grey pill inset 3px. The press opens the box on
          // mousedown, so hover carries the pushed look. Keyboard: the shortcut in its title (Tab can't reach it: Esc,
          // which lets Tab out of the editor, drops the selection).
          <div class="flex gap-1.5">
            <button
              title={`Add a comment (${keyLabel("Mod-Alt-m")})`}
              class={pill}
              onMouseDown={(e) => {
                e.preventDefault(); // keep the editor selection
                startComment();
              }}
            >
              <span class="absolute inset-[3px] hidden rounded-lg bg-rule group-hover:block" />
              <span class="relative">Add a comment</span>
            </button>
            {/* in bb (the plugin's build): the selection quoted into a chat with the agent; comments are for people */}
            <Show when={addToChat}>
              {(add) => (
                <button
                  title="Quote this in a bb chat"
                  class={pill}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    add()();
                  }}
                >
                  <span class="absolute inset-[3px] hidden rounded-lg bg-rule group-hover:block" />
                  <span class="relative">Add to chat</span>
                </button>
              )}
            </Show>
          </div>
        }
      >
        <CommentBox />
      </Show>
      <TipArrow />
    </>
  );
}

// Figma 145:3051 "Write Comment": Enter sends, Shift+Enter is a new line, Esc cancels, "@" mentions someone.
function CommentBox() {
  let input!: HTMLTextAreaElement;
  const [text, setText] = createSignal("");
  const mentions = createMentions(() => input, setText);
  onMount(() => input.focus());
  const send = () => text().trim() && submitComment(text().trim());
  const mention = () => {
    input.setRangeText(input.selectionStart && !/\s/.test(input.value[input.selectionStart - 1]!) ? " @" : "@", input.selectionStart, input.selectionEnd, "end");
    setText(input.value);
    input.focus();
    mentions.update();
  };
  return (
    <div class="relative flex w-[314px] flex-col rounded-xl border-[.5px] border-rule bg-card font-sans text-[12px] text-fg shadow-[0_4px_17.8px_rgba(0,0,0,.1),var(--shadow)]">
      <div class="relative flex px-4 pt-4 pb-2.5">
        <textarea
          ref={input}
          aria-label="Comment"
          placeholder="Write down what you think"
          rows="1"
          class="max-h-48 min-h-4 w-full resize-none bg-transparent leading-4 outline-none [field-sizing:content] placeholder:text-muted"
          onInput={(e) => (setText(e.currentTarget.value), mentions.update())}
          onClick={mentions.update}
          onKeyDown={(e) => {
            if (mentions.onKey(e)) return;
            if (e.key === "Escape") {
              e.preventDefault();
              cancelComment();
              focusEditor();
            } else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <mentions.List />
      </div>
      <div class="flex items-center gap-2 border-t-[.5px] border-line/70 px-4 py-2">
        <button class="cursor-pointer rounded" title="Mention someone" aria-label="Mention someone" onMouseDown={(e) => e.preventDefault()} onClick={mention}>
          <AtIcon />
        </button>
        <button
          class={`${btn} ml-auto disabled:cursor-default disabled:text-mark disabled:hover:bg-card`}
          title="Send (Enter)"
          disabled={!text().trim()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={send}
        >
          Send
        </button>
      </div>
    </div>
  );
}

function decorations(session: Session, len: number, marks: AgentMark[], changes: Region[], threads: Thread[], active: string, hovered: string): DecorationSet {
  const out: Range<Decoration>[] = [];
  const text = session.doc.text;
  const del = (at: number, t: string, by: string) =>
    out.push(Decoration.widget({ widget: new DelWidget(t, by, t.includes("\n") && (at === 0 || text[at - 1] === "\n")), side: -1 }).range(Math.min(at, len)));
  const mark = (from: number, to: number, cls: string, attrs?: Record<string, string>) => {
    from = Math.min(from, len);
    to = Math.min(to, len);
    if (to > from) out.push(Decoration.mark({ class: cls, attributes: attrs }).range(from, to));
  };
  for (const m of marks)
    for (const c of m.conflicts) {
      const r = session.resolve(c);
      if (r) mark(r.from, r.to, "rl-conflict", { title: "You and the agent both edited this. Pick a version in History." });
    }
  for (const c of changes) {
    if (c.before) del(c.from, c.before, "in this draft");
    mark(c.from, c.to, "rl-draft", { title: "edited in this draft" });
  }
  for (const t of threads) {
    if (!t.range) continue;
    // a resolved thread's text shows only while its card in the panel is hovered, and isn't a link to it
    if (!t.resolved) mark(t.range.from, t.range.to, t.id === active ? "rl-comment active" : "rl-comment", { "data-thread": t.id });
    else if (t.id === hovered) mark(t.range.from, t.range.to, "rl-comment active");
  }
  return Decoration.set(out, true);
}

// Reading mode: read-only (paste, typing and table cells off) with the markdown rendered; the comment tooltip stays.
const mode = new Compartment();
const modeOf = (reading: boolean) => [EditorState.readOnly.of(reading), readingMode.of(reading), reading ? EditorView.editorAttributes.of({ class: "cm-reading" }) : []];
// Who can comment: anyone who can edit, or through a PR (a protected branch's comment PR, or the branch's own pull
// request, which turns up after the editor mounts: a reviewer with read access reviews on GitHub).
const tip = new Compartment();
const canComment = (s: Session) => s.canWrite || comments.viaPr || targetPr() !== null;

// Pasted or dropped image files go to git (insertImages); anything else is CodeMirror's.
function images(e: Event, data: DataTransfer | null, pos: number): boolean {
  const files = [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/"));
  if (!files.length) return false;
  e.preventDefault();
  void insertImages(files, pos);
  return true;
}

// Each tab keeps its place in the doc's scroller (#doc, shared by every file): the line at the top when the file was
// left and how far into it, brought back when it's open again (edits since move the line along); a file not open
// before starts at the top.
const places = new Map<string, { pos: number; off: number }>();
function notePlace(view: EditorView, s: Session) {
  const el = view.dom.closest<HTMLElement>("#doc");
  if (!el?.checkVisibility()) return; // under a pull request's tab: nothing to measure
  const top = el.getBoundingClientRect().top - view.documentTop, line = view.lineBlockAtHeight(top);
  places.set(`${s.repoName}\n${s.path}`, { pos: line.from, off: top - line.top });
}
function restorePlace(view: EditorView, s: Session) {
  const el = view.dom.closest<HTMLElement>("#doc"), at = places.get(`${s.repoName}\n${s.path}`);
  if (!el) return;
  if (!at || at.pos > view.state.doc.length) el.scrollTop = 0;
  else view.dispatch({ effects: EditorView.scrollIntoView(at.pos, { y: "start", yMargin: -at.off }) });
}

export function Editor(props: { session: Session; marks: Accessor<AgentMark[]>; changes: Accessor<Region[]>; threads: Accessor<Thread[]> }) {
  let host!: HTMLDivElement;
  onMount(() => {
    const s = props.session;
    const view = new EditorView({
      doc: s.doc.text,
      extensions: [
        ...editorExtensions(),
        decoField,
        commentMarks,
        headingField,
        flashField,
        keepPlace,
        remoteNotUndoable,
        mode.of(modeOf(isReading())),
        tasksWritable.of(s.canWrite),
        // the browser's own spellchecker (Apple's in Safari and on macOS, Google's in Chrome): CodeMirror turns it off
        EditorView.contentAttributes.of({ spellcheck: "true", autocorrect: "on", autocapitalize: "sentences" }),
        s.canWrite ? EditorView.editorAttributes.of({ class: "cm-tasks" }) : [],
        tip.of(canComment(s) ? commentTooltip() : []),
        s.canWrite
          ? EditorView.domEventHandlers({
              paste: (e, v) => !v.state.readOnly && images(e, e.clipboardData, v.state.selection.main.head),
              drop: (e, v) => !v.state.readOnly && images(e, e.dataTransfer, v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.selection.main.head),
            })
          : [],
        imageUrl.of((src) => s.imageUrl(src)),
        docLink.of((href) => openDocLink(s.path, href)),
        automergeSync(s),
      ],
      parent: host,
    });
    setView(view);
    restorePlace(view, s);
    createEffect(on(isReading, (r) => view.dispatch({ effects: mode.reconfigure(modeOf(r)) }), { defer: true }));
    createEffect(on(() => canComment(s), (c) => view.dispatch({ effects: tip.reconfigure(c ? commentTooltip() : []) }), { defer: true }));
    // What the highlights show, apart from where: as text is typed, decoField maps them along (and the comment markup
    // they sit between is re-parsed whenever an edit could move it otherwise: commentParses), so a keystroke doesn't
    // rebuild and diff them all. A draft's changes and a read-only doc (only others' edits reach it) rebuild each time.
    const shape = createMemo(() => {
      doc.version; // the CRDT doc changed: re-read the editor's state (sync.ts has brought it to the editor by now)
      const every = (doc.showChanges || !s.canWrite) && doc.version;
      const threads = props.threads().map((t) => `${t.id}${t.resolved ? "r" : ""}${t.range ? "" : "-"}`).join();
      const marks = props.marks().map((m) => `${m.sha}:${m.conflicts.length}`).join();
      return [commentParses(view.state), threads, marks, every, doc.activeThread, doc.hoveredThread].join("|");
    });
    createEffect(
      on([shape, () => comments.text], () => {
        view.dispatch({ effects: setDecos.of(decorations(s, view.state.doc.length, props.marks(), props.changes(), props.threads(), doc.activeThread, doc.hoveredThread)) });
      }),
    );
    onCleanup(() => {
      notePlace(view, s);
      setView(undefined);
      view.destroy();
    });
  });
  // clicking a comment highlight opens its thread; clicking anywhere else in the text lets it go
  const click = (e: MouseEvent) => {
    const id = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-thread]")?.dataset.thread : undefined;
    if (!id) return closeThread();
    openThread(id);
    showPanel();
  };
  // Table cells are one widget, so the highlights above can't reach them: cells draw in-file comments as
  // [data-thread] spans (tables.ts) and this lights them as .rl-comment does, without redrawing a table when a thread
  // is opened or resolved. Ids are [a-z0-9]+ (comments/inline.ts).
  const cellLights = createMemo(() => {
    const sel = (ids: string[]) => ids.map((id) => `.cm-lp-table [data-thread="${id}"]`).join(",");
    const file = props.threads().filter((t) => t.source === "file");
    const lit = sel(file.filter((t) => !t.resolved).map((t) => t.id));
    const on = sel(file.filter((t) => (t.id === doc.activeThread && !t.resolved) || t.id === doc.hoveredThread).map((t) => t.id));
    return (lit ? `${lit}{background:var(--hl);border-radius:4px;cursor:pointer}` : "") + (on ? `${on}{background:var(--hl-on);border-radius:4px}` : "");
  });
  return (
    <>
      <style>{cellLights()}</style>
      <div id="editor" class="[&_.cm-editor]:min-h-[calc(100%-20px)]" ref={host} onClick={click} />
    </>
  );
}
