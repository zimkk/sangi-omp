import { describe, expect, it } from "bun:test";
import { DEFAULT_LAYOUT, clampPanel, fitPanels, fitsSidebar, parseLayout, stepZoom } from "../lib/layout";

const both = { sidebar: true, inspector: true };

describe("layout", () => {
  it("shows the chosen sizes when the window has room", () => {
    const layout = { ...DEFAULT_LAYOUT, sidebar: 320, inspector: 600, terminal: 400 };
    expect(fitPanels(layout, both, { width: 1600, height: 900 })).toMatchObject({
      sidebar: 320,
      inspector: 600,
      terminal: 400,
    });
  });

  it("keeps room for the chat in a small window", () => {
    const layout = { ...DEFAULT_LAYOUT, sidebar: 500, inspector: 1200, terminal: 900 };
    const sizes = fitPanels(layout, both, { width: 960, height: 640 });
    expect(960 - sizes.sidebar - sizes.inspector).toBe(380);
    expect(sizes.terminal).toBe(380);
  });

  it("gives a closed panel's room to the open one", () => {
    const layout = { ...DEFAULT_LAYOUT, inspector: 1200 };
    const sizes = fitPanels(layout, { sidebar: false, inspector: true }, { width: 960, height: 640 });
    expect(sizes.inspector).toBe(580);
  });

  it("knows when the sidebar has to make room", () => {
    expect(fitsSidebar(960, "inspector")).toBe(true);
    expect(fitsSidebar(960 / 1.25, "browser")).toBe(false);
    // The browser has the room of the chat too
    expect(fitsSidebar(960 / 1.25, "browser", true)).toBe(true);
  });

  it("limits how far a panel can be dragged", () => {
    expect(clampPanel("sidebar", 10)).toBe(200);
    expect(clampPanel("sidebar", 9000)).toBe(520);
  });

  it("steps through the zoom levels and stops at the ends", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(1.5, 1)).toBe(1.5);
    expect(stepZoom(0.8, -1)).toBe(0.8);
  });

  it("restores a saved layout and repairs a damaged one", () => {
    const saved = { sidebar: 300, inspector: 500, terminal: 300, browser: 700, chatWidth: "wide", zoom: 1.25 };
    expect(JSON.stringify(parseLayout(JSON.stringify(saved)))).toBe(JSON.stringify(saved));
    expect(parseLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout("{broken")).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout('{"sidebar":"x","zoom":40,"chatWidth":"toString"}')).toEqual(DEFAULT_LAYOUT);
  });
});
