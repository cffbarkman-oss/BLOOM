/**
 * Multi-market devnet feed: many markets in, one ordered event stream out.
 *
 * `startMultiMarketFeed` runs one `startLiveDevnetFeed` per market, so every market has its own subscription,
 * backfill, retries and checkpoint. Markets come and go while it runs. A market is one address: a pool, a
 * bonding curve or a program. The host injects the same read-only ports as for a single feed, plus `getSlot`.
 *
 * Order. An event leaves as soon as every market is complete up to its slot. A batch or a listing proves that
 * for the market it belongs to, unless the listing lacks the market's own checkpoint: that node has fallen behind.
 * A quiet market has neither, so the feed asks the node for its newest finalized slot and then lists that market
 * again. This happens only while an event waits for it. So a quiet stream costs nothing extra, and a busy one costs
 * a listing or two per market each time it moves on. A longer `marketLimits.roundIntervalMs` trades speed for
 * fewer reads.
 *
 * `through` in a batch is the frontier: all markets are complete up to that slot, except those in `behind` and
 * the reported gaps. An event at or below an earlier frontier has already missed its place. It is delivered at
 * once in a batch marked `late`. That happens when a market was added later, came back from an outage, or was
 * listed by a lagging node. The stream waits for a market that is stuck for at most `maxStallMs`, and for
 * several of them at the same time. Then it goes on, names them in `behind`, and waits for each again once it
 * makes progress.
 *
 * Market order. With `order: "markets"` no market waits for another, which suits a host that needs each trade fast and
 * keeps every market apart. The batch that has waited longest leaves first, and it leaves in full. So a busy market
 * cannot starve another. A batch holds what one market delivered, in that market's order. The order never needs the
 * newest slot here. It claims nothing across markets: there is no frontier, and `through` is null. A new market is in
 * `behind` until a round has ended in full: all that its listing showed is committed. Such a listing speaks for the
 * market for `idleMs + maxStallMs`. After that, or when its feed fails, the market is in `behind` again. A quiet
 * market lists itself every `idleMs`, so it stays out of there. Once a listing has lacked an announced trade, no later
 * round counts until the checkpoint has reached that trade, also when it has become a gap by then. Three limits remain.
 * A node that stands still and announces nothing looks like a quiet market. A false announcement looks like a node that
 * stands still: it keeps even a healthy market in `behind`, as a rule until the next trade there. And markets share
 * the reads: one whose reads hang keeps its turns until `requestTimeoutMs`.
 *
 * Confirmation. A quiet market delivers nothing. So its last trade does not tell how far it has been checked. With
 * `confirmQuietMarkets` its status does, in both orders: `confirmed` names the slots of which every trade is committed.
 * The proof takes two reads of one endpoint: the newest finalized slot, and then a listing whose round ends in full. The
 * slot is asked for every `idleMs`, just before the next listing of a quiet market. That listing is due anyway. So this
 * never adds or delays one. A failed or older answer moves nothing. An announced trade that no listing shows stops the
 * confirmation in both orders, by the rule above for `behind`. Two limits remain. The nodes behind one endpoint may
 * be up to `settleSlots` apart, but no more. And a trade that a decoder drops without a word leaves no trace here.
 *
 * Checkpoints. The host gives each market its own store, in the format that a single feed writes. A market's
 * checkpoint moves only after the host has committed all events and gaps before it. A stop, a crash or a removal
 * in between costs nothing: the next start reads the same transactions again.
 *
 * Bounds. A feed holds at most one batch per market and reads no further until it has left. All RPC reads of all
 * markets share `maxConcurrentReads`, and `maxBufferedEvents` is divided evenly among `maxMarkets` markets. So
 * no market can take the room of another, and the order can never wait for room.
 *
 * Contract for the host, besides the one in indexer-live-devnet.ts:
 * - `commit` gets one batch at a time. A failed commit is repeated, and the batch can have grown by then. In market
 *   order it is the same batch again.
 * - Within one run an event is delivered once, also when its transaction belongs to several markets. Only a
 *   market that catches up over more than `maxDelivered` events can repeat one, and that one is `late`.
 * - The next run can deliver an event again. Part of a batch can have left when a stop or a crash comes, and the
 *   checkpoint waits for all of it. So `commit` must be idempotent by event id, as for a single feed.
 * - Order between batches holds per slot. When a market has more transactions in one slot than its batch can
 *   hold, that slot spans several batches, and `through` stays below it until the last of them.
 * - In market order that holds for the batches of one market only. A transaction in several markets comes with the
 *   first of them that delivers it. For the others it can come before their older events.
 * - Never await `remove()` or `stop()` inside `commit`, because both wait for that commit.
 */

import type { EventEnvelope, EventSource, SlotRange } from "@bark/stream";
import type { CheckpointStore } from "./checkpoint.js";
import {
  checkLiveDevnetOptions,
  createPortCalls,
  startLiveDevnetFeed,
  type LiveDevnetBatch,
  type LiveDevnetCluster,
  type LiveDevnetEndpoint,
  type LiveDevnetFailure,
  type LiveDevnetFailureCode,
  type LiveDevnetFeed,
  type LiveDevnetFeedOptions,
  type LiveDevnetGroup,
  type LiveDevnetLimits,
  type LiveDevnetRpc,
  type LiveDevnetStatus,
  type LiveDevnetTimers,
} from "./indexer-live-devnet.js";
import { createEventMerge, type IndexerOptions, type MergeOrder, type MergeStep, type TradeDecoder } from "./indexer.js";

export interface MultiMarketRpc extends LiveDevnetRpc {
  /** The newest finalized slot. */
  getSlot(signal: AbortSignal): Promise<number>;
}

export interface MultiMarketEndpoint extends LiveDevnetEndpoint {
  readonly rpc: MultiMarketRpc;
}

export interface MultiMarket {
  /** The program or account to watch. */
  readonly address: string;
  /** Names the decoder in `indexers`. */
  readonly source: EventSource;
  /** This market's own store. One that a single feed has written works too. */
  readonly checkpoint: CheckpointStore;
}

/** What one market's reads said, told once: with the first batch that holds anything from those reads. */
export interface MultiMarketPart extends Omit<LiveDevnetBatch, "events"> {
  readonly address: string;
  readonly source: EventSource;
}

export interface MultiMarketBatch {
  /** In the shared replay order (`compareEvents`), each event once. It can be empty when there is a part to tell. */
  readonly events: EventEnvelope[];
  /**
   * False: every event lies above `through` of the batches before. True: the events lie at or below it. In market
   * order true means that they lie below their market's checkpoint, or that they can be a repeat.
   */
  readonly late: boolean;
  /** Every market that is not in `behind` is complete up to this slot. Null before the first such slot, and in market order. */
  readonly through: number | null;
  /**
   * The markets that may still have older events: they catch up, are stuck, or have failed. In market order the market
   * of this batch can be one of them.
   */
  readonly behind: readonly string[];
  readonly markets: readonly MultiMarketPart[];
}

export interface MultiMarketFailure extends LiveDevnetFailure {
  /** Null for a failed `commit` or `getSlot`, because no single market owns those. */
  readonly market: string | null;
}

export interface MultiMarketLimits {
  /** Most markets at one time. A market that is being removed counts until its last commit has finished. */
  readonly maxMarkets: number;
  /** Most RPC reads at one time, over all markets. */
  readonly maxConcurrentReads: number;
  /** Most events that wait for their place in the order. At least 64 for each of `maxMarkets`. */
  readonly maxBufferedEvents: number;
  /** Most event ids kept to recognise a transaction that belongs to several markets. */
  readonly maxDelivered: number;
  /**
   * Longest time that the stream waits for a market that proves nothing new. Every batch proves something. Make it
   * longer than one listing of every market takes with `maxConcurrentReads`, and longer than the reads of one batch
   * of every market take, or healthy markets are set aside too. In market order nothing waits. A market is then set
   * aside `idleMs + maxStallMs` after its last listing that was committed in full, so make this longer than
   * `roundIntervalMs` plus two rounds.
   */
  readonly maxStallMs: number;
  /**
   * How far below the newest slot of a node its listing counts as complete. The nodes behind one endpoint can be
   * a few slots apart. More slots mean fewer late events and a longer wait. Zero is for a single node. Market order
   * uses it for `confirmQuietMarkets` only.
   */
  readonly settleSlots: number;
}

export interface MultiMarketFeedOptions {
  readonly cluster: LiveDevnetCluster;
  /** Localnet only, and required there: see `LiveDevnetFeedOptions`. */
  readonly localGenesis?: string;
  readonly endpoints: readonly MultiMarketEndpoint[];
  /**
   * One decoder per source, shared by all markets of that source. An event id counts the trades that the decoder
   * returns for a transaction. Two decoders for one source would give two different trades the same id.
   */
  readonly indexers: { readonly [source in EventSource]?: Omit<IndexerOptions, "source" | "network" | "pausedVenues"> };
  /** The markets to start with. `add` takes more. */
  readonly markets?: readonly MultiMarket[];
  /** Stores one batch. The checkpoints move only after this has completed. */
  readonly commit: (batch: MultiMarketBatch) => void | Promise<void>;
  /**
   * "slots", the default: one stream in slot order over all markets. "markets": each market in its own order, without
   * waiting for the others. See "Market order" at the top of this file.
   */
  readonly order?: MergeOrder;
  /**
   * True: the status tells how far each market is confirmed, see `MultiMarketMarketStatus.confirmed`. Each market then
   * asks its node for the newest slot once per `idleMs`, and those that ask within one `roundIntervalMs` share the answer.
   * Off by default: then nothing is confirmed, and nothing extra is asked for.
   */
  readonly confirmQuietMarkets?: boolean;
  /** Hears of every failure, also of those the feed recovers from. What it throws is ignored. */
  readonly onFailure?: (failure: MultiMarketFailure) => void;
  readonly limits?: Partial<MultiMarketLimits>;
  /** For the feed of each market. Its `maxBatch` and `maxConcurrentReads` are lowered to fit `limits`. */
  readonly marketLimits?: Partial<LiveDevnetLimits>;
  readonly timers?: LiveDevnetTimers;
}

export interface MultiMarketMarketStatus {
  readonly address: string;
  readonly source: EventSource;
  /**
   * "in-order": the stream waits for this market. "behind": it does not, until the market has caught up. In market
   * order the stream waits for none, and "in-order" means that a listing of this market has been committed in full
   * and is not older than `idleMs + maxStallMs`.
   * "failed": its feed has given up. Remove the market and add it again to go on from its checkpoint.
   * "ended": it was removed, or the whole feed has stopped.
   */
  readonly place: "in-order" | "behind" | "failed" | "ended";
  /**
   * The market is complete up to this slot, with the events that still wait counted in. Null when it has ended. In
   * market order only its own batches move this, so in a quiet market it stays at the last trade.
   */
  readonly through: number | null;
  /**
   * Every trade of this market in these slots has been committed, both ends included. It says nothing about any other
   * slot. `to` follows the newest slot of the node, `settleSlots` below it, also while the market is quiet. `from` lies
   * above the checkpoint that this run started with, and above every gap since then. So this is not `through`, which
   * goes by the trades and passes gaps.
   * Null when nothing is confirmed. That is always so without `confirmQuietMarkets`. It is also so while `place` is not
   * "in-order" or the phase of `feed` is not "live". A gap or a late trade in these slots has the same effect until a
   * later round confirms them again.
   */
  readonly confirmed: SlotRange | null;
  readonly feed: LiveDevnetStatus;
}

export interface MultiMarketStatus {
  /** "stopping" ends when the last commit has finished. "stopped" and "failed" are final. */
  readonly phase: "running" | "stopping" | "stopped" | "failed";
  /** The frontier: see `MultiMarketBatch.through`. Always null in market order. */
  readonly through: number | null;
  readonly markets: readonly MultiMarketMarketStatus[];
  /** Events that wait for their place in the order. */
  readonly bufferedEvents: number;
  readonly lastFailure: LiveDevnetFailureCode | null;
  readonly counts: {
    /** Batches that the host has committed. */
    readonly batches: number;
    readonly events: number;
    /** Events in batches marked `late`. */
    readonly late: number;
    /** Events left out because another market had delivered them. */
    readonly repeated: number;
    readonly gaps: number;
    readonly failures: number;
  };
}

export interface MultiMarketFeed {
  /** Starts to watch a market. Throws for bad options, a second market with this address or store, and a full feed. */
  add(market: MultiMarket): void;
  /**
   * Closes the market's subscription at once. The promise resolves once a commit that held its events has
   * finished, checkpoint included. Events that still waited are dropped here and read again after the next `add`.
   */
  remove(address: string): Promise<MultiMarketMarketStatus>;
  status(): MultiMarketStatus;
  /** Resolves with the final status when the feed has stopped or has failed. It never rejects. */
  readonly done: Promise<MultiMarketStatus>;
  /** Closes every subscription and clears every timer before it returns. No commit starts after that. */
  stop(): Promise<MultiMarketStatus>;
}

/** Solana runs no more than 64 instructions in one transaction, and every trade needs at least one. */
const MAX_TRADES = 64;

/** Default, lowest and highest value of every limit. */
const LIMITS: { readonly [name in keyof MultiMarketLimits]: readonly [standard: number, least: number, most: number] } = {
  maxMarkets: [50, 1, 1_000],
  maxConcurrentReads: [16, 1, 256],
  maxBufferedEvents: [100_000, MAX_TRADES, 10_000_000],
  maxDelivered: [100_000, 1, 1_000_000],
  maxStallMs: [30_000, 1, 2_147_483_647],
  settleSlots: [8, 0, 10_000],
};

/** A feed per market needs less memory for signatures than a single feed. */
const MARKET_DEFAULTS = { maxWaiting: 1_000, maxSettled: 5_000 };

/** Any valid address, so that the shared options can be checked before there is a market. */
const NO_MARKET = "1".repeat(32);

interface Market extends MultiMarket {
  readonly feed: LiveDevnetFeed;
  /** Lets the feed go on after its batch, or tells it that the batch was not stored. */
  answer: {
    readonly stored: () => void;
    readonly dropped: () => void;
    /** True once a listing showed more of this market's transactions. They are read only after this batch has left. */
    hasMore: boolean;
  } | null;
  /** True from a listing next to a batch until the next one may start. */
  peeking: boolean;
  /** True from the listing of a round to its end. */
  inRound: boolean;
  /**
   * Runs while the stream waits for this market. Aborting it clears the timer. In market order it runs from the
   * last listing that was committed in full.
   */
  stall: AbortController | null;
  /** Market order only: runs from the listing of the current round, and becomes `stall` if that one ends in full. */
  nextStall: AbortController | null;
  /**
   * The lowest announced slot that the last round left open. It stays after the feed has given that trade up, until the
   * checkpoint reaches it or one above the checkpoint is open. Infinity when there is none.
   */
  open: number;
  /** Runs until the market may ask for the newest slot again. */
  nextTip: AbortController | null;
  /** The last slot that a round has confirmed, or -1. */
  confirmed: number;
  /** From this slot on no trade is known to be missing. Infinity until it is known where this run starts. */
  whole: number;
  /** Set once the market is being removed. */
  leaving: Promise<MultiMarketMarketStatus> | null;
}

/** The newest finalized slot that an endpoint has named. Null before the first answer. */
interface Tip {
  readonly endpoint: MultiMarketEndpoint;
  slot: number | null;
  asking: boolean;
  /** Failed reads in a row. */
  failures: number;
}

function isRecord(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function limitsOf(given: Partial<MultiMarketLimits> = {}): MultiMarketLimits {
  if (!isRecord(given)) throw new TypeError("limits must be an object when given");
  const limits = Object.fromEntries(Object.entries(LIMITS).map(([name, [standard, least, most]]) => {
    const value = given[name as keyof MultiMarketLimits] ?? standard;
    if (!Number.isSafeInteger(value) || value < least || value > most) {
      throw new RangeError(name + " must be an integer from " + least + " to " + most);
    }
    return [name, value];
  })) as unknown as MultiMarketLimits;
  if (limits.maxBufferedEvents < limits.maxMarkets * MAX_TRADES) {
    throw new RangeError("maxBufferedEvents must be at least " + MAX_TRADES + " for each of maxMarkets");
  }
  return limits;
}

/** The first of the ascending slots that lies above `slot`. */
function firstAbove(slots: readonly number[], slot: number): number | undefined {
  let [low, high] = [0, slots.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (slots[middle]! > slot) high = middle;
    else low = middle + 1;
  }
  return slots[low];
}

/** Hands out `most` turns, first come first served. */
function createTurns(most: number): LiveDevnetGroup["enterRead"] {
  let free = most;
  const line: (() => void)[] = [];
  const leave = () => {
    const next = line.shift();
    if (next === undefined) free += 1;
    else next();
  };
  return (signal) => new Promise((resolve) => {
    if (signal.aborted) return resolve(() => {});
    if (free > 0) {
      free -= 1;
      return resolve(leave);
    }
    const quit = () => {
      line.splice(line.indexOf(enter), 1);
      resolve(() => {});
    };
    const enter = () => {
      signal.removeEventListener("abort", quit);
      resolve(leave);
    };
    signal.addEventListener("abort", quit, { once: true });
    line.push(enter);
  });
}

/** Keeps the bound on buffered events: a decoder that returns more trades than a transaction can hold is wrong. */
function boundedDecoder(decoder: TradeDecoder): TradeDecoder {
  return (transaction) => {
    const outcome = decoder(transaction);
    const trades = Array.isArray(outcome) ? outcome : outcome?.trades;
    if (trades !== undefined && trades.length > MAX_TRADES) throw new RangeError("more than " + MAX_TRADES + " trades in one transaction");
    return outcome;
  };
}

/**
 * Starts the feed. Bad options throw at once, before any connection or timer. After that nothing throws:
 * failures go to `onFailure` and `status()`, and `done` resolves with the final status.
 */
export function startMultiMarketFeed(options: MultiMarketFeedOptions): MultiMarketFeed {
  const limits = limitsOf(options.limits);
  if (options.marketLimits !== undefined && !isRecord(options.marketLimits)) throw new TypeError("marketLimits must be an object when given");
  const { cluster, localGenesis, endpoints, indexers, timers, order, confirmQuietMarkets = false } = options;
  if (typeof confirmQuietMarkets !== "boolean") throw new TypeError("confirmQuietMarkets must be true or false when given");
  /** What the feeds of all markets share. */
  const shared = { cluster, localGenesis, endpoints, timers };
  const wanted = checkLiveDevnetOptions({
    ...shared, limits: { ...MARKET_DEFAULTS, ...options.marketLimits },
    commit: options.commit as () => void, onFailure: options.onFailure as (() => void) | undefined,
    address: NO_MARKET, checkpoint: { read: () => null, write: () => {} }, indexer: { source: "bark", decode: () => null },
  });
  if (endpoints.some((endpoint) => typeof endpoint.rpc.getSlot !== "function")) throw new TypeError("every endpoint needs getSlot");
  if (!isRecord(indexers)) throw new TypeError("indexers must hold a decoder for each source");
  const marketLimits: LiveDevnetLimits = {
    ...wanted,
    maxBatch: Math.min(wanted.maxBatch, Math.floor(limits.maxBufferedEvents / limits.maxMarkets / MAX_TRADES)),
    maxConcurrentReads: Math.min(wanted.maxConcurrentReads, limits.maxConcurrentReads),
  };

  const { pause, request } = createPortCalls(wanted.requestTimeoutMs, timers);
  const enterRead = createTurns(limits.maxConcurrentReads);
  const merge = createEventMerge<LiveDevnetBatch>({ maxDelivered: limits.maxDelivered, order });
  const inMarketOrder = order === "markets";
  /** Market order: how long a listing speaks for its market. A longer timer than the highest limit would fire at once. */
  const freshMs = Math.min(wanted.idleMs + limits.maxStallMs, LIMITS.maxStallMs[2]);
  const ended = new AbortController();
  const tips = endpoints.map((endpoint): Tip => ({ endpoint, slot: null, asking: false, failures: 0 }));
  let markets: readonly Market[] = [];
  let phase: MultiMarketStatus["phase"] = "running";
  let lastFailure: LiveDevnetFailureCode | null = null;
  /** The addresses in the commit that is running now. */
  let committing: readonly string[] = [];
  let draining = false;
  const counts = { batches: 0, events: 0, late: 0, repeated: 0, gaps: 0, failures: 0 };
  let finish = (_: MultiMarketStatus): void => {};
  const done = new Promise<MultiMarketStatus>((resolve) => void (finish = resolve));

  const slotOrNull = (slot: number): number | null => (slot < 0 ? null : slot);
  const backoff = (attempt: number): number => Math.min(wanted.backoffBaseMs * 2 ** (attempt - 1), wanted.backoffMaxMs);

  function statusOf({ address, source, feed, leaving, whole, confirmed: to }: Market): MultiMarketMarketStatus {
    const last = feed.status();
    const { waitedFor, through } = merge.place(address) ?? { waitedFor: false, through: -1 };
    const place = last.phase === "failed" ? "failed" : leaving !== null || phase !== "running" ? "ended" : waitedFor ? "in-order" : "behind";
    const confirmed = place === "in-order" && last.phase === "live" && whole <= to ? Object.freeze({ from: whole, to }) : null;
    return Object.freeze({ address, source, place, through: slotOrNull(through), confirmed, feed: last });
  }

  const status = (): MultiMarketStatus => Object.freeze({
    phase, through: slotOrNull(merge.frontier()), markets: Object.freeze(markets.map(statusOf)),
    bufferedEvents: merge.held(), lastFailure, counts: Object.freeze({ ...counts }),
  });

  function report(failure: MultiMarketFailure): void {
    lastFailure = failure.code;
    counts.failures += 1;
    try {
      void Promise.resolve(options.onFailure?.(Object.freeze(failure))).catch(() => {});
    } catch {
      // An observer that fails must not end the feed.
    }
  }

  /** Gives up what a market holds. The host has not stored that, so the market's checkpoint stays before it. */
  function letGo(market: Market): void {
    merge.forget(market.address);
    market.answer?.dropped();
    market.answer = null;
  }

  /** Ends the subscription of a market, and its feed as soon as no commit holds its events. */
  function release(market: Market): Promise<LiveDevnetStatus> {
    const last = market.feed.stop();
    calm(market);
    market.nextTip?.abort();
    if (!committing.includes(market.address)) letGo(market);
    return last;
  }

  /**
   * The frontier may move: commits what can leave, and hurries the markets that hold up the rest. `changed` names
   * those for which the answer may differ now. That is only one after a listing, or many markets would
   * cost far more than their reads.
   */
  function pump(changed: readonly Market[] = markets): void {
    if (phase !== "running") return;
    if (!draining) {
      draining = true;
      drain().catch((cause: unknown) => {
        report({ market: null, code: "internal", endpoint: null, cause });
        committing = [];
        void end("failed");
      });
    }
    hurry(changed);
  }

  function batchOf({ events, late, through, behind, told }: MergeStep<LiveDevnetBatch>): MultiMarketBatch {
    const parts = told.map(({ market, batch: { events: _, ...rest } }): MultiMarketPart => {
      const { address, source } = markets.find((other) => other.address === market)!;
      return Object.freeze({ address, source, ...rest });
    });
    return Object.freeze({ events: [...events], late, through: slotOrNull(through), behind: Object.freeze([...behind]), markets: Object.freeze(parts) });
  }

  /** Commits step after step until the merge has to wait. One commit at a time: the order depends on it. */
  async function drain(): Promise<void> {
    let failures = 0;
    for (let step = merge.next(); step !== null && phase === "running"; step = merge.next()) {
      committing = step.markets;
      let stored = true;
      // A step without either just closes batches that the host has.
      if (step.events.length > 0 || step.told.length > 0) {
        const batch = batchOf(step);
        try {
          // No time limit: an abandoned commit could still land next to its retry.
          await options.commit(batch);
          counts.batches += 1;
          counts.events += step.events.length;
          if (step.late) counts.late += step.events.length;
          counts.gaps += step.told.reduce((sum, part) => sum + part.batch.gaps.length, 0);
        } catch (cause) {
          stored = false;
          report({ market: null, code: "commit-failed", endpoint: null, cause });
        }
      }
      committing = [];
      if (stored) {
        failures = 0;
        counts.repeated += step.repeats;
        for (const address of merge.settle()) {
          const market = markets.find((other) => other.address === address)!;
          market.answer?.stored();
          market.answer = null;
          // A market with more to read is not watched while its batch waits. From here on its next one is due.
          hurry([market]);
        }
      }
      for (const market of markets) if (market.leaving !== null || phase !== "running") letGo(market);
      if (stored || phase !== "running") continue;
      failures += 1;
      if (failures >= wanted.maxFailures) return void end("failed");
      await pause(backoff(failures), ended.signal);
    }
    draining = false;
  }

  /**
   * Gets every market that holds something up to prove how far it is, and stops waiting for a stuck one.
   * It asks all of them at once. One after the other would cost a round per quiet market. In market order none of them
   * holds anything up.
   */
  function hurry(some: readonly Market[] = markets): void {
    if (phase !== "running" || inMarketOrder) return;
    const slots = merge.waiting();
    for (const market of some) {
      const place = merge.place(market.address);
      // After a removal the address can belong to a new market. The old one must not act for it.
      if (place === null || market.leaving !== null) continue;
      // A market that is behind needs any news to be waited for again.
      const needed = place.waitedFor ? firstAbove(slots, place.reach) : place.through + 1;
      // One that has more to read is not stuck. It waits for the others.
      const isIdle = needed === undefined || market.answer?.hasMore === true;
      if (isIdle || !place.waitedFor) calm(market);
      else if (market.stall === null) watchStall(market);
      if (isIdle) continue;
      // A round that still reads, or a new connection, will say more by itself.
      const { phase: at, endpoint } = market.feed.status();
      if (market.answer === null && (market.inRound || (at !== "live" && at !== "backfilling"))) continue;
      const tip = tipOf(endpoint);
      if (tip.slot === null || tip.slot - limits.settleSlots < needed) void askTip(tip);
      else if (market.answer !== null) void peek(market);
      else market.feed.refresh();
    }
  }

  /** Lists a market while its batch waits. Otherwise markets that all hold one would have to prove themselves in turn. */
  async function peek(market: Market): Promise<void> {
    const { feed, answer } = market;
    if (market.peeking || answer === null) return;
    market.peeking = true;
    const tip = tipOf(feed.status().endpoint).slot;
    const open = await feed.peek();
    if (open !== undefined) {
      answer.hasMore = open !== null;
      prove(market, tip, open);
    }
    await pause(wanted.roundIntervalMs, ended.signal);
    market.peeking = false;
    hurry([market]);
  }

  /** A listing that is newer than `tip` showed all of a market, except what starts at the slot `open`. */
  function prove(market: Market, tip: number | null, open: number | null): void {
    const listed = tip === null ? -1 : tip - limits.settleSlots;
    if (merge.cover(market.address, open === null ? listed : Math.min(listed, open - 1))) calm(market);
    pump([market]);
  }

  /** The market has proved more, or nobody waits for it. */
  function calm(market: Market): void {
    market.stall?.abort();
    market.nextStall?.abort();
    market.stall = market.nextStall = null;
  }

  function watchStall(market: Market): void {
    market.stall = startStall(market, limits.maxStallMs);
  }

  /** Sets a market aside after `ms`, if this is still the `stall` of the market by then. */
  function startStall(market: Market, ms: number): AbortController {
    const stall = new AbortController();
    void pause(ms, stall.signal).then((how) => {
      if (how === "woken") return;
      // The listing of the round that still runs is too old to speak for the market when that round ends.
      if (market.nextStall === stall) market.nextStall = null;
      if (market.stall !== stall) return;
      market.stall = null;
      merge.setAside(market.address);
      pump();
    });
    return stall;
  }

  /**
   * Market order: a market is up to date when a round has ended in full. That holds while the listing of that round is
   * fresh, so the time starts before it. A batch alone shows nothing: a long backfill has many.
   */
  function watchRound(market: Market): (isFull: boolean) => void {
    // A feed that ends can still come this far. It must not leave a timer.
    if (market.leaving !== null || phase !== "running") return () => {};
    // The round before may have broken off.
    market.nextStall?.abort();
    market.nextStall = startStall(market, freshMs);
    return (isFull) => {
      const { nextStall } = market;
      market.nextStall = null;
      if (!isFull || nextStall === null) return void nextStall?.abort();
      market.stall?.abort();
      market.stall = nextStall;
      merge.rejoin(market.address);
    };
  }

  /** Whether a round has ended in full: all that its listing showed is committed, and no announced trade stays missing. */
  function isRoundFull(market: Market, open: number | null | undefined): boolean {
    // In a busy market there is always an announced trade that the listing is too old for. By the next round the
    // checkpoint has to get there. A node that lacks this trade can make it a gap, but does not move the checkpoint.
    // In a quiet market nothing is open after that gap, and the trade is still missing.
    const { open: last } = market;
    const slot = market.feed.status().slot ?? -1;
    const isReached = last === Infinity || slot >= last;
    if (open !== undefined && (isReached || (open ?? -1) > slot)) market.open = open ?? Infinity;
    return open !== undefined && isReached && (open === null || open > last);
  }

  /**
   * Confirms a market up to `tip`, less the margin. That slot was read before the listing of the round. `open` is what
   * the round left open.
   * A round that is not full confirms nothing, but it can show that an earlier one has confirmed too much.
   */
  function confirmRound(market: Market, tip: number | null, open: number | null, isFull: boolean): void {
    const listed = tip === null ? -1 : tip - limits.settleSlots;
    const missing = open ?? Infinity;
    if (missing <= market.confirmed) market.confirmed = -1;
    if (isFull && missing > listed && market.whole <= listed) market.confirmed = Math.max(market.confirmed, listed);
    if (market.nextTip !== null || market.leaving !== null || phase !== "running") return;
    // A quiet market lists itself `roundIntervalMs` after this wait. So the answer is fresh by then.
    const wait = new AbortController();
    market.nextTip = wait;
    void pause(wanted.idleMs, wait.signal).then((how) => {
      market.nextTip = null;
      const { phase: at, endpoint } = market.feed.status();
      if (how === "elapsed" && at === "live") void askTip(tipOf(endpoint));
    });
  }

  /** Takes note of what a batch lacks, and of anything in it that was confirmed too early. */
  function noteMissing(market: Market, { slots, gaps, incomplete, events }: LiveDevnetBatch): void {
    if (market.whole === Infinity && slots !== null) market.whole = slots.from;
    const lost = gaps.map((gap) => gap.range);
    // The decoder has lost something, and the batch does not tell in which of its slots. A late one lies below the checkpoint.
    if (incomplete.transactions > 0) lost.push(slots ?? { from: 0, to: market.feed.status().slot ?? 0 });
    market.whole = Math.max(market.whole, ...lost.map((range) => range.to + 1));
    if (Math.min(events[0]?.slot ?? Infinity, ...lost.map((range) => range.from)) <= market.confirmed) market.confirmed = -1;
  }

  function tipOf(endpoint: string | null): Tip {
    return tips.find((tip) => tip.endpoint.id === endpoint)!;
  }

  /** Asks an endpoint for its newest finalized slot, at most once per `roundIntervalMs`. */
  async function askTip(tip: Tip): Promise<void> {
    if (tip.asking) return;
    tip.asking = true;
    const { id, rpc } = tip.endpoint;
    const leave = await enterRead(ended.signal);
    try {
      const slot: unknown = await request("read-failed", ended.signal, (signal) => rpc.getSlot(signal));
      if (typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 0) throw new Error("the reply is not a slot");
      tip.slot = Math.max(tip.slot ?? 0, slot);
      tip.failures = 0;
    } catch (error) {
      tip.failures += 1;
      if (!ended.signal.aborted) report({ market: null, code: "read-failed", endpoint: id, cause: (error as Error).cause ?? error });
    } finally {
      leave();
    }
    hurry();
    await pause(Math.max(wanted.roundIntervalMs, tip.failures === 0 ? 0 : backoff(tip.failures)), ended.signal);
    tip.asking = false;
    hurry();
  }

  function end(last: "stopped" | "failed"): Promise<MultiMarketStatus> {
    if (phase === "running") {
      phase = "stopping";
      ended.abort();
      // A commit that is running belongs to at least one market, whose feed ends only after it.
      void Promise.all(markets.map(release)).then(() => {
        phase = last;
        finish(status());
      });
    }
    return done;
  }

  function add({ address, source, checkpoint }: MultiMarket): void {
    if (phase !== "running") throw new Error("the feed has ended");
    if (markets.some((other) => other.address === address)) throw new TypeError("this market is already watched");
    if (markets.some((other) => other.checkpoint === checkpoint)) throw new TypeError("another market uses this checkpoint store");
    if (markets.length >= limits.maxMarkets) throw new RangeError("the feed already watches " + limits.maxMarkets + " markets");
    const indexer = indexers[source];
    if (typeof indexer?.decode !== "function") throw new TypeError("indexers has no decoder for this source");

    const given: LiveDevnetFeedOptions = {
      ...shared, address, checkpoint, limits: marketLimits,
      indexer: { ...indexer, source, decode: boundedDecoder(indexer.decode) },
      onFailure: (failure) => report({ market: address, ...failure }),
      commit: (batch) => new Promise((resolve, reject) => {
        // Throws, and so rejects, once the market has been let go.
        merge.hold(address, batch);
        noteMissing(market, batch);
        // A backfill can go on for longer than `maxStallMs`. Each of its batches is progress.
        if (batch.slots !== null && !inMarketOrder) calm(market);
        market.answer = { stored: resolve, dropped: () => reject(new Error("the market was given up")), hasMore: false };
        pump();
      }),
      group: {
        enterRead,
        startRound(endpoint, slot) {
          // Read before the listing, so that is at least as new.
          const tip = tipOf(endpoint).slot;
          // The run before has covered the slots up to its checkpoint, or has reported gaps there.
          if (market.whole === Infinity && slot !== null) market.whole = slot + 1;
          const watched = inMarketOrder ? watchRound(market) : null;
          if (watched === null) {
            market.inRound = true;
            if (slot !== null) merge.resume(address, slot);
          }
          return (open) => {
            const isFull = isRoundFull(market, open);
            if (confirmQuietMarkets && open !== undefined) confirmRound(market, tip, open, isFull);
            if (watched !== null) return watched(isFull);
            market.inRound = false;
            if (open === undefined) hurry([market]);
            else prove(market, tip, open);
          };
        },
      },
    };
    const market: Market = {
      address, source, checkpoint, feed: startLiveDevnetFeed(given), answer: null, peeking: false, inRound: false,
      stall: null, nextStall: null, open: Infinity, nextTip: null, confirmed: -1, whole: Infinity, leaving: null,
    };
    merge.follow(address);
    markets = [...markets, market];
    void market.feed.done.then((last) => {
      if (last.phase !== "failed") return;
      // It says no more, so the stream goes on without it. The market stays in the status and in `behind`.
      merge.setAside(address);
      calm(market);
      market.nextTip?.abort();
      pump();
    });
  }

  function remove(address: string): Promise<MultiMarketMarketStatus> {
    const market = markets.find((other) => other.address === address);
    if (market === undefined) return Promise.reject(new TypeError("this market is not watched"));
    if (market.leaving === null) {
      let gone = (_: MultiMarketMarketStatus): void => {};
      market.leaving = new Promise((resolve) => void (gone = resolve));
      void release(market).then(() => {
        const last = statusOf(market);
        if (phase === "running") markets = markets.filter((other) => other !== market);
        gone(last);
      });
      pump();
    }
    return market.leaving;
  }

  try {
    for (const market of options.markets ?? []) add(market);
  } catch (error) {
    void end("stopped");
    throw error;
  }
  return { add, remove, status, done, stop: () => end("stopped") };
}
