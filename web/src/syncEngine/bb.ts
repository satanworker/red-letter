// The bb plugin's sync engine (contract.ts), in place of site.ts in its build: Markdown files of git checkouts on the bb
// server, edited live. The plugin server holds each file's Automerge doc (bb/live.ts); this page holds a copy of every
// doc that has a tab, and one WebSocket keeps them all up to date with Automerge's sync protocol, so everyone on a file
// types into the same text character by character and a tab is current when it's switched to. The server writes the
// text to the file a moment after it changes (agents read it there) and takes in what they write.
// Away (GLOSSARY.md: Red Letter isn't on the person's screen) the page lets the socket go; back, it opens each doc
// again, says which doc it holds, and catches up. Save is a commit of the file with the note as its title, pushed by imp.
import * as A from "@automerge/automerge";
import { Repo, type DocHandle } from "@automerge/automerge-repo";
import { HttpError, api, rawUrl, wsUrl } from "../bb/github.ts";
import { change } from "../bb/repoService.ts";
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
type Msg = { type: string; n: number; id?: string; peer?: string; login?: string; committed?: boolean; value?: boolean; people?: { peer: string; login: string }[]; from?: string; to?: string; back?: boolean; code?: number; reason?: string };

// This page's copy of a doc: live while it has a tab or is on screen.
type Copy = {
  repo: string;
  path: string;
  tab: boolean;
  session?: Session; // on screen
  handle?: DocHandle<RLDoc>; // none until the server has sent the doc
  id: string; // the server's doc: another one (it lost its copy) has another history, which mustn't merge into this
  serverHeads: A.Heads;
  committed: boolean;
  // on the socket there is now:
  n: number; // the doc's number on it (bb/live.ts); 0: not opened on it
  peer: string; // this page among the doc's people; "": the server hasn't answered yet
  sync: A.SyncState;
  current: boolean; // the copy has all the server had when it last said
  waiting: PromiseWithResolvers<void>[]; // Sessions opened before the doc came
  onChange: () => void;
};

let repo: Repo | undefined; // made on first use: Automerge's wasm isn't loaded at module load (main.tsx)
const copies = new Map<string, Copy>();
const byN = new Map<number, Copy>();
const flushes = new Map<string, () => void>();
let ws: WebSocket | undefined;
let nextN = 1;
let away = false;
let failed = false; // the socket dropped or couldn't open, and isn't back yet: "offline"
const key = (repo: string, path: string) => `${repo}\n${path}`;
const unreachable = () => new HttpError(502, "Couldn't reach the Red Letter plugin.");

function say(c: Copy, m: object) {
  if (c.peer && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ ...m, n: c.n }));
}
function sendSync(c: Copy) {
  if (!c.peer || !c.handle || ws?.readyState !== WebSocket.OPEN) return;
  const [sync, msg] = A.generateSyncMessage(c.handle.doc()!, c.sync);
  c.sync = sync;
  if (!msg) return;
  const out = new Uint8Array(5 + msg.length);
  out[0] = 1;
  new DataView(out.buffer).setUint32(1, c.n, true);
  out.set(msg, 5);
  ws.send(out);
}
// The doc on the socket: the server answers with a hello, and the doc itself unless this page holds it.
function openOn(socket: WebSocket, c: Copy) {
  [c.n, c.peer, c.sync, c.current] = [nextN++, "", A.initSyncState(), false];
  byN.set(c.n, c);
  socket.send(JSON.stringify({ type: "open", n: c.n, repo: c.repo, path: c.path, have: c.handle ? c.id : "" }));
}
function acquire(repo: string, path: string): Copy {
  let c = copies.get(key(repo, path));
  if (c) return c;
  c = { repo, path, tab: false, id: "", serverHeads: [], committed: true, n: 0, peer: "", sync: A.initSyncState(), current: false, waiting: [], onChange: () => sendSync(c!) };
  copies.set(key(repo, path), c);
  if (ws?.readyState === WebSocket.OPEN) openOn(ws, c);
  else connect();
  return c;
}
// The copy is let go: its tab closed, or the file isn't there (any more). why: for Sessions still waiting for the doc.
function drop(c: Copy, why = unreachable()) {
  // also when the server hasn't answered the open yet: it lets go what it was taking up
  if (c.n && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "close", n: c.n }));
  byN.delete(c.n);
  copies.delete(key(c.repo, c.path));
  c.handle?.off("change", c.onChange);
  [c.n, c.peer] = [0, ""];
  for (const w of c.waiting.splice(0)) w.reject(why);
}
// No socket any more: nothing is open on one, and no copy knows whether it is current.
function unplug() {
  ws = undefined;
  byN.clear();
  for (const c of copies.values()) [c.n, c.peer, c.current] = [0, "", false];
}

function connect() {
  if (ws || away || !copies.size) return;
  const socket = (ws = new WebSocket(wsUrl("live")));
  socket.binaryType = "arraybuffer";
  socket.onopen = () => {
    for (const c of copies.values()) openOn(socket, c);
  };
  socket.onmessage = (ev) => {
    if (ws !== socket) return;
    if (typeof ev.data === "string") return control(JSON.parse(ev.data) as Msg);
    const data = new Uint8Array(ev.data as ArrayBuffer), body = data.subarray(5);
    const c = byN.get(new DataView(data.buffer).getUint32(1, true));
    if (!c) return; // a doc let go meanwhile
    if (data[0] === 0) {
      if (c.handle) return;
      c.handle = (repo ??= new Repo({ network: [] })).import<RLDoc>(body);
      c.handle.on("change", c.onChange);
      c.serverHeads = A.getHeads(c.handle.doc()!);
      for (const w of c.waiting.splice(0)) w.resolve();
    } else if (data[0] === 1 && c.handle) {
      c.serverHeads = A.decodeSyncMessage(body).heads;
      c.handle.update((d) => {
        const [doc, sync] = A.receiveSyncMessage(d, c.sync, body);
        c.sync = sync;
        return doc;
      });
    } else return;
    if (!c.current && A.hasHeads(c.handle.doc()!, c.serverHeads)) {
      c.current = true;
      c.session?.noted();
    }
    sendSync(c);
  };
  socket.onclose = () => {
    if (ws !== socket) return; // let go on purpose (away)
    unplug();
    failed = true;
    for (const c of copies.values()) {
      for (const w of c.waiting.splice(0)) w.reject(unreachable());
      c.session?.left();
    }
    setTimeout(connect, 1000 + Math.random() * 2000);
  };
}

function control(m: Msg) {
  const c = byN.get(m.n);
  if (m.type === "flushed") return flushes.get(m.id!)?.();
  if (!c) return;
  const s = c.session;
  if (m.type === "hello") {
    if (c.handle && m.id !== c.id) {
      // the server lost its copy of the doc while this page had it: another doc, whose history must not meet this one's
      byN.delete(c.n);
      copies.delete(key(c.repo, c.path));
      c.handle.off("change", c.onChange);
      ws!.send(JSON.stringify({ type: "close", n: c.n }));
      // shortcut: on screen, the text here stays, unsynced, until a reload; a tab in the background just opens anew
      if (s) s.status.error = "This doc was reset on the server. Copy anything you typed in the last moments, then reload.";
      return s?.noted();
    }
    [c.id, c.peer, c.committed, failed] = [m.id!, m.peer!, m.committed !== false, false];
    sendSync(c);
    s?.shown();
  } else if (m.type === "gone") {
    // 4404: no such doc; 4000: moved or deleted (the app follows the one who did it); 4429, 4500: nothing a retry fixes
    drop(c, new HttpError(m.code === 4404 ? 404 : 502, m.reason || "Couldn't open the document."));
    s?.left();
  } else if (m.type === "committed") c.committed = m.value === true;
  else if (m.type === "people" && s) {
    const here = new Set(m.people!.map((p) => p.peer));
    s.status.people = m.people!.filter((p) => p.peer !== c.peer).map((p) => p.login);
    for (const id of s.carets.keys()) if (!here.has(id)) s.carets.delete(id);
    s.onCarets();
  } else if (m.type === "cursor" && s) {
    s.carets.set(m.peer!, { login: m.login!, from: m.from!, to: m.to!, back: m.back === true });
    return s.onCarets();
  }
  s?.noted();
}

// These are the repo's file tabs: each one's doc is live from now on, and the docs of tabs that went are let go.
export function setTabs(repo: string, _branch: string, paths: string[]) {
  const tabs = new Set(paths.map((p) => key(repo, p)));
  for (const [k, c] of copies) {
    c.tab = tabs.has(k);
    if (!c.tab && !c.session && !c.waiting.length) drop(c);
  }
  for (const p of paths) acquire(repo, p).tab = true;
}

// Red Letter left the person's screen, or is back on it (bb/main.tsx watches). Typing still held goes first: the
// server writes the file when the last page on a doc leaves it, so an agent asked about it right after reads it.
export function setAway(on: boolean) {
  if (away === on) return;
  away = on;
  if (!on) {
    connect();
    for (const c of copies.values()) c.session?.noted(); // "Updating…" until each has caught up
    return;
  }
  for (const c of copies.values()) c.session?.flushEdits();
  const socket = ws;
  unplug();
  socket?.close(1000); // what was sent goes out first
}

export class Session implements Contract {
  handle!: DocHandle<RLDoc>;
  status: Status = { saving: false, dirty: false, commit: "", people: [], online: true, baseHead: "", catchingUp: false };
  onStatus: () => void = () => {};
  synced: Promise<void> = Promise.resolve();
  log: (...a: unknown[]) => void = (...a) => console.log("[rl]", ...a);
  flushEdits: () => void = () => {};
  // others on the file: peer -> where they are (bb/sync.ts draws them)
  carets = new Map<string, Caret>();
  onCarets: () => void = () => {};

  #copy?: Copy;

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
    return this.#copy?.id ?? "";
  }
  // typing the server hasn't got yet
  get unkept() {
    return !this.handle || !A.equals(A.getHeads(this.handle.doc()!), this.#copy!.serverHeads);
  }

  // create: the file is new (the sidebar's "New file", a duplicate) and starts with this text
  async open(create?: string, _draftOf?: string) {
    // a copy from before the file was there (its tab, opened a moment ago) is being told "no such doc": start over
    const early = create === undefined ? undefined : copies.get(key(this.repoName, this.path));
    if (early) drop(early);
    if (create !== undefined) await api("file", { method: "PUT", json: { repo: this.repoName, path: this.path, text: create, sha: "" } });
    const c = (this.#copy = acquire(this.repoName, this.path));
    c.tab ||= early?.tab === true;
    if (!c.handle) {
      const w = Promise.withResolvers<void>();
      c.waiting.push(w);
      await w.promise;
    }
    c.session = this;
    this.handle = c.handle!;
    this.shown();
  }

  // The doc is on screen and the server knows of it: this person is among its people, with their caret.
  shown() {
    const c = this.#copy!;
    if (c.session !== this) return;
    say(c, { type: "view", on: true });
    this.#sendCaret();
    this.noted();
  }
  // What the header says, after something changed under it.
  noted() {
    const c = this.#copy!;
    Object.assign(this.status, { online: !failed, dirty: !c.committed, catchingUp: !failed && !c.current });
    this.onStatus();
  }
  // The socket dropped, or the doc went away under this Session: nobody else to show until it's back.
  left() {
    this.status.people = [];
    this.carets.clear();
    this.onCarets();
    this.noted();
  }

  // This browser's selection, for the others (bb/sync.ts calls it as it moves).
  #caret: { from: number; to: number; back: boolean } | null = null;
  setCaret(from: number, to: number, back: boolean) {
    this.#caret = { from, to, back };
    this.#sendCaret();
  }
  #sendCaret() {
    const c = this.#copy!;
    if (!this.#caret || !c.peer) return;
    const len = this.doc.text.length;
    say(c, { type: "cursor", ...this.anchor(Math.min(this.#caret.from, len), Math.min(this.#caret.to, len)), back: this.#caret.back });
  }

  // Off the screen: the doc stays live if it has a tab.
  close() {
    this.onStatus = this.onCarets = () => {};
    const c = this.#copy;
    if (c?.session !== this) return;
    c.session = undefined;
    say(c, { type: "view", on: false });
    if (!c.tab) drop(c);
  }

  poll(_fresh?: boolean): Promise<void> {
    return Promise.resolve();
  }

  // Resolves once the server has written this browser's typing to the file (or couldn't be asked).
  keep(): Promise<void> {
    const c = this.#copy;
    if (!c?.peer || !this.handle || ws?.readyState !== WebSocket.OPEN) return Promise.resolve();
    const id = crypto.randomUUID(), { promise, resolve } = Promise.withResolvers<void>();
    const done = () => {
      clearTimeout(timer);
      flushes.delete(id);
      resolve();
    };
    const timer = setTimeout(done, 10_000);
    flushes.set(id, done);
    const heads = A.getHeads(this.doc);
    sendSync(c);
    say(c, { type: "flush", id, heads });
    return promise;
  }

  // Save: the file committed, the note its title, and pushed.
  async save(note?: string): Promise<void> {
    if (!this.canWrite) return;
    await this.keep();
    const c = this.#copy!;
    if (this.unkept) {
      this.status.error = "Not connected to the Red Letter plugin: your latest typing isn't on the server yet.";
      return this.onStatus();
    }
    if (c.committed) return;
    this.status.saving = true;
    this.onStatus();
    try {
      await api("commit", { method: "POST", json: { repo: this.repoName, paths: [this.path], message: note ?? "" } });
      c.committed = true;
      this.status.error = undefined;
    } catch (e) {
      this.status.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.status.saving = false;
      this.status.dirty = !c.committed;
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
    const c = this.#copy!;
    this.close();
    if (copies.get(key(c.repo, c.path)) === c) drop(c); // the server may have said "gone" already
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
