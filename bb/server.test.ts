import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin, { loginOf } from "./server.ts";

test("a Tailscale login becomes a comment author's login", () => {
  assert.equal(loginOf("satanworker@github"), "satanworker");
  assert.equal(loginOf("deven.m@valantis.xyz"), "deven-m");
});

test("files: listed, read, saved over the copy read, refused over a newer one, never outside the vault", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rl-"));
  const root = join(dir, "vault");
  await mkdir(join(root, "plans"), { recursive: true });
  await writeFile(join(root, "plans", "q1.md"), "# Q1\n");
  await writeFile(join(dir, "secret.md"), "outside");
  await symlink(join(dir, "secret.md"), join(root, "link.md"));
  const { bb, harness } = createFakePluginHost({ pluginId: "red-letter" });
  plugin(bb, { vaults: async () => [{ id: "team", rootPath: root, hostId: null }, { id: "far", rootPath: dir, hostId: "host_1" }] });
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await harness.behavior.fetchHttp(method, path, { headers: { "content-type": "application/json", "tailscale-user-login": "stevie@github" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json()) as any };
  };
  assert.deepEqual((await call("GET", "/files")).json.docs, ["team/link.md", "team/plans/q1.md"]);
  assert.equal((await call("GET", "/whoami")).json.login, "stevie");

  const read = (await call("GET", "/file?doc=team%2Fplans%2Fq1.md")).json;
  assert.equal(read.text, "# Q1\n");
  assert.deepEqual((await call("GET", `/file?doc=team%2Fplans%2Fq1.md&sha=${read.sha}`)).json, { same: true });

  const saved = await call("PUT", "/file", { doc: "team/plans/q1.md", text: "# Q1 plan\n", sha: read.sha });
  assert.equal(saved.status, 200);
  assert.equal(await readFile(join(root, "plans", "q1.md"), "utf8"), "# Q1 plan\n");
  const stale = await call("PUT", "/file", { doc: "team/plans/q1.md", text: "# mine\n", sha: read.sha });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.text, "# Q1 plan\n");
  assert.equal(await readFile(join(root, "plans", "q1.md"), "utf8"), "# Q1 plan\n");

  for (const doc of ["team/../secret.md", "team/link.md", "far/secret.md", "nope/a.md", "team/plans/q1.txt"]) {
    assert.equal((await call("GET", `/file?doc=${encodeURIComponent(doc)}`)).status, 404, doc);
    assert.equal((await call("PUT", "/file", { doc, text: "x", sha: "" })).status, 404, doc);
  }
  // new docs, moves, copies and deletes stay in the vault; a delete lands in .trash
  assert.equal((await call("PUT", "/file", { doc: "team/new/idea.md", text: "# Idea\n", sha: "" })).status, 200);
  assert.equal((await call("PUT", "/file", { doc: "team/new/idea.md", text: "again", sha: "" })).status, 409);
  assert.equal((await call("PUT", "/file", { doc: "team/../escape.md", text: "x", sha: "" })).status, 404);
  assert.equal((await call("POST", "/change", { vault: "team", ops: [{ from: "new/idea.md", to: "plans/idea.md" }, { from: "plans/q1.md", to: "plans/q1 copy.md", copy: true }] })).status, 200);
  assert.equal((await call("POST", "/change", { vault: "team", ops: [{ from: "plans/idea.md", to: "../out.md" }] })).status, 400);
  assert.equal((await call("POST", "/change", { vault: "team", ops: [{ from: "plans/idea.md", to: "plans/q1.md" }] })).status, 409);
  assert.equal((await call("POST", "/change", { vault: "team", ops: [{ from: "plans/idea.md", to: null }] })).status, 200);
  assert.deepEqual((await call("GET", "/files")).json.docs, ["team/link.md", "team/plans/q1 copy.md", "team/plans/q1.md"]);
  assert.equal(await readFile(join(dir, "secret.md"), "utf8"), "outside");
  await harness.lifecycle.dispose();
});
