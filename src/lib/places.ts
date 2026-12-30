/** A screen the user can go back to. */
export type Place =
  /** A tab can go on to another session, so the chat is told apart by its session. */
  | { view: "chat"; tab: string; session: string; agent?: string }
  | { view: "board"; review?: string }
  /** Where an orchestration is started. */
  | { view: "new" }
  /** The flow of an open session, or the designer. */
  | { view: "flow"; shown?: string };

/** Where the user has been, and which of these places is on screen. */
export interface Trail {
  places: Place[];
  at: number;
}

const MOST = 60;

const key = (p: Place) =>
  p.view === "chat"
    ? `chat ${p.session} ${p.agent ?? ""}`
    : `${p.view} ${(p.view === "board" ? p.review : p.view === "flow" ? p.shown : "") ?? ""}`;

export const samePlace = (a: Place, b: Place) => key(a) === key(b);

/** The user is at `place` now. What lay ahead is gone, as in a browser. */
export function visit(trail: Trail, place: Place): Trail {
  if (samePlace(trail.places[trail.at], place)) return trail;
  const places = [...trail.places.slice(0, trail.at + 1), place].slice(-MOST);
  return { places, at: places.length - 1 };
}

/** The user went to the place at `trail.at`, which turned out as `place`, such as in another tab. */
export function arrive(trail: Trail, place: Place): Trail {
  return { ...trail, places: trail.places.map((p, i) => (i === trail.at ? place : p)) };
}

/** Leaves out places that are gone for good, such as those of a closed session. */
export function withoutGone(trail: Trail, exists: (p: Place) => boolean): Trail {
  if (trail.places.every(exists)) return trail;
  const places: Place[] = [];
  let at = 0;
  trail.places.forEach((p, i) => {
    // Two visits to one place can meet once what lay between them is gone
    if (exists(p) && !(places.length && samePlace(places[places.length - 1], p))) places.push(p);
    if (i === trail.at) at = Math.max(0, places.length - 1);
  });
  return places.length ? { places, at } : trail;
}

/** The index of the place before or after this one that can be shown, or -1. */
export function nextPlace(trail: Trail, step: -1 | 1, exists: (p: Place) => boolean): number {
  const here = trail.places[trail.at];
  for (let i = trail.at + step; i >= 0 && i < trail.places.length; i += step) {
    if (exists(trail.places[i]) && !samePlace(trail.places[i], here)) return i;
  }
  return -1;
}
