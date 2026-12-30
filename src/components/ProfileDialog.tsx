import React, { useLayoutEffect, useRef, useState } from "react";
import { UserRound } from "lucide-react";
import { displayName, initials, PROFILE_KEY } from "../lib/profile";
import { useApp } from "../store/useAppStore";
import { useCover } from "../lib/covers";
import { isImeKey, isMod } from "../lib/input";

export function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--bg-surface-active)] text-caption font-semibold">
      {initials(name) || <UserRound className="size-4" strokeWidth={1.65} />}
    </span>
  );
}

export function ProfileDialog({ initial, close }: {
  initial: string | null;
  close: (name: string) => void;
}) {
  const { settings, updateSettings } = useApp();
  const [theme, setTheme] = useState(settings.themePreference);
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(initial ?? "");
  const [failed, setFailed] = useState(false);
  const first = initial === null;
  const name = displayName(value);
  useCover(dialog);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector("input")?.focus();
    return () => el.close();
  }, []);

  const save = (next: string, skip = false) => {
    try {
      if (first && !skip && theme !== settings.themePreference) {
        updateSettings({ ...settings, themePreference: theme });
      }
      localStorage.setItem(PROFILE_KEY, JSON.stringify({ name: next }));
      close(next);
    } catch {
      setFailed(true);
    }
  };
  const cancel = () => {
    if (first && !failed) save("", true);
    else close(initial ?? "");
  };

  return (
    <dialog ref={dialog} aria-labelledby="profile-title"
      onCancel={(event) => { event.preventDefault(); cancel(); }}
      onKeyDown={(event) => {
        event.stopPropagation();
        // Left to the system, ⌘W closes the window and Esc takes it out of full screen
        const closes = event.key === "Escape" || (isMod(event) && event.key.toLowerCase() === "w");
        if (!closes || isImeKey(event)) return;
        event.preventDefault();
        cancel();
      }}
      className="m-auto w-[min(400px,92vw)] rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-6 text-[var(--text-primary)] shadow-2xl backdrop:bg-black/50">
      <form onSubmit={(event) => { event.preventDefault(); save(name); }}>
        <h1 id="profile-title" className="text-xl font-semibold tracking-tight">{first ? "Welcome to Sangi" : "Edit profile"}</h1>
        <label htmlFor="profile-name" className="mt-5 block text-body font-medium">Display name</label>
        <div className="mt-2 flex items-center gap-3">
          <Avatar name={name} />
          <input id="profile-name" autoComplete="off" maxLength={64} value={value}
            onChange={(event) => setValue(event.target.value)} placeholder="Name or nickname"
            className="h-10 min-w-0 flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 text-lead" />
        </div>
        <p className="mt-2 text-caption leading-relaxed text-[var(--text-muted)]">Shown in your sidebar on this device only.</p>
        {first && (
          <fieldset className="mt-5">
            <legend className="mb-2 text-body font-medium">Appearance</legend>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-rail)] p-1">
              {(["system", "light", "dark"] as const).map((option) => (
                <button type="button" key={option} aria-pressed={theme === option}
                  onClick={() => setTheme(option)}
                  className="rounded-lg px-3 py-1.5 text-body capitalize text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] aria-pressed:bg-[var(--bg-elevated)] aria-pressed:text-[var(--text-primary)]">
                  {option}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {failed && <p role="alert" className="mt-2 text-body text-[var(--status-red)]">Could not save your profile on this device.</p>}
        <div className="mt-6 flex justify-end gap-2 text-body font-medium">
          <button type="button" onClick={cancel} className="rounded-lg px-4 py-2 hover:bg-[var(--bg-surface-hover)]">{first ? "Skip" : "Cancel"}</button>
          <button className="rounded-lg bg-[var(--text-primary)] px-4 py-2 text-[var(--bg-canvas)] disabled:opacity-40">{first ? "Continue" : "Save"}</button>
        </div>
      </form>
    </dialog>
  );
}
