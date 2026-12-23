// The bb plugin's copy of the app: `bun build-bb.ts` writes ../bb/web/ (main.js, main.css, icons), which bb/server.ts
// serves and bb/app.tsx frames. The same screens and stores; only the services under them are swapped for the ones in
// src/bb/ (AGENTS.md: "services are dumb"), which read and save files of git checkouts on the bb server instead of
// asking GitHub, and sync live through the plugin server (bb/live.ts) instead of the hub
// (the sync engine: src/syncEngine/bb.ts for site.ts). A module in src/bb/ imports the real one it stands in for, to re-export what it keeps.
import { SolidPlugin } from "@dschz/bun-plugin-solid";
import tailwind from "bun-plugin-tailwind";
import { rmSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

const src = `${import.meta.dir}/src`;
const out = resolve(import.meta.dir, "../bb/web");
const nm = `${import.meta.dir}/node_modules/@automerge`;
// as build.ts: the /slim builds, the wasm a file of its own (main.tsx loads it)
const slim: Record<string, string> = {
  "@automerge/automerge": `${nm}/automerge/dist/mjs/entrypoints/slim.js`,
  "@automerge/automerge-repo": `${nm}/automerge-repo/dist/entrypoints/slim.js`,
};
const swap: Record<string, string> = {
  "github.ts": "bb/github.ts",
  "repo/repoService.ts": "bb/repoService.ts",
  "repo/pulls.ts": "bb/pulls.ts",
  "syncEngine/site.ts": "syncEngine/bb.ts",
  "doc/sync.ts": "bb/sync.ts",
  "doc/chat.ts": "bb/chat.ts",
};

rmSync(out, { recursive: true, force: true });
const res = await Bun.build({
  entrypoints: [`${src}/bb/main.tsx`],
  outdir: out,
  target: "browser",
  conditions: ["browser"],
  minify: true,
  naming: { entry: "[name].[ext]", chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]" },
  publicPath: "/api/v1/plugins/red-letter/http/", // where bb serves the plugin's routes: the app's router changes the page's URL, so icons can't be relative to it
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  plugins: [
    {
      name: "bb-swap",
      setup(b) {
        b.onResolve({ filter: /^@automerge\/automerge(-repo)?$/ }, (a) => ({ path: slim[a.path] }));
        b.onResolve({ filter: /^\.{1,2}\/.*\.tsx?$/ }, (a) => {
          const to = swap[relative(src, resolve(dirname(a.importer), a.path))];
          return to && !a.importer.startsWith(`${src}/bb/`) ? { path: `${src}/${to}` } : undefined;
        });
      },
    },
    SolidPlugin({ generate: "dom", hydratable: false, sourceMaps: false }),
    tailwind,
  ],
});
if (!res.success) throw new AggregateError(res.logs, "bundle failed");
for (const o of res.outputs) console.log(o.path.slice(out.length + 1), `${(o.size / 1024).toFixed(0)} kB`);
