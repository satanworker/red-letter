import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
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
  await writeFile(join(dir, "secret.md"), "outside");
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
  assert.equal(await readFile(join(dir, "secret.md"), "utf8"), "outside");
  assert.ok(asImp.every((a) => ["commit", "pull", "push"].includes(a[0]!)), "only commits and GitHub go through imp");
  await harness.lifecycle.dispose();
});
