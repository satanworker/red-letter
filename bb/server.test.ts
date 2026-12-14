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

test("live: two browsers' typing and an agent's write to the file merge character by character, and reach the file", async () => {
  await A.initializeBase64Wasm(automergeWasmBase64);
  const dir = await mkdtemp(join(tmpdir(), "rl-"));
  execFileSync("git", ["init", "-q", dir]);
  const file = join(dir, "q1.md");
  await writeFile(file, "# Q1\n\nalpha\n");
  const { bb, harness } = createFakePluginHost({ pluginId: "red-letter" });
  plugin(bb, { repos: async () => [{ name: "acme/docs", title: "Docs", root: dir }] });

  // a browser as web/src/syncEngine/bb.ts is: the doc from the hello, then sync messages both ways
  type Doc = { text: string };
  const browser = async (login: string) => {
    const ws = await harness.behavior.experimental_openWebSocket("/live?repo=acme%2Fdocs&path=q1.md", { headers: { "tailscale-user-login": `${login}@github` } });
    const b = { ws, doc: null as A.Doc<Doc> | null, sync: A.initSyncState(), read: 0, said: [] as any[] };
    return b;
  };
  type B = Awaited<ReturnType<typeof browser>>;
  const pump = async (...bs: B[]) => {
    for (let quiet = false; !quiet; ) {
      quiet = true;
      for (const b of bs) {
        for (; b.read < b.ws.sent.length; b.read++, quiet = false) {
          const m = b.ws.sent[b.read]!;
          if (typeof m === "string") b.said.push(JSON.parse(m));
          else if (m[0] === 0) b.doc = A.load<Doc>(m.subarray(1));
          else [b.doc, b.sync] = A.receiveSyncMessage(b.doc!, b.sync, m.subarray(1));
        }
        const [s, out] = A.generateSyncMessage(b.doc!, b.sync);
        b.sync = s;
        if (out) {
          quiet = false;
          await b.ws.receive(Uint8Array.of(1, ...out));
        }
      }
    }
  };
  const type = (b: B, at: string, text: string) => (b.doc = A.change(b.doc!, (d) => A.splice(d, ["text"], d.text.indexOf(at) + at.length, 0, text)));
  const settle = () => new Promise((r) => setTimeout(r, 700)); // past a write and a look at the file

  const stevie = await browser("stevie"), deven = await browser("deven");
  await pump(stevie, deven);
  assert.equal(stevie.doc!.text, "# Q1\n\nalpha\n");
  assert.equal(deven.said.find((m) => m.type === "hello")?.committed, false); // never pushed
  assert.deepEqual(stevie.said.findLast((m: any) => m.type === "people").people.map((p: any) => p.login), ["stevie", "deven"]);

  // both type in the same word at once
  type(stevie, "\n\n", "one ");
  type(deven, "alpha", " two");
  await pump(stevie, deven);
  assert.equal(stevie.doc!.text, "# Q1\n\none alpha two\n");
  assert.equal(deven.doc!.text, stevie.doc!.text);
  await settle();
  assert.equal(await readFile(file, "utf8"), "# Q1\n\none alpha two\n");

  // an agent edits the file while stevie is typing
  type(stevie, "two", "!");
  await writeFile(file, "# Q1 plan\n\none alpha two\n");
  await settle();
  await pump(stevie, deven);
  assert.equal(deven.doc!.text, "# Q1 plan\n\none alpha two!\n");
  await settle();
  assert.equal(await readFile(file, "utf8"), "# Q1 plan\n\none alpha two!\n");

  // where each one is, for the others; a flush answers once the file has the asker's typing
  await stevie.ws.receive(JSON.stringify({ type: "cursor", from: "a", to: "b", back: false }));
  await pump(stevie, deven);
  assert.deepEqual(deven.said.findLast((m: any) => m.type === "cursor"), { type: "cursor", peer: stevie.said[0].peer, login: "stevie", from: "a", to: "b", back: false });
  type(deven, "plan", " B");
  await deven.ws.receive(JSON.stringify({ type: "flush", id: "f1", heads: A.getHeads(deven.doc!) }));
  await pump(stevie, deven);
  await settle();
  await pump(stevie, deven);
  assert.ok(deven.said.some((m) => m.type === "flushed" && m.id === "f1"));
  assert.equal(await readFile(file, "utf8"), "# Q1 plan B\n\none alpha two!\n");

  // all gone: the doc is kept; reopened, it is the same history (no text twice)
  await stevie.ws.close();
  await deven.ws.close();
  await settle();
  const again = await browser("stevie");
  await pump(again);
  assert.equal(again.doc!.text, "# Q1 plan B\n\none alpha two!\n");
  assert.equal(again.said[0].id, stevie.said[0].id);
  await again.ws.close();
  await settle();
  await harness.lifecycle.dispose();
});
