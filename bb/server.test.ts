import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import * as A from "@automerge/automerge/slim";
import { automergeWasmBase64 } from "@automerge/automerge/automerge.wasm.base64";
import plugin, { githubName, loginOf } from "./server.ts";

test("names: a Tailscale login as a comment author, a remote as a GitHub repo", () => {
  assert.equal(loginOf("satanworker@github"), "satanworker");
  assert.equal(loginOf("deven.m@valantis.xyz"), "deven-m");
  assert.equal(githubName("git@github.com:ValantisLabs/imp-home.git"), "ValantisLabs/imp-home");
  assert.equal(githubName("https://github.com/ValantisLabs/valantis-company"), "ValantisLabs/valantis-company");
  assert.equal(githubName("/srv/git/x.git"), null);
});

test("a checkout: docs listed, read, written over the copy read, committed and pushed by Save, never outside it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rl-"));
  const root = join(dir, "docs"), remote = join(dir, "remote.git");
  const as = (name: string) => (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: "t@x" } });
  const sh = as("t");
  sh(dir, "init", "-q", "--bare", "-b", "main", remote);
  sh(dir, "clone", "-q", remote, root);
  await mkdir(join(root, "plans"), { recursive: true });
  await writeFile(join(root, "plans", "q1.md"), "# Q1\n");
  await writeFile(join(root, "code.ts"), "x");
  sh(root, "add", "-A");
  sh(root, "commit", "-q", "-m", "start");
  sh(root, "push", "-q", "-u", "origin", "main");
  await writeFile(join(dir, "secret.md"), "# outside");
  await symlink(join(dir, "secret.md"), join(root, "link.md"));

  const { bb, harness } = createFakePluginHost({ pluginId: "red-letter" });
  const asImp: string[][] = [];
  plugin(bb, {
    repos: async () => [{ name: "acme/docs", title: "Docs", root }],
    // imp's git, here: git with a bot's name
    asImp: async (cwd, args) => (asImp.push(args), as("imp[bot]")(cwd, ...args)),
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await harness.behavior.fetchHttp(method, path, { headers: { "content-type": "application/json", "tailscale-user-login": "stevie@github" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json()) as any };
  };
  const file = (path: string, more = "") => `/file?repo=acme%2Fdocs&path=${encodeURIComponent(path)}${more}`;
  assert.deepEqual((await call("GET", "/repos")).json, [{ name: "acme/docs", title: "Docs" }]);
  assert.deepEqual((await call("GET", "/docs?repo=acme%2Fdocs")).json, { docs: ["link.md", "plans/q1.md"], branch: "main" });
  assert.equal((await call("GET", "/docs?repo=acme%2Fnope")).status, 404);
  // the sidebar's icons: every doc's title in one answer, without the one that is a link out of the checkout
  assert.deepEqual((await call("GET", "/titles?repo=acme%2Fdocs")).json, { "plans/q1.md": "Q1" });

  const read = (await call("GET", file("plans/q1.md"))).json;
  assert.deepEqual([read.text, read.committed], ["# Q1\n", true]);
  assert.deepEqual((await call("GET", file("plans/q1.md", `&sha=${read.sha}`))).json, { same: true, committed: true });

  // typing: written to the file, not committed
  const written = await call("PUT", "/file", { repo: "acme/docs", path: "plans/q1.md", text: "# Q1 plan\n", sha: read.sha });
  assert.equal(written.status, 200);
  assert.equal(await readFile(join(root, "plans", "q1.md"), "utf8"), "# Q1 plan\n");
  assert.equal((await call("GET", file("plans/q1.md"))).json.committed, false);
  const stale = await call("PUT", "/file", { repo: "acme/docs", path: "plans/q1.md", text: "# mine\n", sha: read.sha });
  assert.deepEqual([stale.status, stale.json.text], [409, "# Q1 plan\n"]);

  // Save: that file alone committed by imp and pushed, whatever else is staged
  await writeFile(join(root, "code.ts"), "staged by someone else");
  sh(root, "add", "code.ts");
  assert.equal((await call("POST", "/commit", { repo: "acme/docs", paths: ["plans/q1.md"], message: "Name the plan" })).status, 200);
  assert.equal(sh(remote, "log", "-1", "--format=%an|%s|%b", "main").trim(), "imp[bot]|Name the plan|Saved by @stevie in Red Letter (bb).");
  assert.equal(sh(remote, "show", "--stat", "--format=", "main").includes("code.ts"), false);
  assert.equal((await call("GET", file("plans/q1.md"))).json.committed, true);
  assert.equal((await call("POST", "/commit", { repo: "acme/docs", paths: ["--force", "../x.md", "code.ts"] })).status, 400);

  // new docs, moves, copies and deletes stay in the checkout
  assert.equal((await call("PUT", "/file", { repo: "acme/docs", path: "new/idea.md", text: "# Idea\n", sha: "" })).status, 200);
  assert.equal((await call("PUT", "/file", { repo: "acme/docs", path: "new/idea.md", text: "again", sha: "" })).status, 409);
  assert.equal((await call("POST", "/change", { repo: "acme/docs", ops: [{ from: "new/idea.md", to: "plans/idea.md" }, { from: "plans/q1.md", to: "plans/q1 copy.md", copy: true }] })).status, 200);
  assert.equal((await call("POST", "/change", { repo: "acme/docs", ops: [{ from: "plans/idea.md", to: "../out.md" }] })).status, 400);
  assert.equal((await call("POST", "/change", { repo: "acme/docs", ops: [{ from: "plans/idea.md", to: ".git/hooks/x.md" }] })).status, 400);
  assert.equal((await call("POST", "/change", { repo: "acme/docs", ops: [{ from: "plans/idea.md", to: "plans/q1.md" }] })).status, 409);
  assert.equal((await call("POST", "/change", { repo: "acme/docs", ops: [{ from: "plans/idea.md", to: null }] })).status, 200);
  assert.deepEqual((await call("GET", "/docs?repo=acme%2Fdocs")).json.docs, ["link.md", "plans/q1 copy.md", "plans/q1.md"]);

  for (const path of ["../secret.md", "link.md", "plans/q1.txt", ".git/config"]) {
    assert.equal((await call("GET", file(path))).status, 404, path);
    assert.ok([404, 409].includes((await call("PUT", "/file", { repo: "acme/docs", path, text: "x", sha: "" })).status), path); // 409: there, not ours to make
  }
  assert.equal(await readFile(join(dir, "secret.md"), "utf8"), "# outside");
  assert.ok(asImp.every((a) => ["commit", "pull", "push"].includes(a[0]!)), "only commits and GitHub go through imp");
  await harness.lifecycle.dispose();
});

test("locate: a .md bb opens is a doc when it is in any repo's checkout, by absolute path or project path", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rl-"));
  const root = join(dir, "company"), app = join(dir, "app");
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", ["init", "-q", app]);
  await mkdir(join(root, "plans"));
  await writeFile(join(root, "plans", "q1.md"), "# Q1\n");
  await writeFile(join(app, "README.md"), "# App\n");
  await writeFile(join(dir, "outside.md"), "x");
  // in a thread bb sends the environment, not the project
  const environments = { get: async ({ environmentId }: { environmentId: string }) => (environmentId === "env_app" ? { path: app } : Promise.reject(new Error("no such environment"))) };
  const { bb, harness } = createFakePluginHost({ pluginId: "red-letter", sdk: { environments } as never });
  plugin(bb, {
    repos: async () => [
      { name: "ValantisLabs/valantis-company", title: "Company docs", root, projectId: "proj_c" },
      { name: "me/app", title: "app", root: app, projectId: "proj_app" },
    ],
  });
  const locate = async (q: Record<string, string>) => ((await (await harness.behavior.fetchHttp("GET", `/locate?${new URLSearchParams(q)}`)).json()) as { doc: string | null }).doc;
  assert.equal(await locate({ path: join(root, "plans", "q1.md") }), "ValantisLabs/valantis-company/plans/q1.md");
  assert.equal(await locate({ path: "plans/q1.md", projectId: "proj_c" }), "ValantisLabs/valantis-company/plans/q1.md");
  assert.equal(await locate({ path: join(app, "README.md") }), "me/app/README.md");
  assert.equal(await locate({ path: "README.md", projectId: "proj_app" }), "me/app/README.md");
  assert.equal(await locate({ path: "README.md", environmentId: "env_app" }), "me/app/README.md");
  assert.equal(await locate({ path: "README.md", environmentId: "env_gone" }), null);
  assert.equal(await locate({ path: "plans/q1.md", projectId: "proj_other" }), null);
  assert.equal(await locate({ path: "../outside.md", projectId: "proj_c" }), null);
  assert.equal(await locate({ path: join(root, "..", "outside.md") }), null);
  assert.equal(await locate({ path: join(root, "plans", "missing.md") }), null);
});

test("live: pages' typing and an agent's write to the file merge character by character, and reach the file; one socket carries a page's docs", async () => {
  await A.initializeBase64Wasm(automergeWasmBase64);
  const dir = await mkdtemp(join(tmpdir(), "rl-"));
  execFileSync("git", ["init", "-q", dir]);
  const file = join(dir, "q1.md"), file2 = join(dir, "q2.md");
  await writeFile(file, "# Q1\n\nalpha\n");
  await writeFile(file2, "# Q2\n");
  const { bb, harness } = createFakePluginHost({ pluginId: "red-letter" });
  plugin(bb, { repos: async () => [{ name: "acme/docs", title: "Docs", root: dir }] });

  // a page as web/src/syncEngine/bb.ts is: one socket; each doc opened on it under a number, the doc whole unless the
  // page holds it, then sync messages both ways
  type Doc = { text: string };
  type Held = { n: number; doc: A.Doc<Doc> | null; sync: A.SyncState; said: any[]; whole: number };
  const frame = (n: number, body: Uint8Array) => {
    const out = new Uint8Array(5 + body.length);
    out[0] = 1;
    new DataView(out.buffer).setUint32(1, n, true);
    out.set(body, 5);
    return out;
  };
  const page = async (login: string) => ({ ws: await harness.behavior.experimental_openWebSocket("/live", { headers: { "tailscale-user-login": `${login}@github` } }), read: 0, docs: new Map<number, Held>() });
  type Page = Awaited<ReturnType<typeof page>>;
  const say = (p: Page, m: object) => p.ws.receive(JSON.stringify(m));
  // have: a doc the page held before (its id, from that hello). Back once the server has answered (it looks the file up first).
  const hold = async (p: Page, n: number, path: string, have?: Held) => {
    const h: Held = { n, doc: have?.doc ?? null, sync: A.initSyncState(), said: [], whole: 0 };
    p.docs.set(n, h);
    const before = p.ws.sent.length;
    await say(p, { type: "open", n, repo: "acme/docs", path, have: have?.said[0].id ?? "" });
    for (let i = 0; i < 300 && p.ws.sent.length === before; i++) await new Promise((r) => setTimeout(r, 10));
    return h;
  };
  const pump = async (...ps: Page[]) => {
    for (let quiet = false; !quiet; ) {
      quiet = true;
      for (const p of ps) {
        for (; p.read < p.ws.sent.length; p.read++, quiet = false) {
          const m = p.ws.sent[p.read]!;
          if (typeof m === "string") {
            const said = JSON.parse(m);
            p.docs.get(said.n)!.said.push(said);
            continue;
          }
          const h = p.docs.get(new DataView(m.buffer, m.byteOffset).getUint32(1, true))!;
          if (m[0] === 0) [h.doc, h.whole] = [A.load<Doc>(m.subarray(5)), h.whole + 1];
          else [h.doc, h.sync] = A.receiveSyncMessage(h.doc!, h.sync, m.subarray(5));
        }
        for (const h of p.docs.values()) {
          if (!h.doc || h.said[0]?.type !== "hello") continue;
          const [s, out] = A.generateSyncMessage(h.doc, h.sync);
          h.sync = s;
          if (out) {
            quiet = false;
            await p.ws.receive(frame(h.n, out));
          }
        }
      }
    }
  };
  const type = (h: Held, at: string, text: string) => (h.doc = A.change(h.doc!, (d) => A.splice(d, ["text"], d.text.indexOf(at) + at.length, 0, text)));
  const settle = () => new Promise((r) => setTimeout(r, 700)); // past a write and a look at the file
  const people = (h: Held) => h.said.findLast((m: any) => m.type === "people")?.people.map((p: any) => p.login);

  const stevie = await page("stevie"), deven = await page("deven");
  const s1 = await hold(stevie, 1, "q1.md"), d1 = await hold(deven, 1, "q1.md");
  await pump(stevie, deven);
  assert.equal(s1.doc!.text, "# Q1\n\nalpha\n");
  assert.equal(d1.said[0].committed, false); // never pushed
  // a doc in a tab that isn't on screen doesn't make its person one of the people there
  assert.equal(people(s1), undefined);
  await say(stevie, { type: "view", n: 1, on: true });
  await pump(stevie, deven);
  assert.deepEqual(people(d1), ["stevie"]);
  await say(deven, { type: "view", n: 1, on: true });
  await pump(stevie, deven);
  assert.deepEqual(people(s1), ["stevie", "deven"]);

  // both type in the same word at once
  type(s1, "\n\n", "one ");
  type(d1, "alpha", " two");
  await pump(stevie, deven);
  assert.equal(s1.doc!.text, "# Q1\n\none alpha two\n");
  assert.equal(d1.doc!.text, s1.doc!.text);
  await settle();
  assert.equal(await readFile(file, "utf8"), "# Q1\n\none alpha two\n");

  // an agent edits the file while stevie is typing
  type(s1, "two", "!");
  await writeFile(file, "# Q1 plan\n\none alpha two\n");
  await settle();
  await pump(stevie, deven);
  assert.equal(d1.doc!.text, "# Q1 plan\n\none alpha two!\n");
  await settle();
  assert.equal(await readFile(file, "utf8"), "# Q1 plan\n\none alpha two!\n");

  // where each one is, for the others; a flush answers once the file has the asker's typing
  await say(stevie, { type: "cursor", n: 1, from: "a", to: "b", back: false });
  await pump(stevie, deven);
  assert.deepEqual(d1.said.findLast((m: any) => m.type === "cursor"), { type: "cursor", peer: s1.said[0].peer, login: "stevie", from: "a", to: "b", back: false, n: 1 });
  type(d1, "plan", " B");
  await say(deven, { type: "flush", n: 1, id: "f1", heads: A.getHeads(d1.doc!) });
  await pump(stevie, deven);
  await settle();
  await pump(stevie, deven);
  assert.ok(d1.said.some((m) => m.type === "flushed" && m.id === "f1"));
  assert.equal(await readFile(file, "utf8"), "# Q1 plan B\n\none alpha two!\n");

  // a second doc on stevie's socket: its own text and file; one that isn't there says so
  const s2 = await hold(stevie, 2, "q2.md"), s3 = await hold(stevie, 3, "nope.md");
  await pump(stevie, deven);
  assert.equal(s2.doc!.text, "# Q2\n");
  assert.deepEqual(s3.said, [{ type: "gone", n: 3, code: 4404, reason: "No such document." }]);
  type(s2, "Q2", " plan");
  await pump(stevie, deven);
  await settle();
  assert.equal(await readFile(file2, "utf8"), "# Q2 plan\n");
  assert.equal(await readFile(file, "utf8"), "# Q1 plan B\n\none alpha two!\n");
  // its tab closed: what happens to the file afterwards isn't sent to the page
  await say(stevie, { type: "close", n: 2 });
  await settle();
  await pump(stevie, deven);
  const sent = stevie.ws.sent.length;
  await writeFile(file2, "# Q2 plan, agreed\n");
  await settle();
  assert.equal(stevie.ws.sent.length, sent);

  // stevie stops looking at q1 (another tab on screen), then leaves altogether (away, or the socket dropped)
  await say(stevie, { type: "view", n: 1, on: false });
  await pump(stevie, deven);
  assert.deepEqual(people(d1), ["deven"]);
  await stevie.ws.close();
  type(d1, "one", " and");
  await pump(deven);
  // back: the page says which doc it holds, isn't sent it again, and catches up
  const back = await page("stevie");
  const b1 = await hold(back, 1, "q1.md", s1);
  await pump(back, deven);
  assert.equal(b1.whole, 0);
  assert.equal(b1.doc!.text, "# Q1 plan B\n\none and alpha two!\n");

  // all gone: the doc is kept; reopened, it is the same history (no text twice)
  await back.ws.close();
  await deven.ws.close();
  await settle();
  const again = await page("stevie");
  const a1 = await hold(again, 1, "q1.md");
  await pump(again);
  assert.equal(a1.whole, 1);
  assert.equal(a1.doc!.text, "# Q1 plan B\n\none and alpha two!\n");
  assert.equal(a1.said[0].id, s1.said[0].id);
  await again.ws.close();
  await settle();
  await harness.lifecycle.dispose();
});
