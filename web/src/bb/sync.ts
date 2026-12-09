// In place of ../doc/sync.ts in the bb plugin's build: CodeMirror ⇄ the bb Session's text. Typing goes to the session
// (which saves it); a text the session merged from the file comes back as one change, not on the undo stack.
// shortcut: the whole doc is read as a string on every edit, fine for notes and plans; pass the changes instead if docs get to megabytes.
import { Annotation, ChangeSet } from "@codemirror/state";
import { ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { diff } from "./merge.ts";
import type { Session } from "./session.ts";

const fromDoc = Annotation.define<true>();

export const automergeSync = (host: Session) =>
  ViewPlugin.define((view) => {
    const pull = () => {
      const now = view.state.doc.toString(), text = host.doc.text;
      if (now === text) return;
      const changes = ChangeSet.of(diff(now, text), now.length);
      view.dispatch({ changes, selection: view.state.selection.map(changes, 1), annotations: fromDoc.of(true) });
    };
    host.handle.on("change", pull);
    return {
      update(u: ViewUpdate) {
        for (const tr of u.transactions) if (!tr.changes.empty) host.edited(tr.changes, tr.annotation(fromDoc) ? null : tr.newDoc.toString());
      },
      destroy: () => host.handle.off("change", pull),
    };
  });
