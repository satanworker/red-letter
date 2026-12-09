// In place of ../doc/session.ts in the bb plugin's build: one Markdown file in a bb Docs vault, read and saved through
// the plugin's routes. No CRDT, no git: the editor's text is saved a moment after typing stops, the file is read again
// every few seconds, and what someone else saved meanwhile (a teammate, an agent replying to a comment) is merged in
// (merge.ts). Same surface as the real Session, as far as docStore, Editor and sync use it.
import type { ChangeDesc } from "@codemirror/state";
import type { Anchor, RLDoc, Status } from "../doc/session.ts";
import { toast } from "../toast.ts";
import { HttpError, api } from "./github.ts";
import { merge3 } from "./merge.ts";

export type { AgentMark, Anchor, Base, ConflictMark, RLDoc, Status } from "../doc/session.ts";
export class DocReset extends Error {}

type File = { text: string; sha: string };

export class Session {
  status: Status = { saving: false, dirty: false, commit: "", people: [], online: true, baseHead: "" };
  onStatus: () => void = () => {};
  synced: Promise<void> = Promise.resolve();
  log: (...a: unknown[]) => void = (...a) => console.log("[rl]", ...a);
  flushEdits: () => void = () => {};

  #text = "";
  #base = ""; // the file as last read or saved
  #sha = "";
  #listeners = new Set<() => void>();
  #anchors = new Map<string, { from: number; to: number }>();
  #saveTimer: number | undefined;
  #pollTimer: number | undefined;
  #queue: Promise<void> = Promise.resolve();
  // what docStore and sync use of an Automerge handle: change events
  handle = {
    on: (_: "change", f: () => void) => void this.#listeners.add(f),
    off: (_: "change", f: () => void) => void this.#listeners.delete(f),
  };

  // repoName: the vault's id; path: the file in it. The other arguments are the real Session's.
  constructor(
    readonly repoName: string,
    _nodeId: string,
    readonly branch: string,
    readonly path: string,
    readonly canWrite: boolean,
    _user: unknown,
  ) {}

  get #url() {
    return `file?doc=${encodeURIComponent(`${this.repoName}/${this.path}`)}`;
  }
  get doc(): RLDoc {
    return { text: this.#text };
  }
  get unkept() {
    return this.status.dirty;
  }

  async open() {
    const f = await api<File>(this.#url);
    this.#text = this.#base = f.text;
    this.#sha = f.sha;
    this.#pollTimer = window.setInterval(() => !document.hidden && void this.poll(), 3000);
  }

  close() {
    clearInterval(this.#pollTimer);
    clearTimeout(this.#saveTimer);
    void this.save();
  }

  // The editor's text changed (sync.ts). text: the new text when the edit was made here; null when it's one of ours
  // (a merge) on its way into the editor.
  edited(changes: ChangeDesc, text: string | null) {
    for (const [id, a] of this.#anchors) this.#anchors.set(id, { from: changes.mapPos(a.from, 1), to: Math.max(changes.mapPos(a.from, 1), changes.mapPos(a.to, -1)) });
    if (text === null || text === this.#text) return;
    this.#text = text;
    this.#dirty();
    this.#emit();
  }

  #emit() {
    for (const f of this.#listeners) f();
  }
  #dirty() {
    this.status.dirty = this.#text !== this.#base;
    this.onStatus();
    clearTimeout(this.#saveTimer);
    if (this.status.dirty && this.canWrite) this.#saveTimer = window.setTimeout(() => void this.save(), 800);
  }

  // Someone else's copy of the file: merged with what's unsaved here, and into the editor.
  #take(theirs: File) {
    const m = merge3(this.#base, this.#text, theirs.text);
    if (m.conflict) toast(`${this.path.split("/").pop()} was changed by someone else in the same place you were editing. Your version was kept.`);
    this.#base = theirs.text;
    this.#sha = theirs.sha;
    const changed = m.text !== this.#text;
    this.#text = m.text;
    if (changed) this.#emit();
    this.#dirty();
  }

  poll(): Promise<void> {
    return (this.#queue = this.#queue.then(async () => {
      try {
        const f = await api<File | { same: true }>(`${this.#url}&sha=${this.#sha}`);
        if ("text" in f) this.#take(f);
        this.status.online = true;
      } catch (e) {
        this.status.online = false;
        this.log("reading the file:", String(e));
      }
    }));
  }

  keep() {
    return this.save();
  }
  save(_note?: string): Promise<void> {
    clearTimeout(this.#saveTimer);
    return (this.#queue = this.#queue.then(async () => {
      this.flushEdits();
      // a save refused because the file moved on merges that copy in and goes again
      for (let attempt = 0; attempt < 3 && this.canWrite && this.#text !== this.#base; attempt++) {
        const sent = this.#text;
        this.status.saving = true;
        this.onStatus();
        try {
          const { sha } = await api<{ sha: string }>("file", { method: "PUT", json: { doc: `${this.repoName}/${this.path}`, text: sent, sha: this.#sha } });
          this.#base = sent;
          this.#sha = sha;
          this.status.error = undefined;
        } catch (e) {
          if (e instanceof HttpError && e.status === 409 && e.body && typeof (e.body as File).text === "string") this.#take(e.body as File);
          else {
            this.status.error = e instanceof Error ? e.message : String(e);
            break;
          }
        } finally {
          this.status.saving = false;
        }
      }
      this.#dirty();
    }));
  }

  // A range that follows edits: the editor's changes move it along (edited).
  anchor(from: number, to: number): Anchor {
    const id = String(this.#anchors.size);
    this.#anchors.set(id, { from, to });
    return { from: id, to: id };
  }
  resolve(a: Anchor): { from: number; to: number } | null {
    return this.#anchors.get(a.from) ?? null;
  }

  // A picture next to the doc is read from the vault; pasting one isn't supported here.
  imageUrl(src: string): Promise<string | null> {
    if (/^(https?:|data:|blob:)/.test(src)) return Promise.resolve(src);
    const path = decodeURIComponent(new URL(src, `x://x/${this.path.split("/").map(encodeURIComponent).join("/")}`).pathname.slice(1));
    return Promise.resolve(new URL(`raw?doc=${encodeURIComponent(`${this.repoName}/${path}`)}`, location.href).href);
  }
  addImage(_file: globalThis.File): Promise<string | null> {
    toast("Pasting pictures isn't supported in bb yet. Put the file in the vault and link it.");
    return Promise.resolve(null);
  }
}
