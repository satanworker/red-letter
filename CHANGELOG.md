# 📜 Changelog

How Red Letter got built, newest first. Live at [diff.satanworker.com](https://diff.satanworker.com); the design and current status are in [docs/DESIGN.md](docs/DESIGN.md).

## 2026-12-14: bb keeps every tab's doc live over one connection; the sync engines get a home

- **In bb, a page has one connection for all its docs** (`bb/live.ts`, `web/src/syncEngine/bb.ts`), where each open doc had its own: every click waited for a new WebSocket and the whole doc, which over Tailscale took past the 300 ms "Opening …" mark. Nothing lives on the connection that the page can't send again: after a drop it opens each doc anew, says which doc it holds, and the sync protocol works out the rest.
- **Every doc with a tab is live**, so switching tabs shows current text at once. Checked in Chromium: an agent's write to a background tab's file was on the page before the tab was clicked, and showed 5 ms after the click.
- **Away, the page lets the connection go** (`setAway`; `web/src/bb/main.tsx` watches): when bb shows something else, or the browser tab is hidden or covered, for more than a second. Back, it catches up. Until now a bb window that had ever opened a doc held it on the server for as long as the window lived, and showed its person as "here" while they were in a chat (measured: still connected 60 s after leaving).
- **"Here" means on screen**: a doc in a background tab doesn't put you among its people, and a caret shows only for someone looking at it.
- **"Updating…" by the save state** (`Status.catchingUp`, both versions) while the text shown is this browser's copy and what others did meanwhile is still on its way: on the site after a doc opens from the browser's copy, in bb after coming back. Only if it lasts over 300 ms.
- **The sync engines have a home in the code** (`web/src/syncEngine/`, `docs/adr/0001`, `GLOSSARY.md`): the site and bb keep docs in step in different ways (no server holding docs; a server holding them), so each has its own engine (`site.ts`, `bb.ts`) behind one contract (`contract.ts`) that the stores, selectors and editor use. Both are type-checked against it: a store calling what bb lacks fails `tsc` instead of breaking on a click. No change in behaviour.
- **bb no longer reads every doc to draw the sidebar's icons** (`repoOpened` in the contract; `GET /titles` in `bb/server.ts`): the site's background sync, which copies every doc into the browser after a repo opens, lived in the shared `repoStore.ts`, so bb ran it too and downloaded each doc's whole text for its icon, four at a time. It is the site engine's now; bb asks once for every doc's title line.
- **Clicking a file opens it in the tab you're on**; ⌘/Ctrl+click, or "Open in new tab" in a file's menu, gives it a tab of its own (`openRoute` in `repoStore.ts`). Every click used to add a tab, so the strip filled with files nobody chose to keep. A pull request's description still gets its own tab.

## 2026-12-10: Live co-editing in bb

- **Everyone on a doc in bb types into the same text, character by character** (`bb/live.ts`): the plugin server holds the file's Automerge doc and syncs it with each browser over a WebSocket, as the hub does for the site. Before, each browser wrote the whole file after a pause in typing and read it every 3 s; two people in the same paragraph got "your version was kept".
- **Agents still read and write the file.** The server writes the doc's text to it within a quarter second of a change, also while typing goes on, and an agent's write is applied where the file last was, so it merges with whatever was typed meanwhile.
- **Editing indicators:** each other person's caret, with their name, and their selection, in a colour of their own; their avatars in the header as on the site.

## 2026-12-09: Red Letter as a bb plugin

- **`bb/`: the app on git checkouts of the bb server**, installed with `bb plugin install`: the company docs repo and every bb project that is a GitHub checkout. It is the same app, built a second time (`web/build-bb.ts`) with only its services swapped (`web/src/bb/`): `github.ts`, `repoService.ts`, `pulls.ts`, `session.ts` and `sync.ts` read and write the checkout's files through the plugin's routes instead of GitHub, Automerge and the hub. The screens and stores are untouched, so the file tree, tabs, palette, outline and comments are the site's. Typing is written to the file at once (what someone else wrote meanwhile, an agent answering a comment, is merged into the open editor); **Save commits the file and pushes it as imp** (`imp git`).
- **One flag, `GITHUB`** (`github.ts`), hides what needs git where there is none: drafts, pull requests, the branch picker, History, Share.
- **"Add to chat" beside "Add a comment"** on a selection, in bb only (`doc/chat.ts`): comments are for people, the chat is for the agent. On the Red Letter page it asks which chat and opens it in bb's side panel with the selection quoted in its composer; in a thread's side panel (its "+": a doc beside the chat) it goes to that thread's composer.
- Comments stay in the file, so bb's agent reads and answers them as `@imp` (`bb/skills/red-letter`).
- `main.tsx`'s global listeners moved to `listeners.ts`, and `keyLabel`/`keysOf` to `palette/keys.ts`, for the second entry to share.

## 2026-11-27: The comment panel follows the text

- **Clicking a comment in the text scrolls the panel to its card** (⌘⌥N / ⌘⌥P too); in a doc with many comments the card could be far out of view. Typing afterwards doesn't pull a panel you scrolled away back to it.

## 2026-11-24: Menus, toasts, optimistic comments (Designs_tasks.md)

- **The "/" menu** takes the dropdown design (Figma `183:953`): each block's markdown on the right in grey, the list fading out at the foot, and a search line on top. What you type after "/" searches names, markdown and aliases, spaces included ("/code b", "/todo", "/h2").
- **History's tab** has the clock icon from the design instead of a branch.
- **Reading or editing is one button** in the doc's corner, showing a book or a pencil; it opens a menu with Read and Edit, and picking one closes it. The corner now sits at the foot of the view under a short doc instead of floating after the text.
- **Every file and folder row has a "…"** on hover (Figma `190:1914`; also the context-menu key, Shift+F10 or a right click): Open in new tab, Duplicate, Move to… (folders with a search), Open at GitHub, Rename in place, Delete (asked in the menu). One commit each.
- **Spellcheck** is the browser's own (Apple's in Safari and on macOS, Google's in Chrome), in the text and in table cells.
- **Safari keeps a new file.** Without the Navigation API (older Safari) every file switch was a page load, and a file just created, which lives only in the page until it opens, vanished with it: "doesn't exist on main" and gone from the tree. Links, back/forward and opening files now stay in the page there too (history API).
- **Comments on a pull request show at once**, marked "Sending…", replies, resolving and deleting too; if GitHub refuses, the change is taken back and a toast says so with the text to copy.
- **Errors are toasts** at the bottom left: a failed save, a comment not sent, a move or delete that didn't happen. No more `alert()` or red lines under the panel.

## 2026-11-24: Create and move files, the Nov 12 layout

- **Drag and drop in the file tree**: drop a file or a whole folder on a folder (or on a file inside it) to move it there, or anywhere else in the tree to move it to the root. One commit; the open doc moves with its unsaved text, tabs follow their files, and a closed folder opens while you hold a row over it.
- **New files and folders, three ways**: the tab strip's "+" opens a **Create new** tab (Create new file, Create new folder, Go to the file), the palette takes `/create file` and `/create folder`, and the pencil next to your name in the sidebar creates a file. The new row appears at the bottom of the tree for its name; a folder asks for its first file next, since git can't keep an empty folder. New files and folders go in the root.
- **The Nov 12 layout** (Figma `180:120`): the logo is centred over the doc, the two sidebar toggles sit at the window's edges, and the header reads "Saved ● sha". The branch bar at the sidebar's foot takes Figma's look (`185:1581`), and the sidebar shows your name instead of the repo's, with search above Files / Pull request and no line under the header.
- **Where comments go** is now a switch (Figma `180:386`): GitHub's mark for the pull request or MD for the Markdown file, with a line saying what that means.
- **Checklists tick in reading mode** too, wherever you can edit the doc.
- **Hover and press look the same everywhere** (Figma `184:1116`): a thin outline on hover, Dark Grey when pressed or on, for icon buttons, Share, the file tree, menus and the outline.
- **No white edges** when the page is overscrolled or zoomed out: the workspace's grey runs to the window's edges.

## 2026-11-19: Cancel review keeps the pull request

- **Cancel review leaves review mode, nothing more**: it shows in a draft's bar while you're reviewing its pull request ("Reviewing #N"), and takes you back to working on the draft with the highlights off; the pull request stays open. Since 2026-11-15 it closed the pull request.

## 2026-11-18: Diagrams draw in a fraction of a millisecond

- **Mermaid diagrams render with Obsidian's pele** instead of beautiful-mermaid: 0.05–0.3 ms a diagram instead of 20–70 ms, so the worker (and its 470 KB-gzipped bundle) is gone; only the code for the diagram types a doc uses loads. A node defined after its first use now shows its label (`a --> lake` then `lake[(Lake)]` showed "lake").
- **Links to other files in the repo open**: ⌘/Ctrl+click (or Alt-Enter) on `[README](../extractor/README.md)` opens that doc in its tab; a link to code or a folder opens it on GitHub. Before, only `http(s)` and `mailto` links did anything.
- **Images no longer make the page jump**: an image seen before keeps its room while it loads (its size is remembered in this browser), and the text column no longer shifts sideways when the doc grows a scrollbar. An image seen for the first time still appears when it arrives.

## 2026-11-16: Save is a choice

- **Pauses in typing no longer become commits.** Unsaved text is kept in the doc's snapshot ref (30–40 s after the last edit, on leaving the file, on closing the page), so another device or person opening the file still gets it, but the branch only moves on **Save**: the header's button next to "Unsaved changes", or ⌘S / Ctrl+S, opens a box for an optional note (the commit's title; empty: "Edit <file> in Red Letter"), Enter saves. One writer's evening on `Designs_tasks.md` had made 25 commits.
- A Save commits everyone's unsaved edits and credits the others with `Co-authored-by:` lines (each tab records its Automerge actor and GitHub noreply address in the doc's `who` map).
- Moving, deleting, publishing a draft, bringing in edits from the base and in-file comments still save first, with the default title.

## 2026-11-16: Pull requests load in a repo with none open

- **The Pull requests view no longer spins forever in a repo with no open PRs**: the open-PR list's stamp is empty then, the same as "never loaded", so the first refresh took it for unchanged and never marked the list loaded (two reports from `satanworker/SafeSpaceNew` after its last PR was merged).
- **The report button sits in the bottom-right corner**, 12 px from both edges (it was 36 px up), its panel just above it.
- **A pre-commit hook keeps the changelog going** (`.githooks/pre-commit`, enabled with `git config core.hooksPath .githooks`): a commit that changes `web/` or `server/` may skip `CHANGELOG.md`, but the third such commit in a row is refused (`--no-verify` skips it once).
- **Dependabot** (`.github/dependabot.yml`): weekly update PRs for `web/` (bun), `server/` (Go modules) and the workflow's actions, minor and patch bumps grouped into one PR each; Automerge (`@automerge/*`) is left alone, since replay depends on its exact version. Security alerts and security update PRs are on.

## 2026-11-15: Cancel review, background sync runs again

- **Cancel review** in the draft bar closes the draft's pull request and keeps the branch and its edits; Ask for review opens a new one. Discard, Cancel review and GitHub ↗ are buttons now, they wrap to a line of their own when the column is narrow, and Discard shows only on a draft made here (a branch from elsewhere with a PR, like a release branch, isn't the bar's to delete).
- **Background sync runs again on a repo's first page**: opening `/owner/repo` rewrote the URL to its README with `history.replaceState`, whose `navigate` event opened the file a second time and left the first open, the one that starts the sync, stale. Found in a report from `satanworker/SafeSpaceNew`.
- **No more freeze from a big doc's icon**: each copy in this browser keeps its doc's icon, so background sync no longer loads every up-to-date doc to find it (a 2.4 MB doc, `agent-rules/appkit.md`, took ~2 s on the main thread).

## 2026-11-15: Your repos on the home page, close a tab by key

- **The home page lists your repositories** when signed in: first the ones opened in this browser (last opened first, `localStorage` `rl_recent`, plus any with saved tabs), then the 5 most recently pushed of the rest (`GET /user/repos`, first 100); a search box filters both by name or description (up to 20 others). Each row shows owner avatar, private badge, description and last push; a click opens its README, arrows move between rows. Sign-out forgets the list and the saved tabs.
- **⌃W closes the open tab** on a Mac, **Alt+W** elsewhere (the browser keeps ⌘W / Ctrl+W for its own tab). Sign-in and token flow written up in `docs/auth.md`.

## 2026-11-15: Calmer tab switching

- **Switching tabs no longer flashes**: no "Opening …" spinner unless the file takes over 300 ms, no "offline" while live sync connects, the draft bar and "Review #N" stay instead of disappearing for a second, the comments panel keeps its pull request, and file icons don't drop to the plain icon for a frame.

## 2026-11-14: Report a problem

- **A bug button at the bottom right of every screen.** It turns red with a count when something breaks or freezes; click it, say what you were doing (optional), and Send: the logs, slow frames, requests and the app's state go to the hub with an id to quote. No sign-in or no network: Download the same report. Never the doc's text or a token.
- The service worker stopped throwing "Response body is already used" on every page load (it cloned the page after the browser had read it, so the offline copy of the app never updated).

## 2026-11-13: Drafts

- **Branches are drafts now, with no git words** (after GitBook's change requests): **Start a draft** in the header, edit, **Ask for review** (tick the people GitHub should notify), then **Publish to main** or **Discard**. A bar over the doc says whose draft it is and where it stands: Draft, In review (waiting on …), Approved, Changes requested. Underneath it's a branch and a pull request, so GitHub's rules still apply.
- After publishing, the base opens on the same file (it used to land on another tab when the file list in this browser was stale).

## 2026-11-13: Working vs reviewing, bigger diagrams, comments lit in tables

- **Working on a branch and reviewing its pull request are separate modes.** Opening a file the PR changed no longer starts a review or flips the sidebar to Pull requests. The branch bar shows "Review #N" to start one (⌘K too) and "Reviewing #N ×" to leave it, back to Files.
- **Click a mermaid diagram to see it bigger**: as wide as the window allows, up to twice its size; Esc or a click closes it.
- **Comments in table cells are highlighted** like the rest of the text (in-file ones; they had no highlight at all), the open one darker, and a click on one opens its thread.

## 2026-11-12: Panel by keyboard

- **⌘⇧O / Ctrl+Shift+O goes to the outline**, on the reader's section; arrows walk the headings, Enter jumps there and focus stays; pressed again, back to the doc with the caret at the top of the view. ⌘⌥3 does the same for whichever panel tab is chosen (the lit comment's card, the outline's section, the newest history row), and Down from the panel's tabs goes into their list.
- The outline is one Tab stop (its rows were each one).

## 2026-11-12: Space between list items

- **List items sit 6 px apart** instead of on consecutive lines: long items that wrap no longer run together into one block. The gap is `.cm-lp-li-next` in `livePreview.ts`.

## 2026-11-12: The comments toggle filters

- **"On the pull request" / "In the file" now picks which comments show**, in the panel, its count and the highlights in the text (⌘⌥N / P too), not only where new ones go. Without edit rights it's the PR's; with no PR and no edit rights, every thread shows.

## 2026-11-12: The whole app by keyboard

- **Keys from anywhere** (⌘ on a Mac, Ctrl elsewhere), the editor included: ⌘⌥1 / 2 / 3 go to the files, the doc and the side panel; F6 / Shift+F6 cycle header, files, tabs, doc and panel; ⌘\ and ⌘⇧\ show or hide the files and the panel; ⌘⌥] / [ switch tabs; ⌘⌥N / P go to the next / previous comment in the text; ⌘S saves outside the editor too.
- **The ⌘K palette lists every command** with its keys: the above plus close tab, show comments / history / outline / pull requests, reading or editing, switch branch (focuses the sidebar's picker), and the page menu. One table (`web/src/palette/commands.ts`) feeds both.
- **Arrow keys in every list.** The file tree is one Tab stop: Up/Down/Home/End, Right / Left open, enter, close and leave folders, typing searches, Down / Enter from the search box take the first match. The PR tree, tabs (Left/Right, Delete closes), comment cards, outline and history rows and the page menu take arrows too.
- **Comments without a mouse:** ⌘⌥3 lands on the lit comment's card, Esc on a card puts the caret at its text, closing a reply returns to Reply, and resolving, reopening or deleting hands focus to the next card.
- **Focus never falls to the page** after closing a tab, settling a conflict, closing the emoji picker or a table menu, or switching files with the caret in the doc. History rows no longer rebuild on every edit.
- **In the editor:** Alt+Enter opens the link at the caret (in table cells too); Shift+F10 or the context-menu key opens a cell's row / column menu. The save error's message opens on click.
- **⌘⇧E / Ctrl+Shift+E focuses the file tree** (VS Code's Explorer): the Files view, on the open file's row; arrows walk it, Enter opens a file and focus stays in the tree; pressed again in the sidebar, it goes back to the doc. Opening a file used to drop focus to the page (the Navigation API's default focus reset).
- Ported from a worktree left uncommitted on 2026-11-09, onto the tabs, PR tree and sidebar that landed since.

## 2026-11-12: One branch, tabs that open at once

- **The branch moved to the file sidebar's foot**, as in VS Code's status bar: the picker, read-only / protected, Changes and Update from <base>. The doc's pill keeps the pencil and the counts.
- **The branch is the workspace's**: switching it takes every tab along (tabs are files now, not files on a branch), closes the ones the branch has no file for, and opens the first one left if the open file isn't there. A file can't be open from two branches any more. A PR's description opens on the branch you're on.
- **Clicking a file opens its tab at once**, with a spinner in the tab and "Opening …" in the doc, instead of leaving the previous file on screen until the new one loaded.
- **First open of a file 3.8 s → 0.9 s**: the snapshot ref and the branch head are asked for together, and a first opener's snapshot is written in the background while the doc already shows (saves wait for it). A file with a snapshot no longer waits on reading its EOL style either.
- **Each tab keeps its scroll position**: back to a tab, the doc is where you left it; a tab not opened before starts at the top.
- A file new in a pull request no longer says so in a yellow note over the doc; its text shows as added, as before.

## 2026-11-12: Comments on code

- **Text in a code block takes comments** when they go to the pull request (the default): the "Add a comment" pill and ⌘⌥M work there. A review comment never touches the file, so it can't turn into code; in-file comments still skip fenced code.

## 2026-11-11: New file, comment menu

- **A "…" on every comment** (Figma `129:1409`) opens its menu (`145:3124`): **Delete** removes a reply on its own, or the whole thread from its first message (it asks first, in the menu itself: the old `confirm()` box is turned off in embedded browsers, so Delete silently did nothing there), and **Copy link** copies the page with `#comment-<id>`, which opens the comments panel on that thread. Delete left the foot of the card.
- **New file is back** in the left sidebar's header (Figma `129:1325`, the pencil right of the repo name, with push access): it opens the path form under the Files search; Enter creates, Esc cancels.
- The window no longer scrolls sideways when the header's status runs long ("Saved · sha offline error"): the header's right block was a fixed 320 px, so "…" stuck out past the edge and the page grew scrollbars both ways. It now widens leftwards.

## 2026-11-10: Pull request descriptions

- **Every file opens in a tab of its own, or goes to the tab it has**, and a pull request's description is a tab too (`/<repo>/pull/<n>`, as on GitHub). Tabs are per repo instead of per branch, so a PR's file opened from the tree sits next to `demo.md` on `demo` instead of swapping the whole strip; a tab on another branch than the default names its branch. Only the branch picker and New branch replace the open tab (the same doc on another branch). Merging or closing a PR closes its tab and its branch's tabs; the open file's tab moves to the base.
- Clicked through in Chrome (PRs, their files, tabs, back/forward, closing, Files, reload) and fixed what turned up: on a PR's tab the sidebar's Files listed the hidden doc's branch, so README opened on a hashed review branch; they now list the PR's branch (a review PR's base). A PR's file opened from its tab or with back was no longer reviewed (no changes lit); any open of it reviews now. A tab's long branch name squeezed the file name to "launch…"; the branch gives way first. A replaced line showed its old version under the new one; old now comes first.
- **A pull request opens on its description**, as in VS Code: clicking a PR in the left sidebar shows its title, branches, state, description and the comments on the PR itself (conversation comments and review notes), with a box to comment on the PR and the review actions; the chevron only folds. The tree's Comments are now those PR comments; comments on a file show as a comment icon and count on the file's row (their threads stay in the doc's margin). The details query asks for the description, conversation and reviews too (still one GraphQL call, cached per `updated_at`).

## 2026-11-12: Space between list items

- **List items sit 6 px apart** instead of on consecutive lines: long items that wrap no longer run together into one block. The gap is `.cm-lp-li-next` in `livePreview.ts`.

## 2026-11-12: The comments toggle filters

- **"On the pull request" / "In the file" now picks which comments show**, in the panel, its count and the highlights in the text (⌘⌥N / P too), not only where new ones go. Without edit rights it's the PR's; with no PR and no edit rights, every thread shows.

## 2026-11-12: The whole app by keyboard

- **Keys from anywhere** (⌘ on a Mac, Ctrl elsewhere), the editor included: ⌘⌥1 / 2 / 3 go to the files, the doc and the side panel; F6 / Shift+F6 cycle header, files, tabs, doc and panel; ⌘\ and ⌘⇧\ show or hide the files and the panel; ⌘⌥] / [ switch tabs; ⌘⌥N / P go to the next / previous comment in the text; ⌘S saves outside the editor too.
- **The ⌘K palette lists every command** with its keys: the above plus close tab, show comments / history / outline / pull requests, reading or editing, switch branch (focuses the sidebar's picker), and the page menu. One table (`web/src/palette/commands.ts`) feeds both.
- **Arrow keys in every list.** The file tree is one Tab stop: Up/Down/Home/End, Right / Left open, enter, close and leave folders, typing searches, Down / Enter from the search box take the first match. The PR tree, tabs (Left/Right, Delete closes), comment cards, outline and history rows and the page menu take arrows too.
- **Comments without a mouse:** ⌘⌥3 lands on the lit comment's card, Esc on a card puts the caret at its text, closing a reply returns to Reply, and resolving, reopening or deleting hands focus to the next card.
- **Focus never falls to the page** after closing a tab, settling a conflict, closing the emoji picker or a table menu, or switching files with the caret in the doc. History rows no longer rebuild on every edit.
- **In the editor:** Alt+Enter opens the link at the caret (in table cells too); Shift+F10 or the context-menu key opens a cell's row / column menu. The save error's message opens on click.
- **⌘⇧E / Ctrl+Shift+E focuses the file tree** (VS Code's Explorer): the Files view, on the open file's row; arrows walk it, Enter opens a file and focus stays in the tree; pressed again in the sidebar, it goes back to the doc. Opening a file used to drop focus to the page (the Navigation API's default focus reset).
- Ported from a worktree left uncommitted on 2026-11-09, onto the tabs, PR tree and sidebar that landed since.

## 2026-11-12: One branch, tabs that open at once

- **The branch moved to the file sidebar's foot**, as in VS Code's status bar: the picker, read-only / protected, Changes and Update from <base>. The doc's pill keeps the pencil and the counts.
- **The branch is the workspace's**: switching it takes every tab along (tabs are files now, not files on a branch), closes the ones the branch has no file for, and opens the first one left if the open file isn't there. A file can't be open from two branches any more. A PR's description opens on the branch you're on.
- **Clicking a file opens its tab at once**, with a spinner in the tab and "Opening …" in the doc, instead of leaving the previous file on screen until the new one loaded.
- **First open of a file 3.8 s → 0.9 s**: the snapshot ref and the branch head are asked for together, and a first opener's snapshot is written in the background while the doc already shows (saves wait for it). A file with a snapshot no longer waits on reading its EOL style either.
- **Each tab keeps its scroll position**: back to a tab, the doc is where you left it; a tab not opened before starts at the top.
- A file new in a pull request no longer says so in a yellow note over the doc; its text shows as added, as before.

## 2026-11-12: Comments on code

- **Text in a code block takes comments** when they go to the pull request (the default): the "Add a comment" pill and ⌘⌥M work there. A review comment never touches the file, so it can't turn into code; in-file comments still skip fenced code.

## 2026-11-11: New file

- **New file is back** in the left sidebar's header (Figma `129:1325`, the pencil right of the repo name, with push access): it opens the path form under the Files search; Enter creates, Esc cancels.
- The window no longer scrolls sideways when the header's status runs long ("Saved · sha offline error"): the header's right block was a fixed 320 px, so "…" stuck out past the edge and the page grew scrollbars both ways. It now widens leftwards.

## 2026-11-10: Pull request descriptions

- **Every file opens in a tab of its own, or goes to the tab it has**, and a pull request's description is a tab too (`/<repo>/pull/<n>`, as on GitHub). Tabs are per repo instead of per branch, so a PR's file opened from the tree sits next to `demo.md` on `demo` instead of swapping the whole strip; a tab on another branch than the default names its branch. Only the branch picker and New branch replace the open tab (the same doc on another branch). Merging or closing a PR closes its tab and its branch's tabs; the open file's tab moves to the base.
- Clicked through in Chrome (PRs, their files, tabs, back/forward, closing, Files, reload) and fixed what turned up: on a PR's tab the sidebar's Files listed the hidden doc's branch, so README opened on a hashed review branch; they now list the PR's branch (a review PR's base). A PR's file opened from its tab or with back was no longer reviewed (no changes lit); any open of it reviews now. A tab's long branch name squeezed the file name to "launch…"; the branch gives way first. A replaced line showed its old version under the new one; old now comes first.
- **A pull request opens on its description**, as in VS Code: clicking a PR in the left sidebar shows its title, branches, state, description and the comments on the PR itself (conversation comments and review notes), with a box to comment on the PR and the review actions; the chevron only folds. The tree's Comments are now those PR comments; comments on a file show as a comment icon and count on the file's row (their threads stay in the doc's margin). The details query asks for the description, conversation and reviews too (still one GraphQL call, cached per `updated_at`).

## 2026-11-09: Branches and pull requests

- **Branches**: "New branch" in the page menu forks the open file onto `<login>/<slug>` (the name is editable). The branch moved to the doc's bottom-right corner: the picker (every branch of the repo except Red Letter's own `red-letter/*`), read-only / protected, Changes and "Update from <base>", then the reading pencil and the word count. Saved · sha stays in the header.
- **Pull requests in the left sidebar**, after VS Code's GitHub Pull Requests tree: "Files | Pull requests" switches the sidebar; the open PRs list with author, title, open threads and number; one unfolds into the files it changes as a compact folder tree with M / A / D / R and `+a −d`, then its comments across all files, then Approve / Request changes / Merge (or Close review). A markdown file opens on the PR's branch with the PR's changes lit against its base; other files open on GitHub; a comment opens its file with the thread lit. On a PR's own branch its node is marked, unfolded and reviewed by itself. The right panel's PRs tab is gone. ⌘K "Show pull requests".
- **Editing inside a review is fast**: with the PR's changes shown, every keystroke rebuilt a scratch Automerge doc from the base and asked it for regions, ~650 ms a key on the 8k-char launch post (measured in Chrome with the Event Timing API). The diff is now plain Myers (`doc/textDiff.ts`, under 1 ms on that post, `textDiff.check.ts`): **32 ms p50, 48 ms max per key**, the same as with the changes hidden. It reads like prose: changed paragraphs pair with their most alike old paragraph (40% of words shared) and are diffed by word, a removed or added paragraph shows whole, and edits merge only when a space or a mark sits between them, so a busy paragraph no longer collapses into one struck-out block next to its new copy. A removed paragraph is its own block of body text only when it starts a line; one removed inside a sentence stays inline. Stress-tested on PR #34 with real keys: typing in a changed paragraph and inside a commented range (the new text lit at once), deleting a paragraph, pasting a 1.1k-char section, three Ctrl+Z, Ctrl+S, an agent push rewriting the sentence being typed in (merged by character, the overlap flagged, its other change landed), and a review comment on agent-pushed text with unsaved edits pending (saved first, then anchored on its line). The PR was put back to its edit pass afterwards.
- **Review mode**: Review on any PR opens its doc on its branch and the left sidebar becomes the review (the PR, its changed docs with their sizes, the threads left, the actions); the PR's changes are highlighted in the text against its base the prose way (insertions lit, deletions as struck-out marks where they were), for any PR, not only branches forked here. Approve, Request changes (with a note) and Merge are GitHub's (`PUT /pulls/N/merge`: protection, required reviews and the merge method apply; the in-app merge that moved three refs at once is gone); a review PR, which only carries comments, is closed once its threads are settled, nothing to merge. After a merge the branch and its snapshot ref are deleted and the tab goes to the base. (A floating bar over the doc, then a popover button in the header, held the PR actions for a few hours each.)
- **Review mode lists every comment on the pull request**, across all its files, grouped by file; a click opens that doc on the PR's branch with the thread lit. A PR may carry changes, comments or both: reviewed the same way.
- **GitHub's rate limit is left alone**: the PR polling asked GraphQL (which bills by nodes and has no ETags) every 15 s for every PR into the branch with all their comments, hundreds of points a call; an hour's budget went in minutes ("API rate limit already exceeded"). Now the tick reads the open-PR list over REST (a 304 is free) and GraphQL is asked only when a PR we care about moved, or right after a write of ours, and only for those PRs. The budget is watched from the response headers: under a fifth left, polls slow to a quarter; used up, they stop until the reset and the header says so ("GitHub limit · resets 15:30"); a hidden tab doesn't poll at all. Measured: two GraphQL calls at load, none in the next 75 s; every REST poll a 304.
- **A fraction of the GitHub calls**, measured in Chrome with real clicks: a cold first load went from 131 counted calls to 44 (commits listed a page at a time instead of one by one, no walk at all when the file didn't change, snapshots read in two calls instead of four, every doc's text in one GraphQL call, background sync only on the default branch); a warm reload makes 7 requests and none of them count (PR details kept per PR version); idle ticks are all free 304s.
- **Comments on a pull request**: on a branch with an open PR, new comments are GitHub review comments by default (a toggle in the comments panel, remembered per repo, puts them in the file instead; viewers without push access always comment on the PR). They show in the panel next to the in-file threads, each card saying where it lives; reply, resolve, reopen and delete go through GitHub. The comment body ends in a hidden `<!--rl {quote,from,to}-->` marker, so the highlight is the exact text, not GitHub's whole line; a comment on text outside the PR's diff, which GitHub refuses as a line comment, goes on the file as a whole and is still highlighted from the marker; a thread whose lines changed since ("outdated") shows without a highlight. Verified end to end in headless Chromium on `demo` with a scratch file: New branch → edit → Open pull request → a line comment, a far comment (file-level), a reply, a resolve, the toggle writing an in-file comment → Merge landed on `demo` with the branch gone.
- **The first comment opens the pull request**: comments default to a PR everywhere, main included. A branch made with New branch gets the PR from itself; main or any branch opened by URL gets the doc's shared review branch (`red-letter/review/…`, one per doc and base, so everyone's review of it is one PR) with a PR back into it, and you stay where you are. GitHub won't review a file the PR doesn't change, so a branch with no edit to the file gets one newline appended first (the smallest honest change; invisible when rendered). The toggle shows before any PR exists, so "In the file" can be picked first.
- **The panel shows every pull request's comments on the doc**: the PR from the branch and the PRs into it, each card linking its PR, so main shows all reviews of a doc, not just the branch you're on. Verified on `demo`: a thread from another PR into `demo` showed there; the first comment opened the shared review PR (diff: one newline) without leaving `demo`; a second comment joined it; the review branch showed both and the PR in its bar.

## 2026-11-09: Table stress test

- **`bun bench/stress.ts --doc tables`**: a doc of tables only (10 to 200 rows, 3 to 12 columns, one of 2,000 rows), measured scrolling, flinging, sideways scrolling, jumping and typing in a cell, against the same tables as a static page and a contenteditable cell in them; it also checks that the header row sits at the top on every frame of a scroll (it did, on all of them).
- **Typing in a long table is fast again**: a keystroke rewrote every cell of the table (2–4 s a key in a 2,000-row table; now 0.2–0.6 s, where a plain contenteditable cell in the same table takes 0.1–0.2 s), and each edit made the editor guess the table's height anew, so a 200-row table at the edge of the view was redrawn twice a key. In a 200-row table typing is now within a few ms of the browser's own contenteditable cell.
- **The first column is pinned only in tables wider than the text column**: thousands of pinned cells doubled a keystroke's cost in a long table.
- **The last column of a table has no right padding**, as designed: its rule was dropped by a selector the editor's theme couldn't read.
- **Selections are yellow**, the comment highlight's colour, in the doc and everywhere else, instead of blue.
- **Clicking a comment card lights its comment** in the text, as clicking the comment there does, and scrolls to it; it no longer selects the text (the selection hid the highlight and brought up "Add a comment").

## 2026-11-08: Links in tables

- **⌘/Ctrl+click opens links in table cells**, as in the rest of the doc (it did nothing there).
- **Outline links inside a table work**: the link is brought to the middle of the view and flashes in its cell, instead of the click doing nothing visible.
- **A comment's quote in a table cell** now selects the commented text in the cell when clicked in the panel.
- **Thin grey scrollbars** everywhere: a rounded Middle Grey (`--side`) thumb on a clear track, like macOS, in Chrome, Edge, Safari and Firefox.
- **The outline shows the doc's `#` title** as its first row, with the other headings indented under it, as in Ulysses (it was left out).
- **Outline rows show their full words on hover**, for headings and links cut short with "…" (a link's url under its text).
- **The logo is an SVG**: the Grandstander font no longer loads just to draw "Red Letter".
- **Outline is the side panel's first tab**, before Comments and History (Left/Right follow the new order).
- **The site ships Solid's production build**: Bun picked Solid's development build (devtools graph, dev warnings) for the live site because `NODE_ENV` wasn't set; `build.ts` now sets it.
- **Typing paints before it's recorded**: the editor's binding to Automerge is our own (`sync.ts`, replacing `@automerge/automerge-codemirror`) and hands each keystroke to Automerge a frame after it's on screen, so keys land 1.5 ms sooner at 1k lines and 3.5 ms at 17k (median). Edits from others that arrive meanwhile merge as concurrent ones; anything that reads the doc (comments, save, copy) gets the held typing first.
- **Long tables keep their header row** at the top of the view while you scroll down through them, and **wide tables keep their first column** while you scroll sideways.

## 2026-11-08: Outline tab

- **Outline in the side panel**: a third tab next to Comments and History lists the doc's headings Ulysses-style (hollow circles, indented by level, your section on a grey pill); click one and the doc glides there. It replaces the Linear-style rail in the doc's left margin. Also in ⌘K as "Show outline".
- **Links in the outline**: under the headings, every `[text](url)` in the doc (blue circle, url on hover); click one to bring it into view. Kept by the same per-line scan as the headings, so typing costs no more.
- **Outline clicks flash their target**: the heading or link lights up blue in the text for a moment and fades out.
- **The side panel keeps its tab** as you move between files: pick Outline (or History) and the next page opens on it too, instead of going back to Comments.

## 2026-11-08: Table of contents lands where it should

- **Clicks land and stay**: a heading glides to its place in 250 ms (one far away is jumped to a screen short of it first), steering to where the heading is as drawn rather than to CodeMirror's first estimate; any wheel, key or press stops it. On the 17k-line stress doc clicks took 1.5–3 s and far ones landed up to 13,000 px off; now they land at 0 px.
- **Text no longer slides away under the reader**: when the parser or a late image changes heights above the view while the editor isn't focused (reading, after a click in the contents or the panel), the view keeps its place, as CodeMirror only does with focus (`keepPlace.ts`). Line height estimates for undrawn text no longer flip between 16 and 44 px (a padded line was being sampled), and tables, images and diagrams tell CodeMirror their size before they're drawn.
- **`bun dev.ts` no longer dies** when several files change at once: rebuilds run one at a time.

## 2026-11-08: Slimmer header

- **Repo name in the sidebar**: `owner/name` moved from the header to the file sidebar's top row (next to your avatar, linking to the branch); the header drops the file path, which the tab already shows. The branch pill only switches branches; "New draft" moved to the page menu.
- **"Add icon" lines up with the title**: its label starts where the H1's first letter does, not 48 px to its left.
- **Full emoji picker for doc icons**: "Add icon" opens `emoji-picker-element` (every emoji with search, categories, skin tones and recents, in the OS emoji font) instead of 32 fixed emoji; loaded on first open, its data served from our own assets.
- **Drafts hidden** until pull requests and reviews are designed: "New draft", the draft bar and `drafts/*` branches are gone from the UI. The branch picker lists the repo's default branch, so a draft branch opened by URL (e.g. `drafts/satanworker/findings-edits`) still leads back to `main`.

## 2026-11-08: Comments on protected branches

- **Comments on any path open their PR**: the comment branch is `red-letter/comments/<sha1(branch)>/<sha1(path)>`, so a doc under a dotted folder (`.devcontainer/README.md`) or with a space in its name no longer fails with "not a valid ref name". A PR opened before this keeps its old branch; new comments open a new one.

## 2026-11-08: Performance on huge docs

- **Stress benchmark** (`cd web && bun bench/stress.ts`): `/__stress` generates one doc with every kind of block (headings, lists, tasks, quotes, code in six languages, tables, images, diagrams, comment threads), and the bench types, scrolls and jumps through it in a headless Chromium, against the same machine's native floor (a `<textarea>`, the text as a static page). Exits 1 when a budget is missed.
- **Typing no longer slows down with the doc**: on a 19: Branches and pull requests

- **Branches**: "New branch" in the page menu forks the open file onto `<login>/<slug>` (the name is editable). The branch moved to the doc's bottom-right corner: the picker (every branch of the repo except Red Letter's own `red-letter/*`), read-only / protected, Changes and "Update from <base>", then the reading pencil and the word count. Saved · sha stays in the header.
- **Pull requests in the left sidebar**, after VS Code's GitHub Pull Requests tree: "Files | Pull requests" switches the sidebar; the open PRs list with author, title, open threads and number; one unfolds into the files it changes as a compact folder tree with M / A / D / R and `+a −d`, then its comments across all files, then Approve / Request changes / Merge (or Close review). A markdown file opens on the PR's branch with the PR's changes lit against its base; other files open on GitHub; a comment opens its file with the thread lit. On a PR's own branch its node is marked, unfolded and reviewed by itself. The right panel's PRs tab is gone. ⌘K "Show pull requests".
- **Editing inside a review is fast**: with the PR's changes shown, every keystroke rebuilt a scratch Automerge doc from the base and asked it for regions, ~650 ms a key on the 8k-char launch post (measured in Chrome with the Event Timing API). The diff is now plain Myers (`doc/textDiff.ts`, under 1 ms on that post, `textDiff.check.ts`): **32 ms p50, 48 ms max per key**, the same as with the changes hidden. It reads like prose: changed paragraphs pair with their most alike old paragraph (40% of words shared) and are diffed by word, a removed or added paragraph shows whole, and edits merge only when a space or a mark sits between them, so a busy paragraph no longer collapses into one struck-out block next to its new copy. A removed paragraph is its own block of body text only when it starts a line; one removed inside a sentence stays inline. Stress-tested on PR #34 with real keys: typing in a changed paragraph and inside a commented range (the new text lit at once), deleting a paragraph, pasting a 1.1k-char section, three Ctrl+Z, Ctrl+S, an agent push rewriting the sentence being typed in (merged by character, the overlap flagged, its other change landed), and a review comment on agent-pushed text with unsaved edits pending (saved first, then anchored on its line). The PR was put back to its edit pass afterwards.
- **Review mode**: Review on any PR opens its doc on its branch and the left sidebar becomes the review (the PR, its changed docs with their sizes, the threads left, the actions); the PR's changes are highlighted in the text against its base the prose way (insertions lit, deletions as struck-out marks where they were), for any PR, not only branches forked here. Approve, Request changes (with a note) and Merge are GitHub's (`PUT /pulls/N/merge`: protection, required reviews and the merge method apply; the in-app merge that moved three refs at once is gone); a review PR, which only carries comments, is closed once its threads are settled, nothing to merge. After a merge the branch and its snapshot ref are deleted and the tab goes to the base. (A floating bar over the doc, then a popover button in the header, held the PR actions for a few hours each.)
- **Review mode lists every comment on the pull request**, across all its files, grouped by file; a click opens that doc on the PR's branch with the thread lit. A PR may carry changes, comments or both: reviewed the same way.
- **GitHub's rate limit is left alone**: the PR polling asked GraphQL (which bills by nodes and has no ETags) every 15 s for every PR into the branch with all their comments, hundreds of points a call; an hour's budget went in minutes ("API rate limit already exceeded"). Now the tick reads the open-PR list over REST (a 304 is free) and GraphQL is asked only when a PR we care about moved, or right after a write of ours, and only for those PRs. The budget is watched from the response headers: under a fifth left, polls slow to a quarter; used up, they stop until the reset and the header says so ("GitHub limit · resets 15:30"); a hidden tab doesn't poll at all. Measured: two GraphQL calls at load, none in the next 75 s; every REST poll a 304.
- **A fraction of the GitHub calls**, measured in Chrome with real clicks: a cold first load went from 131 counted calls to 44 (commits listed a page at a time instead of one by one, no walk at all when the file didn't change, snapshots read in two calls instead of four, every doc's text in one GraphQL call, background sync only on the default branch); a warm reload makes 7 requests and none of them count (PR details kept per PR version); idle ticks are all free 304s.
- **Comments on a pull request**: on a branch with an open PR, new comments are GitHub review comments by default (a toggle in the comments panel, remembered per repo, puts them in the file instead; viewers without push access always comment on the PR). They show in the panel next to the in-file threads, each card saying where it lives; reply, resolve, reopen and delete go through GitHub. The comment body ends in a hidden `<!--rl {quote,from,to}-->` marker, so the highlight is the exact text, not GitHub's whole line; a comment on text outside the PR's diff, which GitHub refuses as a line comment, goes on the file as a whole and is still highlighted from the marker; a thread whose lines changed since ("outdated") shows without a highlight. Verified end to end in headless Chromium on `demo` with a scratch file: New branch → edit → Open pull request → a line comment, a far comment (file-level), a reply, a resolve, the toggle writing an in-file comment → Merge landed on `demo` with the branch gone.
- **The first comment opens the pull request**: comments default to a PR everywhere, main included. A branch made with New branch gets the PR from itself; main or any branch opened by URL gets the doc's shared review branch (`red-letter/review/…`, one per doc and base, so everyone's review of it is one PR) with a PR back into it, and you stay where you are. GitHub won't review a file the PR doesn't change, so a branch with no edit to the file gets one newline appended first (the smallest honest change; invisible when rendered). The toggle shows before any PR exists, so "In the file" can be picked first.
- **The panel shows every pull request's comments on the doc**: the PR from the branch and the PRs into it, each card linking its PR, so main shows all reviews of a doc, not just the branch you're on. Verified on `demo`: a thread from another PR into `demo` showed there; the first comment opened the shared review PR (diff: one newline) without leaving `demo`; a second comment joined it; the review branch showed both and the PR in its bar.

## 2026-11-09: Table stress test

- **`bun bench/stress.ts --doc tables`**: a doc of tables only (10 to 200 rows, 3 to 12 columns, one of 2,000 rows), measured scrolling, flinging, sideways scrolling, jumping and typing in a cell, against the same tables as a static page and a contenteditable cell in them; it also checks that the header row sits at the top on every frame of a scroll (it did, on all of them).
- **Typing in a long table is fast again**: a keystroke rewrote every cell of the table (2–4 s a key in a 2,000-row table; now 0.2–0.6 s, where a plain contenteditable cell in the same table takes 0.1–0.2 s), and each edit made the editor guess the table's height anew, so a 200-row table at the edge of the view was redrawn twice a key. In a 200-row table typing is now within a few ms of the browser's own contenteditable cell.
- **The first column is pinned only in tables wider than the text column**: thousands of pinned cells doubled a keystroke's cost in a long table.
- **The last column of a table has no right padding**, as designed: its rule was dropped by a selector the editor's theme couldn't read.
- **Selections are yellow**, the comment highlight's colour, in the doc and everywhere else, instead of blue.
- **Clicking a comment card lights its comment** in the text, as clicking the comment there does, and scrolls to it; it no longer selects the text (the selection hid the highlight and brought up "Add a comment").

## 2026-11-08: Links in tables

- **⌘/Ctrl+click opens links in table cells**, as in the rest of the doc (it did nothing there).
- **Outline links inside a table work**: the link is brought to the middle of the view and flashes in its cell, instead of the click doing nothing visible.
- **A comment's quote in a table cell** now selects the commented text in the cell when clicked in the panel.
- **Thin grey scrollbars** everywhere: a rounded Middle Grey (`--side`) thumb on a clear track, like macOS, in Chrome, Edge, Safari and Firefox.
- **The outline shows the doc's `#` title** as its first row, with the other headings indented under it, as in Ulysses (it was left out).
- **Outline rows show their full words on hover**, for headings and links cut short with "…" (a link's url under its text).
- **The logo is an SVG**: the Grandstander font no longer loads just to draw "Red Letter".
- **Outline is the side panel's first tab**, before Comments and History (Left/Right follow the new order).
- **The site ships Solid's production build**: Bun picked Solid's development build (devtools graph, dev warnings) for the live site because `NODE_ENV` wasn't set; `build.ts` now sets it.
- **Typing paints before it's recorded**: the editor's binding to Automerge is our own (`sync.ts`, replacing `@automerge/automerge-codemirror`) and hands each keystroke to Automerge a frame after it's on screen, so keys land 1.5 ms sooner at 1k lines and 3.5 ms at 17k (median). Edits from others that arrive meanwhile merge as concurrent ones; anything that reads the doc (comments, save, copy) gets the held typing first.
- **Long tables keep their header row** at the top of the view while you scroll down through them, and **wide tables keep their first column** while you scroll sideways.

## 2026-11-08: Outline tab

- **Outline in the side panel**: a third tab next to Comments and History lists the doc's headings Ulysses-style (hollow circles, indented by level, your section on a grey pill); click one and the doc glides there. It replaces the Linear-style rail in the doc's left margin. Also in ⌘K as "Show outline".
- **Links in the outline**: under the headings, every `[text](url)` in the doc (blue circle, url on hover); click one to bring it into view. Kept by the same per-line scan as the headings, so typing costs no more.
- **Outline clicks flash their target**: the heading or link lights up blue in the text for a moment and fades out.
- **The side panel keeps its tab** as you move between files: pick Outline (or History) and the next page opens on it too, instead of going back to Comments.

## 2026-11-08: Table of contents lands where it should

- **Clicks land and stay**: a heading glides to its place in 250 ms (one far away is jumped to a screen short of it first), steering to where the heading is as drawn rather than to CodeMirror's first estimate; any wheel, key or press stops it. On the 17k-line stress doc clicks took 1.5–3 s and far ones landed up to 13,000 px off; now they land at 0 px.
- **Text no longer slides away under the reader**: when the parser or a late image changes heights above the view while the editor isn't focused (reading, after a click in the contents or the panel), the view keeps its place, as CodeMirror only does with focus (`keepPlace.ts`). Line height estimates for undrawn text no longer flip between 16 and 44 px (a padded line was being sampled), and tables, images and diagrams tell CodeMirror their size before they're drawn.
- **`bun dev.ts` no longer dies** when several files change at once: rebuilds run one at a time.

## 2026-11-08: Slimmer header

- **Repo name in the sidebar**: `owner/name` moved from the header to the file sidebar's top row (next to your avatar, linking to the branch); the header drops the file path, which the tab already shows. The branch pill only switches branches; "New draft" moved to the page menu.
- **"Add icon" lines up with the title**: its label starts where the H1's first letter does, not 48 px to its left.
- **Full emoji picker for doc icons**: "Add icon" opens `emoji-picker-element` (every emoji with search, categories, skin tones and recents, in the OS emoji font) instead of 32 fixed emoji; loaded on first open, its data served from our own assets.
- **Drafts hidden** until pull requests and reviews are designed: "New draft", the draft bar and `drafts/*` branches are gone from the UI. The branch picker lists the repo's default branch, so a draft branch opened by URL (e.g. `drafts/satanworker/findings-edits`) still leads back to `main`.

## 2026-11-08: Comments on protected branches

- **Comments on any path open their PR**: the comment branch is `red-letter/comments/<sha1(branch)>/<sha1(path)>`, so a doc under a dotted folder (`.devcontainer/README.md`) or with a space in its name no longer fails with "not a valid ref name". A PR opened before this keeps its old branch; new comments open a new one.

## 2026-11-08: Performance on huge docs

- **Stress benchmark** (`cd web && bun bench/stress.ts`): `/__stress` generates one doc with every kind of block (headings, lists, tasks, quotes, code in six languages, tables, images, diagrams, comment threads), and the bench types, scrolls and jumps through it in a headless Chromium, against the same machine's native floor (a `<textarea>`, the text as a static page). Exits 1 when a budget is missed.
- **Typing no longer slows down with the doc**: on a 17k-line doc a keystroke went from ~300 ms of work (keys queued up for seconds) to ~31 ms p95 next to the textarea's ~21 ms; on a 1k-line doc from 48 to 26 ms. Tables, images and diagrams rescan only the blocks an edit touched, comment markup and headings follow edits instead of re-reading the whole text, the word count is kept per chunk of text, and the panel, table of contents and sidebar stop redrawing rows whose content didn't change.
- **Diagrams render in a worker**: a screen of new mermaid diagrams no longer stalls scrolling and typing for a quarter of a second.
- **Scrolling and jumps**: the table of contents reads the section in view in the editor's layout pass and draws only the rail's visible bars; comment cards outside the panel's view skip layout and paint.

## 2026-11-08: Avatars

- **Avatars no longer go missing at random** (sidebar one load, topbar the next): they load from GitHub's avatar CDN by login instead of `github.com/<login>.png`, a redirect that intermittently answers 504.

## 2026-11-07k-line doc a keystroke went from ~300 ms of work (keys queued up for seconds) to ~31 ms p95 next to the textarea's ~21 ms; on a 1k-line doc from 48 to 26 ms. Tables, images and diagrams rescan only the blocks an edit touched, comment markup and headings follow edits instead of re-reading the whole text, the word count is kept per chunk of text, and the panel, table of contents and sidebar stop redrawing rows whose content didn't change.
- **Diagrams render in a worker**: a screen of new mermaid diagrams no longer stalls scrolling and typing for a quarter of a second.
- **Scrolling and jumps**: the table of contents reads the section in view in the editor's layout pass and draws only the rail's visible bars; comment cards outside the panel's view skip layout and paint.

## 2026-11-08: Avatars

- **Avatars no longer go missing at random** (sidebar one load, topbar the next): they load from GitHub's avatar CDTypography guideline

- **Typography** to the Figma "Typography Guideline" for both modes, checked block by block against Figma's two example pages (same text, measured positions). Editing shows the markdown the way Figma's markdown mode does: `**`, `*` and backticks look like the text they wrap instead of greyed out, `#` marks hang 12 px left of the heading at its size, beside its last line, a link's `[name]` is blue and its `(url)` grey with the url underlined. Reading shows link names blue and underlined.
- **28 px between blocks**, as in the Figma pages: a blank line after a paragraph, list, table or code block is 28 px tall; next to a heading or a rule it stays one line and the heading's own padding makes up the rest.
- **Text runs the full 620 px** of the column (it was 616), and long urls wrap after a `/` or `.` instead of jumping whole to the next line.
- **Inline code and code blocks** on a light grey in the doc's own font and colour (were red, in a system monospace); code blocks have rounded corners and 16 / 20 px of room around the code.
- **Lists:** items sit on consecutive 18 px lines again, numbered lists included; reading-mode dots and boxes are centred on the line, the text 16 px in.
- **Rules** (`---`) are drawn in editing mode too, as a thin line across the column, 28 px from the blocks around them.
- **Tables** run the full column width with hairlines only between rows, a bold header and no shaded header row. While editing, cells show their markdown (styled like the text) so clicking into one changes nothing; reading renders it, links as links.
- **Comment highlights** in Figma's pale yellow with rounded corners, without the underline.
- **Table of contents** no longer throws on every scroll of a doc with fewer than two headings, and measures its rail as soon as a second heading appears.

## 2026-11-07: Tab styling, page menu

- **Tabs** styled to Figma: file names only, the open tab white and running into the page, a grey pill on hover, thin rules between the others, 15 px × and + icons.
- **"…" menu** in the header: Copy link, Duplicate, Copy page contents (without comment markup), Move to and Delete page. Move and delete are one commit each and take the doc's snapshot with them.
- **Header path** in Onyx, like the rest of the text (was grey).
- **Table of contents** that behaves like Linear's: a rail of bars in the doc's left margin, one per heading, shorter for subheadings and darker where you are; hover it and a list of headings springs open in its place, click one and the doc glides there.

## 2026-11-07: Reading mode, typography

- **Reading and editing modes:** the pencil in the word-count corner switches modes, and the choice is remembered per browser. Reading hides the markdown, draws bullets as dots, tasks as boxes (checked ones filled and struck through) and `---` as a rule, and makes the doc read-only. Comments still work. Docs you can't push to always open in reading mode.
- **Typography** to the Figma "Basic Typography" guide: body text on 16 px lines, H1 24 px (was 28), quotes with a darker bar and 4 px above and below, list items a blank line apart so wrapped ones don't run together, and list and task markers in the text colour when editing.

## 2026-11-07: N by login instead of `github.com/<login>.png`, a redirect that intermittently answers 504.

## 2026-11-07: Typography guideline

- **Typography** to the Figma "Typography Guideline" for both modes, checked block by block against Figma's two example pages (same text, measured positions). Editing shows the markdown the way Figma's markdown mode does: `**`, `*` and backticks look like the text they wrap instead of greyed out, `#` marks hang 12 px left of the heading at its size, beside its last line, a link's `[name]` is blue and its `(url)` grey with the url underlined. Reading shows link names blue and underlined.
- **28 px between blocks**, as in the Figma pages: a blank line after a paragraph, list, table or code block is 28 px tall; next to a heading or a rule it stays one line and the heading's own padding makes up the rest.
- **Text runs the full 620 px** of the column (it was 616), and long urls wrap after a `/` or `.` instead of jumping whole to the next line.
- **Inline code and code blocks** on a light grey in the doc's own font and colour (were red, in a system monospace); code blocks have rounded corners and 16 / 20 px of room around the code.
- **Lists:** items sit on consecutive 18 px lines again, numbered lists included; reading-mode dots and boxes are centred on the line, the text 16 px in.
- **Rules** (`---`) are drawn in editing mode too, as a thin line across the column, 28 px from the blocks around them.
- **Tables** run the full column width with hairlines only between rows, a bold header and no shaded header row. While editing, cells show their markdown (styled like the text) so clicking into one changes nothing; reading renders it, links as links.
- **Comment highlights** in Figma's pale yellow with rounded corners, without the underline.
- **Table of contents** no longer throws on every scroll of a doc with fewer than two headings, and measures its rail as soon as a second heading appears.

## 2026-11-07: Tab styling, page menu

- **Tabs** styled to Figma: file names only, the open tab white and running into the page, a grey pill on hover, thin rules between the others, 15 px × and + icons.
- **"…" menu** in the header: Copy link, Duplicate, Copy page contents (without comment markup), Move to and Delete page. Move and delete are one commit each and take the doc's snapshot with them.
- **Header path** in Onyx, like the rest of the text (was grey).
- **Table of contents** that behaves like Linear's: a rail of bars in the doc's left margin, one per heading, shorter for subheadings and darker where you are; hover it and a list of headings springs open in its place, click one and the doc glides there.

## 2026-11-07: Reading mode, typography

- **Reading and editing modes:** the pencil in the word-count corner switches modes, and the choice is remembered per browser. Reading hides the markdown, draws bullets as dots, tasks as boxes (checked ones filled and struck through) and `---` as a rule, and makes the doc read-only. Comments still work. Docs you can't push to always open in reading mode.
- **Typography** to the Figma "Basic Typography" guide: body text on 16 px lines, H1 24 px (was 28), quotes with a darker bar and 4 px above and below, list items a blank line sides
- **Restyle** to the Figma frame "RED LETTER 5 NOV": a 620 px text column, a header split over the sidebar (logo and files toggle) with a muted path and a plain Share, your avatar and name atop the file sidebar, 15 px file and folder icons, a white comment box ("Write down what you think", a Send button) and a white "Add a comment" pill, quieter tab counts and quotes. Where two frames meet there is now one hairline instead of two.
- **Collapsible sides:** the file sidebar folds to a 38 px rail (avatar, file search) and the comments panel folds away, each from its header toggle and remembered per browser. Opening a thread or a panel tab brings the panel back.
- **Word count** in the doc's bottom-right corner, live as you type.
- **File tree:** switching files no longer closes the folders you opened. The "+" new-file button is gone with the new design, for now.
- **Resolve and Delete are separate:** a resolved thread stays in the file (`<!--rl:c1 resolved`), folds under "N resolved" in the panel and loses its highlight, which comes back while you hover its card; Reopen brings it back. Delete removes the thread from the file, after a confirm.
- **Clicks below images, tables and diagrams** land where you click again: those blocks had vertical margins, which CodeMirror doesn't measure, so every line under them was mapped higher than it's drawn.
- **Tabs**, as in Chrome: a click on a file replaces the open tab's file (or goes to its tab), ⌘/Ctrl+click opens it in a background tab, "+" opens the file finder into a new tab, × closes one. Tabs shrink to share the strip, then scroll sideways without a scrollbar; "+" stays in sight. Kept per repo and branch across reloads. Functional first; the Figma styling comes next.
- **Switching files no longer blanks the screen:** the open file stays until the next one is ready, then the two swap in one update, so the comments panel and header status no longer vanish and come back on every switch. Clicking the open file's own link does nothing instead of reopening it.
- **A clicked comment lets go:** clicking anywhere in the text outside a comment's highlight takes the highlight off it and its card; before, it stayed lit until another comment was picked.
- **Tabs**, as in Chrome: a click on a file replaces the open tab's file (or goes to its tab), ⌘/Ctrl+click opens it in a background tab, "+" opens the file finder into a new tab, × closes one. Tabs shrink to share the strip, then scroll sideways without a scrollbar; "+" stays in sight. Kept per repo and branch across reloads. Functional first; the Figma styling comes next.
- **Switching files no longer blanks the screen:** the open file stays until the next one is ready, then the two swap in one update, so the comments panel and header status no longer vanish and come back on every switch. Clicking the open file's own link does nothing instead of reopening it.
- **A clicked comment lets go:** clicking anywhere in the text outside a comment's highlight takes the highlight off it and its card; before, it stayed lit until another comment was picked.

## 2026-11-02: History without approvals
- **History tab:** clicking a commit shows what it changed in the file (its GitHub diff); clicking again hides it. Agent commits no longer wait for "Looks good" or stay highlighted in the text; only edits that collided with yours are flagged, with Keep yours / Keep agent's / Keep as merged. Per-change Revert is gone.

## 2026-11-01: Comments in the file

- **Comments are HTML comments in the doc:** markers around the commented text and a thread block at the end of the file. GitHub's page hides them, agents read and answer them in the file, and they sync, save and merge with the text. Resolve deletes a thread. Red Letter no longer reads the `red-letter-comments` branch; its comments weren't carried over.
- **Protected branches:** the doc opens read-only with a "protected" badge, and comments go through one pull request per doc, opened by the first comment.
- **Table cells:** commenting on a cell works again (the comment box closed as it opened), and a cell being edited no longer shows comment markers.

## 2026-10-26: Editing comforts

- **Doc icons:** an emoji at the start of the first `# ` heading is the doc's icon. "Add icon" over the title picks one, and it shows as the browser tab's favicon and next to the file in the sidebar.
- **Slash menu:** `/` at the start of a line inserts headings, lists, tasks, quotes, code blocks, mermaid diagrams, tables and dividers.
- **Bold and italic:** ⌘B / ⌘I (Ctrl on Linux and Windows) wrap or unwrap the selection and combine into bold italic.
- **Images:** paste or drop an image into a doc. It uploads at once, is linked on its own line, and is committed next to the doc with the next save.
- **Presence:** your own other tabs on a file no longer show as a second avatar of you.
- **Comments:** text typed right after a commented word no longer joins the comment's highlight.
- **History tab:** the file's commits as a timeline linked to GitHub; unreviewed agent commits open into Revert / Keep / Looks good. It replaced the Agent changes tab, and the side panel is always open.
- **Editor layout:** a centred column up to 780px wide. Markdown syntax always shows, muted, so moving the cursor never reflows the text; heading marks hang in the left margin.

## 2026-10-25: Figma redesign and drafts

- **Redesign** from the Figma file "Red Letter": Google Sans Code, grey panels, exported icons, Reply / Resolve buttons. Then restyled in Tailwind v4 and checked against Figma on the `/__figma` overlay.
- **Drafts:** fork a file into `drafts/<login>/<name>`, pull in new edits from the base branch, and merge back in one atomic step.
- **⌘K palette** of files and actions, **@mentions** in comments, **repo images** in docs, and a GitHub Actions deploy.

## 2026-10-22: Diagrams, dark mode, code

- **Dark mode** that follows the system.
- **Mermaid** diagrams render under their source (ELK layout via beautiful-mermaid).
- **Code highlighting** with Pierre's highlighter.
- **Tables:** wider, and comments can sit on text inside a cell.

## 2026-10-14: Fast, offline, tables

- **Solid rewrite** with stores per feature (repo, doc, comments); switching files no longer reloads the page.
- **Offline:** docs and GitHub responses are kept in IndexedDB, and a service worker caches the app. Files open at once, and offline edits survive reloads and save when the connection is back.
- **Comments** show at once and are written to git in the background.
- **Background sync** fetches every doc of the branch, so any file opens instantly.
- **Obsidian-style tables:** edit cells in place, Tab / Enter to move, right-click to add or delete rows and columns.
- **New files** from the sidebar's "+".

## 2026-10-13: First prototype

- **Web app:** CodeMirror 6 + Automerge, live sync through a Go hub, agent pushes replayed into open tabs as reviewable changes, conflict flags, and comments stored in git.
- **Notion-style live preview**, sign-in with an OAuth App as well as the GitHub App, one live-sync room per file with presence avatars.
- **Repo view:** file sidebar, default-branch and repo-root URLs.
- **Deploy:** static site on Cloudflare at diff.satanworker.com, hub on home-satan behind a Cloudflare Tunnel at diff-api.satanworker.com.
- **Research** on how CRDTs are used in production and what that means for replay and agents.

## 2026-10-12: Design and spikes

- **Design sketch** and research: prior art, CRDT comparison, markdown editors, existing products, GitHub integration.
- **Spikes:** deterministic replay, conflict flags, GitHub API mechanics, a browser end-to-end smoke test.
