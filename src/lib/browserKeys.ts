const NAMED: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  tab: { key: "Tab", code: "Tab", vk: 9 },
  escape: { key: "Escape", code: "Escape", vk: 27 },
  backspace: { key: "Backspace", code: "Backspace", vk: 8 },
  delete: { key: "Delete", code: "Delete", vk: 46 },
  space: { key: " ", code: "Space", vk: 32, text: " " },
  arrowup: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  home: { key: "Home", code: "Home", vk: 36 },
  end: { key: "End", code: "End", vk: 35 },
  pageup: { key: "PageUp", code: "PageUp", vk: 33 },
  pagedown: { key: "PageDown", code: "PageDown", vk: 34 },
};
const ALIASES: Record<string, string> = {
  esc: "escape", return: "enter", del: "delete", up: "arrowup", down: "arrowdown", left: "arrowleft", right: "arrowright",
};
const MODIFIERS: Record<string, number> = { alt: 1, option: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, command: 4, shift: 8 };
/** What the page does with a combination by itself only happens when it is named. */
const COMMANDS: Record<string, string> = { a: "selectAll", c: "copy", x: "cut", v: "paste", z: "undo", y: "redo" };

/** The DevTools events that press and release a combination such as "Control+A". */
export function keyEvents(combination: string): Array<Record<string, unknown>> {
  const parts = combination === "+" ? ["+"] : combination.trim().split(/\+(?!$)/).map((p) => p.trim());
  const last = parts.pop() ?? "";
  const unknown = () => new Error(`There is no key "${combination}". Use names such as Enter, Escape, ArrowDown or Control+A.`);
  let modifiers = 0;
  for (const part of parts) {
    const bit = MODIFIERS[part.toLowerCase()];
    if (!bit) throw unknown();
    modifiers |= bit;
  }
  const name = last.toLowerCase();
  let key = NAMED[ALIASES[name] ?? name];
  const fn = /^f([1-9]|1[0-2])$/.exec(name);
  if (!key && fn) key = { key: `F${fn[1]}`, code: `F${fn[1]}`, vk: 111 + Number(fn[1]) };
  if (!key && [...last].length === 1) {
    const upper = last.toUpperCase();
    const isLetter = /^[A-Z]$/.test(upper);
    key = {
      key: isLetter && modifiers & 8 ? upper : last,
      code: isLetter ? `Key${upper}` : /^\d$/.test(last) ? `Digit${last}` : "",
      vk: /^[A-Z0-9]$/.test(upper) ? upper.charCodeAt(0) : 0,
      text: isLetter && modifiers & 8 ? upper : last,
    };
  }
  if (!key) throw unknown();
  const held = modifiers & 7;
  const command = modifiers === 2 || modifiers === 4 ? COMMANDS[name] : undefined;
  const base = { modifiers, key: key.key, code: key.code, windowsVirtualKeyCode: key.vk };
  return [
    {
      ...base,
      type: key.text && !held ? "keyDown" : "rawKeyDown",
      ...(key.text && !held ? { text: key.text } : {}),
      ...(command ? { commands: [command] } : {}),
    },
    { ...base, type: "keyUp" },
  ];
}
