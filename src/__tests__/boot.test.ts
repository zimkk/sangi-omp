import { describe, expect, it } from "bun:test";
// @ts-expect-error bun loads the file as text
import source from "../../public/boot.js" with { type: "text" };

/** Runs the script in a page that has only what it uses, and returns how to raise its events. */
function load(platform: string, started = false) {
  const root = {
    firstChild: started ? {} : null,
    text: "",
    appendChild(box: { textContent: string }) {
      this.firstChild = box;
      this.text = box.textContent;
    },
  };
  const listeners: Record<string, (event: unknown) => void> = {};
  const window = {
    addEventListener: (type: string, run: (event: unknown) => void) => (listeners[type] = run),
  };
  const document = {
    getElementById: () => root,
    createElement: () => ({ style: {}, setAttribute() {} }),
  };
  new Function("window", "document", "navigator", source)(window, document, { platform });
  return { root, window, raise: (type: string, event: object) => listeners[type](event) };
}

describe("the message for an interface that cannot load", () => {
  it("names the macOS version on a Mac only", () => {
    const mac = load("MacIntel");
    mac.raise("error", { target: mac.window, message: "Invalid regular expression" });
    expect(mac.root.text).toContain("macOS 13.3 or newer");
    expect(mac.root.text).toContain("Details: Invalid regular expression");
    const windows = load("Win32");
    windows.raise("unhandledrejection", { reason: new Error("no") });
    expect(windows.root.text).not.toContain("macOS");
  });

  it("tells of a missing script, and not of a picture", () => {
    const page = load("MacIntel");
    page.raise("error", { target: { tagName: "IMG" } });
    expect(page.root.text).toBe("");
    page.raise("error", { target: { tagName: "SCRIPT" } });
    expect(page.root.text).toContain("could not show its window");
  });

  it("leaves a running interface alone", () => {
    const page = load("MacIntel", true);
    page.raise("error", { target: page.window, message: "later" });
    expect(page.root.text).toBe("");
  });
});
