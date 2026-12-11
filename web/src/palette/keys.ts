// Key names for bindings and their labels, apart from the commands (commands.ts) so a screen without the palette can
// show a shortcut.
export const mac = /Mac|iP(hone|ad)/.test(navigator.platform);
const named: Record<string, string> = { BracketLeft: "[", BracketRight: "]", Backslash: "\\" };

// The pressed combination as a binding names it ("Mod-Shift-Alt-n"). The key is the character typed, unless ⌥ (on a
// Mac), Shift or a non-Latin layout changed it: then the physical key's US name, as CodeMirror does. AltGr typing a
// character (ń is AltGr+N in Polish) never matches a binding.
export function keysOf(e: KeyboardEvent): string {
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const plain = /^[!-~]$/.test(k) && !(mac && e.altKey) && !e.shiftKey;
  const key = plain || (!mac && e.getModifierState("AltGraph")) ? k : /^(Key|Digit)./.test(e.code) ? e.code.slice(-1).toLowerCase() : (named[e.code] ?? k);
  const mods = [(mac ? e.metaKey : e.ctrlKey) && "Mod", mac && e.ctrlKey && "Ctrl", !mac && e.metaKey && "Meta", e.shiftKey && "Shift", e.altKey && "Alt"];
  return [...mods.filter(Boolean), key].join("-");
}

// "Mod-Shift-\\" → "⌘⇧\" on a Mac, "Ctrl+Shift+\" elsewhere
export function keyLabel(keys: string): string {
  const parts = keys.split(/-(?!$)/);
  const key = parts.pop()!.toUpperCase();
  if (mac) return parts.map((p) => ({ Mod: "⌘", Ctrl: "⌃", Shift: "⇧", Alt: "⌥" })[p] ?? p).join("") + key;
  return [...parts.map((p) => (p === "Mod" ? "Ctrl" : p)), key].join("+");
}
