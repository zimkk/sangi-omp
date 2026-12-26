import { describe, expect, test } from "bun:test";
import type { IBuffer } from "@xterm/xterm";
import { findLinks, linkAddress, linksAt } from "../lib/terminalLinks";

const urls = (line: string) => findLinks(line).map((l) => l.url);

describe("addresses in a line", () => {
  test("what dev servers print", () => {
    expect(urls("  - Local:        http://localhost:3000")).toEqual(["http://localhost:3000"]);
    expect(urls("  ➜  Local:   http://localhost:5173/  ➜  Network: http://192.168.1.20:5173/")).toEqual([
      "http://localhost:5173/",
      "http://192.168.1.20:5173/",
    ]);
    expect(urls("Listening on localhost:8080, press q")).toEqual(["http://localhost:8080"]);
    expect(urls("127.0.0.1:4000/docs")).toEqual(["http://127.0.0.1:4000/docs"]);
    expect(urls("│http://localhost:6006/│")).toEqual(["http://localhost:6006/"]);
  });

  test("a server that listens everywhere is opened on this computer", () => {
    expect(urls("Uvicorn running on http://0.0.0.0:8000 (Press CTRL+C to quit)")).toEqual(["http://localhost:8000"]);
    expect(urls("Serving HTTP on :: port 8000 (http://[::]:8000/) ...")).toEqual(["http://localhost:8000/"]);
    expect(urls("http://[::1]:3000/a")).toEqual(["http://[::1]:3000/a"]);
    expect(urls("0.0.0.0:9000")).toEqual(["http://localhost:9000"]);
  });

  test("any other address, whole", () => {
    expect(urls("see https://example.com/a?b=1&c=[x]#d.")).toEqual(["https://example.com/a?b=1&c=[x]#d"]);
    expect(urls("remote: https://github.com/zimkk/sangi-omp/pull/new/fix")).toEqual([
      "https://github.com/zimkk/sangi-omp/pull/new/fix",
    ]);
    expect(urls("www.example.com/docs")).toEqual(["https://www.example.com/docs"]);
    expect(urls("HTTPS://Example.com/A")).toEqual(["https://Example.com/A"]);
  });

  test("without what stands around it", () => {
    expect(urls("(https://example.com/a)")).toEqual(["https://example.com/a"]);
    expect(urls("https://en.wikipedia.org/wiki/Rust_(language), then")).toEqual([
      "https://en.wikipedia.org/wiki/Rust_(language)",
    ]);
    expect(urls('"http://localhost:3000", <https://a.dev/x> `https://b.dev`')).toEqual([
      "http://localhost:3000",
      "https://a.dev/x",
      "https://b.dev",
    ]);
    expect(urls("[http://localhost:3000](http://localhost:3000)")).toEqual([
      "http://localhost:3000",
      "http://localhost:3000",
    ]);
    expect(urls("[docs](https://a.dev/x), [https://a.dev/y]")).toEqual(["https://a.dev/x", "https://a.dev/y"]);
    expect(urls("--endpoints=http://10.0.0.1:2379,http://10.0.0.2:2379")).toEqual([
      "http://10.0.0.1:2379",
      "http://10.0.0.2:2379",
    ]);
    expect(urls("Waiting for http://localhost:3000…")).toEqual(["http://localhost:3000"]);
    expect(urls("打开 https://a.dev/x，请访问（https://a.dev/文档）。")).toEqual(["https://a.dev/x", "https://a.dev/文档"]);
    expect(urls("Is it https://a.dev/?")).toEqual(["https://a.dev/"]);
  });

  test("nothing else", () => {
    for (const line of ["http://", "localhost", "src/app.ts:3000", "my-localhost:3000", "a@localhost:22", "javascript:alert(1)", "file:///c:/a", "at 10:30:15", "www.", "https://...", "ssh://git@localhost:22/x"]) {
      expect(urls(line)).toEqual([]);
    }
  });

  test("quick, whatever a program prints", () => {
    const start = performance.now();
    expect(urls("https://a.dev/" + ".)".repeat(20_000))).toEqual(["https://a.dev/"]);
    expect(urls("https://a.dev/" + "(".repeat(20_000) + ")".repeat(20_001))[0]).toHaveLength(40_014);
    expect(performance.now() - start).toBeLessThan(300);
  });

  test("only web addresses are opened", () => {
    expect(linkAddress("https://a.dev")).toBe("https://a.dev");
    expect(linkAddress("https://0.0.0.0.example.com/")).toBe("https://0.0.0.0.example.com/");
    expect(linkAddress("javascript:alert(1)")).toBeNull();
    expect(linkAddress("http://")).toBeNull();
  });
});

/** Rows of a terminal of that width; a row that begins with "+" goes on from the one before. */
function terminal(width: number, rows: string[]): IBuffer {
  const lines = rows.map((row) => {
    const isWrapped = row.startsWith("+");
    const cells: Array<[string, number]> = [];
    for (const c of isWrapped ? row.slice(1) : row) {
      const wide = /[\u3000-\u9fff]/.test(c);
      cells.push([c, wide ? 2 : 1]);
      if (wide) cells.push(["", 0]);
    }
    while (cells.length < width) cells.push(["", 1]);
    return {
      isWrapped,
      length: width,
      getCell: (x: number) => ({ getChars: () => cells[x][0], getWidth: () => cells[x][1] }),
    };
  });
  return { getLine: (y: number) => lines[y] } as unknown as IBuffer;
}

describe("where a link is on the screen", () => {
  test("on one row", () => {
    expect(linksAt(terminal(40, ["", "Local: http://localhost:3000"]), 2)).toEqual([
      { url: "http://localhost:3000", range: { start: { x: 8, y: 2 }, end: { x: 28, y: 2 } } },
    ]);
  });

  test("over several rows, from any of them", () => {
    const rows = terminal(20, ["go https://example.c", "+om/a/long/path/that", "+/goes/on and more", "next"]);
    const link = {
      url: "https://example.com/a/long/path/that/goes/on",
      range: { start: { x: 4, y: 1 }, end: { x: 8, y: 3 } },
    };
    for (const row of [1, 2, 3]) expect(linksAt(rows, row)).toEqual([link]);
    expect(linksAt(rows, 4)).toEqual([]);
  });

  test("rows that only happen to be full are not joined", () => {
    expect(linksAt(terminal(21, ["http://localhost:3000", "http://localhost:4000"]), 1).map((l) => l.url)).toEqual([
      "http://localhost:3000",
    ]);
  });

  test("after wide characters", () => {
    expect(linksAt(terminal(40, ["地址 https://a.dev/x"]), 1)[0].range).toEqual({
      start: { x: 6, y: 1 },
      end: { x: 20, y: 1 },
    });
  });

  test("no row there", () => expect(linksAt(terminal(10, ["a"]), 9)).toEqual([]));
});
