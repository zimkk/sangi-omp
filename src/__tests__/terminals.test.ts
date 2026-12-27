import { describe, expect, test } from "bun:test";
import {
  addShell,
  closeShells,
  isTerminalToggle,
  isPanelShortcut,
  NO_TERMINALS,
  ptyIdOf,
  restartShell,
  runningUnseen,
  shellEnded,
  shellsIn,
  showShell,
  shownIn,
} from "../lib/terminals";

const WEB = "C:\\work\\web";
const API = "C:\\work\\api";
const two = addShell(addShell(NO_TERMINALS, WEB, "a"), WEB, "b");
const three = addShell(two, API, "c");

describe("terminals belong to their folder", () => {
  test("each folder has its own tabs and remembers the one it showed", () => {
    expect(shellsIn(three, WEB).map((s) => s.label)).toEqual(["shell 1", "shell 2"]);
    expect(shellsIn(three, API).map((s) => s.label)).toEqual(["shell 1"]);
    const back = showShell(three, "a");
    expect(shownIn(back, WEB)?.id).toBe("a");
    expect(shownIn(back, API)?.id).toBe("c");
  });

  test("a folder is the same however its path is written", () => {
    expect(shellsIn(three, "c:/Work/web/").map((s) => s.id)).toEqual(["a", "b"]);
    expect(shownIn(three, "/somewhere/else")).toBeUndefined();
  });

  test("closing a tab leaves the others, shows the next one, and frees its name", () => {
    const closed = closeShells(three, ["b"]);
    expect(shownIn(closed, WEB)?.id).toBe("a");
    expect(shownIn(closed, API)?.id).toBe("c");
    const reopened = addShell(closeShells(three, ["a"]), WEB, "d");
    expect(shellsIn(reopened, WEB).map((s) => s.label)).toEqual(["shell 2", "shell 1"]);
  });
});

describe("what still runs out of sight", () => {
  test("counts every folder while the drawer is hidden, and the others while it is open", () => {
    expect(runningUnseen(three, false, WEB)).toBe("2 in web, 1 in api");
    expect(runningUnseen(three, true, WEB)).toBe("1 in api");
    expect(runningUnseen(two, true, WEB)).toBe("");
  });

  test("leaves out a shell that has ended until it is started again", () => {
    const [shell] = shellsIn(three, API);
    const ended = shellEnded(three, ptyIdOf(shell));
    expect(runningUnseen(ended, false, WEB)).toBe("2 in web");
    const restarted = restartShell(ended, "c");
    expect(runningUnseen(restarted, false, WEB)).toBe("2 in web, 1 in api");
    // Word of the first start that comes late is not about the second
    expect(shellEnded(restarted, ptyIdOf(shell))).toEqual(restarted);
  });
});

test("the shortcut of the drawer is not the shell's, but Ctrl+J on a Mac is", () => {
  const key = { key: "j", ctrlKey: false, metaKey: false, altKey: false };
  const ctrl = { ...key, ctrlKey: true };
  const command = { ...key, metaKey: true };
  expect([key, ctrl, command].map((e) => isTerminalToggle(e, false))).toEqual([false, true, false]);
  expect([key, ctrl, command].map((e) => isTerminalToggle(e, true))).toEqual([false, false, true]);
  expect(isTerminalToggle({ ...ctrl, key: "J" }, false)).toBe(true);
  expect(isTerminalToggle({ ...ctrl, key: "k" }, false)).toBe(false);
  expect(isTerminalToggle({ ...ctrl, altKey: true }, false)).toBe(false);
});

test("the browser and board can open from the terminal without stealing shell controls", () => {
  const key = { key: "B", ctrlKey: true, altKey: false, metaKey: false, shiftKey: true };
  expect(isPanelShortcut(key, false)).toBe(true);
  expect(isPanelShortcut({ ...key, key: "O" }, false)).toBe(true);
  expect(isPanelShortcut({ ...key, shiftKey: false }, false)).toBe(false);
  expect(isPanelShortcut({ ...key, key: "C" }, false)).toBe(false);
  expect(isPanelShortcut({ ...key, altKey: true }, false)).toBe(false);
  expect(isPanelShortcut(key, true)).toBe(false);
});
