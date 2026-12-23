// In place of ../github.ts in the bb plugin's build (build-bb.ts): no GitHub, no sign-in. `api` talks to the plugin's
// own routes (bb/server.ts). Everything else here is ../github.ts's, or says "not here" when called.
import type { AuthKind, User } from "../github.ts";

export { HttpError, b64, encPath, repoPath, sha1, unb64 } from "../github.ts";
export type { AuthKind, User } from "../github.ts";
import { HttpError } from "../github.ts";

export const GITHUB: boolean = false;
export const APP_SLUG = "";
export const HUB = "";
// The plugin's routes sit next to the page that serves the app; read before the app's router changes the URL.
const BASE = new URL(".", location.href).href;

export async function api<T>(path: string, init?: { method: string; json: unknown }): Promise<T> {
  const r = await fetch(new URL(path, BASE), init && { method: init.method, headers: { "content-type": "application/json" }, body: JSON.stringify(init.json) });
  const body: unknown = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new HttpError(r.status, (body as { error?: string } | null)?.error ?? `HTTP ${r.status}`), { body });
  return body as T;
}
// The plugin's WebSocket routes (bb/server.ts "/live")
export const wsUrl = (path: string) => new URL(path, BASE).href.replace(/^http/, "ws");
export const rawUrl = (repo: string, path: string) => new URL(`raw?repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(path)}`, BASE).href;

// bb has already let the user in; who they are comes from the plugin (their Tailscale login).
export const token = async (): Promise<string | null> => "bb";
export const authKind = (): AuthKind | null => "oauth";
let me: Promise<User> | undefined;
export const currentUser = (): Promise<User | null> => (me ??= api<User>("whoami"));
export const rememberReturn = () => {};
export const signIn = async () => {};
export const signOut = () => {};
export const completeSignIn = async () => "/";

// GitHub's API, for the modules that still import it (pulls.ts, commentsPr.ts): nothing here calls it.
const notHere = (): never => {
  throw new HttpError(404, "Not available in bb");
};
export const gh = async (_path: string, _init?: RequestInit & { raw?: boolean }): Promise<Response> => notHere();
export const ghJson = async <T>(_path: string, _init?: RequestInit): Promise<T> => notHere();
export const cachedGet = async (_path: string, _opts?: object): Promise<string> => notHere();
export const post = async <T>(_path: string, _body: unknown): Promise<T> => notHere();
export const graphql = async <T>(_query: string, _variables: Record<string, unknown>): Promise<T> => notHere();
export const updateRefs = async (_repositoryId: string, _refUpdates: object[]): Promise<string> => notHere();
