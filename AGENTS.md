# 🎯 Red Letter: notes for agents

Read `docs/DESIGN.md` (truth model, replay, prototype status) before changing behaviour. When a feature lands, update its "Prototype status" and add a line to `CHANGELOG.md` (newest day first).

## web/ architecture

Data flow: `external event -> store action -> service call -> store update -> selector -> component render`.

- **Feature folders, not layer folders:** `repo/`, `doc/`, `comments/`, `palette/` (⌘K). Shared GitHub and IndexedDB access is in `src/github.ts` and `src/idb.ts`.
- **Styling is Tailwind v4.** Utilities in the components; tokens (Figma "Red Letter" colours, shadow, font) are CSS variables in `src/app.css`, shared with CodeMirror's themes. Don't combine class strings that set the same property (Tailwind's output order decides, not the class order). Check layout against Figma on `/__figma` (README).
- **Services are dumb.** `repoService.ts`, `commentsService.ts` and `github.ts` fetch, validate and map. They hold no app state and never import a store.
- **The bb plugin (`bb/`) is this app with other services.** `web/build-bb.ts` swaps `github.ts`, `repo/repoService.ts`, `repo/pulls.ts`, `doc/sync.ts` and `doc/chat.ts` for their namesakes in `src/bb/`, and the sync engine `syncEngine/site.ts` for `syncEngine/bb.ts`; these serve git checkouts on the bb server, and nothing else differs. A service function a store starts calling needs its bb counterpart (or `GITHUB` around the UI that leads to it). After changing `web/src`, run `bun build-bb.ts` and commit `bb/web`.
- **Stores own state and orchestration.** `repoStore.ts` (screen, repo, branch, files, routing), `docStore.ts` (open Session, status, panel/tab/draft comment) and `commentsStore.ts`. Loading, errors and "what happens when X" live in store actions.
- **Selectors are pure.** `*Selectors.ts` derive render data. Memoize them in components with `createMemo`; don't store derived data.
- **Components render and call actions.** No business logic or fetching in components. Global listeners (navigation, focus, beforeunload, ⌘K) live in `main.tsx` and only call store actions.
- **Two sync engines, one contract** (`docs/adr/0001`, `GLOSSARY.md`). `syncEngine/contract.ts` is what stores, selectors and the editor may use (`Session`, its types, the engine calls); `syncEngine/index.ts` hands the stores the engine, typed as the contract. `site.ts` (with `hub.ts`: CRDT ↔ GitHub from the browser) and `bb.ts` (CRDT ↔ the plugin server, `bb/live.ts`) implement it and never import each other. A call added to the contract says what the screen means ("these are the tabs"), not how one engine does it ("subscribe"); the other engine may do nothing for it, and `tsc` fails until it has it. Changing one engine must not need a change in the other.
- `doc/replay.ts` and `doc/regions.ts` (git → CRDT, conflicts) are pure and shared; `doc/sync.ts` binds the editor to the CRDT. Keep UI out of the engines and these. Read the doc through `session.doc`, never `handle.doc()`: the getter first hands over typing `sync.ts` is still holding.

## Solid

- Never destructure props or store objects: `props.x` / `doc.status.saving`, read inside JSX or a memo. Destructuring freezes the value.
- Lists whose rows hold input state (reply boxes) are keyed by id strings (`For each={ids()}`), not by objects that selectors recreate.
- `set("obj", {...})` on a store merges into the object it holds: include every key you mean to reset.
- CodeMirror owns its DOM: mount it in `onMount`, destroy it in `onCleanup`.

## Verify

```sh
cd web && bunx tsc -p . && bunx tsc -p tsconfig.sw.json && bun build.ts && bun src/comments/inline.check.ts && bun src/comments/prThreads.check.ts && bun src/doc/textDiff.check.ts && bun src/doc/fields.check.ts && bun src/doc/sync.check.ts && bun build-bb.ts
cd server && CGO_ENABLED=0 go test ./...
cd bb && npm run typecheck && npm test
```

Smoke in a browser with `cd web && bun dev.ts` (localhost:5173, hub on localhost:8787). `window.rl` exposes `{ doc, repo, comments }`; `rl.doc.session` is the open Session. Test edits go to the `demo` branch (`/satanworker/red-letter/blob/demo/demo.md`); leave `demo.md` as you found it.

**Performance:** a keystroke's work must not grow with the doc. Anything read from the whole text (block widgets, comment markup and threads, headings, word count) is kept by the editor and updated from the change (`doc/blocks.ts`, `commentMarks.ts`, `headings.ts`, `selectWords`), never re-derived from `session.doc.text` on each `version` tick; lists of derived rows keep their objects when nothing they show changed. After touching the editor, typing or the panels, run `cd web && bun bench/stress.ts` (README) and compare with the numbers in `docs/DESIGN.md`.
