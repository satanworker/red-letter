// In place of ../doc/chat.ts in the bb plugin's build. "Add to chat" on a selection: its text, without comment markup,
// goes to the bb page around this app, which asks which chat and puts it in that chat's composer (bb/app.tsx).
// Comments are for people; this is for the agent.
import { plain } from "../comments/inline.ts";
import { doc, editorView } from "../doc/docStore.ts";
import { cellSelection } from "../doc/tables.ts";

export const addToChat: (() => void) | null =
  parent === window
    ? null
    : () => {
        const v = editorView(), s = doc.session;
        const sel = v && (v.state.field(cellSelection) ?? v.state.selection.main);
        const quote = v && sel ? plain(v.state.sliceDoc(sel.from, sel.to)).text.trim() : "";
        if (!s || !quote || !v || !sel) return;
        parent.postMessage({ type: "red-letter:chat", doc: `${s.repoName}/${s.path}`, quote }, location.origin);
        v.dispatch({ selection: { anchor: sel.to } }); // quoted: the selection and its buttons go, as after "Add a comment"
      };
