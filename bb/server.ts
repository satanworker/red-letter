// bb-plugin-red-letter — Red Letter on the Markdown files of git checkouts on the bb server: the company docs repo
// (cloned into the plugin's own folder) and every bb project that is a GitHub checkout.
// The app is web/ built by web/build-bb.ts into ./web; this serves it (framed by app.tsx) and gives it the files.
// Typing is synced live between browsers and written to the file within a moment (live.ts), so agents working in the
// checkout see it; Save commits the doc and pushes
// it as imp (`imp git`, github.com/ValantisLabs/imp), the way imp's own runs push.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Context } from "hono";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { copyFile, mkdir, open, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { liveDocs, type Peer } from "./live.ts";

type User = { login: string; avatar_url: string; id: number };
// name: "owner/repo" as on GitHub; root: its checkout here; remote: where a missing checkout is cloned from
// projectId: the bb project it is, if any
export type Repo = { name: string; title: string; root: string; remote?: string; projectId?: string };
type Git = (cwd: string, args: string[]) => Promise<string>;

const web = join(dirname(fileURLToPath(import.meta.url)), "web");
const types: Record<string, string> = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".wasm": "application/wasm",
};
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Red Letter</title><link rel="icon" href="data:,"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Google+Sans+Code:wght@300;400;500&display=swap"><link rel="stylesheet" href="main.css"></head><body><div id="app"></div><script type="module" src="main.js"></script></body></html>`;

const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
const run = promisify(execFile);
const exec = (file: string, pre: string[]): Git => async (cwd, args) =>
  (await run(file, [...pre, ...args], { cwd, maxBuffer: 64 << 20 }).catch((e: { stderr?: string; message: string }) => Promise.reject(new Error((e.stderr || e.message).trim().split("\n").slice(0, 3).join(" ").slice(0, 400))))).stdout;
// The agent's name on its comments, and the one to mention to address it.
export const AGENT = "imp";
// A comment's author is "@login" with GitHub's characters (web/src/comments/inline.ts): the Tailscale login up to its
// "@" ("satanworker@github" is that GitHub user, so the avatar is theirs too).
export const loginOf = (tailscale: string) => tailscale.split("@")[0]!.replace(/[^A-Za-z0-9-]/g, "-") || "someone";
// "git@github.com:Owner/Repo.git", "https://github.com/Owner/Repo" -> "Owner/Repo"
export const githubName = (remote: string | null | undefined) => /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(remote ?? "")?.[1] ?? null;

// git: reads and local changes; asImp: what reaches GitHub or makes a commit, as imp.
export type Options = { repos?: () => Promise<Repo[]>; git?: Git; asImp?: Git };

export default function plugin(bb: BbPluginApi, options: Options = {}) {
  const git = options.git ?? exec("git", []);
  const asImp = options.asImp ?? exec("imp", ["git"]);
  const settings = bb.settings.define({
    companyRepo: { type: "string", label: "Company docs repository (owner/repo on GitHub)", default: "ValantisLabs/valantis-company" },
  });

  // The company repo first, then bb's projects that are GitHub checkouts on this machine.
  const find =
    options.repos ??
    (async () => {
      const { companyRepo } = await settings.get();
      const out: Repo[] = [];
      for (const p of await bb.sdk.projects.list()) {
        const name = githubName(p.gitRemoteUrl);
        const root = p.sources.find((s) => s.type === "local_path" && existsSync(join(s.path, ".git")))?.path;
        if (name && root && !out.some((r) => r.name === name)) out.push({ name, title: p.name, root, projectId: p.id });
      }
      if (/^[\w.-]+\/[\w.-]+$/.test(companyRepo) && !out.some((r) => r.name === companyRepo)) {
        out.push({ name: companyRepo, title: "Company docs", root: join(bb.storage.experimental_directory(), "repos", ...companyRepo.split("/")), remote: `https://github.com/${companyRepo}.git` });
      }
      // the company repo first, also when it is a bb project too: the app opens on it (web/src/bb/main.tsx)
      return out.sort((a, b) => Number(b.name.toLowerCase() === companyRepo.toLowerCase()) - Number(a.name.toLowerCase() === companyRepo.toLowerCase()));
    });
  // asked once per few seconds, not per request: opening a doc is a dozen requests
  let listed: { at: number; repos: Promise<Repo[]> } | undefined;
  const repos = () => {
    if (!listed || Date.now() - listed.at > 5000) listed = { at: Date.now(), repos: find() };
    return listed.repos.catch((e) => ((listed = undefined), Promise.reject(e)));
  };
  // One git change at a time per checkout.
  const queues = new Map<string, Promise<unknown>>();
  const queued = <T>(root: string, job: () => Promise<T>): Promise<T> => {
    const next = (queues.get(root) ?? Promise.resolve()).then(job, job);
    queues.set(root, next.catch(() => {}));
    return next;
  };
  // The repo's checkout, cloned first if it's the company repo and isn't here yet.
  async function checkout(name: string | undefined): Promise<Repo | null> {
    const repo = (await repos()).find((r) => r.name.toLowerCase() === name?.toLowerCase());
    if (!repo) return null;
    if (!existsSync(join(repo.root, ".git"))) {
      if (!repo.remote) return null;
      await queued(repo.root, async () => {
        if (existsSync(join(repo.root, ".git"))) return;
        await mkdir(dirname(repo.root), { recursive: true });
        await asImp(dirname(repo.root), ["clone", repo.remote!, repo.root]);
      });
    }
    return repo;
  }

  // The file at `path` of a repo, or null: an unknown repo, a path that leaves it (.. or a symlink), a kind of file
  // this doesn't serve.
  async function fileOf(repo: Repo | null, path: string | undefined, kinds: string[]): Promise<string | null> {
    if (!repo || !path || !kinds.includes(extname(path).toLowerCase())) return null;
    try {
      const root = await realpath(repo.root);
      const file = await realpath(join(root, path));
      return file.startsWith(root + sep) && !file.startsWith(join(root, ".git") + sep) ? file : null;
    } catch {
      return null; // not there
    }
  }
  // The same for a file that may not exist yet (a new doc, where one is moved to): its nearest existing folder has to
  // be inside the checkout. No dot-names: they're hidden from the list (and .git is not ours to write).
  async function placeOf(repo: Repo, path: string): Promise<string | null> {
    const parts = path.split("/");
    if (extname(path).toLowerCase() !== ".md" || parts.some((p) => !p || p.startsWith(".")) || normalize(path) !== parts.join(sep)) return null;
    const root = await realpath(repo.root);
    let dir = dirname(join(root, path));
    while (!existsSync(dir)) dir = dirname(dir);
    const real = await realpath(dir);
    return real === root || real.startsWith(root + sep) ? join(root, path) : null;
  }
  // Nothing of the doc is left to save: the file is as committed, and the commit is on GitHub.
  async function committed(repo: Repo, path: string): Promise<boolean> {
    if ((await git(repo.root, ["status", "--porcelain", "--", path])).trim()) return false;
    const ahead = await git(repo.root, ["rev-list", "--max-count=1", "@{upstream}..HEAD", "--", path]).catch(() => "unpushed");
    return !ahead.trim();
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

  // Tailscale Serve names the user; bb opened on the server itself has none.
  const who = (header: (name: string) => string | null | undefined): User => {
    const login = header("tailscale-user-login");
    return { login: login ? loginOf(login) : "local", avatar_url: header("tailscale-user-profile-pic") ?? "", id: 0 };
  };
  const me = (c: Context) => who((n) => c.req.header(n));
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

  // An open doc, live: ?repo=&path=. 4404: no such doc; 4000: it was moved or deleted (live.ts).
  const live = liveDocs(join(bb.storage.experimental_directory(), "live"), (m) => bb.log.warn(m));
  bb.http.experimental_websocket("/live", (ctx) => {
    let peer: Peer | null = null, closed = false;
    return {
      async onOpen(socket) {
        const repo = await checkout(ctx.url.searchParams.get("repo") ?? undefined).catch(() => null);
        const path = ctx.url.searchParams.get("path") ?? "";
        const file = await fileOf(repo, path, [".md"]);
        if (!repo || !file) return socket.close(4404, "No such document.");
        try {
          peer = await live.join(file, socket, who((n) => ctx.headers.get(n)).login, () => committed(repo, path).catch(() => false));
        } catch (e) {
          bb.log.warn(`live ${path}: ${String(e)}`);
          return socket.close(4500, "Couldn't open the document.");
        }
        if (closed) live.leave(peer);
      },
      onMessage: (_socket, data) => void (peer && live.receive(peer, data)),
      onClose: () => {
        closed = true;
        if (peer) live.leave(peer);
      },
    };
  });

  bb.http.route("GET", "/repos", async (c) => c.json((await repos()).map((r) => ({ name: r.name, title: r.title }))));

  // A repo's Markdown files as git sees them (tracked, or new and not ignored).
  async function docsIn(repo: Repo): Promise<string[]> {
    const names = (await git(repo.root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.md"])).split("\0");
    return names.filter((p) => p && !p.split("/").some((part) => part.startsWith(".")) && existsSync(join(repo.root, p))).sort().slice(0, 5000);
  }
  // Them, and the branch checked out.
  bb.http.route("GET", "/docs", async (c) => {
    const repo = await checkout(c.req.query("repo")).catch((e: Error) => e);
    if (repo instanceof Error) return c.json({ error: `Couldn't clone ${c.req.query("repo")} as imp: ${repo.message}` }, 502);
    if (!repo) return c.json({ error: "No such repository." }, 404);
    const branch = (await git(repo.root, ["branch", "--show-current"])).trim() || "main";
    return c.json({ docs: await docsIn(repo), branch });
  });

  // Every doc's title (its first "# " heading), for the sidebar's icons: one request, where the app read every doc.
  // shortcut: looked for in the doc's first KB, code fences not skipped; the icon is right once the doc is opened
  bb.http.route("GET", "/titles", async (c) => {
    const repo = await checkout(c.req.query("repo")).catch(() => null);
    if (!repo) return c.json({ error: "No such repository." }, 404);
    const titles: Record<string, string> = {};
    const buf = Buffer.alloc(1024);
    for (const path of await docsIn(repo)) {
      const file = await fileOf(repo, path, [".md"]);
      const f = file && (await open(file, "r").catch(() => null));
      if (!f) continue;
      const { bytesRead } = await f.read(buf, 0, buf.length, 0).finally(() => f.close());
      const title = /^ {0,3}# +(.*)$/m.exec(buf.toString("utf8", 0, bytesRead))?.[1];
      if (title) titles[path] = title.slice(0, 200);
    }
    return c.json(titles);
  });

  // sha: the copy the asker has; the same one isn't sent again.
  bb.http.route("GET", "/file", async (c) => {
    const repo = await checkout(c.req.query("repo")).catch(() => null);
    const path = c.req.query("path") ?? "";
    const file = await fileOf(repo, path, [".md"]);
    if (!repo || !file) return c.json({ error: "No such document." }, 404);
    const text = await readFile(file, "utf8");
    const saved = await committed(repo, path);
    return c.json(sha(text) === c.req.query("sha") ? { same: true, committed: saved } : { text, sha: sha(text), committed: saved });
  });

  // Writes only over the copy the editor started from (sha); otherwise answers 409 with the file as it is now, for the
  // editor to merge (web/src/syncEngine/bb.ts). sha "": a new doc, made only where there is none.
  bb.http.route("PUT", "/file", async (c) => {
    const input = (await c.req.json().catch(() => null)) as { repo?: unknown; path?: unknown; text?: unknown; sha?: unknown } | null;
    if (typeof input?.repo !== "string" || typeof input.path !== "string" || typeof input.text !== "string" || typeof input.sha !== "string" || input.text.length > 5_000_000) {
      return c.json({ error: "A save needs repo, path, text (up to 5 MB) and sha." }, 400);
    }
    const repo = await checkout(input.repo).catch(() => null);
    if (!repo) return c.json({ error: "No such repository." }, 404);
    const file = await fileOf(repo, input.path, [".md"]);
    if (!file) {
      const place = input.sha === "" ? await placeOf(repo, input.path) : null;
      if (!place) return c.json({ error: "No such document." }, 404);
      if (existsSync(place)) return c.json({ error: "No such document." }, 409);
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

  // Docs moved, copied or deleted (to: null) in one repo: the file tree's rename, drag, duplicate and delete. All of
  // them are checked before any is done. Nothing is committed here; git has the deleted file until the commit.
  bb.http.route("POST", "/change", async (c) => {
    const input = (await c.req.json().catch(() => null)) as { repo?: unknown; ops?: unknown } | null;
    const ops = Array.isArray(input?.ops) ? (input.ops as { from?: unknown; to?: unknown; copy?: unknown }[]) : [];
    const repo = typeof input?.repo === "string" ? await checkout(input.repo).catch(() => null) : null;
    if (!repo || !ops.length || ops.length > 2000) return c.json({ error: "A change needs a repo and ops." }, 400);
    const todo: { from: string; to: string | null; copy: boolean }[] = [];
    for (const op of ops) {
      if (typeof op?.from !== "string" || (op.to !== null && typeof op.to !== "string")) return c.json({ error: "An op needs from and to." }, 400);
      const from = await fileOf(repo, op.from, [".md"]);
      if (!from) return c.json({ error: `${op.from} isn't in the repository any more.` }, 404);
      const to = op.to === null ? null : await placeOf(repo, op.to);
      if (op.to !== null && !to) return c.json({ error: `${op.to} isn't a place in the repository.` }, 400);
      if (to && existsSync(to)) return c.json({ error: `${String(op.to)} already exists.` }, 409);
      todo.push({ from, to, copy: op.copy === true });
    }
    for (const { from, copy } of todo) if (!copy) await live.forget(from);
    await queued(repo.root, async () => {
      for (const { from, to, copy } of todo) {
        if (to) await mkdir(dirname(to), { recursive: true });
        // a deleted doc that git never had goes to the plugin's trash, not away
        if (!to) {
          const kept = join(bb.storage.experimental_directory(), "trash", new Date().toISOString().replace(/[:.]/g, "-"), repo.name, from.slice((await realpath(repo.root)).length + 1));
          await mkdir(dirname(kept), { recursive: true });
          await rename(from, kept).catch(async () => (await copyFile(from, kept), await unlink(from))); // another disk
        } else await (copy ? copyFile(from, to) : rename(from, to));
      }
    });
    return c.json({ ok: true });
  });

  // Save: one commit of these paths (as they are in the checkout, deletions included) by imp, pushed. Nothing else in
  // the checkout is committed, whatever is staged. A push the branch refuses leaves the commit here; the next Save
  // tries again.
  bb.http.route("POST", "/commit", async (c) => {
    const input = (await c.req.json().catch(() => null)) as { repo?: unknown; paths?: unknown; message?: unknown } | null;
    const paths = Array.isArray(input?.paths) ? input.paths.filter((p): p is string => typeof p === "string" && extname(p).toLowerCase() === ".md" && !p.startsWith("-") && !p.split("/").includes("..")) : [];
    const repo = typeof input?.repo === "string" ? await checkout(input.repo).catch(() => null) : null;
    if (!repo || !paths.length || paths.length > 2000) return c.json({ error: "A commit needs a repo and paths." }, 400);
    const title = (typeof input?.message === "string" && input.message.trim().slice(0, 200)) || `Edit ${paths[0]!.split("/").pop()} in Red Letter`;
    const files = (await Promise.all(paths.map((p) => fileOf(repo, p, [".md"])))).filter((f): f is string => !!f);
    try {
      for (const f of files) await live.flush(f);
      await queued(repo.root, async () => {
        await git(repo.root, ["add", "--all", "--", ...paths]);
        if ((await git(repo.root, ["status", "--porcelain", "--", ...paths])).trim()) {
          await asImp(repo.root, ["commit", "--quiet", "--only", "-m", `${title}\n\nSaved by @${me(c).login} in Red Letter (bb).`, "--", ...paths]);
        }
        // someone else's commits first, if the branch is on GitHub already
        if (await git(repo.root, ["rev-parse", "--verify", "--quiet", "@{upstream}"]).then(() => true, () => false)) await asImp(repo.root, ["pull", "--quiet", "--rebase", "--autostash"]);
        await asImp(repo.root, ["push", "--quiet", "--set-upstream", "origin", "HEAD"]);
      });
    } catch (e) {
      return c.json({ error: `Couldn't push as imp: ${e instanceof Error ? e.message : String(e)}` }, 502);
    }
    for (const f of files) live.committed(f);
    return c.json({ ok: true });
  });

  // The doc a file bb is opening is (app.tsx's file opener), or null: an absolute path in one of the repos' checkouts
  // here, a path in a bb environment's folder, or a path in the bb project that is one. Other files keep bb's preview.
  bb.http.route("GET", "/locate", async (c) => {
    const path = c.req.query("path") ?? "", projectId = c.req.query("projectId"), environmentId = c.req.query("environmentId");
    if (extname(path).toLowerCase() !== ".md") return c.json({ doc: null });
    const abs = isAbsolute(path) ? path : environmentId ? await (async () => bb.sdk.environments.get({ environmentId }))().then((e) => (e.path ? join(e.path, path) : null), () => null) : null;
    const real = abs ? await realpath(abs).catch(() => normalize(abs)) : null;
    for (const repo of await repos()) {
      let rel: string | null = null;
      if (real) {
        const root = await realpath(repo.root).catch(() => repo.root);
        if (real.startsWith(root + sep)) rel = real.slice(root.length + 1).split(sep).join("/");
      } else if (projectId && projectId === repo.projectId) rel = normalize(path).split(sep).join("/");
      const file = rel && !rel.startsWith("..") ? await fileOf(repo, rel, [".md"]) : null;
      if (file) return c.json({ doc: `${repo.name}/${rel}` });
    }
    return c.json({ doc: null });
  });

  // A picture linked from a doc. sandbox: an SVG opened by its own URL can't run script as bb.
  bb.http.route("GET", "/raw", async (c) => {
    const file = await fileOf(await checkout(c.req.query("repo")).catch(() => null), c.req.query("path"), [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"]);
    if (!file) return c.json({ error: "No such picture." }, 404);
    return new Response(await readFile(file), {
      headers: { "content-type": types[extname(file).toLowerCase()]!, "content-security-policy": "sandbox", "x-content-type-options": "nosniff" },
    });
  });
}
