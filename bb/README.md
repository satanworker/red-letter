# Red Letter in bb

A [bb](https://getbb.app) plugin: Red Letter on the Markdown files of git checkouts on the bb server, as a "Red Letter"
page in bb's navigation and a tab in a thread's side panel. A repo is the company docs repo (setting `companyRepo`,
cloned into the plugin's own folder) or any bb project that is a GitHub checkout.

Select text, then **Add a comment** for people (`@` a teammate), or **Add to chat** to quote it to the agent.
Comments live in the file ([format](../web/src/comments/inline.ts)), so a bb agent reads them with the text and answers
by editing the file; the skill in `skills/red-letter/` tells it how.

Everyone on a doc edits it live, character by character, and sees the others' carets and selections with their names.
The plugin server holds the doc ([`live.ts`](live.ts), Automerge over a WebSocket) and writes it to the file within a
quarter second, so agents working in the checkout see it; what they write shows in the open editor within a second,
merged with whatever is being typed. Every doc you have in a tab stays up to date, so switching tabs shows current
text at once; a click on a file opens it in the tab you're on, ⌘/Ctrl+click in a tab of its own. Others see you on a
doc only while it is on your screen. When Red Letter isn't (bb shows something else, or the browser tab is hidden),
the page lets its connection go and catches up when you're back ("Updating…" in the header if that takes a moment).
**Save** (⌘S, with a note) commits that file
alone and pushes it **as imp** through `imp git` ([imp](https://github.com/ValantisLabs/imp)): no tokens here. It needs
imp's GitHub App installed on the repo and a branch imp may push to.

## How it's put together

- `web/` (generated, committed): the app built by `web/build-bb.ts`. The screens and stores are the site's own; only
  the services under them are swapped for the ones in `web/src/bb/`, so a change to the site's UI or stores reaches bb
  with the next `bun build-bb.ts`. A repo keeps its GitHub name; its one branch is whichever the checkout is on.
- What needs GitHub's API is hidden by the `GITHUB` flag (`web/src/github.ts`, false in `web/src/bb/github.ts`):
  drafts, pull requests, the branch picker, History, Share.
- `server.ts`: serves the app and its files: repos, docs (`git ls-files`), their titles (for the sidebar's icons),
  read, write-if-unchanged (409 with the newer copy otherwise), new, move, copy, delete, commit-and-push, pictures;
  and `/live`, the one WebSocket a page's docs sync over (`live.ts`, which keeps each doc in the plugin's folder under
  `live/`; the browser's end is `web/src/syncEngine/bb.ts`).
- `app.tsx`: the bb page, a frame around the app; the chat picker and the chat tab in bb's side panel (bb's own
  `ThreadChat`); and a Red Letter tab for a thread's side panel, for a doc beside the chat. bb's URL keeps the open
  doc: `/plugins/red-letter/docs/<owner>/<repo>/<path>`.

## Install, develop

```sh
bb plugin install git:https://github.com/satanworker/red-letter.git@main --subdirectory bb   # or a checkout: bb plugin install ./bb
cd web && bun install && bun build-bb.ts && bb plugin reload red-letter  # after changing web/src
cd bb && npm install && npm run typecheck && npm test
```

## Known limits

- A project checkout is shared with whoever works in it: Red Letter writes the files there and commits on the branch
  that is checked out. A push to a protected branch is refused; the commit stays local and the header says so.
- No history or pull requests. An agent's edit that lands on words someone is typing merges into them without the
  site's conflict marks. An agent that writes the file within the moment between the server reading it and writing it
  loses that write (rare: the server reads and writes in the same few milliseconds).
- Typing made while the plugin server can't be reached stays in the page and is sent when it is back; it is lost if
  the window is closed or reloaded first (the site keeps a copy in the browser's storage; bb doesn't).
- Names come from the Tailscale login up to its `@` (bb opened on the server itself is `local`); avatars are GitHub's
  for that name. Teammates offered by `@` are the ones bb's People plugin has seen. A mention notifies nobody yet.
- The start page (no doc open) is the site's, GitHub wording included; its list is the repos above.
- Moving or deleting a folder moves its Markdown files; pictures in it stay. Pasting pictures isn't supported.
