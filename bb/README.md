# Red Letter in bb

A [bb](https://getbb.app) plugin: Red Letter's Markdown editor and margin comments on the files of bb's Docs vaults,
as a "Red Letter" page in bb's navigation. Select text, then **Add a comment** for people (`@` a teammate), or **Add to chat** to quote it to the agent: pick a
chat or a new one, it opens in bb's side panel with the quote in its composer.

Comments live in the file ([format](../web/src/comments/inline.ts)), so a bb agent reads them with the text and answers
by editing the file; the skill in `skills/red-letter/` tells it how. An open editor shows the answer a few seconds
later, merged with whatever is being typed.

## How it's put together

- `web/` (generated, committed): the app built by `web/build-bb.ts`. The screens and stores are the site's own; only
  the services under them are swapped for the ones in `web/src/bb/`, so a change to the site's UI or stores reaches bb
  with the next `bun build-bb.ts`. A vault is a "repo" named `vault/<id>` with one branch, `main`.
- What needs git is hidden by the `GITHUB` flag (`web/src/github.ts`, false in `web/src/bb/github.ts`): drafts, pull
  requests, the branch picker, History, Share.
- `server.ts`: serves the app and its files: list, read, save-if-unchanged (409 with the newer copy otherwise), new,
  move, copy, delete (to the vault's `.trash`), pictures. Vaults come from `bb docs vaults`; only ones on the server's
  own disk.
- `app.tsx`: the bb page, a frame around the app; the chat picker and the chat tab in bb's side panel (bb's own
  `ThreadChat`); and a Red Letter tab for a thread's side panel, for a doc beside the chat. bb's URL keeps the open
  doc: `/plugins/red-letter/docs/<vault>/<path>`.

There is no live co-editing or history here: the file is saved 0.8 s after typing stops and read again every 3 s.

## Install, develop

```sh
bb plugin install git:https://github.com/satanworker/red-letter.git@main --subdirectory bb   # or a checkout: bb plugin install ./bb
cd web && bun install && bun build-bb.ts && bb plugin reload red-letter  # after changing web/src
cd bb && npm install && npm run typecheck && npm test
```

## Known limits

- **Don't edit a commented doc in bb's built-in Docs editor.** It rewrites the Markdown when it saves and drops the
  comment markup. Reading it there is fine.
- Names come from the Tailscale login up to its `@` (bb opened on the server itself is `local`); avatars are GitHub's
  for that name. Teammates offered by `@` are the ones bb's People plugin has seen.
- A mention notifies nobody yet; the agent answers when someone asks it to look at the doc.
- The start page (no doc open) is the site's, GitHub wording included; its list is the vaults.
- Moving or deleting a folder moves its Markdown files; pictures in it stay.
- Two people typing in the same sentence within a few seconds: the later save keeps its own version and says so.
