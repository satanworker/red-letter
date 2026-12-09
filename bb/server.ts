// bb-plugin-red-letter — Red Letter's editor and comments on the Markdown files of bb's Docs vaults.
// The app is web/ built by web/build-bb.ts into ./web; this serves it (framed by app.tsx) and gives it the files:
// read, save if nobody saved since, the list of docs, who is asking and who can be mentioned. Vaults on the server's
// own disk only; one on another host isn't listed.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Context } from "hono";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, realpath, rename, writeFile } from "node:fs/promises";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

type User = { login: string; avatar_url: string; id: number };
type Vault = { id: string; name?: string; rootPath: string; hostId: string | null };

const web = join(dirname(fileURLToPath(import.meta.url)), "web");
const types: Record<string, string> = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Red Letter</title><link rel="icon" href="data:,"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Google+Sans+Code:wght@300;400;500&display=swap"><link rel="stylesheet" href="main.css"></head><body><div id="app"></div><script type="module" src="main.js"></script></body></html>`;

const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
// The agent's name on its comments, and the one to mention to address it.
export const AGENT = "imp";
// A comment's author is "@login" with GitHub's characters (web/src/comments/inline.ts): the Tailscale login up to its
// "@" ("satanworker@github" is that GitHub user, so the avatar is theirs too).
export const loginOf = (tailscale: string) => tailscale.split("@")[0]!.replace(/[^A-Za-z0-9-]/g, "-") || "someone";

export type Options = { vaults?: () => Promise<Vault[]> };

export default function plugin(bb: BbPluginApi, options: Options = {}) {
  // bb's Docs plugin owns the vaults; its CLI is the way to ask for them.
  const vaults =
    options.vaults ??
    (async () => {
      const { stdout } = await promisify(execFile)(process.env.BB_CLI ?? "bb", ["docs", "vaults", "--json"]);
      return JSON.parse(stdout) as Vault[];
    });
  // asked once per few seconds, not per request: the CLI takes a quarter of a second, and opening a doc is a dozen requests
  let listed: { at: number; vaults: Promise<Vault[]> } | undefined;
  const local = async () => {
    if (!listed || Date.now() - listed.at > 5000) listed = { at: Date.now(), vaults: vaults() };
    return (await listed.vaults.catch((e) => ((listed = undefined), Promise.reject(e)))).filter((v) => !v.hostId);
  };

  // "<vault>/<path>" -> the file, or null: an unknown vault, a path that leaves it (.. or a symlink), a kind of file
  // this doesn't serve.
  async function fileOf(doc: string | undefined, kinds: string[]): Promise<string | null> {
    const slash = doc?.indexOf("/") ?? -1;
    if (!doc || slash < 1 || !kinds.includes(extname(doc).toLowerCase())) return null;
    const vault = (await local()).find((v) => v.id === doc.slice(0, slash));
    if (!vault) return null;
    try {
      const root = await realpath(vault.rootPath);
      const file = await realpath(join(root, doc.slice(slash + 1)));
      return file.startsWith(root + sep) ? file : null;
    } catch {
      return null; // not there
    }
  }

  // The same for a file that may not exist yet (a new doc, where one is moved to): its nearest existing folder has to
  // be inside the vault. No dot-names: they're hidden from the list (and .trash is ours).
  async function placeOf(vaultId: string, path: string): Promise<string | null> {
    const vault = (await local()).find((v) => v.id === vaultId);
    const parts = path.split("/");
    if (!vault || extname(path).toLowerCase() !== ".md" || parts.some((p) => !p || p.startsWith(".")) || normalize(path) !== parts.join(sep)) return null;
    const root = await realpath(vault.rootPath);
    let dir = dirname(join(root, path));
    while (!existsSync(dir)) dir = dirname(dir);
    const real = await realpath(dir);
    return real === root || real.startsWith(root + sep) ? join(root, path) : null;
  }

  bb.http.route("GET", "/app", (c) => c.html(page));
  // routes match exactly, so each built file gets one
  const built = existsSync(web) ? readdirSync(web) : [];
  if (!built.length) bb.log.warn(`no built app in ${web}: run "bun build-bb.ts" in web/`);
  for (const name of built) {
    // the browser keeps each file and asks only whether it changed (a rebuild): the app is 1.6 MB
    const body = readFileSync(join(web, name));
    const etag = `"${sha(body).slice(0, 16)}"`;
    const headers = { "content-type": types[extname(name)] ?? "application/octet-stream", "cache-control": "no-cache", etag };
    bb.http.route("GET", `/${name}`, (c) => (c.req.header("if-none-match") === etag ? new Response(null, { status: 304, headers }) : new Response(body, { headers })));
  }

  const me = (c: Context): User => {
    // Tailscale Serve names the user; bb opened on the server itself has none.
    const login = c.req.header("tailscale-user-login");
    return { login: login ? loginOf(login) : "local", avatar_url: c.req.header("tailscale-user-profile-pic") ?? "", id: 0 };
  };
  bb.http.route("GET", "/whoami", (c) => c.json(me(c)));

  // Who "@" offers: the agent, whoever asks, and the teammates the People plugin has seen on threads, if it's installed.
  bb.http.route("GET", "/people", async (c) => {
    const logins = new Set([AGENT, me(c).login]);
    try {
      const threads = await bb.sdk.threads.list({ limit: 1000, includeHidden: true });
      for (let i = 0; i < threads.length; i += 200) {
        const { threads: rows } = await bb.sdk.threads.experimental_listPluginMetadata({ pluginId: "people", threadIds: threads.slice(i, i + 200).map((t) => t.id) });
        for (const { metadata } of rows) {
          const m = metadata as { owner?: { login?: string }; participants?: { login?: string }[] };
          for (const p of [m.owner, ...(m.participants ?? [])]) if (p?.login) logins.add(loginOf(p.login));
        }
      }
    } catch (e) {
      bb.log.warn(`could not read teammates from the People plugin: ${String(e)}`);
    }
    logins.delete("local");
    return c.json([...logins].map((login): User => ({ login, avatar_url: "", id: 0 })));
  });

  bb.http.route("GET", "/files", async (c) => {
    const docs: string[] = [];
    for (const v of await local()) {
      const names = await readdir(v.rootPath, { recursive: true }).catch(() => []);
      for (const name of names.sort()) {
        const path = name.split(sep).join("/");
        if (path.endsWith(".md") && !path.split("/").some((part) => part.startsWith("."))) docs.push(`${v.id}/${path}`);
      }
    }
    return c.json({ docs: docs.slice(0, 5000), vaults: (await local()).map((v) => ({ id: v.id, name: v.name ?? v.id })) });
  });

  // sha: the copy the asker has; the same one isn't sent again.
  bb.http.route("GET", "/file", async (c) => {
    const file = await fileOf(c.req.query("doc"), [".md"]);
    if (!file) return c.json({ error: "No such document." }, 404);
    const text = await readFile(file, "utf8");
    return c.json(sha(text) === c.req.query("sha") ? { same: true } : { text, sha: sha(text) });
  });

  // Saves only over the copy the editor started from (sha); otherwise answers 409 with the file as it is now, for the
  // editor to merge (web/src/bb/session.ts).
  bb.http.route("PUT", "/file", async (c) => {
    const input = (await c.req.json().catch(() => null)) as { doc?: unknown; text?: unknown; sha?: unknown } | null;
    if (typeof input?.doc !== "string" || typeof input.text !== "string" || typeof input.sha !== "string" || input.text.length > 5_000_000) {
      return c.json({ error: "A save needs doc, text (up to 5 MB) and sha." }, 400);
    }
    const file = await fileOf(input.doc, [".md"]);
    if (!file) {
      // sha "": a new doc, made only where there is none
      const slash = input.doc.indexOf("/");
      const place = input.sha === "" && slash > 0 ? await placeOf(input.doc.slice(0, slash), input.doc.slice(slash + 1)) : null;
      if (!place || existsSync(place)) return c.json({ error: "No such document." }, 404);
      await mkdir(dirname(place), { recursive: true });
      await writeFile(place, input.text, { flag: "wx" });
      return c.json({ sha: sha(input.text) });
    }
    const now = await readFile(file, "utf8");
    if (sha(now) !== input.sha) return c.json({ error: "The file changed since it was read.", text: now, sha: sha(now) }, 409);
    // written whole beside the file, then moved over it: a crash mid-write leaves the old file
    const tmp = join(dirname(file), `.${randomUUID()}.tmp`);
    await writeFile(tmp, input.text);
    await rename(tmp, file);
    return c.json({ sha: sha(input.text) });
  });

  // Docs moved, copied or deleted (to: null) in one vault: the file tree's rename, drag, duplicate and delete. All of
  // them are checked before any is done. A deleted doc goes to the vault's .trash folder, not away: there is no git
  // history here to bring it back from.
  bb.http.route("POST", "/change", async (c) => {
    const input = (await c.req.json().catch(() => null)) as { vault?: unknown; ops?: unknown } | null;
    const ops = Array.isArray(input?.ops) ? (input.ops as { from?: unknown; to?: unknown; copy?: unknown }[]) : [];
    if (typeof input?.vault !== "string" || !ops.length || ops.length > 2000) return c.json({ error: "A change needs a vault and ops." }, 400);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const todo: { from: string; to: string; copy: boolean }[] = [];
    for (const op of ops) {
      if (typeof op?.from !== "string" || (op.to !== null && typeof op.to !== "string")) return c.json({ error: "An op needs from and to." }, 400);
      const from = await fileOf(`${input.vault}/${op.from}`, [".md"]);
      if (!from) return c.json({ error: `${op.from} isn't in the vault any more.` }, 404);
      const to = op.to === null ? join(await realpath((await local()).find((v) => v.id === input.vault)!.rootPath), ".trash", stamp, op.from) : await placeOf(input.vault, op.to);
      if (!to) return c.json({ error: `${String(op.to)} isn't a place in the vault.` }, 400);
      if (existsSync(to)) return c.json({ error: `${String(op.to)} already exists.` }, 409);
      todo.push({ from, to, copy: op.copy === true });
    }
    for (const { from, to, copy } of todo) {
      await mkdir(dirname(to), { recursive: true });
      await (copy ? copyFile(from, to) : rename(from, to));
    }
    return c.json({ ok: true });
  });

  // A picture linked from a doc. sandbox: an SVG opened by its own URL can't run script as bb.
  bb.http.route("GET", "/raw", async (c) => {
    const file = await fileOf(c.req.query("doc"), [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"]);
    if (!file) return c.json({ error: "No such picture." }, 404);
    return new Response(await readFile(file), {
      headers: { "content-type": types[extname(file).toLowerCase()]!, "content-security-policy": "sandbox", "x-content-type-options": "nosniff" },
    });
  });
}
