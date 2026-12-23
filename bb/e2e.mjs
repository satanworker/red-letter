// End-to-end check of the bb page in a real browser, against the running bb (BB_URL, default the local server):
// one app that never reloads, the company repo by default, doc switches, leaving and coming back, and full-page
// "Add to chat" opening a new chat with the doc beside it. Changes nothing (the new chat is never sent).
// npm run e2e   (CHROME=<path> picks the browser; default chromium on PATH)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";

const BB = process.env.BB_URL ?? "http://127.0.0.1:38886";
const b = await chromium.launch({ executablePath: process.env.CHROME ?? execFileSync("which", ["chromium"], { encoding: "utf8" }).trim() });
const p = await b.newPage({ viewport: { width: 1700, height: 1000 } });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
const rl = () => p.frames().find((x) => x.url().includes("/blob/"));
const mark = () => rl()?.evaluate(() => (window.__mark ??= Math.random())).catch(() => null);
const step = (s) => console.log(`✔ ${s}`);

await p.goto(`${BB}/plugins/red-letter/docs`);
await p.waitForURL(/\/docs\/.+\.md$/, { timeout: 20000 });
await p.waitForTimeout(1500);
assert.match(rl()?.url() ?? "", /\/blob\//);
let first = await mark();
step(`opens on a company doc: ${decodeURIComponent(p.url().split("/docs/")[1])}`);

// bb's colours, following bb's theme live (not the OS's): bb's background, and a site-only token flipping with it
const colours = () => rl().evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.documentElement).getPropertyValue("--code-bg").trim()]);
const bbBg = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
const [bg0, code0] = await colours();
assert.equal(bg0, await bbBg(), "the doc's background isn't bb's");
await p.evaluate(() => document.documentElement.classList.toggle("dark"));
await p.waitForTimeout(300);
const [bg1, code1] = await colours();
assert.notEqual(bg1, bg0, "bb's theme switch didn't reach the doc");
assert.notEqual(code1, code0, "the site's own dark colours didn't follow bb's theme");
await p.evaluate(() => document.documentElement.classList.toggle("dark"));
step("bb's colours, following bb's theme");

// the projects sidebar: another repo, then back to the company docs, landing on the doc left open there
const projects = p.getByRole("navigation", { name: "Projects" });
const companyDoc = p.url().split("/docs/")[1];
await projects.getByRole("button").nth(1).click();
await p.waitForTimeout(2000);
assert.notEqual(p.url().split("/docs/")[1].split("/").slice(0, 2).join("/"), companyDoc.split("/").slice(0, 2).join("/"), "the sidebar didn't switch repo");
assert.equal(await mark(), first, "the app reloaded switching repo");
step(`projects sidebar: switched to ${decodeURIComponent(p.url().split("/docs/")[1])}`);

const items = rl().locator("text=/\\.md$/ >> visible=true");
const n = Math.min(await items.count(), 4);
for (let i = 0; i < n; i++) {
  await items.nth(i).click();
  await p.waitForTimeout(800);
  assert.equal(await rl().getByText(/^Opening/).count(), 0, "spinner after switching docs");
}
assert.equal(await mark(), first, "the app reloaded while switching docs");
await projects.getByRole("button").first().click();
await p.waitForTimeout(2000);
assert.equal(p.url().split("/docs/")[1], companyDoc, "back to the company repo: not its last doc");
step("projects sidebar: back to the company repo's last doc");
step("switching docs: no reload, no spinner");

await p.getByRole("link", { name: /^home$/i }).or(p.getByRole("button", { name: /^home$/i })).first().click(); // bb's Home, then Back
await p.waitForURL((u) => !u.pathname.startsWith("/plugins/"));
await p.waitForTimeout(1500);
await p.goBack();
await p.waitForTimeout(2000);
assert.equal(await mark(), first, "the app reloaded after leaving and coming back");
assert.equal(await p.getByText("Loading…").count(), 0, "the projects sidebar loaded again");
step("leaving and coming back: the same app");

const line = rl().locator(".cm-line").filter({ hasText: /\w{4,}/ }).nth(2);
const box = await line.boundingBox();
await p.mouse.move(box.x + 5, box.y + box.height / 2);
await p.mouse.down();
await p.mouse.move(box.x + 120, box.y + box.height / 2, { steps: 5 });
await p.mouse.up();
await rl().getByText("Add to chat", { exact: true }).click();
await p.waitForTimeout(2500);
assert.equal(new URL(p.url()).pathname, "/", "not on the New thread screen");
assert.match(await p.locator("[contenteditable=true]").first().innerText(), /^From .+\.md:/);
assert.equal(await mark(), first, "the app reloaded moving into the side panel");
assert.equal(await rl().getByText("Add to chat", { exact: true }).count(), 0, "the selection's buttons stayed");
step("full-page Add to chat: new chat with the quote, the same app beside it");

assert.deepEqual(errors, []);
await b.close();
