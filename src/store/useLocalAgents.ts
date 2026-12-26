import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  LocalAgents,
  PROGRAM_LABELS,
  agentTitle,
  approvalRequest,
  reportPrompt,
  type LocalJob,
  type LocalPlace,
} from "../lib/localAgents";
import type { Raw } from "../lib/localPrograms";
import { localJob, localTools, type LocalProgram } from "../lib/localTools";
import { isBrowserTool, type ToolContent } from "../lib/browserTools";
import { autoApprovalValue } from "../lib/ompProtocol";
import { isRunning, type AgentTranscript } from "../lib/subagents";
import {
  listLocalPrograms,
  localAgentSave,
  localAgentSend,
  localAgentStart,
  localAgentStop,
  localProgramStatus,
  readSessionAgent,
  subscribeLocalAgents,
} from "../lib/tauri";
import { agentLimit } from "../lib/team";
import type { AppSettings, LocalKind, SessionTab, Subagent } from "../types/omp";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

interface Store {
  tabsRef: RefObject<SessionTab[]>;
  settingsRef: RefObject<AppSettings>;
  updateTab: (tabId: string, updater: (t: SessionTab) => SessionTab) => void;
  addNotice: (tabId: string, text: string, level: "info" | "warn" | "error") => void;
  requestRpc: <T>(tabId: string, payload: Raw, timeoutMs?: number) => Promise<T>;
  sendRawRpc: (tabId: string, payload: Raw) => Promise<void>;
  /** The lead's tools for the browser, when it may use it. */
  browserTools: () => object[];
  runBrowserTool: (tabId: string, name: string, args: Raw, wanted: () => boolean) => Promise<ToolContent[]>;
}

/** Agents that run in the providers' own programs: starts them for the lead and shows them. */
export function useLocalAgents(store: Store) {
  const latest = useRef(store);
  latest.current = store;
  const [programs, setPrograms] = useState<LocalProgram[]>([]);
  const programsRef = useRef<LocalProgram[]>([]);
  const looked = useRef<Promise<void>>(Promise.resolve());
  const installed = useRef<LocalKind[]>([]);
  /** Which tools each session has: for these programs, and for the browser. */
  const registered = useRef(new Map<string, string>());
  const deliveries = useRef(new Map<string, Promise<void>>());
  const saves = useRef(new Map<string, Promise<void>>());
  /** The lead's tool calls that are being carried out. */
  const openCalls = useRef(new Set<unknown>());

  /** Reports sent to the lead that it has not read yet. */
  const unread = useRef(
    new Map<string, Array<{ agentId: string; message: string; isOpen: () => boolean }>>()
  );

  const reportRead = useCallback((tabId: string, agentId: string) => {
    const waiting = unread.current.get(tabId) ?? [];
    const first = waiting.findIndex((r) => r.agentId === agentId);
    unread.current.set(tabId, waiting.filter((_, i) => i !== first));
  }, []);

  /** Tells the lead how an agent ended. One after the other, each while it works or while it waits. */
  const deliver = useCallback((tabId: string, agentId: string, message: string, isOpen: () => boolean) => {
    const { updateTab, addNotice, requestRpc } = latest.current;
    // Until then the session is not finished
    updateTab(tabId, (t) => (t.ompState.isStreaming ? t : { ...t, awaitingAgents: true }));
    const report = { agentId, message, isOpen };
    const waits = () => unread.current.get(tabId)?.includes(report) === true && isOpen();
    unread.current.set(tabId, [...(unread.current.get(tabId) ?? []), report]);
    const sent = (deliveries.current.get(tabId) ?? Promise.resolve())
      .then(async () => {
        if (waits()) await requestRpc(tabId, { type: "prompt", message, streamingBehavior: "steer" }, 0);
      })
      .then(
        () => {},
        (err) => {
          if (!waits()) return;
          reportRead(tabId, agentId);
          updateTab(tabId, (t) => ({ ...t, awaitingAgents: false }));
          addNotice(tabId, `Could not pass on the report of ${agentId}: ${errorText(err)}`, "error");
        }
      );
    deliveries.current.set(tabId, sent);
  }, [reportRead]);

  const agents = useMemo(() => {
    const answered = (tabId: string, askId: string) =>
      latest.current.updateTab(tabId, (t) =>
        t.pendingUiRequests.some((r) => r.id === askId)
          ? { ...t, pendingUiRequests: t.pendingUiRequests.filter((r) => r.id !== askId) }
          : t
      );
    const place = (tabId: string): LocalPlace | null => {
      const tab = latest.current.tabsRef.current.find((t) => t.id === tabId);
      if (!tab) return null;
      return {
        cwd: tab.cwd,
        extraDirs: tab.extraDirs,
        mode: tab.permissionMode,
        limit: agentLimit(latest.current.settingsRef.current.maxAgents),
      };
    };
    const local: LocalAgents = new LocalAgents(
      { start: localAgentStart, send: localAgentSend, stop: localAgentStop },
      {
        changed: (tabId, agent) =>
          latest.current.updateTab(tabId, (t) => ({
            ...t,
            subagents: t.subagents.some((a) => a.id === agent.id)
              ? t.subagents.map((a) => (a.id === agent.id ? agent : a))
              : [...t.subagents, agent],
          })),
        wrote: (tabId, agentId, live) =>
          latest.current.updateTab(tabId, (t) =>
            t.liveAgent?.id === agentId
              ? { ...t, liveAgent: { id: agentId, message: live, version: t.liveAgent.version + 1 } }
              : t
          ),
        ask: (tabId, ask) => {
          const tab = latest.current.tabsRef.current.find((t) => t.id === tabId);
          if (!tab) return;
          const raw = approvalRequest(ask);
          const agent = tab.subagents.find((a) => a.id === ask.agentId);
          if (agent?.local?.readOnly && ask.kind === "edit") {
            local.answer(ask.id, false);
          } else if (autoApprovalValue(tab.permissionMode, raw, tab.cwd) === "Approve") {
            local.answer(ask.id, true);
          } else {
            latest.current.updateTab(tabId, (t) => ({
              ...t,
              pendingUiRequests: [
                ...t.pendingUiRequests,
                {
                  id: ask.id,
                  method: "select",
                  title: String(raw.title),
                  options: ["Approve", "Deny"],
                  raw,
                },
              ],
            }));
          }
        },
        askGone: answered,
        ended: (tabId, agent, end) => {
          if (end.quiet) return;
          const era = local.era(tabId);
          deliver(tabId, agent.id, reportPrompt(agent, end), () => local.era(tabId) === era);
        },
        save: (tabId, agentId, records) => {
          const file = latest.current.tabsRef.current.find((t) => t.id === tabId)?.ompState.sessionFile;
          if (!file) return;
          // One after the other: they write the same file
          const key = `${file}/${agentId}`;
          const saved = (saves.current.get(key) ?? Promise.resolve())
            .then(() => localAgentSave(file, agentId, records))
            .catch((err) => latest.current.addNotice(tabId, errorText(err), "warn"));
          saves.current.set(key, saved);
        },
      },
      place
    );
    return local;
  }, [deliver]);

  /** Keeps the reports the lead was stopped before reading until the next prompt. */
  const takeBack = useCallback(
    (tabId: string) => {
      const reports = (unread.current.get(tabId) ?? []).filter((r) => r.isOpen());
      unread.current.delete(tabId);
      agents.holdBack(
        tabId,
        reports.map((r) => () => deliver(tabId, r.agentId, r.message, r.isOpen))
      );
    },
    [agents, deliver]
  );

  const toolset = useCallback(
    () => [...installed.current, ...(latest.current.browserTools().length > 0 ? ["browser"] : [])].join(),
    []
  );

  /** Gives the lead the app's own tools. Goes out before any prompt. */
  const registerTools = useCallback((tabId: string) => {
    const tools = [...localTools(installed.current), ...latest.current.browserTools()];
    const before = registered.current.get(tabId);
    registered.current.set(tabId, toolset());
    if (tools.length === 0 && !before) return;
    // Versions of omp without them still have their own agents
    latest.current.requestRpc(tabId, { type: "set_host_tools", tools }).catch(() => {});
  }, [toolset]);

  /** Gives sessions that are open what has been added since, or takes it from them. */
  const updateTools = useCallback(() => {
    for (const tab of latest.current.tabsRef.current) {
      if (tab.connectionStatus !== "ready") continue;
      if ((registered.current.get(tab.id) ?? "") !== toolset()) registerTools(tab.id);
    }
  }, [registerTools, toolset]);

  const look = useCallback(async () => {
    // In a fixed order, to see whether they have changed
    installed.current = (await listLocalPrograms().catch(() => installed.current)).slice().sort();
  }, []);

  const ask = useCallback(async (kind: LocalKind) => {
    const status = await localProgramStatus(kind).catch(() => null);
    if (!status) return;
    programsRef.current = [...programsRef.current.filter((p) => p.kind !== kind), status];
    setPrograms(programsRef.current);
  }, []);

  /** Asks each installed program again whether it is signed in, which takes a few seconds. */
  const refreshPrograms = useCallback(async () => {
    await look();
    programsRef.current = programsRef.current.filter((p) => installed.current.includes(p.kind));
    setPrograms(programsRef.current);
    // One that was installed meanwhile is of use to open sessions too
    updateTools();
    await Promise.all(installed.current.map(ask));
  }, [ask, look, updateTools]);

  useEffect(() => {
    looked.current = look();
    void looked.current.then(refreshPrograms);
    let stop: (() => void) | undefined;
    let mounted = true;
    void subscribeLocalAgents((event) => agents.receive(event)).then((unlisten) => {
      if (mounted) stop = unlisten;
      else unlisten();
    });
    return () => {
      mounted = false;
      stop?.();
    };
  }, [agents, look, refreshPrograms]);

  /** The programs a session can count on when it starts. */
  const usablePrograms = useCallback(async () => {
    await looked.current;
    return installed.current.filter(
      (kind) => programsRef.current.find((p) => p.kind === kind)?.signedIn !== false
    );
  }, []);

  const send = useCallback(
    async (tabId: string, agent: Subagent, message: string, from: "lead" | "user") => {
      const file = latest.current.tabsRef.current.find((t) => t.id === tabId)?.ompState.sessionFile;
      // One of an earlier start of the app only has its saved chat
      const saved =
        agents.has(tabId, agent.id) || !file
          ? []
          : ((await readSessionAgent(file, agent.id)) as Raw[]).map((r) => r.message as Raw);
      await agents.message(tabId, agent, message, from, saved);
    },
    [agents]
  );

  const runTool = useCallback(
    async (
      tabId: string,
      name: string,
      args: Raw,
      toolCallId: string | undefined,
      wanted: () => boolean
    ): Promise<string> => {
      const tab = latest.current.tabsRef.current.find((t) => t.id === tabId);
      if (!tab) throw new Error("The session is closed.");
      const all = () => [...agents.list(tabId), ...tab.subagents.filter((a) => !agents.has(tabId, a.id))];
      if (name === "local_agent") {
        const jobOf = () =>
          localJob(args, {
            team: tab.team,
            installed: installed.current,
            programs: programsRef.current,
            agents: all(),
            thinking: tab.ompState.configuredThinkingLevel ?? tab.ompState.thinkingLevel,
          });
        let job: LocalJob;
        try {
          job = jobOf();
        } catch (err) {
          // The user may have signed in since it was asked, or the network was down
          const out = programsRef.current.filter((p) => !p.signedIn).map((p) => p.kind);
          if (out.length === 0) throw err;
          await Promise.all(out.map(ask));
          if (!wanted()) throw new Error("The call was cancelled.");
          job = jobOf();
        }
        agents.start(tabId, { ...job, toolCallId });
        return `Started \`${job.id}\` on ${job.model} in ${PROGRAM_LABELS[job.kind]}. To the user it is called ${agentTitle({ id: job.id, local: true })}. It works in the background and its report arrives by itself as a message.`;
      }
      const known = all();
      const id = typeof args.id === "string" ? args.id.trim().replace(/^agent:\/\//, "") : "";
      // Leads also use the name the user sees
      const named = (name: (a: Subagent) => string) =>
        known.find((a) => a.local && name(a).toLowerCase() === id.toLowerCase());
      const agent = named((a) => a.id) ?? named(agentTitle);
      if (!agent) {
        const ids = known.filter((a) => a.local).map((a) => a.id);
        throw new Error(
          `No agent \`${id}\` was started with \`local_agent\`. ${ids.length > 0 ? `There are: ${ids.join(", ")}.` : "There are none."}`
        );
      }
      if (name === "local_agent_stop") {
        return agents.stop(tabId, agent.id, true) ? `Stopped \`${agent.id}\`.` : `\`${agent.id}\` had already finished.`;
      }
      const message = typeof args.message === "string" ? args.message.trim() : "";
      if (!message) throw new Error("`message` is empty.");
      const working = isRunning(agent);
      await send(tabId, agent, message, "lead");
      return working
        ? `Told \`${agent.id}\`, which is still working. Its report arrives by itself.`
        : `\`${agent.id}\` goes on with it. Its new report arrives by itself.`;
    },
    [agents, ask, send]
  );

  /** Carries out a tool call of the lead that omp hands to the app. */
  const onToolCall = useCallback(
    async (tabId: string, ev: Raw) => {
      let content: ToolContent[];
      let isError = false;
      const era = agents.era(tabId);
      openCalls.current.add(ev.id);
      try {
        const name = String(ev.toolName);
        const args = (ev.arguments ?? {}) as Raw;
        const wanted = () => openCalls.current.has(ev.id) && agents.era(tabId) === era;
        if (isBrowserTool(name)) {
          content = await latest.current.runBrowserTool(tabId, name, args, wanted);
        } else {
          const callId = typeof ev.toolCallId === "string" ? ev.toolCallId : undefined;
          content = [{ type: "text", text: await runTool(tabId, name, args, callId, wanted) }];
        }
      } catch (err) {
        content = [{ type: "text", text: errorText(err) }];
        isError = true;
      } finally {
        openCalls.current.delete(ev.id);
      }
      await latest.current
        .sendRawRpc(tabId, { type: "host_tool_result", id: ev.id, result: { content }, isError })
        .catch(() => {});
    },
    [agents, runTool]
  );

  /** omp gave up a tool call, such as when the lead was stopped. */
  const cancelCall = useCallback((callId: unknown) => void openCalls.current.delete(callId), []);

  /** The chat of one of these agents, or null for one of omp's own. */
  const transcript = useCallback(
    async (tabId: string, agentId: string): Promise<AgentTranscript | null> => {
      const entries = agents.transcript(tabId, agentId);
      if (entries) return { entries, nextByte: 0, reset: true };
      const tab = latest.current.tabsRef.current.find((t) => t.id === tabId);
      if (!tab?.subagents.find((a) => a.id === agentId)?.local) return null;
      if (!tab.ompState.sessionFile) return { entries: [], nextByte: 0, reset: true };
      const saved = await readSessionAgent(tab.ompState.sessionFile, agentId);
      return { entries: saved, nextByte: 0, reset: true };
    },
    [agents]
  );

  return {
    agents,
    programs,
    refreshPrograms,
    usablePrograms,
    registerTools,
    updateTools,
    onToolCall,
    cancelCall,
    takeBack,
    reportRead,
    transcript,
    send,
  };
}
