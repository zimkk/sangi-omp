import React from "react";
import { ChevronRight, ExternalLink } from "lucide-react";
import { openExternalUrl } from "../lib/tauri";
import { useApp } from "../store/useAppStore";
import { useUpdates } from "../store/useUpdates";
import { PLAIN_BUTTON, QUIET_BUTTON } from "./ProviderButtons";
import { SangiVoxelLogo } from "./SangiLogo";
import { SettingCard } from "./SettingsModal";

const REPOSITORY = "https://github.com/zimkk/sangi-omp";

/** Kept short: the guide has the rest. */
export const FAQ: Array<{ question: string; answer: string }> = [
  {
    question: "What does Sangi cost?",
    answer:
      "Sangi is free, and its source code is open under the MIT license. The models are not part of it. You use your own subscription or API key, and the provider may charge you for that.",
  },
  {
    question: "Which models can I use?",
    answer:
      "Those of more than 100 providers, such as Claude, ChatGPT, GitHub Copilot, Z.AI, OpenCode and OpenRouter, and models that run on your own computer. Connect them under Accounts & Models.",
  },
  {
    question: "Where do my chats and keys go?",
    answer:
      "They are saved on your computer. Sangi has no server of its own. What you send to a model goes to the provider of that model.",
  },
  {
    question: "Can an agent change my files without asking?",
    answer:
      "Not at first. New sessions start in Ask, which confirms edits, commands and the start of other agents. Once you let it start other agents, those work without asking again. You can change the mode for each session.",
  },
  {
    question: "What happens when I close the window?",
    answer:
      "Agents and terminals that are still running go on in the background, and are there when you open Sangi again. To end everything, choose Stop all and quit in the profile menu.",
  },
  {
    question: "What is the engine?",
    answer:
      "Oh My Pi, an open source coding agent by other people. It runs your sessions and talks to the models. Sangi is the workspace around it, and keeps both up to date when you choose Update.",
  },
];

function Out({ to, children, quiet }: { to: string; children: React.ReactNode; quiet?: boolean }) {
  return (
    <a
      href={to}
      rel="noreferrer"
      className={quiet ? QUIET_BUTTON : PLAIN_BUTTON}
      onClick={(e) => {
        e.preventDefault();
        void openExternalUrl(to).catch(() => {});
      }}
    >
      {children}
      <ExternalLink aria-hidden="true" className="size-3 text-[var(--text-muted)]" strokeWidth={1.75} />
    </a>
  );
}

/** What Sangi is, who makes it, and what people ask first. */
export function AboutPanel() {
  const { app, omp } = useUpdates();
  const { openSettings } = useApp();
  return (
    <>
      <div className="flex flex-col items-center px-4 pt-2 text-center">
        <SangiVoxelLogo className="size-16" />
        <h3 className="mt-4 text-[22px] leading-tight font-semibold tracking-[-0.03em] text-[var(--text-primary)]">Sangi</h3>
        <button
          type="button"
          title="Open Updates"
          onClick={() => openSettings("updates")}
          className="mt-1 rounded font-mono text-caption text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          {app.current}
          {omp.current && ` · engine ${omp.current}`}
        </button>
        <p className="mt-3 max-w-[440px] text-body leading-relaxed text-[var(--text-secondary)]">
          A desktop workspace for coding with AI agents. Keep your conversations together by project, hand work to a
          team of agents, and check what they changed beside your code.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Out to={`${REPOSITORY}/blob/main/docs/guide.md`}>Guide</Out>
          <Out to={REPOSITORY}>Source code</Out>
          <Out to={`${REPOSITORY}/issues/new/choose`}>Report a problem</Out>
        </div>
      </div>

      <SettingCard title="Who makes it">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-4 py-3.5">
          <div className="min-w-0 flex-[1_1_220px]">
            <p className="text-body font-medium text-[var(--text-primary)]">Hassan “zimkk” Nazir</p>
            <p className="mt-0.5 text-caption leading-relaxed text-[var(--text-muted)]">
              Created Sangi and develops it in the open. Ideas and contributions are welcome on GitHub.
            </p>
          </div>
          <Out to="https://github.com/zimkk">GitHub</Out>
        </div>
      </SettingCard>

      <SettingCard title="Questions and answers">
        {FAQ.map(({ question, answer }) => (
          <details key={question} className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-body font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)] focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden">
              {question}
              <ChevronRight
                aria-hidden="true"
                className="size-3.5 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-90"
                strokeWidth={1.75}
              />
            </summary>
            <p className="px-4 pt-1.5 pb-3.5 text-caption leading-relaxed text-[var(--text-secondary)]">{answer}</p>
          </details>
        ))}
      </SettingCard>
    </>
  );
}
