/** Browser client for the trade stream: one SSE connection, plus page reads only when trades were missed.
 *
 * There is no polling fallback: a refused stream ends as `refused`, and the UI offers a manual reload.
 * In memory it keeps one unfinished frame, at most HELD_LIMIT held trades, about as many ids, the pages
 * of one catch-up, and the first page's ids until the stream is known to reach them. The trades
 * themselves live in the caller's store.
 *
 * Every connection must begin with a `hello`. On a resumed one, the `id:` of that hello is the position
 * the stream continues from. Only the exact id that was sent proves the resume. After another id or none,
 * trades may be missing, so one catch-up runs. A proxy that drops Last-Event-ID causes exactly that.
 *
 * Known limits: a trade stored late at an older chain position stays missing until a full reload, and
 * a held older version of a trade can show briefly before its newer frame arrives. */
import { catchUpDelayMs, failuresAfter, reconnectDelayMs } from "./reconnect-delay.js";
import { createSseFramer, type SseFrame } from "./sse-frames.js";

const PAGE_LIMIT = 3, HELD_LIMIT = 2_000, SILENT_MS = 15_000, MAX_FRAME_LENGTH = 65_536;
const FINAL_REFUSALS: readonly number[] = [401, 403, 404, 501];

/** The same status can be reported twice in a row. */
export type TradeFeedStatus =
  | { readonly kind: "connecting" | "catching-up" | "stopped" }
  /** Connected and caught up; it says nothing about finality.
   * incomplete: older trades are missing between two loaded ranges. The UI must say so. */
  | { readonly kind: "live"; readonly incomplete: boolean }
  | { readonly kind: "waiting"; readonly retryInMs: number }
  | { readonly kind: "refused"; readonly status: number };
export type TradePage<T> =
  | { readonly items: readonly T[]; readonly nextCursor?: string; readonly stale?: true }
  | { readonly retryAfterSeconds: number };
export interface TradeStreamOptions<T extends { readonly id: string }> {
  /** Must reject once `signal` aborts, as `fetch` does. */
  connect(lastEventId: string | undefined, signal: AbortSignal): Promise<Response>;
  /** Newest first. Must settle within a bounded time, because live trades are held while it runs. */
  page(cursor: string | undefined, signal: AbortSignal): Promise<TradePage<T>>;
  /** Parses and checks one trade; throws when it is invalid. */
  read(data: string): T;
  /** Whether a trade with this id was applied. Expected to be false for every id at the start. */
  holds(id: string): boolean;
  /** Upserts by id. Must not throw. */
  apply(trades: readonly T[]): void;
  /** Must not throw. */
  status(status: TradeFeedStatus): void;
  /** Resolves early on abort and never rejects. */
  wait?(ms: number, signal: AbortSignal): Promise<void>;
  random?(): number;
  nowMs?(): number;
}
interface Ended {
  readonly streamedMs: number; readonly planned: boolean;
  readonly refused?: number | undefined; readonly retryAfterSeconds?: number | undefined;
}

/** Waits, or returns early when `signal` aborts. */
export const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done) => {
  if (signal.aborted) { done(); return; }
  const end = (): void => { clearTimeout(timer); signal.removeEventListener("abort", end); done(); };
  const timer = setTimeout(end, ms);
  signal.addEventListener("abort", end, { once: true });
});
const noIds = (): Record<string, true> => Object.create(null) as Record<string, true>;

/** Starts at once and runs until `stop()` or a refusal. */
export function startTradeStream<T extends { readonly id: string }>(options: TradeStreamOptions<T>): { stop(): void } {
  const random = (): number => options.random?.() ?? Math.random();
  const nowMs = (): number => options.nowMs?.() ?? performance.now();
  const wait = (ms: number): Promise<void> => options.wait?.(ms, halt.signal) ?? pause(ms, halt.signal);
  const halt = new AbortController();
  let lastId: string | undefined;                     // applied up to here, or covered by `due`
  let retryMs: number | undefined;
  let open = false, due = true, reading = false, incomplete = false;
  let based = false;                                  // a range is loaded that the next read must join
  let held: T[] | null = null;                        // arrived while a page was in flight
  let recent = noIds(), recentCount = 0;              // applied while a catch-up was owed
  let split = false;                                  // the stream dropped after live trades
  // The first page can be ahead of a slow stream, with trades still to come below it. Its ids stay
  // here until the stream reaches them, because a gap before that leaves a hole under the page.
  let loose: Record<string, true> | undefined;
  let streamed = false;                               // a live trade was applied, maybe below that page
  let strict = false;                                 // a gap followed such a trade: `loose` joins nothing

  const say = (status: TradeFeedStatus): void => { if (!halt.signal.aborted) options.status(status); };
  const put = (trades: readonly T[]): void => {
    if (!halt.signal.aborted && trades.length > 0) options.apply(trades);
  };
  const report = (): void => {
    if (open) say(due || reading ? { kind: "catching-up" } : { kind: "live", incomplete });
  };

  /** Before the first page: whether live trades arrived already. */
  const hasLive = (): boolean => recentCount > 0 || (held !== null && held.length > 0);
  /** Trades are missing from here on. */
  const miss = (): void => {
    due = true;
    if (streamed || (held !== null && held.length > 0)) strict = true;
    if (based || !hasLive()) return;
    // Live trades came before the first page did. They are now the range below the gap.
    based = true;
    recent = noIds(); recentCount = 0;
    if (held !== null) { put(held); held = []; }      // the page they waited for will be dropped
  };

  const take = (trades: readonly T[]): void => {
    if (held !== null) {
      if (held.length + trades.length > HELD_LIMIT) { held = []; miss(); }   // the next read covers them
      else held.push(...trades);
      return;
    }
    if ((due || reading) && recentCount <= HELD_LIMIT) {
      for (const { id } of trades) { recent[id] = true; recentCount += 1; }
    }
    if (trades.length > 0) streamed = true;
    if (!due && trades.some(({ id }) => loose?.[id] === true)) loose = undefined;
    put(trades);
  };

  /** null when done; otherwise Retry-After in seconds, or 0. */
  const readPages = async (): Promise<number | null> => {
    const found: T[] = [];
    const first = !based;                             // the first load has nothing to join
    const barred = strict ? loose : undefined;        // a gap during this read is for the next one
    split = false;
    let cursor: string | undefined, joined = false;
    for (let n = 0; n < (first ? 1 : PAGE_LIMIT) && !joined; n += 1) {
      const page = await options.page(cursor, halt.signal);
      if (!("items" in page)) return page.retryAfterSeconds;
      if (page.stale === true) return 0;
      found.push(...page.items);
      cursor = page.nextCursor;
      // A row from after the gap proves nothing about it.
      joined = cursor === undefined || (recentCount <= HELD_LIMIT
        && page.items.some(({ id }) => recent[id] !== true && barred?.[id] !== true && options.holds(id)));
    }
    // The stream broke during the first load, after live trades. The page may end above them, with
    // the missed trades in between, so it is dropped and read again.
    if (first && (based || split)) return 0;
    if (!first && !joined) incomplete = true;
    if (first) loose = noIds();
    // Settled: joined below the first page, the whole history, already incomplete, or the stream is in it.
    if (barred !== undefined || cursor === undefined || (!first && !joined)
      || found.some(({ id }) => recent[id] === true)) loose = undefined;
    else if (loose !== undefined) for (const { id } of found) loose[id] = true;
    put(found);
    based = true;
    return null;
  };

  const catchUp = async (): Promise<void> => {
    if (reading) return;                              // the running one repeats while `due`
    reading = true;
    let failures = 0, after: number | undefined;
    while (due && open && !halt.signal.aborted) {
      report();
      await wait(failures === 0 ? catchUpDelayMs(!based, undefined, random)
        : reconnectDelayMs({ failures, retryAfterSeconds: after }, random));
      if (!open || halt.signal.aborted) break;
      due = false;                                    // a gap from here on owes another read
      held = [];
      let result: number | null = 0;
      try { result = await readPages(); } catch { /* still owed */ }
      const late: readonly T[] = held;
      held = null;
      if (result === null) failures = 0;
      else { due = true; failures += 1; after = result; }
      take(late);                                     // newer than the page, so applied after it
    }
    reading = false;
    if (!due) { recent = noIds(); recentCount = 0; }
    report();
  };
  const owe = (): void => { miss(); void catchUp(); };

  const attempt = async (): Promise<Ended> => {
    const link = new AbortController();
    const signal = AbortSignal.any([halt.signal, link.signal]);
    const sentId = lastId;
    let openedAt = -1, planned = false, greeted = false;
    let quiet = setTimeout(() => { link.abort(); }, SILENT_MS);
    signal.addEventListener("abort", () => { clearTimeout(quiet); }, { once: true });
    let batch: T[] = [], reached = lastId;
    const flush = (): void => { const now = batch; batch = []; take(now); lastId = reached; };
    const onFrame = (frame: SseFrame): void => {
      if (frame.event === "hello") {
        open = true; openedAt = nowMs(); greeted = true;
        // Started fresh, or nothing proves that the server continues where this feed stopped.
        if (sentId === undefined || frame.id !== sentId) owe();
        else if (due) void catchUp();
      } else if (frame.event === "trade") {
        // An unreadable trade is a gap. Replaying it would fail forever.
        try { batch.push(options.read(frame.data ?? "")); } catch { flush(); owe(); }
      } else if (frame.event === "gap" || frame.event === "resync") { flush(); owe(); }
      else if (frame.event === "bye") planned = true;
      // An empty id clears the position; the next connection starts fresh.
      if (frame.id !== undefined) reached = frame.id === "" ? undefined : frame.id;
    };
    try {
      const response = await options.connect(sentId, signal);
      const type = response.headers.get("content-type") ?? "";
      if (!response.ok || response.body === null || !type.startsWith("text/event-stream")) {
        void response.body?.cancel().catch(() => undefined);
        const asked = response.headers.get("retry-after") ?? "";
        return { streamedMs: 0, planned: false,
          refused: FINAL_REFUSALS.includes(response.status) ? response.status : undefined,
          retryAfterSeconds: /^[0-9]{1,9}$/.test(asked) ? Number(asked) : undefined };
      }
      const framer = createSseFramer(onFrame, MAX_FRAME_LENGTH);
      const reader = response.body.pipeThrough(new TextDecoderStream(), { signal }).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done || signal.aborted) break;
        clearTimeout(quiet);
        quiet = setTimeout(() => { link.abort(); }, SILENT_MS);
        const fits = framer.push(value);
        retryMs = framer.retryMs() ?? retryMs;
        flush();
        if (!fits) { lastId = undefined; miss(); break; }       // start fresh, never replay it
        // After the whole chunk, because a gap right behind the hello must not show as live first.
        if (greeted) { greeted = false; report(); }
      }
    } catch { /* dropped, silent or stopped */ } finally {
      clearTimeout(quiet);
      link.abort();
      open = false;
      if (hasLive()) split = true;
    }
    return { streamedMs: openedAt < 0 ? 0 : nowMs() - openedAt, planned };
  };

  const run = async (): Promise<void> => {
    let failures = 0;
    while (!halt.signal.aborted) {
      say({ kind: "connecting" });
      if (halt.signal.aborted) return;                // stopped by that status call
      const ended = await attempt();
      if (ended.refused !== undefined) { say({ kind: "refused", status: ended.refused }); return; }
      failures = failuresAfter(failures, ended);
      const retryInMs = reconnectDelayMs(
        { failures, serverRetryMs: retryMs, retryAfterSeconds: ended.retryAfterSeconds }, random);
      say({ kind: "waiting", retryInMs });
      await wait(retryInMs);
    }
  };
  void run();
  return {
    stop() {
      if (halt.signal.aborted) return;
      halt.abort();
      options.status({ kind: "stopped" });
    },
  };
}
