const RELEASES_API = "https://api.github.com/repos/zimkk/sangi-omp/releases/latest";
export const RELEASES_PAGE = "https://github.com/zimkk/sangi-omp/releases";
export const OMP_RELEASES_PAGE = "https://github.com/can1357/oh-my-pi/releases";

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

/** The latest published Sangi-omp version, when it is newer than the running one. */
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
