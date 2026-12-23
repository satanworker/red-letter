# Red Letter

Live editing and margin comments on Markdown files that stay plain files in git.

## Language

**Site**:
Red Letter on GitHub repos, where no server holds a **Doc**.
_Avoid_: web version, hosted version

**Plugin**:
Red Letter inside bb, on git checkouts on the bb server.
_Avoid_: bb version

**Doc**:
One Markdown file on one branch, as it is being edited.

**Copy**:
One browser's own replica of a **Doc**.
_Avoid_: cache, local doc

**Session**:
One **Doc** open in one browser: what the screens talk to, the same in the **Site** and the **Plugin**.

**Sync engine**:
Everything under a **Session** that keeps its **Copy** in step with other people and with git. The **Site** and the **Plugin** each have their own.

**Hub**:
The **Site**'s relay between browsers on the same **Doc**. It holds no **Doc**.

**Doc server**:
The **Plugin**'s holder of every open **Doc**, which each browser on it syncs with.

**Background tab**:
A **Doc** open in the tab strip that isn't the one on screen.

**Live**:
Said of a **Doc** whose **Copy** takes in other people's changes as they happen. In the **Plugin** every tab is live while its person isn't **Away**; on the **Site** only the doc on screen is.

**Away**:
Red Letter isn't on the person's screen: bb shows something else, or the browser tab is hidden or covered. A **Doc** in view is not away, wherever the keyboard focus is.
_Avoid_: unfocused, idle, inactive

**Present**:
Having a **Doc** on screen; only present people show in its "who's here" and as carets. A **Background tab** doesn't make its person present.

**Catching up**:
The time a **Session** shows its **Copy** before other people's changes have merged in.
