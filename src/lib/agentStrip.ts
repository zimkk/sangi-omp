export const MAX_INLINE = 5;

/** Reserve space for the overflow button only if the whole group cannot fit. */
export function visibleAgents(widths: number[], total: number, space: number, gap: number, more: number) {
  let used = 0;
  let fit = 0;
  for (const [index, width] of widths.slice(0, MAX_INLINE).entries()) {
    used += width + (index ? gap : 0);
    if (used > space) break;
    // A short final name can be narrower than the overflow button.
    if (index + 1 === total) return total;
    if (used + gap + more <= space) fit = index + 1;
  }
  return fit;
}
