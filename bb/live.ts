// Live co-editing for the open docs. The server holds each open file's Automerge doc and syncs it with every browser
// on it (Automerge's sync protocol over the plugin's WebSocket, web/src/syncEngine/bb.ts), so typing merges character by
// character. A moment after the doc changes, its text is written to the file, so agents in the checkout read it; what
// they write to the file is taken in as an edit made where the file last was, so it merges with typing meanwhile.
// The doc is kept in the plugin's folder beside the heads its file was written at: a restart picks up the same history
// (browsers still open merge into it), and an edit made to the file while nobody had it open is taken in the same way.
//
// One socket per browser page carries every doc it has in a tab. Nothing lives on the socket that the page can't send
// again: after a drop it reconnects and opens each doc anew, saying which doc it holds, and the sync protocol works
// out the rest. Every frame names its doc by `n`, a number the page picks when it opens the doc on this socket.
// Binary [kind][n, 4 bytes little-endian][body]: 0 the whole doc (to a page that doesn't hold it), 1 a sync message
// (both ways). Text, JSON. Browser -> server:
//   open {n, repo, path, have}  have: the id of the doc the page holds ("": none); it then sends the first sync message
//   close {n}
//   view {n, on}                the doc is on the person's screen: only then are they among its people
//   cursor {n, from, to, back}  (Automerge cursors)
//   flush {n, id, heads}        write the file once the doc has these heads: Save and leaving wait for it
// Server -> browser: hello {n, id, peer, committed}, gone {n, code, reason} (4404 no such doc, 4000 moved or deleted,
// 4429 too many, 4500), people {n, people: [{peer, login}]}, cursor {n, peer, login, from, to, back},
// committed {n, value}, flushed {n, id}.
import * as A from "@automerge/automerge/slim";
import { automergeWasmBase64 } from "@automerge/automerge/automerge.wasm.base64";
import type { ExperimentalPluginWebSocket as Socket } from "@get-bb/plugin-sdk";
import { createHash, randomUUID } from "node:crypto";
import { unwatchFile, watchFile } from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

type Text = { text: string };
type Cursor = { from: string; to: string; back: boolean };
// One page's hold on one doc. drop: the page's socket forgets it (the doc went away under it).
type Peer = { socket: Socket; n: number; id: string; login: string; sync: A.SyncState; viewing: boolean; cursor?: Cursor; flushes: { id: string; heads: A.Heads }[]; live: Live; drop: () => void };
type Live = {
  file: string;
  id: string; // the doc's identity: a browser holding another doc's history must not merge it in (duplicated text)
  doc: A.Doc<Text>;
  heads: A.Heads; // where the doc's text is the file's, as last written or read
  text: string; // that text
  committed: boolean;
  peers: Set<Peer>;
  timer?: ReturnType<typeof setTimeout>;
  queue: Promise<unknown>; // file reads and writes, one at a time
  gone: boolean;
};
// One browser page on its socket: what it sends, and its end.
export type Page = { receive(data: string | Uint8Array): void; close(): void };
// The file a repo's path names, and whether nothing of it is left to save; null: no such doc.
type Find = (repo: string, path: string) => Promise<{ file: string; committed: () => Promise<boolean> } | null>;

const wasm = A.initializeBase64Wasm(automergeWasmBase64);
const WRITE_MS = 250; // a write at most this long after a change, also while typing goes on
const WATCH_MS = 300;
const MAX_DOCS = 200; // on one socket: far past any tab strip
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const frame = (kind: number, n: number, body: Uint8Array) => {
  const out = new Uint8Array(5 + body.length);
  out[0] = kind;
  new DataView(out.buffer).setUint32(1, n, true);
  out.set(body, 5);
  return out;
};
// written whole beside the file, then moved over it: a crash mid-write leaves the old file
async function writeWhole(file: string, data: string) {
  const tmp = join(dirname(file), `.${randomUUID()}.tmp`);
  await writeFile(tmp, data);
  await rename(tmp, file);
}

// dir: where docs are kept; log: problems worth a line.
export function liveDocs(dir: string, log: (m: string) => void = () => {}) {
  const open = new Map<string, Promise<Live>>();
  const store = (file: string) => join(dir, `${sha(file)}.json`);
  const queued = <T>(l: Live, job: () => Promise<T>): Promise<T> => {
    const next = l.queue.then(job, job);
    l.queue = next.catch((e) => log(`${l.file}: ${String(e)}`));
    return next;
  };
  const send = (p: Peer, m: string | Uint8Array) => p.socket.readyState === 1 && p.socket.send(m);
  const say = (p: Peer, m: object) => send(p, JSON.stringify({ ...m, n: p.n }));
  const tell = (l: Live, m: object, but?: Peer) => {
    for (const p of l.peers) if (p !== but) say(p, m);
  };
  const people = (l: Live) => tell(l, { type: "people", people: [...l.peers].filter((o) => o.viewing).map((o) => ({ peer: o.id, login: o.login })) });
  const syncTo = (l: Live, p: Peer) => {
    const [s, m] = A.generateSyncMessage(l.doc, p.sync);
    p.sync = s;
    if (m) send(p, frame(1, p.n, m));
  };

  // The file's text when it isn't what was last written: someone else's edit of that text, applied where the doc read
  // as it (so typing since merges with it). true: the doc changed.
  function take(l: Live, text: string): boolean {
    if (text === l.text) return false;
    const fork = A.change(A.clone(A.view(l.doc, l.heads)), (d) => A.updateText(d, ["text"], text));
    const change = A.getLastLocalChange(fork);
    // applyChanges, not changeAt: automerge 3.5.0's changeAt is wrong with concurrent edits (web/src/doc/replay.ts)
    if (change) [l.doc] = A.applyChanges(l.doc, [change]);
    l.heads = change ? [A.decodeChange(change).hash] : l.heads;
    l.text = text;
    return !!change;
  }

  function changed(l: Live) {
    for (const p of l.peers) syncTo(l, p);
    l.timer ??= setTimeout(() => void queued(l, () => write(l)), WRITE_MS);
    for (const p of l.peers)
      for (const f of p.flushes.splice(0)) {
        if (A.hasHeads(l.doc, f.heads)) void queued(l, () => write(l)).then(() => say(p, { type: "flushed", id: f.id }));
        else p.flushes.push(f);
      }
  }

  async function write(l: Live) {
    clearTimeout(l.timer);
    l.timer = undefined;
    if (l.gone) return;
    const now = await readFile(l.file, "utf8").catch(() => null);
    if (now === null) return; // deleted or moved by someone else: not brought back
    if (take(l, now)) for (const p of l.peers) syncTo(l, p);
    const text = l.doc.text;
    // shortcut: an agent writing between this read and the rename below loses that write; a lock agents honour if it shows up
    [l.text, l.heads] = [text, A.getHeads(l.doc)];
    if (text !== now) {
      await writeWhole(l.file, text);
      if (l.committed) tell(l, { type: "committed", value: (l.committed = false) });
    }
    await mkdir(dir, { recursive: true });
    // shortcut: the whole doc is saved with each write; Automerge's incremental saves if docs grow to megabytes
    await writeWhole(store(l.file), JSON.stringify({ id: l.id, heads: l.heads, doc: Buffer.from(A.save(l.doc)).toString("base64") }));
  }

  async function load(file: string, committed: boolean): Promise<Live> {
    await wasm;
    const text = await readFile(file, "utf8");
    const saved = await readFile(store(file), "utf8").then((s) => JSON.parse(s) as { id: string; heads: A.Heads; doc: string }, () => null);
    const doc = saved ? A.load<Text>(Buffer.from(saved.doc, "base64")) : A.from<Text>({ text });
    const heads = saved ? saved.heads : A.getHeads(doc);
    const l: Live = { file, id: saved?.id ?? randomUUID(), doc, heads, text: A.view(doc, heads).text, committed, peers: new Set(), queue: Promise.resolve(), gone: false };
    if (take(l, text) || l.doc.text !== text) changed(l); // the file changed while nobody had it open
    watchFile(file, { interval: WATCH_MS }, () =>
      void queued(l, async () => {
        const now = await readFile(file, "utf8").catch(() => null);
        if (now !== null && !l.gone && take(l, now)) changed(l);
      }),
    );
    return l;
  }

  // A page takes up `file`: told which doc it is and, unless the page holds that doc already, given it whole.
  async function enter(file: string, committed: () => Promise<boolean>, peer: Omit<Peer, "id" | "sync" | "viewing" | "flushes" | "live">, have: string): Promise<Peer> {
    let p = open.get(file);
    if (!p) open.set(file, (p = committed().then((c) => load(file, c))));
    p.catch(() => open.delete(file));
    const l = await p;
    const joined: Peer = { ...peer, id: randomUUID().slice(0, 8), sync: A.initSyncState(), viewing: false, flushes: [], live: l };
    l.peers.add(joined);
    say(joined, { type: "hello", id: l.id, peer: joined.id, committed: l.committed });
    if (have !== l.id) send(joined, frame(0, joined.n, A.save(l.doc)));
    return joined;
  }

  // The page let the doc go; the last one out writes the file and lets the doc go.
  function leave(peer: Peer) {
    const l = peer.live;
    if (!l.peers.delete(peer)) return;
    if (peer.viewing) people(l);
    if (l.peers.size) return;
    void queued(l, async () => {
      if (l.peers.size) return; // someone came back meanwhile
      await write(l);
      if (l.peers.size) return;
      l.gone = true;
      unwatchFile(l.file);
      open.delete(l.file);
    });
  }

  function sync(peer: Peer, message: Uint8Array) {
    const l = peer.live;
    const before = A.getHeads(l.doc);
    try {
      [l.doc, peer.sync] = A.receiveSyncMessage(l.doc, peer.sync, message);
    } catch (e) {
      return log(`${l.file}: a bad sync message from ${peer.login}: ${String(e)}`);
    }
    if (A.equals(before, A.getHeads(l.doc))) syncTo(l, peer);
    else changed(l);
  }

  return {
    // One browser page, for as long as its socket lasts: the docs it opens on it, and what it says about each.
    connect(socket: Socket, login: string, find: Find): Page {
      const docs = new Map<number, Peer | null>(); // null: being opened
      let closed = false;
      const gone = (n: number, code: number, reason: string) => socket.readyState === 1 && socket.send(JSON.stringify({ type: "gone", n, code, reason }));
      async function openDoc(n: number, repo: string, path: string, have: string) {
        if (docs.has(n)) return;
        if (docs.size >= MAX_DOCS) return gone(n, 4429, "Too many documents open.");
        docs.set(n, null);
        let peer: Peer;
        try {
          const doc = await find(repo, path);
          if (!doc) {
            docs.delete(n);
            return gone(n, 4404, "No such document.");
          }
          peer = await enter(doc.file, doc.committed, { socket, n, login, drop: () => docs.delete(n) }, have);
        } catch (e) {
          log(`live ${path}: ${String(e)}`);
          docs.delete(n);
          return gone(n, 4500, "Couldn't open the document.");
        }
        if (closed || !docs.has(n)) return leave(peer); // the page left, or closed the doc, meanwhile
        docs.set(n, peer);
      }
      return {
        receive(data: string | Uint8Array) {
          if (typeof data !== "string") {
            if (data.length < 5 || data[0] !== 1) return;
            const peer = docs.get(new DataView(data.buffer, data.byteOffset).getUint32(1, true));
            if (peer && !peer.live.gone) sync(peer, data.subarray(5));
            return;
          }
          let m: { type?: string; n?: unknown; repo?: unknown; path?: unknown; have?: unknown; on?: unknown; from?: unknown; to?: unknown; back?: unknown; id?: unknown; heads?: unknown };
          try {
            m = JSON.parse(data);
          } catch {
            return;
          }
          const n = m.n;
          if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 0xffffffff) return;
          if (m.type === "open") return void (typeof m.repo === "string" && typeof m.path === "string" && openDoc(n, m.repo, m.path, typeof m.have === "string" ? m.have : ""));
          const peer = docs.get(n);
          if (m.type === "close") {
            docs.delete(n);
            if (peer) leave(peer);
            return;
          }
          if (!peer || peer.live.gone) return;
          const l = peer.live;
          if (m.type === "view" && peer.viewing !== (m.on === true)) {
            peer.viewing = m.on === true;
            people(l);
            if (peer.viewing) for (const o of l.peers) if (o.cursor && o.viewing && o !== peer) say(peer, { type: "cursor", peer: o.id, login: o.login, ...o.cursor });
          } else if (m.type === "cursor" && typeof m.from === "string" && typeof m.to === "string" && m.from.length + m.to.length < 200) {
            peer.cursor = { from: m.from, to: m.to, back: m.back === true };
            if (peer.viewing) tell(l, { type: "cursor", peer: peer.id, login: peer.login, ...peer.cursor }, peer);
          } else if (m.type === "flush" && typeof m.id === "string" && Array.isArray(m.heads)) {
            peer.flushes.push({ id: m.id, heads: m.heads.map(String) });
            changed(l);
          }
        },
        close() {
          closed = true;
          for (const p of docs.values()) if (p) leave(p);
          docs.clear();
        },
      };
    },

    // Before a commit: the file as the doc is now.
    async flush(file: string) {
      const l = await open.get(file)?.catch(() => null);
      if (l) await queued(l, () => write(l));
    },
    committed(file: string) {
      void open.get(file)?.then((l) => tell(l, { type: "committed", value: (l.committed = true) }), () => {});
    },
    // The file is being moved or deleted: written first, then its doc and the pages on it let go (they reopen it where it went).
    async forget(file: string) {
      const l = await open.get(file)?.catch(() => null);
      if (l) {
        await queued(l, () => write(l));
        l.gone = true;
        clearTimeout(l.timer);
        unwatchFile(file);
        open.delete(file);
        for (const p of l.peers) {
          say(p, { type: "gone", code: 4000, reason: "moved" });
          p.drop();
        }
        l.peers.clear();
      }
      await unlink(store(file)).catch(() => {});
    },
  };
}
