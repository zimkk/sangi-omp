import { describe, expect, test } from "bun:test";
import { isImeKey, isMod, keepsMenu, travelKey } from "../lib/input";
import { wheelZooms } from "../lib/flow";
import { macShellKey } from "../lib/terminals";

const held = (...keys: string[]) => ({
  ctrlKey: keys.includes("ctrl"),
  metaKey: keys.includes("meta"),
  altKey: keys.includes("alt"),
  shiftKey: keys.includes("shift"),
});

test("shortcuts use Command on a Mac and Ctrl elsewhere", () => {
  expect(isMod(held("meta"), true)).toBe(true);
  expect(isMod(held("ctrl"), true)).toBe(false);
  // Full screen on a Mac
  expect(isMod(held("ctrl", "meta"), true)).toBe(false);
  expect(isMod(held("meta", "alt"), true)).toBe(false);
  expect(isMod(held("ctrl"), false)).toBe(true);
  expect(isMod(held("meta"), false)).toBe(false);
  // AltGr types letters
  expect(isMod(held("ctrl", "alt"), false)).toBe(false);
});

test("the Enter that ends a composition belongs to the input method", () => {
  const key = (isComposing: boolean, keyCode: number) => ({ isComposing, keyCode }) as KeyboardEvent;
  expect(isImeKey(key(false, 229))).toBe(true);
  expect(isImeKey(key(true, 13))).toBe(true);
  expect(isImeKey(key(false, 13))).toBe(false);
});

test("a right click opens the system's menu only where it has something for it", () => {
  const before = globalThis.window;
  const line = { left: 100, right: 200, top: 50, bottom: 70 };
  const selection = { toString: () => "text", getRangeAt: () => ({ getClientRects: () => [line] }) };
  globalThis.window = { getSelection: () => selection } as unknown as typeof globalThis.window;
  const click = (tag: string, clientX: number) => ({
    clientX, clientY: 60,
    target: { closest: (list: string) => list.split(/,\s*/).includes(tag) },
  }) as unknown as MouseEvent;
  try {
    expect(keepsMenu(click("p", 150), true)).toBe(true);
    // With text selected somewhere else
    expect(keepsMenu(click("p", 400), true)).toBe(false);
    expect(keepsMenu(click("textarea", 400), true)).toBe(true);
    // A Mac selects a link that is clicked, and offers to open it
    expect(keepsMenu(click("a", 150), true)).toBe(false);
    expect(keepsMenu(click("a", 400), false)).toBe(true);
  } finally {
    globalThis.window = before;
  }
});

test("a Mac's shell is cleared and closed with Command", () => {
  expect(macShellKey({ key: "k", ...held("meta") }, true)).toBe("clear");
  expect(macShellKey({ key: "w", ...held("meta") }, true)).toBe("close");
  expect(macShellKey({ key: "W", ...held("meta", "shift") }, true)).toBeNull();
  expect(macShellKey({ key: "k", ...held("ctrl") }, true)).toBeNull();
  expect(macShellKey({ key: "k", ...held("ctrl") }, false)).toBeNull();
  expect(macShellKey({ key: "t", ...held("meta") }, true)).toBeNull();
});

describe("the wheel over the flow", () => {
  const wheel = (deltaX: number, deltaY: number, wheelDeltaY: number, ...keys: string[]) => ({
    ...held(...keys), deltaMode: 0, deltaX, deltaY, wheelDeltaY,
  });
  test("a mouse zooms, also where the interface is zoomed", () => {
    expect(wheelZooms(wheel(0, 100, -120), false)).toBe(true);
    expect(wheelZooms(wheel(0, -66.67, 120), false)).toBe(true);
  });
  test("two fingers move, and on a Mac the mouse does too", () => {
    expect(wheelZooms(wheel(0, 7, -21), false)).toBe(false);
    expect(wheelZooms(wheel(0, 0.3, 0), false)).toBe(false);
    expect(wheelZooms(wheel(100, 0, 0), false)).toBe(false);
    expect(wheelZooms(wheel(0, 100, -120), true)).toBe(false);
  });
  test("a pinch and a held key zoom", () => {
    expect(wheelZooms(wheel(0, -3, 9, "ctrl"), false)).toBe(true);
    expect(wheelZooms(wheel(0, 40, -120, "meta"), true)).toBe(true);
  });
});

describe("travelKey", () => {
  const press = (key: string, held: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
    key, code: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...held,
  });

  test("is Alt with an arrow, and ⌘ with a bracket on a Mac", () => {
    expect(travelKey(press("ArrowLeft", { altKey: true }), false)).toBe(-1);
    expect(travelKey(press("ArrowRight", { altKey: true }), false)).toBe(1);
    expect(travelKey(press("[", { metaKey: true }), true)).toBe(-1);
    expect(travelKey(press("]", { metaKey: true }), true)).toBe(1);
    expect(travelKey({ ...press("ü", { metaKey: true }), code: "BracketLeft" }, true)).toBe(-1);
  });

  test("leaves the keys that move through text alone", () => {
    expect(travelKey(press("ArrowLeft", { altKey: true }), true)).toBe(null);
    expect(travelKey(press("ArrowLeft"), false)).toBe(null);
    expect(travelKey(press("ArrowLeft", { altKey: true, shiftKey: true }), false)).toBe(null);
    expect(travelKey(press("ArrowLeft", { altKey: true, ctrlKey: true }), false)).toBe(null);
  });
});
