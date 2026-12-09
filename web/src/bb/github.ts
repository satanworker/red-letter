// In place of ../github.ts in the bb plugin's build (build-bb.ts): no GitHub. `api` talks to the plugin's own routes
// (bb/server.ts), which sit next to the page that serves this app.
export type User = { login: string; avatar_url: string; id: number };

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
  }
}

export const encPath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

export async function api<T>(path: string, init?: { method: string; json: unknown }): Promise<T> {
  const r = await fetch(new URL(path, location.href), init && { method: init.method, headers: { "content-type": "application/json" }, body: JSON.stringify(init.json) });
  const body: unknown = await r.json().catch(() => null);
  if (!r.ok) throw new HttpError(r.status, (body as { error?: string } | null)?.error ?? `HTTP ${r.status}`, body);
  return body as T;
}

// docStore reads a pull request's base through this: there are none here.
export const cachedGet = (): Promise<string> => Promise.reject(new HttpError(404, "Not in bb"));
