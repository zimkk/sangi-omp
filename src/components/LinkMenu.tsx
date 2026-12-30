import React, { useEffect, useRef, useState } from "react";
import { Copy, Globe } from "lucide-react";
import { isLocal } from "../lib/browser";
import { useApp } from "../store/useAppStore";
import { OWN, useBrowsers } from "../store/useBrowsers";
import { onLinkQuestion, useOpenLink, type LinkQuestion } from "../store/useOpenLink";
import { MenuFooter, MenuItem, PopoverPanel, useDismiss } from "./Popover";
import { SangiVoxelLogo } from "./SangiLogo";

/** Asks where a link should open, beside the click. */
export function LinkMenu() {
  const [question, setQuestion] = useState<LinkQuestion | null>(null);
  const before = useRef<Element | null>(null);
  useEffect(
    () =>
      onLinkQuestion((next) => {
        before.current = document.activeElement;
        setQuestion(next);
      }),
    []
  );
  if (!question) return null;
  return (
    <Menu
      key={`${question.url} ${question.at.x} ${question.at.y} ${question.problem ?? ""}`}
      question={question}
      onClose={(back) => {
        setQuestion(null);
        if (back && before.current instanceof HTMLElement) before.current.focus();
      }}
    />
  );
}

function Menu({
  question: { url, at, problem },
  onClose,
}: {
  question: LinkQuestion;
  onClose: (back: boolean) => void;
}) {
  const { settings, updateSettings } = useApp();
  const { openIn } = useOpenLink();
  const { browsers, own } = useBrowsers();
  const [always, setAlways] = useState(false);
  const [failed, setFailed] = useState(problem ?? "");
  const box = useRef<HTMLSpanElement>(null);
  useDismiss(box, true, onClose);

  const { host, pathname, search } = new URL(url);
  const rest = pathname + search;
  const choices = (browsers ?? []).map((b) => ({ id: b.id, label: b.name, detail: b.default ? "Default" : undefined, icon: Globe }));
  const here = { id: OWN, label: "Sangi's browser", detail: "Beside the chat", icon: SangiVoxelLogo as typeof Globe };
  // What runs on this computer is most often looked at beside the chat
  if (own) choices.splice(isLocal(url) ? 0 : choices.length, 0, here);
  const choose = (to: string) =>
    void openIn(to, url).then(
      () => {
        if (always) updateSettings({ ...settings, linkBrowser: to });
        onClose(true);
      },
      (err) => setFailed(err instanceof Error ? err.message : String(err))
    );

  return (
    <span ref={box} className="fixed size-px" style={{ left: at.x, top: at.y }}>
      {browsers && (
        <PopoverPanel className="w-72 p-1">
          {/* Its site in full, as the start of a long address can look like another one */}
          <p title={url} className="px-2.5 pt-1.5 pb-1 text-caption text-[var(--text-muted)]">
            <span className="block break-all">Open {host}</span>
            {rest !== "/" && <span className="block truncate">{rest}</span>}
          </p>
          {failed && (
            <p role="alert" className="px-2.5 pb-1.5 text-caption leading-relaxed break-words text-[var(--status-red)]">
              {failed}
            </p>
          )}
          {choices.map((choice) => (
            <MenuItem
              key={choice.id}
              icon={choice.icon}
              label={choice.label}
              detail={choice.detail}
              onSelect={() => choose(choice.id)}
            />
          ))}
          <MenuItem
            icon={Copy}
            label="Copy link"
            onSelect={() =>
              void navigator.clipboard.writeText(url).then(
                () => onClose(true),
                () => setFailed("The link could not be copied.")
              )
            }
          />
          <MenuFooter>
            <label className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-caption text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={always}
                onChange={(e) => setAlways(e.target.checked)}
                className="size-3.5 accent-[var(--accent-bg)]"
              />
              Always open links there
            </label>
          </MenuFooter>
        </PopoverPanel>
      )}
    </span>
  );
}
