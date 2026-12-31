/**
 * Live chain clock: the seconds of which the host has committed every trade.
 *
 * A chart cuts its bars by block time. The multi-market feed confirms slots. `createLiveClock` turns those slots into
 * seconds, for one market or for several that share a chart. Each `read` gives a claim. Without proof it gives null.
 * The feed has to run with `confirmQuietMarkets`, or else nothing is ever proven.
 *
 * The proof. The feed says that every trade from slot A to slot B is committed. Block times on one chain never go
 * back. So a trade above slot B can still come in the second of B, but never in an earlier one. That is why the claim
 * ends one second before the block time of B. A trade below slot A can be missing, and it can share the second of A.
 * That is why the claim starts one second after the block time of A. When A has no block time, the first B that has
 * one takes its place, and the first claim comes a little later.
 *
 * No claim. `read` gives null while any of the markets is not confirmed: it is behind, has failed, was removed or was
 * never watched. The same holds when the slot was skipped, when its time cannot be read, and when the feed has taken
 * its word back during that read. An event that waits for its commit holds the confirmed slots back, and so the claim.
 *
 * The end of a claim never goes back. A lower block time, or a lower slot after a restart of a market, gives null until
 * the proof has reached the last claim again. A false time from far ahead would then silence the clock for good. For
 * that reason a block time is refused when it is more than a minute ahead of the wall clock.
 *
 * For the host:
 * - Call `read` about once a second, or whenever the status has changed. After a claim, an unchanged status costs no
 *   further read. A slot whose time is still missing is asked for again.
 * - Calls that overlap share one answer. However slow the node is, a clock has at most two reads open. The
 *   `maxConcurrentReads` of the feed does not count them.
 * - The `clock` message of a live chart takes `throughSeconds`. `fromSeconds` can jump past the end of the last claim. The
 *   seconds in between are not proven, so report them as a gap first.
 * - The two limits of the confirmation hold here too: see "Confirmation" in indexer-multi-market-feed.ts. When a node
 *   breaks its word, a trade can still turn up in a claimed second. The feed then marks its batch `late`.
 *
 * It keeps a few numbers in process memory. Nothing here signs or sends.
 */

import { createPortCalls, type LiveDevnetTimers } from "./indexer-live-devnet.js";
import type { MultiMarketFailure, MultiMarketFeed } from "./indexer-multi-market-feed.js";

export interface LiveClockEndpoint {
  /** The id that this endpoint has in the feed. */
  readonly id: string;
  readonly rpc: {
    /** The block time of a finalized slot, in Unix seconds. Null when the slot was skipped or has no known time. */
    getBlockTime(slot: number, signal: AbortSignal): Promise<number | null>;
  };
}

/** Every trade of the markets in these seconds has been committed. Block times in Unix seconds, both ends included. */
export interface LiveClockClaim {
  readonly fromSeconds: number;
  /** Never lower than in an earlier claim of the same clock. */
  readonly throughSeconds: number;
}

export interface LiveClockOptions {
  readonly feed: Pick<MultiMarketFeed, "status">;
  /** The addresses that a claim speaks for, at least one. A claim needs proof for each of them. */
  readonly markets: readonly string[];
  /** Those of the feed. The clock asks the one that a market uses, because the feed has verified its cluster. */
  readonly endpoints: readonly LiveClockEndpoint[];
  /** Hears of every block time that could not be read. What it throws is ignored. */
  readonly onFailure?: (failure: MultiMarketFailure) => void;
  /** Longest wait for one block time. 15 seconds by default. */
  readonly requestTimeoutMs?: number;
  /** An abort ends the clock: it gives up open reads, and every later answer is null. */
  readonly signal?: AbortSignal;
  readonly timers?: LiveDevnetTimers;
  /** The wall clock in Unix seconds. The system clock by default. */
  readonly nowSeconds?: () => number;
}

export interface LiveClock {
  read(): Promise<LiveClockClaim | null>;
}

/** The slots confirmed for every market, and the endpoint to ask for their times. */
interface ConfirmedSlots {
  readonly from: number;
  readonly to: number;
  readonly endpoint: string | null;
}

interface SlotSeconds {
  readonly slot: number;
  readonly seconds: number;
}

/** Validators vote on block times, so at times these run a little ahead of the wall clock. */
const MAX_AHEAD_SECONDS = 60;
const LONGEST_TIMER_MS = 2_147_483_647;

/** Bad options throw at once. The clock itself starts nothing: it reads only when it is asked. */
export function createLiveClock(options: LiveClockOptions): LiveClock {
  const {
    feed, markets, endpoints, onFailure, timers,
    requestTimeoutMs = 15_000, signal = new AbortController().signal, nowSeconds = () => Date.now() / 1_000,
  } = options;
  if (typeof feed?.status !== "function") throw new TypeError("feed must have a status");
  if (!Array.isArray(markets) || markets.length === 0) throw new TypeError("markets must name at least one address");
  if (!Array.isArray(endpoints)) throw new TypeError("endpoints must be a list");
  if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs < 1 || requestTimeoutMs > LONGEST_TIMER_MS) {
    throw new RangeError("requestTimeoutMs must be an integer from 1 to " + LONGEST_TIMER_MS);
  }
  const watched: readonly string[] = [...markets];
  // Read once. A later change to the options cannot bring in a node that the feed has not verified.
  const ports = endpoints.map((endpoint: LiveClockEndpoint) => {
    const { id, rpc } = endpoint;
    const getBlockTime = rpc?.getBlockTime;
    if (typeof getBlockTime !== "function") throw new TypeError("every endpoint needs getBlockTime");
    return { id, getBlockTime: getBlockTime.bind(rpc) };
  });
  const { request } = createPortCalls(requestTimeoutMs, timers);
  /** The lowest confirmed slot with a known time. Claims start behind it. */
  let start: SlotSeconds | null = null;
  /** The last slot that gave a time. It saves a read while the status stands still. */
  let latest: SlotSeconds | null = null;
  /** The end of the last claim. */
  let claimedSeconds = -1;
  /** The answer that is being worked out. */
  let running: Promise<LiveClockClaim | null> | null = null;

  function confirmedSlots(): ConfirmedSlots | null {
    const { markets: known } = feed.status();
    let [from, to] = [0, Infinity];
    let endpoint: string | null = null;
    for (const address of watched) {
      const market = known.find((other) => other.address === address);
      const confirmed = market?.confirmed ?? null;
      if (market === undefined || confirmed === null) return null;
      from = Math.max(from, confirmed.from);
      to = Math.min(to, confirmed.to);
      endpoint ??= market.feed.endpoint;
    }
    return from <= to ? { from, to, endpoint } : null;
  }

  function report(endpoint: string | null, error: unknown): void {
    try {
      const failure: MultiMarketFailure = { market: null, code: "read-failed", endpoint, cause: (error as Error).cause ?? error };
      void Promise.resolve(onFailure?.(Object.freeze(failure))).catch(() => {});
    } catch {
      // An observer that fails must not end the clock.
    }
  }

  /** The block time of a slot. Null when there is none to rely on. */
  async function secondsOf(slot: number, endpoint: string | null): Promise<number | null> {
    for (const known of [start, latest]) if (known?.slot === slot) return known.seconds;
    try {
      const port = ports.find((other) => other.id === endpoint);
      if (port === undefined) throw new Error("the clock does not have the endpoint of the feed");
      const seconds: unknown = await request("read-failed", signal, (own) => port.getBlockTime(slot, own));
      if (seconds === null) return null;
      if (typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds < 0) throw new Error("the reply is not a block time");
      if (!(seconds <= nowSeconds() + MAX_AHEAD_SECONDS)) throw new Error("the block time is ahead of the wall clock");
      return seconds;
    } catch (error) {
      if (!signal.aborted) report(endpoint, error);
      return null;
    }
  }

  async function claim(): Promise<LiveClockClaim | null> {
    const slots = signal.aborted ? null : confirmedSlots();
    if (slots === null) return null;
    const { from, to, endpoint } = slots;
    const needsStart = start === null || start.slot < from;
    const [first, last] = await Promise.all([needsStart ? secondsOf(from, endpoint) : null, secondsOf(to, endpoint)]);
    // The feed can take its word back during a read.
    const now = confirmedSlots();
    if (last === null || now === null || now.from !== from || now.to < to) return null;
    latest = { slot: to, seconds: last };
    if (start === null || start.slot < from) start = first === null ? latest : { slot: from, seconds: first };
    const [fromSeconds, throughSeconds] = [start.seconds + 1, last - 1];
    if (throughSeconds < fromSeconds || throughSeconds < claimedSeconds) return null;
    claimedSeconds = throughSeconds;
    return Object.freeze({ fromSeconds, throughSeconds });
  }

  return {
    read() {
      running ??= claim().finally(() => void (running = null));
      return running;
    },
  };
}
