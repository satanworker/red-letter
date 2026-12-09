// In place of ../repo/repoService.ts in the bb plugin's build: a bb Docs vault is the "repo" ("vault/<id>"), with one
// branch and no history. Its Markdown files are the docs; moves, copies and deletes go to the plugin (bb/server.ts).
import type { Commit, RepoInfo, UserRepo } from "../repo/repoService.ts";
import { api, type User } from "./github.ts";

export * from "../repo/repoService.ts"; // blobUrl and the types; the functions below replace the ones that call GitHub

const BRANCH = "main";
type Files = { docs: string[]; vaults: { id: string; name: string }[] };
const files = () => api<Files>("files");
const vaultOf = (repo: string) => repo.slice(repo.indexOf("/") + 1);
export const docId = (repo: string, path: string) => `${vaultOf(repo)}/${path}`;

export async function getRepo(owner: string, name: string): Promise<RepoInfo | null> {
  const vault = (await files()).vaults.find((v) => v.id.toLowerCase() === name.toLowerCase());
  return vault ? { node_id: vault.id, full_name: `${owner}/${vault.id}`, default_branch: BRANCH, permissions: { push: true } } : null;
}
export const listUserRepos = async (): Promise<UserRepo[]> =>
  (await files()).vaults.map((v) => ({ full_name: `vault/${v.id}`, description: v.name, private: true, pushed_at: "" }));
export async function listDocs(repo: string, _branch?: string, _stale?: boolean): Promise<string[]> {
  const prefix = `${vaultOf(repo)}/`;
  return (await files()).docs.filter((d) => d.startsWith(prefix)).map((d) => d.slice(prefix.length));
}
export const listCollaborators = (_repo: string): Promise<User[]> => api<User[]>("people");

export const resolveBranch = async (_repo: string, _parts: string[], _wholeAllowed: boolean) => BRANCH;
export const listBranches = async (_repo: string, _fresh?: boolean) => [BRANCH];
export const branchHead = async (_repo: string, _branch: string, _fresh?: boolean) => BRANCH;
export const branchProtected = async (_repo: string, _branch: string) => false;
export const appInstalledOn = async (_fullName: string, _stale?: boolean) => true;
export const fileHistory = async (_repo: string, _commit: string, _path: string): Promise<Commit[]> => [];
export const commitPatch = async (_repo: string, _sha: string, _path: string): Promise<string | null> => null;
export async function createBranch(_repo: string, _branch: string, _sha: string): Promise<void> {
  throw new Error("A bb vault has no branches");
}

// As the real one: every doc under `src` and where it goes (null: deleted); `tree` is what commitTree sends the plugin.
// shortcut: a folder's other files (pictures) stay where they are when it's moved or deleted; move whole folders on the server if that bites.
export async function treePlan(repo: string, _parent: string, src: string, target: string | null, copy = false, skip = ""): Promise<{ tree: object[]; paths: [string, string | null][] }> {
  const docs = await listDocs(repo);
  const from = docs.filter((p) => (src.endsWith("/") ? p.startsWith(src) : p === src));
  if (!from.length) throw new Error(`${src} isn't in the vault any more`);
  const paths = from.map((p): [string, string | null] => [p, target === null ? null : target + p.slice(src.length)]);
  const clash = paths.find(([, p]) => p !== null && docs.includes(p));
  if (clash) throw new Error(`${clash[1]} already exists`);
  return { tree: paths.filter(([p]) => p !== skip).map(([from, to]) => ({ from, to, copy })), paths };
}
export async function commitTree(repo: string, _repoId: string, _branch: string, _parent: string, tree: object[], _message: string, _refs: object[]): Promise<string> {
  await api("change", { method: "POST", json: { vault: vaultOf(repo), ops: tree } });
  return BRANCH;
}
