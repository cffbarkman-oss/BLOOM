/**
 * The host of the live marketplace: it joins a running feed, a marketplace and the clocks into one `LiveMarketSource`.
 *
 *   const live = new LiveProjectionFeed({ network: "devnet" });                       // @bark/projection
 *   const service = new MarketService({ live: { network: "devnet", feed: live, rows: liveMarketRows }, ... });
 *   const replay = putStoredEventsBack(live);                                         // the host's own store
 *   const feed = startMultiMarketFeed({ confirmQuietMarkets: true, ... });            // @bark/indexer
 *   const chainClock = createLiveClock({ feed, markets: everyMarketOfTheFeed, ... }); // @bark/indexer
 *   const host = startLiveDiscoveryHost({ service, feed, chainClock, replay, clock, maxAgeSeconds: 60 });
 *   createServer({ now: clock, market: { ..., live: host.source } });
 *
 * What a client then reads at GET /market/discovery:
 * - "unavailable" until the replay has ended and the feed has confirmed something for the first time. The tokens known by
 *   then can be old or incomplete, and nobody can say how old. After a failed replay it stays that way.
 * - "live" while the feed confirms every one of its markets, and the last proof is at most `maxAgeSeconds` old.
 * - "stale" in every other case, with the last good list and its time. A market is then behind, has failed or is
 *   connecting again. Or the feed or this host has stopped, or no newer proof has come in time.
 * When the feed or the marketplace gives an error, that one request is answered with "unavailable".
 *
 * The list is not dated by the request. Its time is the last second for which the chain clock has proven that all of
 * its trades are in. So a feed that hangs without a word turns stale as well, because its proof gets old.
 *
 * Choosing the age limit. With the defaults of that feed, a quiet market gets a new proof about every 30 seconds. Mostly
 * because of finality, a proof is some 20 seconds old when it comes. It gets up to 55 seconds old before the next one. So a
 * limit of 60 seconds suits it. A shorter one calls a healthy quiet market stale.
 *
 * No error text leaves this module, because an error of a provider can hold its URL with a key. `onFailure` hears which
 * input failed. The feed and the chain clock report the cause to their own `onFailure`.
 *
 * The network is that of the marketplace: devnet or localnet. This module names no provider and opens no connection. It
 * keeps one time in process memory. `source.feed` also fits the live search and the live watchlists over the same feed.
 */
import type { MarketService } from "@bark/market";
import type { LiveFeedReport, LiveMarketSource } from "./server-live-market-portfolio.js";

/** `MultiMarketFeed` of @bark/indexer satisfies it. It has to run with `confirmQuietMarkets`, or nothing is ever live. */
export interface LiveDiscoveryFeed {
  status(): {
    /** Only "running" is alive. */
    readonly phase: string;
    /** `confirmed` is null for a market that the feed does not vouch for now. */
    readonly markets: readonly { readonly confirmed: { readonly to: number } | null }[];
  };
}

/** `LiveClock` of @bark/indexer satisfies it. It must speak for every market of the feed. */
export interface LiveDiscoveryChainClock {
  /** The seconds of which every trade is committed, in Unix seconds. Null without proof. */
  read(): Promise<{ readonly throughSeconds: number } | null>;
}

/** - `replay`: the stored events did not all come back, so the marketplace stays unavailable.
 * - `confirmation`: a chain clock or host clock could not be read. The list gets older until one can.
 * - `feed`: the feed could not say how it is. One request got no list. */
export type LiveDiscoveryFailure = "replay" | "confirmation" | "feed";

export interface LiveDiscoveryHostOptions {
  /** A `MarketService` with a live source. It must read the model that `feed` fills. Stop this host before you close it.
   * A closed marketplace gets no news, and does not say so. */
  readonly service: LiveMarketSource["service"] & Pick<MarketService, "liveNetwork">;
  readonly feed: LiveDiscoveryFeed;
  readonly chainClock: LiveDiscoveryChainClock;
  /** Settles once the stored events of earlier runs are back in the model. `Promise.resolve()` if there is no store. */
  readonly replay: Promise<unknown>;
  /** The server's own clock (`ServerOptions.now`), in Unix seconds. No proof is dated later than this clock. */
  readonly clock: () => number;
  /** Host policy. A list of exactly this age is still live. One second more and it is stale. */
  readonly maxAgeSeconds: number;
  /** The wait between an answer of the chain clock and the next question, which can cost it an RPC read. 5 seconds by default. */
  readonly refreshMs?: number;
  /** What it throws is ignored. */
  readonly onFailure?: (failure: LiveDiscoveryFailure) => void;
  /** Injected for tests. The default uses setTimeout, and does not keep the process alive. */
  readonly timers?: { set(run: () => void, ms: number): unknown; clear(timer: unknown): void };
}

export interface LiveDiscoveryHost {
  /** For `MarketOptions.live`. */
  readonly source: LiveMarketSource;
  /** Ends the questions to the chain clock. From then on the list is stale at best. It stops neither feed nor marketplace. */
  stop(): void;
}

const LONGEST_TIMER_MS = 2_147_483_647;
const SYSTEM_TIMERS: NonNullable<LiveDiscoveryHostOptions["timers"]> = {
  set: (run, ms) => setTimeout(run, ms).unref(),
  clear: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

const isTime = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
const isWithin = (value: number, most: number): boolean => Number.isSafeInteger(value) && value >= 1 && value <= most;

/** Whether the feed vouches for all of its markets now. A feed without markets vouches for nothing. */
function confirmsAll({ phase, markets }: ReturnType<LiveDiscoveryFeed["status"]>): boolean {
  return phase === "running" && markets.length > 0 && [...markets].every(({ confirmed }) => typeof confirmed?.to === "number");
}

/** Bad options throw at once, before the first question to the chain clock. */
export function startLiveDiscoveryHost(options: LiveDiscoveryHostOptions): LiveDiscoveryHost {
  const { service, feed, chainClock, replay, clock, maxAgeSeconds, onFailure, timers = SYSTEM_TIMERS } = options;
  const { refreshMs = 5_000 } = options;
  const { liveNetwork } = service;
  if (liveNetwork !== "devnet" && liveNetwork !== "localnet")
    throw new TypeError("Only a live marketplace of devnet or localnet can be served as live");
  if (!isWithin(maxAgeSeconds, Number.MAX_SAFE_INTEGER))
    throw new RangeError("maxAgeSeconds must be a positive number of whole seconds");
  if (!isWithin(refreshMs, Math.min(maxAgeSeconds * 1_000, LONGEST_TIMER_MS)))
    throw new RangeError("refreshMs must be a positive whole number, and not longer than the age limit");

  let replayed = false;
  let stopped = false;
  /** Every trade up to this second is in the marketplace. Null before the first proof. It never goes back. */
  let provenAt: number | null = null;
  let timer: unknown;

  const tell = (failure: LiveDiscoveryFailure): void => {
    try {
      void Promise.resolve(onFailure?.(failure)).catch(() => {});
    } catch {
      // An observer that fails must not end the host.
    }
  };

  const follow = async (): Promise<void> => {
    try {
      // Read before the question. If the feed dies during a slow answer, the proof is not dated later than the feed.
      const asked = Math.floor(clock());
      const claim = await chainClock.read();
      if (claim !== null) {
        const { throughSeconds } = claim;
        if (!isTime(throughSeconds) || !isTime(asked)) throw new RangeError("not a time in whole seconds");
        provenAt = Math.max(provenAt ?? 0, Math.min(throughSeconds, asked));
      }
    } catch {
      tell("confirmation");
    }
    if (!stopped) timer = timers.set(() => void follow(), refreshMs);
  };

  replay.then(() => { replayed = true; }, () => { tell("replay"); });
  void follow();

  const report = (): LiveFeedReport => {
    if (!replayed || provenAt === null) return { status: "unavailable" };
    let isLive: boolean;
    try {
      isLive = !stopped && confirmsAll(feed.status());
    } catch {
      tell("feed");
      throw new Error("The live feed could not be read");
    }
    // The age is judged by the reader of this report, so that one place holds the limit.
    return { status: isLive ? "live" : "stale", synthetic: false, observedAt: provenAt };
  };
  return Object.freeze({
    source: Object.freeze({ network: `solana-${liveNetwork}` as const, maxAgeSeconds, service, feed: report }),
    stop() {
      stopped = true;
      timers.clear(timer);
    },
  });
}
