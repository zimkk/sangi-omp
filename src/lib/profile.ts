/** Local presentation only. Never sent to a provider or used as a Git identity. */
export const PROFILE_KEY = "sangi_local_profile_v1";

export function displayName(input: string): string {
  return Array.from(input.trim().replace(/\s+/gu, " ")).slice(0, 64).join("");
}

export function initials(name: string): string {
  const words = displayName(name).split(" ");
  const first = (word: string) => Array.from(word)[0] ?? "";
  return (first(words[0]) + (words.length > 1 ? first(words[words.length - 1]) : "")).toLocaleUpperCase();
}

export function readProfile(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    const data = JSON.parse(raw);
    return typeof data?.name === "string" ? displayName(data.name) : null;
  } catch {
    return null;
  }
}
