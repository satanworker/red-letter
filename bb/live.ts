// Live co-editing for the open docs. The server holds each open file's Automerge doc and syncs it with every browser
// on it (Automerge's sync protocol over the plugin's WebSocket, web/src/syncEngine/bb.ts), so typing merges character by
// character. A moment after the doc changes, its text is written to the file, so agents in the checkout read it; what
// they write to the file is taken in as an edit made where the file last was, so it merges with typing meanwhile.
// The doc is kept in the plugin's folder beside the heads its file was written at: a restart picks up the same history
// (browsers still open merge into it), and an edit made to the file while nobody had it open is taken in the same way.
//
// Frames: binary [0][doc] the whole doc (on joining), [1][msg] a sync message (both ways). Text, JSON, server -> browser:
// hello {id, peer, committed}, people {people: [{peer, login}]}, cursor {peer, login, from, to, back}, committed {value},
// flushed {id}. Browser -> server: cursor {from, to, back} (Automerge cursors), flush {id, heads} (write the file once the
// doc has these heads: Save and leaving wait for it).
import * as A from "@automerge/automerge/slim";
import { automergeWasmBase64 } from "@automerge/automerge/automerge.wasm.base64";
import type { ExperimentalPluginWebSocket as Socket } from "@get-bb/plugin-sdk";
import { createHash, randomUUID } from "node:crypto";
import { unwatchFile, watchFile } from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

type Text = { text: string };
type Cursor = { from: string; to: string; back: boolean };
export type Peer = { socket: Socket; id: string; login: string; sync: A.SyncState; cursor?: Cursor; flushes: { id: string; heads: A.Heads }[]; live?: Live };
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

const wasm = A.initializeBase64Wasm(automergeWasmBase64);
const WRITE_MS = 250; // a write at most this long after a change, also while typing goes on
const WATCH_MS = 300;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const frame = (kind: number, body: Uint8Array) => {
  const out = new Uint8Array(1 + body.length);
  out[0] = kind;
  out.set(body, 1);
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
  const tell = (l: Live, m: object, but?: Peer) => {
    for (const p of l.peers) if (p !== but) send(p, JSON.stringify(m));
  };
  const syncTo = (l: Live, p: Peer) => {
    const [s, m] = A.generateSyncMessage(l.doc, p.sync);
    p.sync = s;
    if (m) send(p, frame(1, m));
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
        if (A.hasHeads(l.doc, f.heads)) void queued(l, () => write(l)).then(() => send(p, JSON.stringify({ type: "flushed", id: f.id })));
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

  return {
    // A browser on `file`: it gets the doc, and from then on its changes and everyone else's.
    async join(file: string, socket: Socket, login: string, committed: () => Promise<boolean>): Promise<Peer> {
      let p = open.get(file);
      if (!p) open.set(file, (p = committed().then((c) => load(file, c))));
      p.catch(() => open.delete(file));
      const l = await p;
      const peer: Peer = { socket, id: randomUUID().slice(0, 8), login, sync: A.initSyncState(), flushes: [], live: l };
      l.peers.add(peer);
      send(peer, JSON.stringify({ type: "hello", id: l.id, peer: peer.id, committed: l.committed }));
      send(peer, frame(0, A.save(l.doc)));
      tell(l, { type: "people", people: [...l.peers].map((o) => ({ peer: o.id, login: o.login })) });
      for (const o of l.peers) if (o.cursor && o !== peer) send(peer, JSON.stringify({ type: "cursor", peer: o.id, login: o.login, ...o.cursor }));
      return peer;
    },

    receive(peer: Peer, data: string | Uint8Array) {
      const l = peer.live!;
      if (l.gone) return;
      if (typeof data !== "string") {
        if (data[0] !== 1) return;
        const before = A.getHeads(l.doc);
        try {
          [l.doc, peer.sync] = A.receiveSyncMessage(l.doc, peer.sync, data.subarray(1));
        } catch (e) {
          return log(`${l.file}: a bad sync message from ${peer.login}: ${String(e)}`);
        }
        if (A.equals(before, A.getHeads(l.doc))) syncTo(l, peer);
        else changed(l);
        return;
      }
      let m: { type?: string; from?: unknown; to?: unknown; back?: unknown; id?: unknown; heads?: unknown };
      try {
        m = JSON.parse(data);
      } catch {
        return;
      }
      if (m.type === "cursor" && typeof m.from === "string" && typeof m.to === "string" && m.from.length + m.to.length < 200) {
        peer.cursor = { from: m.from, to: m.to, back: m.back === true };
        tell(l, { type: "cursor", peer: peer.id, login: peer.login, ...peer.cursor }, peer);
      } else if (m.type === "flush" && typeof m.id === "string" && Array.isArray(m.heads)) {
        peer.flushes.push({ id: m.id, heads: m.heads.map(String) });
        changed(l);
      }
    },

    // The browser left; the last one out writes the file and lets the doc go.
    leave(peer: Peer) {
      const l = peer.live!;
      if (!l.peers.delete(peer)) return;
      tell(l, { type: "people", people: [...l.peers].map((o) => ({ peer: o.id, login: o.login })) });
      if (l.peers.size) return;
      void queued(l, async () => {
        if (l.peers.size) return; // someone came back meanwhile
        await write(l);
        if (l.peers.size) return;
        l.gone = true;
        unwatchFile(l.file);
        open.delete(l.file);
      });
    },

    // Before a commit: the file as the doc is now.
    async flush(file: string) {
      const l = await open.get(file)?.catch(() => null);
      if (l) await queued(l, () => write(l));
    },
    committed(file: string) {
      void open.get(file)?.then((l) => tell(l, { type: "committed", value: (l.committed = true) }), () => {});
    },
    // The file is being moved or deleted: written first, then its doc and browsers let go (they reopen it where it went).
    async forget(file: string) {
      const l = await open.get(file)?.catch(() => null);
      if (l) {
        await queued(l, () => write(l));
        l.gone = true;
        clearTimeout(l.timer);
        unwatchFile(file);
        open.delete(file);
        for (const p of l.peers) p.socket.close(4000, "moved");
      }
      await unlink(store(file)).catch(() => {});
    },
  };
}
