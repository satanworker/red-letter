// What the stores, selectors and editor may use of a sync engine: everything under a Session that keeps this
// browser's copy of a doc in step with other people and with git. There are two, and neither imports the other:
// site.ts (GitHub from the browser, live through the hub) and bb.ts (the bb plugin's server holds the doc: bb/live.ts).
// Shared code imports this file for types and index.ts for the engine itself; both engines are checked against
// SyncEngine there. A call here says what the screen means, never how one engine does it (docs/adr/0001).
import * as A from "@automerge/automerge";
import type { DocHandle } from "@automerge/automerge-repo";
import type { User } from "../github.ts";

// Ranges are stored as cursors: `from` = first char (inclusive); `to` = the range's last char, as a "before" cursor
// (Automerge prefixes those with "-"), so text typed right after the range stays out of it. Anchors written before
// that (no "-") hold the char after the range, or "end"; an empty range is `from` twice.
export type Anchor = { from: string; to: string };
// Where an agent's commit and a human's concurrent edit touched the same words, with each side's version. Docs from
// before 2026-11-02 may also hold `hunks` (every agent change, kept until reviewed): ignored.
export type ConflictMark = Anchor & { human: string; agent: string };
export type AgentMark = { sha: string; author: string; message: string; at: string; conflicts: ConflictMark[] };
// A draft: this branch forked from `branch` to edit this file. `commit`: the base branch's last commit merged into
// the draft; `heads`: where the doc's text is exactly that commit's (the next merge from the base replays there);
// `inGit`: the last of those commits recorded as a git merge parent (behind `commit` until that merge is saved).
export type Base = { branch: string; commit: string; heads: string[]; inGit: string };
// images: pictures pasted or dropped into this doc, src as linked -> git blob sha (uploaded at once). A save commits
// the ones the text links to, next to the file.
// who: Automerge actor -> "login <noreply email>" of the person typing with it, for a Save's Co-authored-by lines.
export type RLDoc = { text: string; git?: { commit: string; heads: string[] }; marks?: Record<string, AgentMark>; base?: Base; images?: Record<string, string>; who?: Record<string, string> };

// people: logins of the others on this file
// baseHead: a draft's base branch head, as of the last poll
// catchingUp: the text shown is this browser's copy, and what others did meanwhile is still on its way ("Updating…")
export type Status = { saving: boolean; dirty: boolean; error?: string; commit: string; people: string[]; online: boolean; baseHead: string; catchingUp: boolean };
export type RefUpdate = { name: string; beforeOid: string; afterOid: string };

// This browser's copy is of another doc than the one now kept for the file (it was recreated): the file reopens.
export class DocReset extends Error {}

export function anchor(d: A.Doc<RLDoc>, from: number, to: number): Anchor {
  const at = (i: number) => A.getCursor(d, ["text"], i >= d.text.length ? "end" : i);
  // "before": if that char is deleted, the end moves back onto the char before it
  return { from: at(from), to: to > from ? A.getCursor(d, ["text"], to - 1, "before") : at(from) };
}
export function resolve(d: A.Doc<RLDoc>, a: Anchor): { from: number; to: number } | null {
  try {
    const from = A.getCursorPosition(d, ["text"], a.from);
    const to = A.getCursorPosition(d, ["text"], a.to) + (a.to.startsWith("-") ? 1 : 0);
    return { from, to: Math.max(from, to) };
  } catch {
    return null; // a cursor this copy doesn't have (yet), or from another doc identity
  }
}

// One doc open in this browser.
export interface Session {
  readonly repoName: string;
  readonly branch: string;
  readonly path: string;
  readonly canWrite: boolean;
  handle: DocHandle<RLDoc>;
  status: Status;
  onStatus: () => void;
  // Resolves once the doc has caught up (or failed to: see status.error). Rejects with DocReset.
  synced: Promise<void>;
  log: (...a: unknown[]) => void;
  // The editor holds typing back until the frame showing it has painted (doc/sync.ts); `doc` hands it over first.
  flushEdits: () => void;
  readonly doc: A.Doc<RLDoc>;
  readonly docId: string;
  // work only this browser has
  readonly unkept: boolean;
  // create: a new file with this text. draftOf: this branch was just forked from that one to draft this file.
  open(create?: string, draftOf?: string): Promise<void>;
  close(): void;
  // Look for what git has that the doc doesn't. fresh: ask now, don't share a recent answer.
  poll(fresh?: boolean): Promise<void>;
  // Unsaved work to where others and other devices get it, without a commit.
  keep(): Promise<void>;
  // One commit of everything unsaved; note: its title.
  save(note?: string): Promise<void>;
  anchor(from: number, to: number): Anchor;
  resolve(a: Anchor): { from: number; to: number } | null;
  imageUrl(src: string): Promise<string | null>;
  // A pasted or dropped picture: the src to link, or null.
  addImage(file: File): Promise<string | null>;
  // Settle an agent's conflict with one side's text, or (null) as merged.
  resolveConflict(sha: string, i: number, text: string | null): void;
  // Drafts (the site's): bring in the base branch's commits; delete the branch after its PR merged.
  updateFromBase(): Promise<void>;
  dropBranch(): Promise<void>;
  // Delete the file, or move it to `to`, with the rest of a folder's when it's one of them (`also`, built by repoStore).
  remove(to?: string, also?: { plan: (parent: string) => Promise<{ tree: object[]; refs: RefUpdate[] }>; message: string }): Promise<void>;
}

// What the store tells and asks an engine while it works through a repo's docs. icon: a doc's icon, as learnt;
// opening: a doc is being opened (it goes first: wait); isOpen: that doc has a Session, which owns its copy;
// stale: another repo or branch opened since.
export type RepoOpened = { icon(path: string, icon: string): void; opening(): boolean; isOpen(path: string): boolean; stale(): boolean };

export interface SyncEngine {
  // repoId: GitHub's node id of the repo
  Session: new (repoName: string, repoId: string, branch: string, path: string, canWrite: boolean, user: User) => Session;
  // The repo opened on `branch` with these docs: whatever the engine does for the ones that aren't open.
  repoOpened(repo: string, branch: string, docs: string[], on: RepoOpened): Promise<void>;
  // These are the repo's file tabs now (bb keeps each one's doc live; on the site only the doc on screen is).
  setTabs(repo: string, branch: string, paths: string[]): void;
  // The site's snapshot refs, which repoStore deletes and moves with the files they belong to (bb has none).
  NO_SNAPSHOT: string;
  snapshotRef(branch: string, path: string): Promise<string>;
  snapshotHeads(repo: string, branch: string, fresh?: boolean): Promise<Map<string, string>>;
  // A doc moved away or deleted without being open: this browser's copy of it goes.
  forgetCopy(repo: string, branch: string, path: string): Promise<void>;
}
