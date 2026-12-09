// Three texts in, one out: the base both sides started from, ours (the editor) and theirs (the file as someone else
// saved it: a teammate's browser, an agent). Each side's edit is taken as one range (the common start and end cut off).
// Edits that don't touch merge; ones that do keep ours and say so.
// shortcut: one range a side, so two far-apart edits by one side between saves count as one wide edit and conflict more than they need to; diff by lines if that shows up.
export type Change = { from: number; to: number; insert: string };

export function diff(a: string, b: string): Change {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { from: p, to: a.length - s, insert: b.slice(p, b.length - s) };
}

export function merge3(base: string, ours: string, theirs: string): { text: string; conflict: boolean } {
  if (ours === base || ours === theirs) return { text: theirs, conflict: false };
  if (theirs === base) return { text: ours, conflict: false };
  const o = diff(base, ours), t = diff(base, theirs);
  const [first, second] = o.to <= t.from ? [o, t] : t.to <= o.from ? [t, o] : [];
  if (!first || !second) return { text: ours, conflict: true };
  return { text: base.slice(0, first.from) + first.insert + base.slice(first.to, second.from) + second.insert + base.slice(second.to), conflict: false };
}
