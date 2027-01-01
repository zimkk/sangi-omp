import { rememberImages } from "./historyImages";
import { hydrateHistoryMessages } from "./ompProtocol";
import type { ChatEntry } from "../types/omp";

type Page = { messages: unknown[]; totalMessages: number; nextCursor?: string };
type Request = (command: Record<string, unknown>) => Promise<Page>;

export class HistoryBusy extends Error {}

/** Pages share one host journal across tabs. Let the window consume each reply
 * before another tab can request its next one. A new engine gets a new key. */
export class HistoryReader {
  private pending = new WeakMap<object, Promise<ChatEntry[]>>();
  private tail = Promise.resolve();

  load(engine: object, request: Request, current: () => boolean) {
    const existing = this.pending.get(engine);
    if (existing) return existing;
    const result = this.read(request, current).finally(() => this.pending.delete(engine));
    this.pending.set(engine, result);
    return result;
  }

  private async read(request: Request, current: () => boolean) {
    const check = () => {
      if (!current()) throw new Error("Session changed while loading history");
    };
    const send = (command: Record<string, unknown>) => {
      const page = this.tail.then(() => { check(); return request(command); });
      this.tail = page.then(() => {}, () => {});
      return page;
    };
    for (let attempt = 0; ; attempt++) {
      const messages: unknown[] = [];
      let cursor: string | undefined;
      let total: number | undefined;
      try {
        do {
          const page: Page = await send({ type: "get_messages_page", cursor });
          check();
          total ??= page.totalMessages;
          if (!Array.isArray(page.messages) || !Number.isSafeInteger(total) ||
              total !== page.totalMessages || messages.length + page.messages.length > total ||
              (page.nextCursor !== undefined && (!page.messages.length ||
                typeof page.nextCursor !== "string" || !page.nextCursor || page.nextCursor === cursor))) {
            throw new Error("Invalid history page from OMP");
          }
          messages.push(...page.messages);
          cursor = page.nextCursor;
        } while (cursor !== undefined);
        if (messages.length !== total) throw new Error("OMP returned incomplete history");
        // Tool calls and their results can straddle page boundaries.
        return rememberImages(hydrateHistoryMessages(messages));
      } catch (err) {
        check();
        const reason = err instanceof Error ? err.message : String(err);
        if (reason === "RPC message cursor is stale" && !attempt) continue;
        if (reason === "Cannot page messages while the session is changing") throw new HistoryBusy(reason);
        // Only old engines explicitly rejecting the command get the legacy path.
        if (!cursor && reason === "Unknown command: get_messages_page") {
          const legacy = await send({ type: "get_messages" });
          check();
          return hydrateHistoryMessages(legacy.messages);
        }
        throw err;
      }
    }
  }
}
