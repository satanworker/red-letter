// The bb plugin's copy of the app: `bun build-bb.ts` writes ../bb/web/ (main.js, main.css, icons), which bb/server.ts
// serves and bb/app.tsx frames. Same editor and comments; the modules that reach GitHub, Automerge and the hub are
// swapped for the ones in src/bb/, which read and save files of bb's Docs vaults.
import { SolidPlugin } from "@dschz/bun-plugin-solid";
import tailwind from "bun-plugin-tailwind";
import { rmSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

const src = `${import.meta.dir}/src`;
const out = resolve(import.meta.dir, "../bb/web");
const swap: Record<string, string> = {
  "github.ts": "bb/github.ts",
  "doc/session.ts": "bb/session.ts",
  "doc/sync.ts": "bb/sync.ts",
  "comments/commentsStore.ts": "bb/commentsStore.ts",
  "repo/repoStore.ts": "bb/repoStore.ts",
  "repo/pulls.ts": "bb/github-less.ts",
  "repo/repoService.ts": "bb/github-less.ts",
  "pulls/pullsStore.ts": "bb/github-less.ts",
};

rmSync(out, { recursive: true, force: true });
const res = await Bun.build({
  entrypoints: [`${src}/bb/main.tsx`],
  outdir: out,
  target: "browser",
  conditions: ["browser"],
  minify: true,
  naming: { entry: "[name].[ext]", chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]" },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  plugins: [
    {
      name: "bb-swap",
      setup(b) {
        b.onResolve({ filter: /^@automerge\// }, () => ({ path: `${src}/bb/none.ts` }));
        b.onResolve({ filter: /^\.{1,2}\/.*\.tsx?$/ }, (a) => {
          const to = swap[relative(src, resolve(dirname(a.importer), a.path))];
          return to && `${src}/${to}` !== a.importer ? { path: `${src}/${to}` } : undefined;
        });
      },
    },
    SolidPlugin({ generate: "dom", hydratable: false, sourceMaps: false }),
    tailwind,
  ],
});
if (!res.success) throw new AggregateError(res.logs, "bundle failed");
for (const o of res.outputs) console.log(o.path.slice(out.length + 1), `${(o.size / 1024).toFixed(0)} kB`);
