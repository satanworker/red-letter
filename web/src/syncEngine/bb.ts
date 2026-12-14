// The bb plugin's sync engine (contract.ts), in place of site.ts in its build: one Markdown file of a git checkout on
// the bb server, edited live. The plugin server holds the file's Automerge doc (bb/live.ts); this browser holds a copy
// and the two keep each other up to date with Automerge's sync protocol over one WebSocket, so everyone on the file
// types into the same text character by character. The server writes the text to the file a moment after it changes
// (agents read it there) and takes in what they write. Save is a commit of the file with the note as its title,
// pushed by imp.
import * as A from "@automerge/automerge";
import { Repo, type DocHandle } from "@automerge/automerge-repo";
import { HttpError, api, rawUrl, wsUrl } from "../bb/github.ts";
import { change, fileUrl } from "../bb/repoService.ts";
import { firstEmoji } from "../doc/docSelectors.ts";
import { toast } from "../toast.ts";
import { anchor, resolve, type Anchor, type RLDoc, type RepoOpened, type Session as Contract, type Status } from "./contract.ts";

// The site's snapshot refs: none here.
export const NO_SNAPSHOT = "";
export const snapshotRef = async (_branch: string, path: string) => path;
export const snapshotHeads = async (_repo: string, _branch: string, _fresh?: boolean) => new Map<string, string>();
export const forgetCopy = async (_repo: string, _branch: string, _path: string) => {};
// After a repo opens: the sidebar's icons, from every doc's title in one request. Nothing is brought in.
export async function repoOpened(repo: string, _branch: string, docs: string[], on: RepoOpened) {
  const titles = await api<Record<string, string>>(`titles?repo=${encodeURIComponent(repo)}`);
  if (on.stale()) return;
  for (const p of docs) if (!on.isOpen(p)) on.icon(p, firstEmoji(titles[p] ?? ""));
}

// Someone else's selection on the file, as Automerge cursors (Session.anchor's); back: the caret is at `from`.
export type Caret = { login: string; from: string; to: string; back: boolean };
type Msg = { type: string; id?: string; peer?: string; login?: string; committed?: boolean; value?: boolean; people?: { peer: string; login: string }[]; from?: string; to?: string; back?: boolean };

let repo: Repo | undefined; // made on first use: Automerge's wasm isn't loaded at module load (main.tsx)
// The docs this page has had open, as they were left: going back to one shows it at once while its socket catches up.
const copies = new Map<string, { handle: DocHandle<RLDoc>; id: string; heads: A.Heads; committed: boolean }>();
const frame = (kind: number, body: Uint8Array) => {
  const out = new Uint8Array(1 + body.length);
  out[0] = kind;
  out.set(body, 1);
  return out;
};

export class Session implements Contract {
  handle!: DocHandle<RLDoc>;
  // offline until the server answers
  status: Status = { saving: false, dirty: false, commit: "", people: [], online: false, baseHead: "" };
  onStatus: () => void = () => {};
  synced: Promise<void> = Promise.resolve();
  log: (...a: unknown[]) => void = (...a) => console.log("[rl]", ...a);
  flushEdits: () => void = () => {};
  // others on the file: peer -> where they are (sync.ts draws them)
  carets = new Map<string, Caret>();
  onCarets: () => void = () => {};

  #ws?: WebSocket;
  #docId = ""; // the server's doc: another one (it lost its copy) has another history, which mustn't merge into this
  #peer = "";
  #sync = A.initSyncState();
  #serverHeads: A.Heads = [];
  #committed = true;
  #closed = false;
  #flushes = new Map<string, () => void>();
  #onChange = () => this.#send();
  get #key() {
    return `${this.repoName}\n${this.path}`;
  }

  // repoName: the checkout's GitHub name (bb/repoService.ts); path: the file in it.
  constructor(
    readonly repoName: string,
    _nodeId: string,
    readonly branch: string,
    readonly path: string,
    readonly canWrite: boolean,
    _user: unknown,
  ) {}

  get doc(): A.Doc<RLDoc> {
    this.flushEdits();
    return this.handle.doc()!;
  }
  get docId() {
    return this.#docId;
  }
  // typing the server hasn't got yet
  get unkept() {
    return !this.handle || !A.equals(A.getHeads(this.handle.doc()!), this.#serverHeads);
  }

  // create: the file is new (the sidebar's "New file", a duplicate) and starts with this text
  async open(create?: string, _draftOf?: string) {
    if (create !== undefined) copies.delete(this.#key);
    if (create !== undefined) await api("file", { method: "PUT", json: { repo: this.repoName, path: this.path, text: create, sha: "" } });
    const copy = copies.get(this.#key);
    if (!copy) return new Promise<void>((resolve, reject) => this.#connect(resolve, reject));
    // "offline" is for a socket that failed, not one still connecting
    [this.handle, this.#docId, this.#serverHeads, this.#committed] = [copy.handle, copy.id, copy.heads, copy.committed];
    Object.assign(this.status, { online: true, dirty: !copy.committed });
    this.handle.on("change", this.#onChange);
    this.#connect();
  }

  #connect(opened?: () => void, failed?: (e: Error) => void) {
    const ws = (this.#ws = new WebSocket(wsUrl(fileUrl(this.repoName, this.path).replace(/^file/, "live"))));
    ws.binaryType = "arraybuffer";
    ws.onmessage = (ev) => {
      if (this.#ws !== ws) return;
      if (typeof ev.data === "string") return this.#control(JSON.parse(ev.data) as Msg);
      const data = new Uint8Array(ev.data as ArrayBuffer), body = data.subarray(1);
      if (data[0] === 0) {
        // the whole doc, on joining: the first time it's this copy; after a reconnect, whatever the server got meanwhile
        if (!this.handle) this.handle = (repo ??= new Repo({ network: [] })).import<RLDoc>(body);
        else this.handle.update((d) => A.merge(d, A.load<RLDoc>(body)));
        this.#sync = A.initSyncState();
        this.#serverHeads = A.getHeads(A.load<RLDoc>(body));
        if (opened) {
          this.handle.on("change", this.#onChange);
          opened();
          opened = failed = undefined;
        }
        this.#send();
        this.#sendCaret();
      } else if (data[0] === 1 && this.handle) {
        this.#serverHeads = A.decodeSyncMessage(body).heads;
        this.handle.update((d) => {
          const [doc, sync] = A.receiveSyncMessage(d, this.#sync, body);
          this.#sync = sync;
          return doc;
        });
        this.#send();
      }
    };
    ws.onclose = (ev) => {
      if (this.#ws !== ws) return;
      this.#ws = undefined;
      if (ev.code >= 4000) copies.delete(this.#key); // moved, deleted, unreadable: no copy to come back to
      failed?.(new HttpError(ev.code === 4404 ? 404 : 502, ev.reason || "Couldn't reach the Red Letter plugin."));
      if (!opened) {
        this.status.online = false;
        this.status.people = [];
        this.carets.clear();
        this.onCarets();
        this.onStatus();
      }
      // 4000: moved or deleted (the app follows it); 4xxx: nothing a retry fixes
      if (!this.#closed && !opened && ev.code < 4000) setTimeout(() => !this.#closed && this.#connect(), 1000 + Math.random() * 2000);
    };
  }

  #control(m: Msg) {
    if (m.type === "hello") {
      if (this.#docId && m.id !== this.#docId) {
        // shortcut: the server lost its copy of the doc while this page had it; the text here stays, unsynced, until a reload
        copies.delete(this.#key);
        this.#closed = true;
        this.#ws?.close();
        this.#ws = undefined;
        this.status.error = "This doc was reset on the server. Copy anything you typed in the last moments, then reload.";
      }
      this.#docId = m.id!;
      this.#peer = m.peer!;
      this.#committed = m.committed !== false;
      this.status.online = true;
    } else if (m.type === "people") {
      const here = new Set(m.people!.map((p) => p.peer));
      this.status.people = m.people!.filter((p) => p.peer !== this.#peer).map((p) => p.login);
      for (const id of this.carets.keys()) if (!here.has(id)) this.carets.delete(id);
      this.onCarets();
    } else if (m.type === "cursor") {
      this.carets.set(m.peer!, { login: m.login!, from: m.from!, to: m.to!, back: m.back === true });
      this.onCarets();
      return;
    } else if (m.type === "committed") this.#committed = m.value === true;
    else if (m.type === "flushed") return this.#flushes.get(m.id!)?.();
    this.status.dirty = !this.#committed;
    this.onStatus();
  }

  #send() {
    if (this.#ws?.readyState !== WebSocket.OPEN || !this.handle) return;
    const [sync, msg] = A.generateSyncMessage(this.handle.doc()!, this.#sync);
    this.#sync = sync;
    if (msg) this.#ws.send(frame(1, msg));
  }

  // This browser's selection, for the others (sync.ts calls it as it moves).
  #caret: { from: number; to: number; back: boolean } | null = null;
  setCaret(from: number, to: number, back: boolean) {
    this.#caret = { from, to, back };
    this.#sendCaret();
  }
  #sendCaret() {
    if (!this.#caret || this.#ws?.readyState !== WebSocket.OPEN) return;
    const len = this.doc.text.length;
    const a = this.anchor(Math.min(this.#caret.from, len), Math.min(this.#caret.to, len));
    this.#ws.send(JSON.stringify({ type: "cursor", ...a, back: this.#caret.back }));
  }

  close() {
    if (this.handle) {
      this.handle.off("change", this.#onChange);
      if (!this.#closed && this.#docId) copies.set(this.#key, { handle: this.handle, id: this.#docId, heads: this.#serverHeads, committed: this.#committed });
    }
    this.#closed = true;
    this.onStatus = this.onCarets = () => {};
    this.#ws?.close(1000);
  }

  poll(_fresh?: boolean): Promise<void> {
    return Promise.resolve();
  }

  // Resolves once the server has written this browser's typing to the file (or couldn't be asked).
  keep(): Promise<void> {
    if (!this.handle || this.#ws?.readyState !== WebSocket.OPEN) return Promise.resolve();
    const id = crypto.randomUUID();
    this.#send();
    this.#ws.send(JSON.stringify({ type: "flush", id, heads: A.getHeads(this.doc) }));
    return new Promise<void>((done) => {
      const timer = setTimeout(() => (this.#flushes.delete(id), done()), 10_000);
      this.#flushes.set(id, () => (clearTimeout(timer), this.#flushes.delete(id), done()));
    });
  }

  // Save: the file committed, the note its title, and pushed.
  async save(note?: string): Promise<void> {
    if (!this.canWrite) return;
    await this.keep();
    if (this.unkept) {
      this.status.error = "Not connected to the Red Letter plugin: your latest typing isn't on the server yet.";
      return this.onStatus();
    }
    if (this.#committed) return;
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
      this.status.dirty = !this.#committed;
      this.onStatus();
    }
  }

  anchor(from: number, to: number): Anchor {
    return anchor(this.doc, from, to);
  }
  resolve(a: Anchor): { from: number; to: number } | null {
    return resolve(this.doc, a);
  }

  // The site's: an agent's conflict marks and drafts. bb has neither, and nothing on its screens leads here.
  resolveConflict(_sha: string, _i: number, _text: string | null) {}
  updateFromBase(): Promise<void> {
    return Promise.reject(new HttpError(404, "Not available in bb"));
  }
  dropBranch(): Promise<void> {
    return Promise.reject(new HttpError(404, "Not available in bb"));
  }

  // The open file moved (to) or deleted, with the rest of a folder's when it's one of them (also.plan: repoStore).
  async remove(to?: string, also?: { plan: (parent: string) => Promise<{ tree: object[] }>; message: string }) {
    await this.keep();
    const more = also ? ((await also.plan("")).tree as { from: string; to: string | null; copy: boolean }[]) : [];
    await change(this.repoName, [{ from: this.path, to: to ?? null, copy: false }, ...more], also?.message ?? (to ? `Move ${this.path} to ${to} in Red Letter` : `Delete ${this.path} in Red Letter`));
    this.close();
    copies.delete(this.#key);
  }

  // A picture next to the doc is read from the checkout; pasting one isn't supported here.
  imageUrl(src: string): Promise<string | null> {
    if (/^(https?:|data:|blob:)/.test(src)) return Promise.resolve(src);
    const path = decodeURIComponent(new URL(src, `x://x/${this.path.split("/").map(encodeURIComponent).join("/")}`).pathname.slice(1));
    return Promise.resolve(rawUrl(this.repoName, path));
  }
  addImage(_file: globalThis.File): Promise<string | null> {
    toast("Pasting pictures isn't supported in bb yet. Put the file in the repository and link it.");
    return Promise.resolve(null);
  }
}
