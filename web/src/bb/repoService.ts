// In place of ../repo/repoService.ts in the bb plugin's build: a repo is a git checkout on the bb server (the company
// docs repo, a bb project), named as on GitHub. Its Markdown files are the docs and its checked-out branch the only
// one; files are read and written in place, and a Save commits and pushes as imp (bb/server.ts).
import type { Commit, RepoInfo, UserRepo } from "../repo/repoService.ts";
import { api, type User } from "./github.ts";

export * from "../repo/repoService.ts"; // blobUrl and the types; the functions below replace the ones that call GitHub

type Docs = { docs: string[]; branch: string };
const repos = () => api<{ name: string; title: string }[]>("repos");
const docsOf = (repo: string) => api<Docs>(`docs?repo=${encodeURIComponent(repo)}`);
export const fileUrl = (repo: string, path: string) => `file?repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(path)}`;

export async function getRepo(owner: string, name: string): Promise<RepoInfo | null> {
  const repo = (await repos()).find((r) => r.name.toLowerCase() === `${owner}/${name}`.toLowerCase());
  return repo ? { node_id: repo.name, full_name: repo.name, default_branch: (await docsOf(repo.name)).branch, permissions: { push: true } } : null;
}
export const listUserRepos = async (): Promise<UserRepo[]> => (await repos()).map((r) => ({ full_name: r.name, description: r.title, private: true, pushed_at: "" }));
export const listDocs = async (repo: string, _branch?: string, _stale?: boolean): Promise<string[]> => (await docsOf(repo)).docs;
export const listCollaborators = (_repo: string): Promise<User[]> => api<User[]>("people");

// The branch is whichever the checkout is on: nothing here switches it.
export const resolveBranch = async (repo: string, _parts: string[], _wholeAllowed: boolean) => (await docsOf(repo)).branch;
export const listBranches = async (repo: string, _fresh?: boolean) => [(await docsOf(repo)).branch];
export const branchHead = async (_repo: string, branch: string, _fresh?: boolean) => branch;
export const branchProtected = async (_repo: string, _branch: string) => false;
export const appInstalledOn = async (_fullName: string, _stale?: boolean) => true;
export const fileHistory = async (_repo: string, _commit: string, _path: string): Promise<Commit[]> => [];
export const commitPatch = async (_repo: string, _sha: string, _path: string): Promise<string | null> => null;
export async function createBranch(_repo: string, _branch: string, _sha: string): Promise<void> {
  throw new Error("Branches aren't made from bb");
}

// As the real one: every doc under `src` and where it goes (null: deleted); `tree` is what commitTree sends the plugin.
// shortcut: a folder's other files (pictures) stay where they are when it's moved or deleted; move whole folders on the server if that bites.
type Op = { from: string; to: string | null; copy: boolean };
export async function treePlan(repo: string, _parent: string, src: string, target: string | null, copy = false, skip = ""): Promise<{ tree: object[]; paths: [string, string | null][] }> {
  const docs = await listDocs(repo);
  const from = docs.filter((p) => (src.endsWith("/") ? p.startsWith(src) : p === src));
  if (!from.length) throw new Error(`${src} isn't in the repository any more`);
  const paths = from.map((p): [string, string | null] => [p, target === null ? null : target + p.slice(src.length)]);
  const clash = paths.find(([, p]) => p !== null && docs.includes(p));
  if (clash) throw new Error(`${clash[1]} already exists`);
  return { tree: paths.filter(([p]) => p !== skip).map(([from, to]): Op => ({ from, to, copy })), paths };
}
// The files moved in the checkout, then one commit of both ends of every move, pushed.
export async function change(repo: string, ops: Op[], message: string) {
  await api("change", { method: "POST", json: { repo, ops } });
  await api("commit", { method: "POST", json: { repo, paths: ops.flatMap((o) => (o.to ? [o.from, o.to] : [o.from])), message } });
}
export async function commitTree(repo: string, _repoId: string, branch: string, _parent: string, tree: object[], message: string, _refs: object[]): Promise<string> {
  await change(repo, tree as Op[], message);
  return branch;
}
