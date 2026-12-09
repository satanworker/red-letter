// The bb plugin's entry (build-bb.ts): the editor and its comments on files of bb's Docs vaults, shown in bb by
// bb/app.tsx. No Automerge, hub, GitHub or service worker.
import { render } from "solid-js/web";
import "../app.css";
import { leavingWithUnsaved, startComment } from "../doc/docStore.ts";
import { keysOf } from "../palette/keys.ts";
import { Screen } from "./Screen.tsx";
import { start } from "./repoStore.ts";

render(() => <Screen />, document.getElementById("app")!);
void start();
addEventListener(
  "keydown",
  (e) => {
    if (keysOf(e) !== "Mod-Alt-m") return;
    e.preventDefault();
    startComment();
  },
  { capture: true },
);
addEventListener("beforeunload", (e) => {
  if (leavingWithUnsaved()) e.preventDefault();
});
