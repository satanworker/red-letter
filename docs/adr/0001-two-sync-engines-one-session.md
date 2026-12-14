# Two sync engines behind one Session

The site has no server holding docs (browsers are equal peers, git on GitHub is the truth); the bb plugin has one (the plugin server holds each open doc and its file). We decided not to give them one sync model: each keeps its own sync engine, and they share only what sits above the `Session` contract (screens, stores, selectors, the editor binding, comments as text) plus pure functions either engine can call. A change to one engine must not need a change to the other.

In code the boundary is `web/src/syncEngine/`: a contract that shared code imports, and one implementation per engine, each type-checked against it. Neither implementation imports the other. Shared calls are named for what the screen means ("these are the tabs", "the repo opened"), never for how one engine does it ("subscribe", "snapshot ref").

## Considered Options

- **One subscription model for both** (one socket per page, every open tab kept live): fits the plugin, where the server always has the doc. On the site a background tab would have to be a full peer (serve the doc, write IndexedDB, keep unsaved work in the snapshot ref) and poll GitHub to follow commits, for a delay the site doesn't have: it opens a doc from the browser's copy.

## Consequences

- A background tab is live in the plugin and not on the site, where it catches up when shown. Accepted (2026-12-14); while a doc is catching up, the header's save state says so.
- The plugin holds a connection only while Red Letter is in use: away from it, a browser lets go of its docs and catches up on return, as the site does (2026-12-14). So the doc server holds docs for the people using them, not for every bb window left open.
