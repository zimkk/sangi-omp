const RELEASES_API = "https://api.github.com/repos/zimkk/sangi-omp/releases/latest";
export const RELEASES_PAGE = "https://github.com/zimkk/sangi-omp/releases";

/** The version number inside strings such as "v0.1.1" or "omp v19.8.10". */
export function cleanVersion(raw: string | null | undefined): string | null {
  return raw?.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/)?.[0] ?? null;
}

/** True when `latest` is a later version than `current`; a pre-release precedes its release. */
export function isNewerVersion(latest: string, current: string): boolean {
  const parse = (raw: string) => {
    const [core, ...pre] = (cleanVersion(raw) ?? "0.0.0").split("-");
    return { core: core.split(".").map(Number), pre: pre.join("-") };
  };
  const a = parse(latest);
  const b = parse(current);
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i];
  }
  if (!a.pre || !b.pre) return !a.pre && Boolean(b.pre);
  return a.pre.localeCompare(b.pre, "en", { numeric: true }) > 0;
}

/** The latest published Sangi version, when it is newer than the running one. */
export async function fetchAppUpdate(current: string): Promise<string | null> {
  const res = await fetch(RELEASES_API, {
    headers: { Accept: "application/vnd.github+json" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const latest = cleanVersion(((await res.json()) as { tag_name?: string }).tag_name);
  if (!latest) throw new Error("The latest release has no version");
  return isNewerVersion(latest, current) ? latest : null;
}

type Phase = "idle" | "checking" | "updating" | "restart";
interface Part {
  current: string | null;
  available: string | null;
  phase: Phase;
  message: string | null;
  error: string | null;
}

/** The app and its engine update separately, but the user only has one Sangi to keep up to date. */
export function updateSummary(app: Part, engine: Part) {
  const parts = [app, engine];
  const phase =
    (["updating", "checking", "restart"] as const).find((p) => parts.some((x) => x.phase === p)) ??
    "idle";
  const busy = parts.find((x) => x.phase === phase && phase !== "idle");
  return {
    phase: phase as Phase,
    available: parts.some((x) => x.available !== null),
    message: busy ? busy.message : (app.message ?? engine.message),
    error: phase === "updating" ? null : (app.error ?? engine.error),
    detail: app.available
      ? `Version ${app.available} is ready. You have ${app.current ?? "an older one"}.`
      : "Takes about a minute. Sangi stays open.",
  };
}
