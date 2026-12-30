import { describe, expect, it } from "bun:test";
import { arrive, nextPlace, visit, withoutGone, type Place, type Trail } from "../lib/places";

const chat = (tab: string, agent?: string): Place => ({ view: "chat", tab, session: `${tab}-1`, agent });
const board: Place = { view: "board" };
const all = () => true;
const walk = (...places: Place[]): Trail =>
  places.slice(1).reduce<Trail>(visit, { places: [places[0]], at: 0 });

describe("back and forward", () => {
  it("goes back through every screen and forward again", () => {
    const trail = walk(chat("a"), board, { view: "board", review: "b" }, chat("b", "Tester"));
    expect(trail.at).toBe(3);
    expect(nextPlace(trail, 1, all)).toBe(-1);
    const back = { ...trail, at: nextPlace(trail, -1, all) };
    expect(back.places[back.at]).toEqual({ view: "board", review: "b" });
    expect(nextPlace(back, 1, all)).toBe(3);
  });

  it("does not count the same screen twice", () => {
    const trail = walk(chat("a"), chat("a"), board, { view: "board", review: undefined });
    expect(trail.places.length).toBe(2);
    expect(visit(trail, board)).toBe(trail);
  });

  it("drops what lay ahead once the user goes elsewhere", () => {
    const trail = visit({ ...walk(chat("a"), board, chat("b")), at: 1 }, { view: "flow" });
    expect(trail.places).toEqual([chat("a"), board, { view: "flow" }]);
  });

  it("forgets the places of a closed session", () => {
    const trail = walk(board, chat("a"), board, chat("b"));
    const left = withoutGone(trail, (p) => p.view !== "chat" || p.tab !== "a");
    expect(left).toEqual({ places: [board, chat("b")], at: 1 });
    // The one on screen closed: the last place before it stays
    expect(withoutGone(trail, (p) => p.view !== "chat" || p.tab !== "b").at).toBe(2);
    expect(withoutGone(trail, all)).toBe(trail);
  });

  it("skips what cannot be shown now, and what looks the same", () => {
    const trail = walk(chat("a"), board, chat("b", "Gone"), chat("a", "Here"));
    expect(nextPlace(trail, -1, (p) => p.view !== "chat" || p.agent !== "Gone")).toBe(1);
    const round = { places: [board, chat("a", "Gone"), board], at: 2 };
    expect(nextPlace(round, -1, (p) => p.view === "board")).toBe(-1);
  });

  it("tells apart the sessions that one tab held", () => {
    const later: Place = { view: "chat", tab: "a", session: "a-2" };
    const trail = walk(chat("a"), later, board);
    expect(trail.places.length).toBe(3);
    // Opened again it is a new session of the tab, but the same place
    const again: Place = { view: "chat", tab: "a", session: "a-3" };
    expect(arrive({ ...trail, at: 0 }, again)).toEqual({ places: [again, later, board], at: 0 });
  });

  it("keeps a long day's trail short", () => {
    let trail = walk(board);
    for (let i = 0; i < 200; i++) trail = visit(trail, chat(`t${i}`));
    expect(trail.places.length).toBe(60);
    expect(trail.places[trail.at]).toEqual(chat("t199"));
  });
});
