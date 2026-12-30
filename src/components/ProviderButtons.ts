const BUTTON =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-caption font-medium transition disabled:pointer-events-none disabled:opacity-45";
export const SOLID_BUTTON = `${BUTTON} bg-[var(--accent-bg)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]`;
export const PLAIN_BUTTON = `${BUTTON} border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]`;
export const QUIET_BUTTON = `${BUTTON} text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]`;
export const FIELD =
  "min-w-0 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]";
