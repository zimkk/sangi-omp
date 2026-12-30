import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, Globe, Link, LoaderCircle } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { OWN, useBrowsers } from "../store/useBrowsers";
import { siteOf } from "../lib/browser";
import { CODE_INPUT } from "../lib/input";
import { ANSWERED, endsSignIn, readSignIn, whySignInFailed, type SignInFlow, type SignInQuestion } from "../lib/signInFlow";
import {
  openInBrowser,
  signInAnswer,
  signInStart,
  signInStop,
  subscribeSignIn,
  type InstalledBrowser,
} from "../lib/tauri";
import type { ProviderSetup } from "../types/omp";
import { SangiVoxelLogo } from "./SangiLogo";
import { FIELD, PLAIN_BUTTON, QUIET_BUTTON, SOLID_BUTTON } from "./ProviderButtons";
import { SignInCode } from "./SignInCode";
import { SignInWindow } from "./SignInWindow";

/** The link was copied, so nobody knows where it opens. */
const COPIED = "copied";

let runs = 0;
let open = 0;
/** The browser may be on its way back to it, so nothing should close it by accident. */
export const isSigningIn = () => open > 0;

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const NOTE = "text-caption leading-relaxed text-[var(--text-secondary)]";

/** Signs in to a provider that needs a browser, or asks more than one thing. */
export function ProviderSignIn({
  method,
  name,
  setup,
  onDone,
  onStopped,
  onClose,
}: {
  method: string;
  name: string;
  setup: ProviderSetup;
  onDone: () => void;
  /** It was closed before the engine was through with it. */
  onStopped: () => void;
  onClose: () => void;
}) {
  const { settings, updateSettings } = useApp();
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const stoppedRef = useRef(onStopped);
  stoppedRef.current = onStopped;
  const [runId, setRunId] = useState(() => ++runs);
  const id = `sign-in-${runId}`;
  const [flow, setFlow] = useState<SignInFlow>(() => readSignIn(""));
  const [failed, setFailed] = useState("");
  const [answered, setAnswered] = useState(false);
  const { browsers, own: ownWorks } = useBrowsers();
  /** Where the page is open. */
  const [where, setWhere] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  /** Google's terms let it read what is sent, which people have to know before they sign in. */
  const [agreed, setAgreed] = useState(method !== "google-ai-ultra");
  const printed = useRef("");

  useEffect(() => {
    open++;
    return () => void open--;
  }, []);

  // Only a new run starts the sign-in again, whatever else changes
  useEffect(() => {
    let errors = "";
    let gone = false;
    let over = false;
    let unlisten: (() => void) | undefined;
    let soon: ReturnType<typeof setTimeout> | undefined;
    printed.current = "";
    const fail = (why: string) => {
      over = true;
      clearTimeout(soon);
      setWhere(null);
      setFailed(why);
    };
    const begin = async () => {
      const stop = await subscribeSignIn((of, event) => {
        if (gone || of !== id) return;
        if (event.kind === "error") errors = (errors + event.text).slice(-20000);
        else if (event.kind === "text") {
          printed.current += event.text;
          clearTimeout(soon);
          // A page and what is asked about it come one right after the other
          soon = setTimeout(() => setFlow(readSignIn(printed.current)), 120);
        } else if (event.kind === "end" && event.code === 0) {
          over = true;
          doneRef.current();
        } else fail(whySignInFailed(errors));
      });
      if (gone) return stop();
      unlisten = stop;
      await signInStart(id, method, setup);
    };
    begin().catch((err) => !gone && fail(errorText(err)));
    return () => {
      gone = true;
      clearTimeout(soon);
      unlisten?.();
      if (over) return;
      void signInStop(id)
        .catch(() => {})
        .then(() => stoppedRef.current());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  const { page, question } = flow;
  /** A page that only shows a key, which is typed in here. */
  const keyPage = page && question && question.kind !== "paste" ? page : null;
  const signInPage = keyPage ? null : page;
  const usual = browsers?.find((b) => b.default) ?? browsers?.[0];
  const known = (to: string) => (to === OWN ? ownWorks : browsers?.some((b) => b.id === to));

  const openPage = useCallback(async (to: string, url: string) => {
    setProblem("");
    try {
      if (to === COPIED) await navigator.clipboard.writeText(url);
      else if (to !== OWN) await openInBrowser(to, url);
      return true;
    } catch (err) {
      setProblem(errorText(err));
      return false;
    }
  }, []);
  const choose = async (to: string, remember: boolean) => {
    if (!signInPage || !(await openPage(to, signInPage.url))) return;
    setWhere(to);
    if (remember && to !== COPIED) updateSettings({ ...settings, signInBrowser: to });
  };

  // Whoever has chosen before is not asked again
  const url = agreed ? signInPage?.url : undefined;
  const opened = useRef("");
  useEffect(() => {
    if (!url || !browsers || opened.current === url) return;
    opened.current = url;
    const to = settings.signInBrowser;
    if (!to || !known(to)) return setWhere(null);
    void openPage(to, url).then((did) => setWhere(did ? to : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, browsers]);

  const answer = (text: string) => {
    printed.current += ANSWERED;
    setAnswered(true);
    setFlow(readSignIn(printed.current));
    signInAnswer(id, text).catch((err) => setProblem(errorText(err)));
  };

  const buttons = (more?: React.ReactNode) => (
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className={QUIET_BUTTON} onClick={onClose}>
        {failed ? "Close" : "Cancel"}
      </button>
      {more}
    </div>
  );
  const trouble = problem && (
    <p role="alert" className="text-caption leading-relaxed text-[var(--status-red)]">
      {problem}
    </p>
  );

  if (failed) {
    return (
      <div role="alert" className="space-y-2.5">
        <div>
          <p className="text-body font-medium text-[var(--text-primary)]">The sign-in to {name} did not finish</p>
          <p className={`${NOTE} mt-0.5 break-words`}>{failed}</p>
        </div>
        {buttons(
          <button
            type="button"
            className={SOLID_BUTTON}
            onClick={() => {
              setFailed("");
              setProblem("");
              setAnswered(false);
              setFlow(readSignIn(""));
              opened.current = "";
              setRunId(++runs);
            }}
          >
            Try again
          </button>
        )}
      </div>
    );
  }

  if (question && question.kind !== "paste") {
    return (
      <div className="space-y-2.5">
        {keyPage && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <p className={`${NOTE} min-w-0 flex-[1_1_220px]`}>
              {keyPage.help || `You get it from ${siteOf(keyPage.url)?.replace(/^https?:\/\//, "") ?? name}.`}
            </p>
            {usual && (
              <button type="button" className={PLAIN_BUTTON} onClick={() => void openPage(usual.id, keyPage.url)}>
                Open the page
              </button>
            )}
          </div>
        )}
        <Ask key={printed.current.length} question={question} onAnswer={answer} onCancel={onClose} />
        {trouble}
      </div>
    );
  }

  if (!signInPage || !browsers) {
    return (
      <div className="space-y-2.5">
        <Waiting>
          {flow.finishing ? "Almost done…" : answered ? "Checking…" : `Getting the sign-in to ${name} ready…`}
        </Waiting>
        {trouble}
        {buttons()}
      </div>
    );
  }

  if (!agreed) {
    const terms = { kind: "accept" as const, text: "Google may read what you send", detail: signInPage.help };
    return (
      <Ask
        question={{ ...terms, example: "", secret: false, choices: [], empty: null }}
        onAnswer={() => setAgreed(true)}
        onCancel={onClose}
      />
    );
  }

  const paste = question?.kind === "paste" ? question : null;
  if (!where) {
    return (
      <div className="space-y-2.5">
        <Choose browsers={browsers} own={ownWorks} name={name} onChoose={(to, keep) => void choose(to, keep)} />
        {trouble}
        {buttons()}
      </div>
    );
  }

  const at = browsers.find((b) => b.id === where)?.name;
  return (
    <div className="space-y-2.5">
      <Waiting>
        {flow.finishing
          ? "Almost done…"
          : where === COPIED
            ? "The link is copied. Open it in a browser on this computer, and sign in there."
            : where === OWN
              ? `Sign in to ${name} on the page that opened.`
              : `Waiting for you to finish in ${at}. You can come back here afterwards.`}
      </Waiting>
      {signInPage.code && <SignInCode code={signInPage.code} />}
      {signInPage.help && <p className={`${NOTE} break-words`}>{signInPage.help}</p>}
      {paste && !flow.finishing && (
        <Ask key={printed.current.length} question={paste} onAnswer={answer} />
      )}
      {trouble}
      {buttons(
        !flow.finishing && (
          <>
            <button type="button" className={QUIET_BUTTON} onClick={() => setWhere(null)}>
              Use another browser
            </button>
            <button type="button" className={PLAIN_BUTTON} onClick={() => void openPage(where, signInPage.url)}>
              {where === COPIED ? "Copy it again" : "Open the page again"}
            </button>
          </>
        )
      )}
      {where === OWN && (
        <SignInWindow
          url={signInPage.url}
          code={signInPage.code}
          name={name}
          other={usual?.name ?? "your browser"}
          onAddress={(address) => paste && endsSignIn(signInPage.url, address) && answer(address)}
          onSwitch={() => usual && void choose(usual.id, false)}
          onClose={() => setWhere(null)}
        />
      )}
    </div>
  );
}

function Waiting({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className={`flex items-start gap-2 ${NOTE}`}>
      <LoaderCircle aria-hidden="true" className="mt-[3px] size-3.5 shrink-0 animate-spin text-[var(--text-muted)]" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

function Choose({
  browsers,
  own,
  name,
  onChoose,
}: {
  browsers: InstalledBrowser[];
  own: boolean;
  name: string;
  onChoose: (to: string, remember: boolean) => void;
}) {
  const [remember, setRemember] = useState(true);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  const choices = [
    ...browsers.map((b) => ({
      id: b.id,
      title: b.name,
      text: b.default ? "Your default browser. You may be signed in there already." : "",
      icon: <Globe className="size-4" strokeWidth={1.6} />,
    })),
    ...(own
      ? [
          {
            id: OWN,
            title: "Sangi's browser",
            text: "Opens right here and keeps nothing. Signing in with Google may not work in it.",
            icon: <SangiVoxelLogo className="size-4" />,
          },
        ]
      : []),
    {
      id: COPIED,
      title: "Copy the link",
      text: "For another browser or profile on this computer.",
      icon: <Link className="size-4" strokeWidth={1.6} />,
    },
  ];
  return (
    <div className="space-y-2.5">
      <p className="text-body font-medium text-[var(--text-primary)]">Where do you want to sign in to {name}?</p>
      <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)]">
        {choices.map((choice, i) => (
          <button
            key={choice.id}
            ref={i === 0 ? first : undefined}
            type="button"
            onClick={() => onChoose(choice.id, remember)}
            className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-[var(--bg-surface-hover)] focus-visible:-outline-offset-2"
          >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-surface-hover)] text-[var(--text-secondary)]">
              {choice.icon}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-body font-medium text-[var(--text-primary)]">{choice.title}</span>
              {choice.text && (
                <span className="block text-caption leading-relaxed text-[var(--text-muted)]">{choice.text}</span>
              )}
            </span>
            <ChevronRight className="size-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
          </button>
        ))}
      </div>
      <label className="flex w-fit items-center gap-2 text-caption text-[var(--text-secondary)]">
        <input
          type="checkbox"
          checked={remember}
          onChange={(e) => setRemember(e.target.checked)}
          className="size-3.5 accent-[var(--accent-bg)]"
        />
        Remember my choice. You can change it in Settings.
      </label>
    </div>
  );
}

/** One thing the engine wants to know. */
function Ask({
  question,
  onAnswer,
  onCancel,
}: {
  question: SignInQuestion;
  onAnswer: (text: string) => void;
  onCancel?: () => void;
}) {
  const [text, setText] = useState("");
  const paste = question.kind === "paste";
  // The button that led here is gone, and the keyboard would start over at the top of Settings
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) card.current?.focus();
  }, []);
  const cancel = onCancel && (
    <button type="button" className={QUIET_BUTTON} onClick={onCancel}>
      Cancel
    </button>
  );
  if (question.kind === "accept") {
    return (
      <div ref={card} tabIndex={-1} role="group" aria-label={question.text} className="space-y-2.5 outline-none">
        <p className="text-body font-medium text-[var(--text-primary)]">{question.text}</p>
        <p className={`${NOTE} break-words`}>{question.detail}</p>
        <div className="flex flex-wrap justify-end gap-2">
          {cancel}
          <button type="button" className={PLAIN_BUTTON} onClick={() => onAnswer("yes")}>
            I accept the risk
          </button>
        </div>
      </div>
    );
  }
  if (question.kind === "choice") {
    return (
      <div ref={card} tabIndex={-1} role="group" aria-label={question.text} className="space-y-2.5 outline-none">
        <p className="text-body font-medium text-[var(--text-primary)]">{question.text}</p>
        <div className="flex flex-wrap gap-2">
          {question.choices.map((choice) => (
            <button
              key={choice.value}
              type="button"
              className={choice.usual ? SOLID_BUTTON : PLAIN_BUTTON}
              onClick={() => onAnswer(choice.value)}
            >
              {choice.label}
            </button>
          ))}
        </div>
        <div className="flex justify-end">{cancel}</div>
      </div>
    );
  }
  const ready = text.trim() !== "" || question.empty !== null;
  return (
    <form
      className="space-y-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onAnswer(text.trim());
      }}
    >
      <label className="block space-y-1.5">
        <span className={paste ? NOTE : "block text-body font-medium break-words text-[var(--text-primary)]"}>
          {question.text}
          {paste && ", if this does not go on by itself:"}
        </span>
        <span className="flex gap-2">
          <input
            autoFocus={!paste}
            type={question.secret ? "password" : "text"}
            value={text}
            placeholder={question.example}
            autoComplete="off"
            {...CODE_INPUT}
            onChange={(e) => setText(e.target.value)}
            className={`${FIELD} w-full flex-1`}
          />
          {paste && (
            <button type="submit" className={PLAIN_BUTTON} disabled={!ready}>
              Continue
            </button>
          )}
        </span>
      </label>
      {paste && question.detail && (
        <p role="alert" className={NOTE}>
          {question.detail}
        </p>
      )}
      {question.empty && <p className={NOTE}>{question.empty}</p>}
      {!paste && (
        <div className="flex flex-wrap justify-end gap-2">
          {cancel}
          <button type="submit" className={SOLID_BUTTON} disabled={!ready}>
            {text.trim() || !question.empty
              ? "Continue"
              : question.empty.replace(/^Leave it empty for (.+)\.$|^.*$/, (_, usual) => (usual ? `Use ${usual}` : "Skip"))}
          </button>
        </div>
      )}
    </form>
  );
}
