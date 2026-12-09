// A table written as HTML (other editors do when a cell holds more than a line: paragraphs, lists) is drawn as a table
// instead of its source. Its cells are edited in place; leaving the table writes it back as HTML. Only what a table
// needs survives, here and in the file: other tags give way to their text, and attributes go apart from
// colspan/rowspan and a link's href, so nothing in a doc can run script.
// shortcut: no comments on text inside these tables (the editor's selection can't point into the widget); pipe tables have them (tables.ts).
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { blockField } from "./blocks.ts";

const KEEP = new Set(["TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "P", "BR", "STRONG", "EM", "B", "I", "S", "U", "CODE", "A", "UL", "OL", "LI"]);

function clean(node: Node): Node[] {
  if (node.nodeType === Node.TEXT_NODE) return [document.createTextNode(node.textContent ?? "")];
  if (!(node instanceof Element)) return [];
  if (node.tagName === "SCRIPT" || node.tagName === "STYLE") return []; // their text isn't the doc's
  const kids = [...node.childNodes].flatMap(clean);
  const tag = node.tagName === "DIV" ? "P" : node.tagName; // a line typed in a cell
  if (!KEEP.has(tag)) return kids;
  const out = document.createElement(tag);
  for (const a of ["colspan", "rowspan"]) {
    const v = node.getAttribute(a);
    if (v && /^\d+$/.test(v) && v !== "1") out.setAttribute(a, v);
  }
  const href = tag === "A" && node.getAttribute("href");
  if (href && /^(https?:|mailto:|[^:]*$)/i.test(href)) out.setAttribute("href", href);
  out.append(...kids);
  return [out];
}

// The table of an HTML block, cleaned; null when the block isn't one table.
export function htmlTable(src: string): HTMLTableElement | null {
  if (!/^\s*<table[\s>]/i.test(src) || !/<\/table>\s*$/i.test(src)) return null;
  const body = new DOMParser().parseFromString(src, "text/html").body; // inert: nothing in it loads or runs
  const table = body.children.length === 1 ? clean(body.firstElementChild!)[0] : null;
  return table instanceof HTMLTableElement ? table : null;
}

class HtmlTableWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly readOnly: boolean,
  ) {
    super();
  }
  eq(o: HtmlTableWidget) {
    return o.src === this.src && o.readOnly === this.readOnly;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "cm-lp-htmltable";
    const table = htmlTable(this.src);
    if (!table) return wrap;
    table.className = "cm-lp-table";
    wrap.append(table);
    if (this.readOnly) return wrap;
    for (const cell of table.querySelectorAll("th, td")) (cell as HTMLElement).contentEditable = "true";
    // leaving the table (not moving between its cells) writes it to the doc, if it changed and is still where it was
    wrap.addEventListener("focusout", (e) => {
      if (e.relatedTarget instanceof Node && wrap.contains(e.relatedTarget)) return;
      const now = clean(table)[0] as HTMLElement;
      const before = htmlTable(this.src);
      const from = view.posAtDOM(wrap);
      if (!before || now.outerHTML === before.outerHTML || view.state.sliceDoc(from, from + this.src.length) !== this.src) return;
      view.dispatch({ changes: { from, to: from + this.src.length, insert: now.outerHTML }, userEvent: "input" });
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

export const htmlTableField = blockField(
  (state, n, out) => {
    if (n.name !== "HTMLBlock") return;
    const first = state.doc.lineAt(n.from), last = state.doc.lineAt(n.to);
    const src = state.doc.sliceString(first.from, last.to);
    if (htmlTable(src)) out.push(Decoration.replace({ widget: new HtmlTableWidget(src, state.readOnly), block: true }).range(first.from, last.to));
  },
  (tr) => tr.state.readOnly !== tr.startState.readOnly,
);

export const htmlTableTheme = EditorView.theme({
  // padding, not margin, as the other tables' (tables.ts)
  ".cm-lp-htmltable": { overflowX: "auto", paddingTop: "20px", paddingBottom: "20px" },
  ".cm-lp-htmltable th": { textAlign: "left" },
  ".cm-lp-htmltable p": { margin: "0 0 4px" },
  ".cm-lp-htmltable p:last-child": { margin: "0" },
});
