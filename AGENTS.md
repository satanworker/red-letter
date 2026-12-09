# 🎯 Red Letter: notes for agents

Read `docs/DESIGN.md` (truth model, replay, prototype status) before changing behaviour. When a feature lands, update its "Prototype status" and add a line to `CHANGELOG.md` (newest day first).

## web/ architecture

Data flow: `external event -> store action -> service call -> store update -> selector -> component render`.

- **Feature folders, not layer folders:** `repo/`, `doc/`, `comments/`, `palette/` (⌘K). Shared GitHub and IndexedDB access is in `src/github.ts` and `src/idb.ts`.
- **Styling is Tailwind v4.** Utilities in the components; tokens (Figma "Red Letter" colours, shadow, font) are CSS variables in `src/app.css`, shared with CodeMirror's themes. Don't combine class strings that set the same property (Tailwind's output order decides, not the class order). Check layout against Figma on `/__figma` (README).
- **Services are dumb.** `repoService.ts`, `commentsService.ts` and `github.ts` fetch, validate and map. They hold no app state and never import a store.
- **The bb plugin (`bb/`) is this app with other services.** `web/build-bb.ts` swaps `github.ts`, `repo/repoService.ts`, `repo/pulls.ts`, `doc/session.ts`, `doc/sync.ts` and `doc/chat.ts` for their namesakes in `src/bb/`, which serve git checkouts on the bb server; nothing else differs. A service function a store starts calling needs its bb counterpart (or `GITHUB` around the UI that leads to it). After changing `web/src`, run `bun build-bb.ts` and commit `bb/web`.
- **Stores own state and orchestration.** `repoStore.ts` (screen, repo, branch, files, routing), `docStore.ts` (open Session, status, panel/tab/draft comment) and `commentsStore.ts`. Loading, errors and "what happens when X" live in store actions.
- **Selectors are pure.** `*Selectors.ts` derive render data. Memoize them in components with `createMemo`; don't store derived data.
- **Components render and call actions.** No business logic or fetching in components. Global listeners (navigation, focus, beforeunload, ⌘K) live in `main.tsx` and only call store actions.
- `doc/session.ts`, `replay.ts`, `regions.ts` and `hub.ts` are the engine (CRDT ↔ git); `sync.ts` binds the editor to the CRDT; `sync.ts` binds the editor to the CRDT. Keep UI out of them. Read the doc through `session.doc`, never `handle.doc()`: the getter first hands over typing `sync. Read the doc through `session.doc`, never `handle.ts` is still holding.doc()`: the getter first hands over typing `sync.ts` is still holding.

## Solid

- Never destructure props or store objects: `props.x` / `doc.status.saving`, read inside JSX or a memo. Destructuring freezes the value.
- Lists whose rows hold input state (reply boxes) are keyed by id strings (`For each={ids()}`), not by objects that selectors recreate.
- `set("obj", {...})` on a store merges into the object it holds: include every key you mean to reset.
- CodeMirror owns its DOM: mount it in `onMount`, destroy it in `onCleanup`.

## Verify

```sh
cd web && bunx tsc -p . && bunx tsc -p tsconfig.sw.json && bun build.ts && bun src/comments/inline.check.ts && bun src/bb/merge.check.ts && bun build-bb.ts && bun src/comments/prThreads.check.ts && bun src/doc/textDiff.check.ts && bun src/doc/fields.check.ts && bun src/doc/sync.check.ts && bun src/comments/prThreads.check.ts && bun src/doc/textDiff.check.ts && bun src/doc/fields.check.ts && bun src/doc/sync.check.ts
cd server && CGO_ENABLED=0 go test ./...
```

Smoke in a browser with `cd web && bun dev.ts` (localhost:5173, hub on localhost:8787). `window.rl` exposes `{ doc, repo, comments }`; `rl.doc.session` is the open Session. Test edits go to the `demo` branch (`/satanworker/red-letter/blob/demo/demo.md`); leave `demo.md` as you found it.

**Performance:** a keystroke's work must not grow with the doc. Anything read from the whole text (block widgets, comment markup as you found it.

**Performance:** a keystroke's work must not grow with the doc. Anything read from the whole text (block widgets, comment markup and threads, heand threaddings,, word headings, word count) is kept bcount) is kept by the edit the editor and r and updated from the change (`doc/blocks.ts`, `commentMarks.ts`, `headings.ts`, `selectWords`), never re-derived from `session.doc.text` on each `version` tick; lists of derived rows keep their objects when nothing they showpdated from the change (`doc/blocks.ts`, `commentMarks.ts`, `headings.ts`, `selectWords`), never re-derived from `session.doc.text` on each `version` tick; lists of derived rows keep their objects when changed. Anothing they show changed. After tter touchiching the eg the editor,itor, typtyping or ng or the panels, run `cd web && bun bench/sthe panels, run `cd web && bun bench/stress.ts` (README) and compare with the numbers in `docs/DESIGN.md`ress.ts` (README) and compare with the numbers in `docs/DESIGN.md`.
