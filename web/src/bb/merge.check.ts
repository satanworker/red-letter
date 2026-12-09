// bun src/bb/merge.check.ts — a reply an agent appends while someone types elsewhere merges; edits to the same words
// keep the editor's and report it.
import { merge3 } from "./merge.ts";

const eq = (got: unknown, want: unknown, what: string) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}`);
};
const base = "# Plan\n\nSet once.\n\n<!--rl:c1\n@stevie: why?\n-->\n";
const typed = base.replace("Set once.", "Set once a quarter.");
const replied = base.replace("-->", "@imp: Because rules stand until changed.\n-->");
eq(merge3(base, typed, replied), { text: replied.replace("Set once.", "Set once a quarter."), conflict: false }, "typing above an agent's reply");
eq(merge3(base, replied, typed), { text: replied.replace("Set once.", "Set once a quarter."), conflict: false }, "the same, sides swapped");
eq(merge3(base, base, replied), { text: replied, conflict: false }, "nothing unsaved: theirs");
eq(merge3(base, typed, base), { text: typed, conflict: false }, "nothing new on disk: ours");
const weekly = base.replace("once", "weekly");
eq(merge3(base, weekly, base.replace("once", "twice")), { text: weekly, conflict: true }, "both edited the same word");
eq(merge3("ab", "aXb", "aYb").conflict, false, "two insertions at one spot both stay");
console.log("merge ok");
