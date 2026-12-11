# ⭐ Red Letter

Live co-editing and margin comments for markdown files in a GitHub repo. Git stays the source of truth: agents `git pull` / `git push`, and their commits show up in the browser as reviewable changes.

Open any file by swapping the host: `https://github.com/o/r/blob/main/x.md` → `https://diff.satanworker.com/o/r/blob/main/x.md`.

Design: [`docs/DESIGN.md`](docs/DESIGN.md). Spikes: [`experiments/RESULTS.md`](experiments/RESULTS.md).

## Layout

| path | what |
|---|---|
| `web/` | the app (TypeScript, Solid, CodeMirror 6, Automerge). Static, deployed as Cloudflare static assets plus a service worker |
| `server/` | Go hub: WebSocket room router for live sync + GitHub App OAuth code exchange. Holds no data |
| `bb/` | Red Letter as a [bb](https://getbb.app) plugin: the editor and comments on bb's Docs vaults, no GitHub or hub ([`bb/README.md`](bb/README.md)) |
| `deploy/` | systemd user units and the Cloudflare Tunnel config used on home-satan |

## Develop

```sh
git config core.hooksPath .githooks          # once per clone: commits changing web/ or server/ need a CHANGELOG.md line at least every third commit
cd web && bun install && bun dev.ts          # http://localhost:5173, PORT=… to change (uses the hub on localhost:8787)
cd server && RL_ORIGINS=http://localhost:5173 go run .                  # the hub, allowing the dev origin
cd web && bunx tsc -p . && bunx tsc -p tsconfig.sw.json                 # typecheck app + service worker
cd server && CGO_ENABLED=0 go test ./...
```

`bun dev.ts` rebuilds on changes under `web/src/`; after editing `index.html` or `build.ts`, run `bun build.ts`.

Styling is Tailwind v4: utility classes in the components, design tokens in `web/src/app.css`.

**Figma check:** `/__figma` (dev server only) shows the editor with the exact content of the Figma frame "Red Letter" › Desktop - 1 (node `1:8`) and lays the Figma render over it. Size the browser window to 1440 px wide; Alt+O toggles the overlay, Alt+D switches difference blend / 50% fade. The renders are in `web/dev/` (frame at 1024 px wide scaled up, doc column, sidebar and panel at 1×), exported with the Figma MCP server's `get_screenshot`.

**Performance:** `cd web && bun bench/stress.ts` builds the app into a temp directory, opens `/__stress?sections=N` in a headless Chromium of its own and measures what a writer feels: typing, Enter, Backspace, typing in code and in a table cell, arrow keys (input to next paint), wheel scrolling (dropped frames), jumps far into the doc, opening. `/__stress` is one generated doc with every block the editor draws (25 sections ≈ 1k lines; the default 25 and 400, ≈ 17k lines / 1.1 MB with 200 comment threads and 1,200 headings). Budgets are relative to a native floor measured in the same run on the same machine: a `<textarea>` for typing (p95 + 4 ms), the same text as a static page for scrolling (+2 points of dropped frames) and jumps (+1 frame); opening ≤ 500 ms. Exits 1 on a miss. `--sections 25,400`, `--only type-mid,scroll`, `--out results.json`, `--profile <scenario>` (a DevTools trace + CPU profile, and the top costs printed; `NO_MINIFY=1` keeps names), `CHROME=<path>`. `--doc tables` (try `--sections 12,48`): N tables instead, 10 to 200 rows and 3 to 12 columns, the middle one 2,000 rows; it scrolls, flings, scrolls a wide table sideways, jumps and types in a 200-row and the 2,000-row table, checks on every scrolled frame that a table's header row is at the top, and compares with the same tables as a static page (typing: a contenteditable cell in them).

**Performance:** `cd web && bun bench/stress.ts` builds the app into a temp directory, opens `/__stress?sections=N` in a headless Chromium of its own and measures what a writer feels: typing, Enter, Backspace, typing in code and in a table cell, arrow keys (input to next paint), wheel scrolling (dropped frames), jumps far into the doc, opening. `/__stress` is one generated doc with every block the editor draws (25 sections ≈ 1k lines; the default 25 and 400, ≈ 17k lines / 1.1 MB with 200 comment threads and 1,200 headings). Budgets are relative to a native floor measured in the same run on the same machine: a `<textarea>` for typing (p95 + 4 ms), the same text as a static page for scrolling (+2 points of dropped frames) and jumps (+1 frame); opening ≤ 500 ms. Exits 1 on a miss. `--sections 25,400`, `--only type-mid,scroll`, `--out results.json`, `--profile <scenario>` (a DevTools trace + CPU profile, and the top costs printed; `NO_MINIFY=1` keeps names), `CHROME=<path>`. `--doc tables` (try `--sections 12,48`): N tables instead, 10 to 200 rows and 3 to 12 columns, the middle one 2,000 rows; it scrolls, flings, scrolls a wide table sideways, jumps and types in a 200-row and the 2,000-row table, checks on every scrolled frame that a table's header row is at the top, and compares with the same tables as a static page (typing: a contenteditable cell in them).

## Deploy

Pushes to `main` that touch `web/` deploy the site automatically (`.github/workflows/deploy-web.yml`; needs the repo secret `CLOUDFLARE_API_TOKEN`, a token with the "Edit Cloudflare Workers" template), merged Dependabot PRs for `web/` included. The hub doesn't deploy itself: build and restart it on home-satan (below). Manual equivalents:

```sh
cd web && bun build.ts && bunx wrangler@4 deploy                     # diff.satanworker.com
cd server && CGO_ENABLED=0 go build -o ~/.config/red-letter/rl-hub . \
  && systemctl --user restart red-letter-hub                         # diff-api.satanworker.com
```

On home-satan the hub and `cloudflared` run as systemd user units (`deploy/*.service`, linger enabled). Bug reports land in `~/.config/red-letter/reports/` (`RL_REPORTS`; `ls -t | head` for the newest, `jq` to read). Secrets live outside the repo in `~/.config/red-letter/`: `env` (`RL_GITHUB_CLIENT_ID`, `RL_GITHUB_CLIENT_SECRET`, `RL_ORIGINS`, `RL_ADDR`), the App private key `app.pem` (unused so far), `tunnel.json` (tunnel credentials) and `tunnel.yml` (`deploy/tunnel.yml` with the tunnel id and home path filled in).

Sign-in: OAuth App "Red Letter" (`repo` scope, default, nothing to install) or GitHub App [`red-letter-diff`](https://github.com/apps/red-letter-diff) (per-repo install; contents + pull requests read/write). The hub needs `RL_OAUTH_CLIENT_ID` / `RL_OAUTH_CLIENT_SECRET` in `env` for the former.
