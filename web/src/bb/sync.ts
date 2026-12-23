// In place of ../doc/sync.ts in the bb plugin's build: the site's own CodeMirror ⇄ Automerge binding, and who else is
// editing: each other person's caret, with their name, and their selection, in a colour of their own. This browser's
// selection goes to them the same way (Session.setCaret). Carets move with edits between their owners' updates.
import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { automergeSync as binding } from "../doc/sync.ts";
import type { Session } from "../syncEngine/bb.ts";

const colour = (login: string) => {
  let h = 0;
  for (const c of login) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 70% 45%)`;
};

class Caret extends WidgetType {
  constructor(readonly login: string) {
    super();
  }
  eq(o: Caret) {
    return o.login === this.login;
  }
  toDOM() {
    const caret = document.createElement("span"), name = document.createElement("span");
    caret.style.cssText = `position:relative;border-left:2px solid ${colour(this.login)};margin-left:-1px;margin-right:-1px;pointer-events:none`;
    name.textContent = this.login;
    name.style.cssText = `position:absolute;bottom:100%;left:-2px;padding:0 4px;border-radius:3px 3px 3px 0;font:500 10px/14px var(--font-sans,system-ui);color:#fff;background:${colour(this.login)};white-space:nowrap;user-select:none`;
    caret.append(name);
    return caret;
  }
  ignoreEvent() {
    return true;
  }
}

const setCarets = StateEffect.define<DecorationSet>();
const carets = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(d, tr) {
    for (const e of tr.effects) if (e.is(setCarets)) return e.value;
    return d.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

const presence = (s: Session) =>
  ViewPlugin.define((view) => {
    const draw = () => {
      const len = view.state.doc.length, ranges = [];
      for (const c of s.carets.values()) {
        const r = s.resolve(c);
        if (!r) continue; // their typing hasn't reached this copy yet: drawn with their next move
        const from = Math.min(r.from, len), to = Math.min(r.to, len);
        if (to > from) ranges.push(Decoration.mark({ attributes: { style: `background-color:color-mix(in srgb, ${colour(c.login)} 20%, transparent)` } }).range(from, to));
        ranges.push(Decoration.widget({ widget: new Caret(c.login), side: 1 }).range(c.back ? from : to));
      }
      view.dispatch({ effects: setCarets.of(Decoration.set(ranges, true)) });
    };
    let timer = 0;
    const tell = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const m = view.state.selection.main;
        s.setCaret(m.from, m.to, m.head < m.anchor);
      }, 50);
    };
    s.onCarets = draw;
    const first = window.setTimeout(draw); // not while the editor is still being made: CodeMirror refuses a dispatch then
    tell();
    return {
      update: (u: ViewUpdate) => void ((u.selectionSet || u.docChanged) && tell()),
      destroy: () => {
        clearTimeout(timer);
        clearTimeout(first);
        s.onCarets = () => {};
      },
    };
  });

export const automergeSync = (s: Session) => [binding(s), carets, presence(s)];
