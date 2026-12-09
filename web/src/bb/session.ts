// In place of ../doc/session.ts in the bb plugin's build: one Markdown file of a git checkout on the bb server, read
// and written through the plugin's routes. No CRDT: the editor's text is written to the file a moment after typing
// stops (kept, as the real Session keeps unsaved text in a snapshot), the file is read again every few seconds, and
// what someone else wrote meanwhile (a teammate, an agent replying to a comment) is merged in (merge.ts). Save is the
// real one's: a commit of the file with the note as its title, pushed, here by imp. Same surface as the real Session,
// as far as the stores, Editor and sync use it.
import type { ChangeDesc } from "@codemirror/state";
import type { Anchor, RLDoc, Status } from "../doc/session.ts";
import { iconOf } from "../doc/docSelectors.ts";
import { toast } from "../toast.ts";
import { HttpError, api, rawUrl } from "./github.ts";
import { merge3 } from "./merge.ts";
import { change, fileUrl } from "./repoService.ts";

export type { AgentMark, Anchor, Base, ConflictMark, RLDoc, RefUpdate, Status } from "../doc/session.ts";
export class DocReset extends Error {}

// What repoStore keeps in step with git for the docs that aren't open: nothing to keep here but the sidebar's icons.
export const NO_SNAPSHOT = "";
export const snapshotRef = async (_branch: string, path: string) => path;
export const snapshotHeads = async (_repo: string, _branch: string, _fresh?: boolean) => new Map<string, string>();
export const prefetchTexts = async (_repo: string, _sha: string, _paths: string[]) => {};
export const forgetCopy = async (_repo: string, _branch: string, _path: string) => {};
export const syncCopy = async (repo: string, _branch: string, path: string, _snapshot?: string, _head?: string, _isOpen?: () => boolean): Promise<string> =>
  iconOf((await api<File>(fileUrl(repo, path))).text);

type File = { text: string; sha: string; committed: boolean };

export class Session {
  status: Status = { saving: false, dirty: false, commit: "", people: [], online: true, baseHead: "" };
  onStatus: () => void = () => {};
  synced: Promise<void> = Promise.resolve();
  log: (...a: unknown[]) => void = (...a) => console.log("[rl]", ...a);
  flushEdits: () => void = () => {};

  #text = "";
  #base = ""; // the file as last read or written
  #committed = true; // the file is as in git, and that commit is on GitHub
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

  #removed = false;
  // repoName: the checkout's GitHub name (bb/repoService.ts); path: the file in it.
  constructor(
    readonly repoName: string,
    _nodeId: string,
    readonly branch: string,
    readonly path: string,
    readonly canWrite: boolean,
    _user: unknown,
  ) {}

  get #url() {
    return fileUrl(this.repoName, this.path);
  }
  get doc(): RLDoc {
    return { text: this.#text };
  }
  // text only this browser has: not written to the file yet
  get unkept() {
    return this.#text !== this.#base;
  }

  // create: the file is new (the sidebar's "New file", a duplicate) and starts with this text
  async open(create?: string, _draftOf?: string) {
    const f = create === undefined ? await api<File>(this.#url) : { text: create, committed: false, ...(await api<{ sha: string }>("file", { method: "PUT", json: { repo: this.repoName, path: this.path, text: create, sha: "" } })) };
    this.#text = this.#base = f.text;
    this.#sha = f.sha;
    this.#committed = f.committed;
    this.status.dirty = !f.committed;
    this.#pollTimer = window.setInterval(() => !document.hidden && void this.poll(), 3000);
  }

  close() {
    clearInterval(this.#pollTimer);
    clearTimeout(this.#saveTimer);
    void this.keep();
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
    this.status.dirty = this.unkept || !this.#committed;
    this.onStatus();
    clearTimeout(this.#saveTimer);
    if (this.unkept && this.canWrite) this.#saveTimer = window.setTimeout(() => void this.keep(), 800);
  }

  // Someone else's copy of the file: merged with what's unsaved here, and into the editor.
  #take(theirs: File) {
    const m = merge3(this.#base, this.#text, theirs.text);
    if (m.conflict) toast(`${this.path.split("/").pop()} was changed by someone else in the same place you were editing. Your version was kept.`);
    this.#base = theirs.text;
    this.#sha = theirs.sha;
    this.#committed = theirs.committed ?? false;
    const changed = m.text !== this.#text;
    this.#text = m.text;
    if (changed) this.#emit();
    this.#dirty();
  }

  poll(): Promise<void> {
    return (this.#queue = this.#queue.then(async () => {
      try {
        if (this.#removed) return;
        const f = await api<File | { same: true; committed: boolean }>(`${this.#url}&sha=${this.#sha}`);
        if ("text" in f) this.#take(f);
        else if (f.committed !== this.#committed) (this.#committed = f.committed), this.#dirty();
        this.status.online = true;
      } catch (e) {
        this.status.online = false;
        this.log("reading the file:", String(e));
      }
    }));
  }

  // The text written to the file (not committed): a write refused because the file moved on merges that copy in and
  // goes again.
  keep(): Promise<void> {
    clearTimeout(this.#saveTimer);
    return (this.#queue = this.#queue.then(() => this.#write()));
  }
  async #write() {
    this.flushEdits();
    for (let attempt = 0; attempt < 3 && this.canWrite && !this.#removed && this.unkept; attempt++) {
      const sent = this.#text;
      try {
        const { sha } = await api<{ sha: string }>("file", { method: "PUT", json: { repo: this.repoName, path: this.path, text: sent, sha: this.#sha } });
        this.#base = sent;
        this.#sha = sha;
        this.#committed = false;
        this.status.error = undefined;
      } catch (e) {
        const newer = (e as { body?: Partial<File> }).body;
        if (e instanceof HttpError && e.status === 409 && typeof newer?.text === "string" && typeof newer.sha === "string") this.#take({ committed: false, ...newer } as File);
        else {
          this.status.error = e instanceof Error ? e.message : String(e);
          break;
        }
      }
    }
    this.#dirty();
  }
  // Save: the file committed, the note its title, and pushed.
  save(note?: string): Promise<void> {
    clearTimeout(this.#saveTimer);
    return (this.#queue = this.#queue.then(async () => {
      await this.#write();
      if (!this.canWrite || this.#removed || this.status.error || this.#committed) return;
      this.status.saving = true;
      this.onStatus();
      try {
        await api("commit", { method: "POST", json: { repo: this.repoName, paths: [this.path], message: note ?? "" } });
        this.#committed = true;
        this.status.error = undefined;
      } catch (e) {
        this.status.error = e instanceof Error ? e.message : String(e);
      } finally {
        this.status.saving = false;
        this.#dirty();
      }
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

  // The open file moved (to) or deleted, with the rest of a folder's when it's one of them (also.plan: repoStore).
  async remove(to?: string, also?: { plan: (parent: string) => Promise<{ tree: object[] }>; message: string }) {
    await this.keep();
    if (this.status.error) throw new Error(this.status.error);
    const more = also ? ((await also.plan("")).tree as { from: string; to: string | null; copy: boolean }[]) : [];
    await change(this.repoName, [{ from: this.path, to: to ?? null, copy: false }, ...more], also?.message ?? (to ? `Move ${this.path} to ${to} in Red Letter` : `Delete ${this.path} in Red Letter`));
    this.#removed = true;
    clearInterval(this.#pollTimer);
  }

  // A picture next to the doc is read from the vault; pasting one isn't supported here.
  imageUrl(src: string): Promise<string | null> {
    if (/^(https?:|data:|blob:)/.test(src)) return Promise.resolve(src);
    const path = decodeURIComponent(new URL(src, `x://x/${this.path.split("/").map(encodeURIComponent).join("/")}`).pathname.slice(1));
    return Promise.resolve(rawUrl(this.repoName, path));
  }
  addImage(_file: globalThis.File): Promise<string | null> {
    toast("Pasting pictures isn't supported in bb yet. Put the file in the vault and link it.");
    return Promise.resolve(null);
  }
}
