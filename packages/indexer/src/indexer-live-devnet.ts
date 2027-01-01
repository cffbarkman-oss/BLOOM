/**
 * Live devnet feed: public transaction logs in, indexed stream events out.
 *
 * `startLiveDevnetFeed` watches one address on Solana devnet or a localnet. The host injects an RPC
 * port and a log subscription port. Both can only read, and this module opens no connection itself.
 *
 * Two witnesses. The subscription announces a transaction within moments, but a websocket can drop
 * messages without a sign. The finalized signature listing is complete, but somebody has to ask for it.
 * So an announcement only starts a round. Each round lists the address back to the checkpoint, reads the
 * new transactions and commits them, oldest slot first. A backfill is the same round with more to read.
 * What the subscription announces meanwhile waits in a bounded list for the next round.
 *
 * The rule that keeps the feed honest: the checkpoint passes only slots that a listing covered, or
 * that the same commit reports as a gap to fill. An outage moves nothing, so it costs time, not trades.
 * An announced transaction that the listing lacks is reported too when the checkpoint passes it, because
 * a restart would not remember it. This run still delivers it when it turns up.
 * Announcements come from a connection whose cluster cannot be checked. They never become events. Every
 * event comes from a transaction read over the RPC port whose genesis hash was verified.
 *
 * A node can fall behind: it answers, but with an old listing or an empty one. Its silence then looks like a quiet
 * market. So every listing has to show the checkpoint transaction, or a newer one. Without either the feed is "behind",
 * never "live". It lists again with growing waits, and after `maxAttempts` such rounds in a row it changes endpoints.
 * The checkpoint stays where it is, so the next node goes on from there.
 *
 * Each connection, the first one included, verifies the genesis hash before it subscribes. An endpoint
 * on another cluster is dropped for good. When no endpoint is left, the feed ends as "failed".
 *
 * Contract for the host:
 * - All reads are at "finalized" commitment. A subscription may announce earlier; the feed then waits.
 * - `commit` must be durable and idempotent by event id. A crash after `commit` and before the
 *   checkpoint write delivers that batch again. Within one run each transaction is delivered once.
 * - One feed per checkpoint store, and one store per watched address and cluster. A checkpoint names neither.
 * - Never await `stop()` inside `commit`: `stop()` waits for that commit.
 *
 * To watch several addresses as one ordered stream, use `startMultiMarketFeed`. It runs one of these per market.
 */

import type { SlotRange } from "@bark/stream";
import {
  CheckpointHealthError,
  runCheckedCheckpointedBatch,
  type CheckpointHole,
} from "./checkpoint-gap-audit.js";
import { withoutRepeats } from "./checkpoint-file.js";
import {
  CheckpointError,
  CheckpointLimitError,
  pendingAfter,
  resumeCursor,
  type CheckpointStore,
  type CheckpointTransaction,
  type IndexerCheckpoint,
} from "./checkpoint.js";
import {
  createSignatureWindow,
  indexTransactions,
  type AnnouncedSignature,
  type IndexerOptions,
  type IndexResult,
  type RpcTransaction,
} from "./indexer.js";

/** The clusters this feed can read. There is no way to name another one. */
export type LiveDevnetCluster = "devnet" | "localnet";

/** One row of a signature listing. `SignatureInfo` of @bark/rpc satisfies it. */
export interface LiveDevnetSignature {
  readonly signature: string;
  readonly slot: number;
  /** Null when the transaction succeeded. */
  readonly err: unknown;
}

/** The three reads the feed makes, all at "finalized" commitment. Each should stop when `signal` aborts. */
export interface LiveDevnetRpc {
  getGenesisHash(signal: AbortSignal): Promise<string>;
  /** Newest first, at most `limit` rows, and only rows older than `before` when it is given. */
  getSignaturesForAddress(
    request: { readonly address: string; readonly limit: number; readonly before?: string },
    signal: AbortSignal,
  ): Promise<readonly LiveDevnetSignature[]>;
  /** Null when the node does not have the transaction. */
  getTransaction(signature: string, signal: AbortSignal): Promise<RpcTransaction | null>;
}

/** What a log notification says. `LogsNotification` of @bark/solana satisfies it. */
export interface LiveDevnetNotification {
  readonly signature: string;
  readonly slot: number | null;
}

export interface LiveDevnetSubscriptions {
  /**
   * Resolves once the node has acknowledged the subscription. It must not reconnect by itself: call
   * `onClose` when the connection ends, and the feed verifies the cluster again before the next one.
   */
  subscribeLogs(
    request: { readonly address: string; readonly commitment: "finalized" },
    handlers: { readonly onLogs: (notification: LiveDevnetNotification) => void; readonly onClose: () => void },
    signal: AbortSignal,
  ): Promise<{ close(): void | Promise<void> }>;
}

export interface LiveDevnetEndpoint {
  /** A label for status and batches, such as "helius-devnet". Never a URL: a URL can hold an API key. */
  readonly id: string;
  readonly rpc: LiveDevnetRpc;
  readonly subscriptions: LiveDevnetSubscriptions;
}

export type LiveDevnetGapReason =
  /** The backfill reached its page limit before it reached the checkpoint. */
  | "backfill-limit"
  /** The node lists newer transactions, but not the checkpoint: its history ends above it, or has a hole there. */
  | "history-unavailable"
  /** An announced transaction was read, but no listing reached its slot. */
  | "listing-behind"
  /** The node lists or announces the transaction but does not return it, while it does return others. */
  | "transaction-unavailable"
  /** The subscription announced the transaction below the checkpoint, but the listing lacks it. It may still come late. */
  | "transaction-unlisted"
  /** The node returned it without its metadata, block time or logs. */
  | "transaction-incomplete"
  /** The decoder threw. */
  | "decode-failed";

/** Transactions the feed could not deliver, or slots in which there may be some. */
export interface LiveDevnetGap {
  readonly reason: LiveDevnetGapReason;
  /** The slots to read again, both ends included. It fits `planBackfill` and `runBackfill`. */
  readonly range: SlotRange;
  /**
   * The missing transactions, ready for `recordCheckpointHoles`. Empty for the first three reasons:
   * nobody knows then how many are missing, or whether any are.
   */
  readonly holes: readonly CheckpointHole[];
}

/** One commit: the events of some transactions, with every gap that the checkpoint passes with them. It can hold gaps only. */
export interface LiveDevnetBatch extends IndexResult {
  /** The id of the endpoint that supplied the transactions. */
  readonly endpoint: string;
  /** True for transactions and gaps that turned up below the checkpoint. The checkpoint does not move for them. */
  readonly late: boolean;
  /** The slots of the transactions that the checkpoint passes with this batch, first and last included. Null when `late`. */
  readonly slots: SlotRange | null;
  /** True when a later batch goes on in the last of those slots: more of it is listed, or announced but not listed. */
  readonly splitsSlot: boolean;
  readonly gaps: readonly LiveDevnetGap[];
}

export type LiveDevnetFailureCode =
  | "genesis-unavailable"
  /** The endpoint is on another cluster. It is not used again. */
  | "cluster-refused"
  | "subscribe-failed"
  | "subscription-closed"
  /** The listing had new transactions, but the subscription had been quiet for `idleMs`. */
  | "subscription-silent"
  | "read-failed"
  /** The node's reply contradicts itself or the request. */
  | "read-invalid"
  /** The node answers, but `maxAttempts` listings in a row ended before the checkpoint. */
  | "endpoint-behind"
  | "commit-failed"
  /** The checkpoint store threw. */
  | "checkpoint-failed"
  /** The checkpoint is corrupt, was replaced, or is over its bound. The feed ends: a retry cannot help. */
  | "checkpoint-refused"
  /** A bug in this module. The feed ends. */
  | "internal";

export interface LiveDevnetFailure {
  readonly code: LiveDevnetFailureCode;
  /** The endpoint in use, or null before the first one. */
  readonly endpoint: string | null;
  /** What was thrown, if anything. It can name an endpoint URL, so redact it before logging. */
  readonly cause: unknown;
}

export interface LiveDevnetLimits {
  /** Longest wait for one RPC call or for the subscription to be acknowledged. */
  readonly requestTimeoutMs: number;
  /**
   * Most reads of one transaction per round, and most listings while the node's history ends too early.
   * Also the rounds in a row in which the node may be behind the checkpoint before the feed changes endpoints.
   * Also the rounds in which reading one transaction may fail, while others can be read, before the feed goes
   * on without it.
   */
  readonly maxAttempts: number;
  /** The first wait before a retry or a reconnect. It doubles each time, up to `backoffMaxMs`. */
  readonly backoffBaseMs: number;
  readonly backoffMaxMs: number;
  /**
   * The feed ends as "failed" after this many failures in a row without progress. Every completed round is progress,
   * also one on a node that is behind: such a node answers and can catch up, so the feed does not give up on it.
   */
  readonly maxFailures: number;
  /**
   * Shortest time from the end of one round to the start of the next, so a busy address costs at most one listing per
   * interval. A trade that just misses a round waits this long for the next one. On a quiet address `idleMs` comes on
   * top, so there it hardly changes the number of listings.
   */
  readonly roundIntervalMs: number;
  /** Longest wait for news once `roundIntervalMs` is over. A round then checks that a quiet subscription is not a dead one. */
  readonly idleMs: number;
  /**
   * Rounds an announced transaction may be missing from the listing before the feed reads it directly. Rounds on a
   * node that is behind do not count. The default follows `roundIntervalMs`: as many rounds as fit into 30 seconds,
   * but never fewer than 30. The time that the listings themselves take comes on top.
   */
  readonly maxUnlistedRounds: number;
  /** Where a feed without a checkpoint starts: at most this many of the newest transactions, whole slots only. */
  readonly initialTransactions: number;
  /** Rows per listing page. Solana allows at most 1,000. */
  readonly pageSize: number;
  /** Most pages one round reads. Together with `pageSize` this is the longest backfill. */
  readonly maxPages: number;
  /** Most transactions in one commit. */
  readonly maxBatch: number;
  readonly maxConcurrentReads: number;
  /** Most announced transactions that wait for a round. The listing still finds what is dropped here. */
  readonly maxWaiting: number;
  /** Most delivered signatures kept in memory to recognise repeats. */
  readonly maxSettled: number;
}

/** Injected for tests. The default uses setTimeout and clearTimeout. */
export interface LiveDevnetTimers {
  set(run: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

/** What a feed shares when it is one of many. `startMultiMarketFeed` supplies it; a single feed needs none. */
export interface LiveDevnetGroup {
  /**
   * Resolves when one more RPC read may start, or at once when `signal` aborts. The feed calls the result when
   * that read has ended. This wait is not part of the read's time limit.
   */
  enterRead(signal: AbortSignal): Promise<() => void>;
  /**
   * Called before the listing of each round, with endpoint id and checkpoint slot. The feed calls the
   * result when the round is complete: all that the listing showed is committed or was reported as a gap. `open` is
   * the lowest slot of an announced transaction that the listing lacked and no gap reported. Null means none.
   * Undefined means that the round proves nothing: its listing lacked the checkpoint, so the node has fallen behind.
   */
  startRound(endpoint: string, checkpoint: number | null): (open: number | null | undefined) => void;
}

export interface LiveDevnetFeedOptions {
  readonly cluster: LiveDevnetCluster;
  /** Localnet only, and required there: the genesis hash from the ledger of your own validator, not from its RPC. */
  readonly localGenesis?: string;
  /** The program or account to watch. */
  readonly address: string;
  /** Tried in this order. After a failure the feed moves to the next one. */
  readonly endpoints: readonly LiveDevnetEndpoint[];
  /** What `indexTransactions` needs. The feed sets the network itself. */
  readonly indexer: Omit<IndexerOptions, "network" | "pausedVenues">;
  readonly checkpoint: CheckpointStore;
  /** Stores one batch. The checkpoint moves only after this has completed. */
  readonly commit: (batch: LiveDevnetBatch) => void | Promise<void>;
  /** Hears of every failure, also of those the feed recovers from. What it throws is ignored. */
  readonly onFailure?: (failure: LiveDevnetFailure) => void;
  readonly limits?: Partial<LiveDevnetLimits>;
  readonly timers?: LiveDevnetTimers;
  /** In a group, a batch ends with a whole slot unless that slot alone exceeds `maxBatch`. */
  readonly group?: LiveDevnetGroup;
}

export interface LiveDevnetCounts {
  /** Acknowledged subscriptions, one per connection. */
  readonly sessions: number;
  /** Notifications for a transaction that was new to the feed. */
  readonly announced: number;
  /** Notifications for a transaction that is waiting or delivered already. */
  readonly repeated: number;
  /** Notifications without a usable signature and slot. They still start a round. */
  readonly ignored: number;
  /** New notifications that found the waiting list full. */
  readonly overflowed: number;
  /** Delivered transactions that the subscription had announced. */
  readonly live: number;
  /** Delivered transactions that only the listing showed. */
  readonly backfilled: number;
  /** Delivered transactions, live or backfilled, that turned up below the checkpoint. */
  readonly late: number;
  readonly events: number;
  readonly gaps: number;
  readonly failures: number;
}

export interface LiveDevnetStatus {
  /**
   * "live": the last listing showed the checkpoint, and all that came after it is delivered or reported. "behind":
   * that listing ended before the checkpoint, so newer trades can be missing. "waiting" is the backoff between two
   * connections. "stopped" and "failed" are final.
   */
  readonly phase: "connecting" | "backfilling" | "live" | "behind" | "waiting" | "stopped" | "failed";
  /** The endpoint in use, or the last one used. */
  readonly endpoint: string | null;
  /** Endpoints dropped because they are on another cluster. */
  readonly refusedEndpoints: readonly string[];
  /** The checkpoint slot; null before the first commit of a feed without one. */
  readonly slot: number | null;
  /** Announced transactions that wait for a round. */
  readonly waiting: number;
  readonly lastFailure: LiveDevnetFailureCode | null;
  readonly counts: LiveDevnetCounts;
}

export interface LiveDevnetFeed {
  status(): LiveDevnetStatus;
  /**
   * Asks for a round, as an announcement does. It runs once the current round and `roundIntervalMs` are over.
   * While the feed is "behind", neither shortens its growing wait.
   * What such a round finds says nothing about the subscription, so it never counts as silent then.
   */
  refresh(): void;
  /**
   * Lists once more while `commit` holds a batch, and changes nothing. The round itself cannot: it goes on only
   * after that commit. Returns the lowest slot of a transaction that has to come after the batch, or null when there
   * is none. When the batch lies deeper than one page, that is the last slot of the batch: more follows, but the page
   * does not show where. Undefined means that nothing is proved: no batch is held, the feed was stopped, the listing
   * failed, or the node has fallen behind the batch.
   */
  peek(): Promise<number | null | undefined>;
  /** Resolves with the final status when the feed has stopped or has failed. It never rejects. */
  readonly done: Promise<LiveDevnetStatus>;
  /**
   * Closes the subscription, clears every timer and gives up open reads before it returns. No commit
   * starts after that. The promise resolves once a commit that was already running has finished,
   * checkpoint included.
   */
  stop(): Promise<LiveDevnetStatus>;
}

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
/** Mainnet, devnet and testnet. None of them can be named as a localnet. */
const PUBLIC_GENESIS: readonly string[] = [
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  DEVNET_GENESIS,
  "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY",
];
/** 32 bytes in base58: an address or a genesis hash. */
const BASE58_32 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/u;
/** 64 bytes in base58. */
const BASE58_64 = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/u;
const ENDPOINT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
const LONGEST_TIMER_MS = 2_147_483_647;
/** Rows a listing asks for beyond the announced ones, so that it reaches below the checkpoint slot. */
const OVERLAP_ROWS = 25;
/** Most listed transactions that one failed read asks for, to tell a bad transaction from an outage. */
const MAX_PROBES = 8;

/** Default and highest value of every limit. A default can follow from the round interval, so that one comes first. */
const LIMITS: {
  readonly [name in keyof LiveDevnetLimits]: readonly [standard: number | ((roundIntervalMs: number) => number), most: number]
} = {
  requestTimeoutMs: [15_000, LONGEST_TIMER_MS],
  maxAttempts: [5, 100],
  backoffBaseMs: [500, LONGEST_TIMER_MS],
  backoffMaxMs: [30_000, LONGEST_TIMER_MS],
  maxFailures: [20, 1_000_000],
  roundIntervalMs: [250, LONGEST_TIMER_MS],
  idleMs: [30_000, LONGEST_TIMER_MS],
  // 120 at the default interval. A fixed number would move the direct read away from 30 seconds with every other one.
  maxUnlistedRounds: [(roundIntervalMs) => Math.max(30, Math.ceil(30_000 / roundIntervalMs)), 100_000],
  initialTransactions: [100, 1_000],
  pageSize: [1_000, 1_000],
  maxPages: [10, 1_000],
  maxBatch: [100, 10_000],
  maxConcurrentReads: [8, 64],
  maxWaiting: [10_000, 1_000_000],
  maxSettled: [50_000, 1_000_000],
};

const SYSTEM_TIMERS: LiveDevnetTimers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

/** A failure with a code. Its cause is for the host only. */
class FeedFailure extends Error {
  constructor(readonly code: LiveDevnetFailureCode, cause?: unknown) {
    super(code, { cause });
  }
}

/** Work that was given up because the feed stopped or a read next to it failed. */
class Halted extends Error {}

/** One transaction of a round: read, missing with a reason, or already delivered in this run. */
interface TransactionRead extends CheckpointTransaction {
  readonly transaction: RpcTransaction | null;
  readonly missing: "transaction-unavailable" | "transaction-incomplete" | null;
  /** False when only an announcement names it. A listing can then still show it later. */
  readonly listed: boolean;
}

interface Listing {
  /** Newest first, each signature once. */
  readonly found: readonly LiveDevnetSignature[];
  /** Why rows after the checkpoint can be missing from the listing. Null when it shows them all, or none. */
  readonly short: "backfill-limit" | "history-unavailable" | null;
}

function isSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function matches(pattern: RegExp, value: unknown): value is string {
  return typeof value === "string" && pattern.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function limitsOf(given: Partial<LiveDevnetLimits> = {}): LiveDevnetLimits {
  const limits = {} as { -readonly [name in keyof LiveDevnetLimits]: number };
  for (const name of Object.keys(LIMITS) as (keyof LiveDevnetLimits)[]) {
    const [standard, most] = LIMITS[name];
    const value = given[name] ?? (typeof standard === "number" ? standard : standard(limits.roundIntervalMs));
    if (!Number.isSafeInteger(value) || value < 1 || value > most) {
      throw new RangeError(name + " must be an integer from 1 to " + most);
    }
    limits[name] = value;
  }
  if (limits.backoffMaxMs < limits.backoffBaseMs) throw new RangeError("backoffMaxMs must not be below backoffBaseMs");
  if (limits.initialTransactions > limits.pageSize) throw new RangeError("initialTransactions must not exceed pageSize");
  return limits;
}

/** The only genesis hash the feed accepts. The localnet pin can never be a public cluster. */
function expectedGenesis(cluster: unknown, localGenesis: unknown): string {
  if (cluster === "devnet") {
    if (localGenesis !== undefined) throw new TypeError("localGenesis is only for localnet");
    return DEVNET_GENESIS;
  }
  if (cluster !== "localnet") throw new TypeError("cluster must be devnet or localnet");
  if (!matches(BASE58_32, localGenesis)) throw new TypeError("localnet needs localGenesis, the genesis hash of your validator");
  if (PUBLIC_GENESIS.includes(localGenesis)) throw new TypeError("localGenesis is the genesis hash of a public cluster");
  return localGenesis;
}

/** Throws what `startLiveDevnetFeed` would throw for these options, and starts nothing. Returns every limit with its default filled in. */
export function checkLiveDevnetOptions(options: LiveDevnetFeedOptions): LiveDevnetLimits {
  if (!isRecord(options)) throw new TypeError("feed options must be an object");
  const { address, endpoints, indexer, checkpoint, commit, onFailure, limits, timers } = options as LiveDevnetFeedOptions;
  if (!matches(BASE58_32, address)) throw new TypeError("address must be a base58 account address");
  if (!Array.isArray(endpoints) || endpoints.length === 0) throw new TypeError("endpoints must be a nonempty array");
  const ids = endpoints.map((endpoint) => endpoint?.id);
  for (const [at, endpoint] of endpoints.entries()) {
    if (!matches(ENDPOINT_ID, endpoint?.id)) throw new TypeError("endpoint " + at + " needs a short id that is not a URL");
    if (ids.indexOf(endpoint.id) !== at) throw new TypeError("endpoint " + at + " repeats an id");
    const { rpc, subscriptions } = endpoint as LiveDevnetEndpoint;
    const calls = [rpc?.getGenesisHash, rpc?.getSignaturesForAddress, rpc?.getTransaction, subscriptions?.subscribeLogs];
    if (calls.some((call) => typeof call !== "function")) throw new TypeError("endpoint " + at + " lacks a read or subscribeLogs");
  }
  if (typeof indexer?.decode !== "function" || typeof indexer.source !== "string") throw new TypeError("indexer needs a source and a decoder");
  if (typeof checkpoint?.read !== "function" || typeof checkpoint.write !== "function") throw new TypeError("checkpoint must be a store");
  if (typeof commit !== "function") throw new TypeError("commit must be a function");
  if (onFailure !== undefined && typeof onFailure !== "function") throw new TypeError("onFailure must be a function when given");
  if (limits !== undefined && !isRecord(limits)) throw new TypeError("limits must be an object when given");
  if (timers !== undefined && (typeof timers?.set !== "function" || typeof timers.clear !== "function")) {
    throw new TypeError("timers must have set and clear when given");
  }
  expectedGenesis(options.cluster, options.localGenesis);
  return limitsOf(limits as Partial<LiveDevnetLimits> | undefined);
}

function lowestSlotOf(rows: readonly { readonly slot: number }[]): number | null {
  return rows.length === 0 ? null : rows.reduce((lowest, { slot }) => Math.min(lowest, slot), Number.MAX_SAFE_INTEGER);
}

/** One listing page: well-formed rows, newest first, all older than the page before. */
function checkPage(page: unknown, limit: number, before: LiveDevnetSignature | undefined): LiveDevnetSignature[] {
  const invalid = (why: string) => new FeedFailure("read-invalid", new Error("signature listing refused: " + why));
  if (!Array.isArray(page)) throw invalid("not a list");
  if (page.length > limit) throw invalid("more rows than requested");
  let above = before?.slot ?? Number.MAX_SAFE_INTEGER;
  return Array.from(page as unknown[], (row) => {
    if (!isRecord(row) || !matches(BASE58_64, row.signature) || !isSlot(row.slot) || row.err === undefined) throw invalid("a malformed row");
    if (row.slot > above) throw invalid("the rows are not newest first");
    if (row.signature === before?.signature) throw invalid("the page starts over");
    above = row.slot;
    return { signature: row.signature, slot: row.slot, err: row.err };
  });
}

/** A transaction reply for `signature`. `slot` is what the listing said, or null when only an announcement named it. */
function checkTransaction(reply: unknown, signature: string, slot: number | null): RpcTransaction | null {
  const invalid = (why: string) => new FeedFailure("read-invalid", new Error("transaction refused: " + why));
  if (reply === null) return null;
  if (!isRecord(reply)) throw invalid("not a transaction");
  if (reply.signature !== signature) throw invalid("another signature");
  if (!isSlot(reply.slot) || (slot !== null && reply.slot !== slot)) throw invalid("another slot than its listing");
  if (reply.blockTime !== null && !Number.isSafeInteger(reply.blockTime)) throw invalid("a malformed block time");
  // An absent err would read as a reverted transaction, and its trades would be skipped silently.
  if (reply.meta !== null && (!isRecord(reply.meta) || reply.meta.err === undefined)) throw invalid("malformed metadata");
  return reply as unknown as RpcTransaction;
}

/** Whether the reply has all that indexing reads. A node can lag with the logs or the block time. */
function isComplete({ meta, blockTime }: RpcTransaction): boolean {
  if (meta === null) return false;
  return meta.err !== null || (blockTime !== null && Array.isArray(meta.logMessages));
}

/** The listing already says that this one reverted. The indexer only counts those, so it is not read. */
function revertedRead({ signature, slot, err }: LiveDevnetSignature): TransactionRead | null {
  if (typeof err === "string" ? err === "" : !isRecord(err)) return null;
  const transaction = { signature, slot, blockTime: null, transaction: { message: { accountKeys: [] } }, meta: { err, logMessages: null } };
  return { signature, slot, transaction, missing: null, listed: true };
}

function gapOf(reason: LiveDevnetGapReason, range: SlotRange, holes: readonly CheckpointHole[] = []): LiveDevnetGap {
  return Object.freeze({ reason, range: Object.freeze(range), holes: Object.freeze(holes) });
}

/** One gap per reason, for the transactions of a batch that were not delivered and those it passes unlisted. */
function transactionGaps(
  reads: readonly TransactionRead[], undecoded: readonly CheckpointTransaction[], unlisted: readonly CheckpointTransaction[],
): LiveDevnetGap[] {
  const gaps: LiveDevnetGap[] = [];
  const add = (reason: LiveDevnetGapReason, lost: readonly CheckpointTransaction[]) => {
    if (lost.length === 0) return;
    const holes = lost.map(({ slot, signature }) => Object.freeze({ slot, signature }));
    const slots = holes.map((hole) => hole.slot).sort((a, b) => a - b);
    gaps.push(gapOf(reason, { from: slots[0]!, to: slots.at(-1)! }, holes));
  };
  for (const reason of ["transaction-unavailable", "transaction-incomplete"] as const) {
    add(reason, reads.filter((read) => read.missing === reason));
  }
  add("decode-failed", undecoded);
  add("transaction-unlisted", unlisted);
  return gaps;
}

/** A checkpoint that the package refused stays refused. Other errors come from the store, so a retry may help. */
function checkpointFailure(error: unknown): FeedFailure {
  const refused = error instanceof CheckpointHealthError || error instanceof CheckpointError || error instanceof CheckpointLimitError;
  return new FeedFailure(refused ? "checkpoint-refused" : "checkpoint-failed", error);
}

/** Closes a subscription. A close that fails leaves nothing to do: the feed no longer listens to it. */
function closeQuietly(subscription: { close(): void | Promise<void> }): void {
  void (async () => subscription.close())().catch(() => {});
}

/** Waits and port calls that end when a signal aborts. The multi-market feed uses them too. */
export function createPortCalls(timeoutMs: number, timers: LiveDevnetTimers = SYSTEM_TIMERS) {
  /** Waits, but no longer than until `signal` aborts. */
  function pause(ms: number, signal: AbortSignal): Promise<"elapsed" | "woken"> {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve("woken");
      const end = (how: "elapsed" | "woken") => {
        timers.clear(timer);
        signal.removeEventListener("abort", woken);
        resolve(how);
      };
      const woken = () => end("woken");
      const timer = timers.set(() => end("elapsed"), ms);
      signal.addEventListener("abort", woken, { once: true });
    });
  }

  /**
   * One port call with a time limit. It is given up when `signal` aborts, even if the port ignores that.
   *  A value that arrives after that goes to `onLate`.
   */
  function request<T>(
    code: LiveDevnetFailureCode,
    signal: AbortSignal,
    call: (signal: AbortSignal) => Promise<T>,
    onLate: (value: T) => void = () => {},
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new Halted());
      // Aborted only when the call is given up. After an answer it stays quiet, because a port may tie
      // the life of its subscription to this signal.
      const own = new AbortController();
      let open = true;
      const end = (settle: () => void) => {
        if (!open) return;
        open = false;
        timers.clear(timer);
        signal.removeEventListener("abort", halted);
        settle();
      };
      const giveUp = (error: Error) => {
        end(() => reject(error));
        own.abort();
      };
      const halted = () => giveUp(new Halted());
      const timer = timers.set(
        () => giveUp(new FeedFailure(code, new Error("no answer within " + timeoutMs + " ms"))),
        timeoutMs,
      );
      signal.addEventListener("abort", halted, { once: true });
      (async () => call(own.signal))().then(
        (value) => (open ? end(() => resolve(value)) : onLate(value)),
        (cause: unknown) => end(() => reject(new FeedFailure(code, cause))),
      );
    });
  }

  return { pause, request };
}

/**
 * Starts the feed. Bad options throw at once, before any connection or timer. After that nothing
 * throws: failures go to `onFailure` and `status()`, and `done` resolves with the final status.
 */
export function startLiveDevnetFeed(options: LiveDevnetFeedOptions): LiveDevnetFeed {
  const limits = checkLiveDevnetOptions(options);
  const genesis = expectedGenesis(options.cluster, options.localGenesis);
  const { address, cluster, group } = options;
  const { pause, request } = createPortCalls(limits.requestTimeoutMs, options.timers);
  const signatures = createSignatureWindow(limits);
  const ended = new AbortController();
  /** Endpoints that were not refused, the next one first. */
  let candidates = [...options.endpoints];
  /** Aborted when there is a reason for the next round. Each round starts with a new one. */
  let wake = new AbortController();
  let closeSession = (): void => {};
  let cursor: IndexerCheckpoint | null = null;
  /** True after a failed checkpoint write. It may have landed, so the store is read again. */
  let cursorInDoubt = false;
  /** Where the batch that `commit` holds now ends, for `peek`. */
  let handedOver: { readonly endpoint: LiveDevnetEndpoint; readonly last: CheckpointTransaction } | null = null;
  /** Failures in a row without progress. The feed gives up at `maxFailures`. */
  let stalled = 0;
  /** The lowest slot this run has to deliver. Null until a feed without a checkpoint has its first page. */
  let startSlot: number | null = null;
  let phase: LiveDevnetStatus["phase"] = "connecting";
  let endpointId: string | null = null;
  let refusedEndpoints: readonly string[] = [];
  let lastFailure: LiveDevnetFailureCode | null = null;
  const counts = {
    sessions: 0, announced: 0, repeated: 0, ignored: 0, overflowed: 0,
    live: 0, backfilled: 0, late: 0, events: 0, gaps: 0, failures: 0,
  };

  const status = (): LiveDevnetStatus => Object.freeze({
    phase, endpoint: endpointId, refusedEndpoints, slot: cursor?.slot ?? null, waiting: signatures.waiting(),
    lastFailure, counts: Object.freeze({ ...counts }),
  });

  const backoff = (attempt: number): number => Math.min(limits.backoffBaseMs * 2 ** (attempt - 1), limits.backoffMaxMs);

  /** One RPC read. In a group it first waits for its turn. */
  function readPort<T>(code: LiveDevnetFailureCode, signal: AbortSignal, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (group === undefined) return request(code, signal, call);
    return group.enterRead(signal).then((leave) => request(code, signal, call).finally(leave));
  }

  function receive(notification: LiveDevnetNotification): void {
    const { signature, slot } = (notification ?? {}) as Partial<LiveDevnetNotification>;
    if (matches(BASE58_64, signature) && isSlot(slot)) {
      const outcome = signatures.announce(signature, slot);
      if (outcome === "repeated") {
        counts.repeated += 1;
        return;
      }
      if (outcome === "waiting") counts.announced += 1;
      else counts.overflowed += 1;
    } else {
      counts.ignored += 1;
    }
    wake.abort();
  }

  async function verifyCluster(endpoint: LiveDevnetEndpoint): Promise<void> {
    const hash: unknown = await readPort("genesis-unavailable", ended.signal, (signal) => endpoint.rpc.getGenesisHash(signal));
    if (!matches(BASE58_32, hash)) throw new FeedFailure("genesis-unavailable", new Error("the reply is not a genesis hash"));
    if (hash !== genesis) throw new FeedFailure("cluster-refused", new Error("the endpoint is not on this " + cluster));
  }

  /** Lists the address from its newest transaction down to the checkpoint, or to where this run starts. */
  async function readListing(endpoint: LiveDevnetEndpoint): Promise<Listing> {
    const found: LiveDevnetSignature[] = [];
    const floor = cursor?.slot ?? startSlot;
    let limit = floor === null ? limits.initialTransactions : Math.min(limits.pageSize, OVERLAP_ROWS + signatures.waiting());
    const listing = (short: Listing["short"]): Listing => {
      try {
        return { found: withoutRepeats(found), short };
      } catch (cause) {
        throw new FeedFailure("read-invalid", cause);
      }
    };
    for (let page = 0; page < limits.maxPages; page += 1) {
      const before = found.at(-1);
      const query = { address, limit, ...(before === undefined ? {} : { before: before.signature }) };
      const reply = await readPort("read-failed", ended.signal, (signal) => endpoint.rpc.getSignaturesForAddress(query, signal));
      const older = checkPage(reply, limit, before);
      found.push(...older);
      if (floor === null) {
        // Fewer rows than asked for: this is the whole history, so everything counts from slot 0.
        // Otherwise the page may end inside a slot, and the feed starts at the next one.
        startSlot = older.length < limit ? 0 : older.at(-1)!.slot + 1;
        return listing(null);
      }
      const isEnd = older.length === 0;
      if (isEnd || older.at(-1)!.slot < floor) {
        const listed = cursor?.slotSignatures;
        const isReached = floor === 0 || found.some((row) => row.slot === floor && (listed?.includes(row.signature) ?? true));
        // Only the checkpoint proves that all newer rows are listed. Older rows do not, because a node that was down has
        // a hole in its history. When the listing has no newer row either, there is no gap, but the node is behind.
        const isShort = !isReached && (isEnd || (cursor !== null && found[0]!.slot > floor));
        return listing(isShort ? "history-unavailable" : null);
      }
      limit = limits.pageSize;
    }
    return listing("backfill-limit");
  }

  /** A listing, repeated while the node lists newer rows but not the checkpoint. */
  async function list(endpoint: LiveDevnetEndpoint): Promise<Listing> {
    for (let attempt = 1; ; attempt += 1) {
      const listing = await readListing(endpoint);
      if (listing.short !== "history-unavailable" || listing.found.length === 0 || attempt >= limits.maxAttempts) return listing;
      await pause(backoff(attempt), ended.signal);
    }
  }

  /**
   * Whether the node returns another transaction than the one that failed: the one at the checkpoint, or one of
   * a few from all over the listing. Bad ones often come in a row, and the one at the checkpoint can be bad
   * itself. After every failure the feed asks for other rows.
   */
  async function canRead(
    endpoint: LiveDevnetEndpoint, failed: string, found: readonly LiveDevnetSignature[], signal: AbortSignal,
  ): Promise<boolean> {
    const others = found.filter((row) => row.signature !== failed);
    const step = Math.ceil(others.length / MAX_PROBES);
    const probes = others.filter((_, at) => at % step === counts.failures % step);
    for (const { signature, slot } of cursor === null ? probes : [cursor, ...probes]) {
      try {
        const reply = await readPort("read-failed", signal, (own) => endpoint.rpc.getTransaction(signature, own));
        if (checkTransaction(reply, signature, slot) !== null) return true;
      } catch (error) {
        if (error instanceof Halted) throw error;
      }
    }
    return false;
  }

  /**
   * Reads a listed transaction, and again after a null, incomplete or failed reply. A node that answers can
   * miss a transaction, and that is a gap. A read that keeps failing is an outage and throws, so that no
   * outage turns into gaps. Only when it has failed in `maxAttempts` rounds, each time while the node returned
   * another transaction, is it this one that cannot be read. Bad transactions must not stop the feed.
   */
  async function readListed(
    endpoint: LiveDevnetEndpoint, row: LiveDevnetSignature, found: readonly LiveDevnetSignature[], signal: AbortSignal,
  ): Promise<TransactionRead> {
    const { signature, slot } = row;
    for (let attempt = 1; ; attempt += 1) {
      let transaction: RpcTransaction | null = null;
      let failure: unknown = null;
      try {
        const reply = await readPort("read-failed", signal, (own) => endpoint.rpc.getTransaction(signature, own));
        transaction = checkTransaction(reply, signature, slot);
      } catch (error) {
        if (error instanceof Halted) throw error;
        failure = error;
      }
      if (transaction !== null && isComplete(transaction)) return { ...placeOf(transaction), transaction, missing: null, listed: true };
      if (attempt < limits.maxAttempts) {
        await pause(backoff(attempt), signal);
        continue;
      }
      if (failure !== null) {
        if (!(await canRead(endpoint, signature, found, signal))) throw failure;
        const strikes = signatures.strike(signature);
        if (strikes < limits.maxAttempts) throw failure;
        // To go on without it is progress. It counts once, so a round that fails again and again still ends the feed.
        if (strikes === limits.maxAttempts) stalled = 0;
      }
      if (transaction === null) return { signature, slot, transaction, missing: "transaction-unavailable", listed: true };
      return { ...placeOf(transaction), transaction, missing: "transaction-incomplete", listed: true };
    }
  }

  /**
   * Reads a transaction that only an announcement names, once: it had many rounds to appear. The
   * signature and the slot are unproven, so even an error says nothing about the endpoint.
   */
  async function readAnnounced(endpoint: LiveDevnetEndpoint, entry: AnnouncedSignature, signal: AbortSignal): Promise<TransactionRead> {
    const { signature, slot } = entry;
    try {
      const reply = await readPort("read-failed", signal, (own) => endpoint.rpc.getTransaction(signature, own));
      const transaction = checkTransaction(reply, signature, null);
      if (transaction !== null) {
        return { ...placeOf(transaction), transaction, missing: isComplete(transaction) ? null : "transaction-incomplete", listed: false };
      }
    } catch (error) {
      if (error instanceof Halted) throw error;
    }
    return { signature, slot, transaction: null, missing: "transaction-unavailable", listed: false };
  }

  /** Reads transactions a few at a time and returns them in the order given. The first failure ends all. */
  async function readAll<T extends CheckpointTransaction>(
    wanted: readonly T[], read: (entry: T, signal: AbortSignal) => TransactionRead | Promise<TransactionRead>,
  ): Promise<TransactionRead[]> {
    const halt = new AbortController();
    const onEnd = () => halt.abort();
    ended.signal.addEventListener("abort", onEnd, { once: true });
    if (ended.signal.aborted) halt.abort();
    const done: TransactionRead[] = [];
    let next = 0;
    let first: unknown = null;
    const work = async (): Promise<void> => {
      while (next < wanted.length && first === null) {
        const at = next;
        next += 1;
        try {
          done[at] = await read(wanted[at]!, halt.signal);
        } catch (error) {
          first ??= error;
          halt.abort();
        }
      }
    };
    await Promise.all(Array.from({ length: limits.maxConcurrentReads }, work));
    ended.signal.removeEventListener("abort", onEnd);
    if (first !== null) throw first;
    return done;
  }

  /**
   * Indexes and commits one batch and, with `advance`, moves the checkpoint past it. A transaction that
   * this run delivered before is not delivered again, for example when only the checkpoint write failed.
   * The commit also reports the announced transactions below its checkpoint that are not in `found`: every
   * transaction that this round came across. Returns how many delivered ones the subscription had not announced.
   */
  async function deliver(
    endpoint: LiveDevnetEndpoint, found: readonly { readonly signature: string }[], reads: readonly TransactionRead[],
    slotGaps: readonly LiveDevnetGap[], advance: boolean, splitsSlot = false,
  ): Promise<number> {
    let unannounced = 0;
    const below = advance ? reads.at(-1)!.slot : cursor?.slot ?? 0;
    const slots = advance ? Object.freeze({ from: reads[0]!.slot, to: below }) : null;
    const commit = async (batch: readonly TransactionRead[]): Promise<void> => {
      // The feed may have stopped while the checkpoint was read. No commit starts after a stop.
      if (ended.signal.aborted) throw new Halted();
      const unsent = batch.filter((read) => !signatures.isSettled(read.signature));
      // Not those in the last slot: the checkpoint names the signatures of its slot, so the others are still found.
      const unlisted = signatures.unreported(found, lowestSlot(), below);
      if (unsent.length === 0 && unlisted.length === 0) return;
      const undecoded: RpcTransaction[] = [];
      let sent: LiveDevnetBatch;
      try {
        const result = indexTransactions(unsent.flatMap((read) => read.transaction ?? []), {
          ...options.indexer,
          network: cluster,
          onDecodeFailure: (transaction, error) => {
            undecoded.push(transaction);
            options.indexer.onDecodeFailure?.(transaction, error);
          },
        });
        const gaps = Object.freeze([...slotGaps, ...transactionGaps(unsent, undecoded, unlisted)]);
        const goesOn = splitsSlot || (advance && signatures.unreported(found, below, below + 1).length > 0);
        sent = Object.freeze({ ...result, endpoint: endpoint.id, late: !advance, slots, splitsSlot: goesOn, gaps });
        const last = reads.at(-1);
        handedOver = last === undefined ? null : { endpoint, last };
        // Not under a time limit: a commit that was given up could still land next to its retry.
        await options.commit(sent);
      } catch (cause) {
        // A group repeats a failed commit itself. It refuses a batch only when it has stopped this feed.
        if (group !== undefined && ended.signal.aborted) throw new Halted();
        throw new FeedFailure("commit-failed", cause);
      } finally {
        handedOver = null;
      }
      for (const { signature } of unlisted) signatures.report(signature);
      for (const { signature, slot, transaction, listed } of unsent) {
        if (transaction === null && !listed) {
          // Reported, but not settled: a listing that shows it later still gets it delivered.
          signatures.dismiss(signature);
          continue;
        }
        const announced = signatures.settle(signature, slot);
        if (!announced) unannounced += 1;
        if (transaction === null) continue;
        if (announced) counts.live += 1;
        else counts.backfilled += 1;
        if (!advance) counts.late += 1;
      }
      counts.events += sent.events.length;
      counts.gaps += sent.gaps.length;
    };
    if (!advance) {
      await commit(reads);
      return unannounced;
    }
    try {
      cursor = (await runCheckedCheckpointedBatch(options.checkpoint, reads, commit, { lastCommitted: cursor })).checkpoint;
      stalled = 0;
    } catch (error) {
      if (error instanceof FeedFailure || error instanceof Halted) throw error;
      // The node put one signature at two slots. Another endpoint may do better.
      if ((error instanceof CheckpointHealthError || error instanceof CheckpointError) && error.code === "invalid-transaction") {
        throw new FeedFailure("read-invalid", error);
      }
      cursorInDoubt = true;
      throw checkpointFailure(error);
    }
    return unannounced;
  }

  /** Reads the position from the store: at the start, and after a write that failed but may have landed. */
  async function loadCursor(): Promise<void> {
    let stored: IndexerCheckpoint | null;
    try {
      const resumed = await resumeCursor(options.checkpoint);
      stored = resumed.kind === "after" ? resumed.checkpoint : null;
    } catch (error) {
      throw checkpointFailure(error);
    }
    cursorInDoubt = false;
    // An older position is not taken over. The next batch then refuses it as a cursor regression.
    if (stored === null || (cursor !== null && stored.slot < cursor.slot)) return;
    cursor = stored;
    startSlot ??= stored.slot;
    for (const signature of stored.slotSignatures) signatures.settle(signature, stored.slot);
  }

  /** From this slot on, a transaction that is not settled is new to this run. An earlier run covered the slots below. */
  function lowestSlot(): number {
    return Math.max(startSlot ?? 0, signatures.floorSlot());
  }

  /** Whether a transaction below the checkpoint belongs to this run and was never delivered. */
  function isLate({ signature, slot }: CheckpointTransaction): boolean {
    return cursor !== null && slot < cursor.slot && slot >= lowestSlot() && !signatures.isSettled(signature);
  }

  /** Announced, but missing from every listing so far. They are read directly and placed by their real slot. */
  async function deliverUnlisted(
    endpoint: LiveDevnetEndpoint, listed: readonly LiveDevnetSignature[], overdue: readonly AnnouncedSignature[], newest: number,
  ): Promise<void> {
    const reads = await readAll(overdue, (entry, signal) => readAnnounced(endpoint, entry, signal));
    const found = [...listed, ...overdue];
    const isAhead = (read: TransactionRead) => read.transaction !== null && read.slot >= (cursor?.slot ?? startSlot ?? 0);
    const ahead = reads.filter(isAhead).sort((a, b) => a.slot - b.slot);
    // One that a commit has reported before, and that the node does not return either, is no news.
    const behind = reads.filter((read) => (read.transaction === null ? !signatures.isReported(read.signature) : isLate(read)));
    if (behind.length > 0) await deliver(endpoint, found, behind, [], false);
    const last = ahead.at(-1);
    if (last !== undefined) {
      const slotGaps = last.slot > newest ? [gapOf("listing-behind", { from: newest, to: last.slot })] : [];
      await deliver(endpoint, found, ahead, slotGaps, true);
    }
    // What is left lies below the slot where this run started: an earlier run covered it.
    for (const { signature } of overdue) signatures.dismiss(signature);
  }

  /** Where the batch that starts at `at` ends. `rows` are oldest first. */
  function batchEnd(rows: readonly LiveDevnetSignature[], at: number): number {
    const most = Math.min(at + limits.maxBatch, rows.length);
    if (group === undefined || most === rows.length) return most;
    let end = most;
    while (end > at && rows[end - 1]!.slot === rows[most]!.slot) end -= 1;
    return end > at ? end : most;
  }

  /**
   * Whether the listing ends before the checkpoint, so that the node has fallen behind. The phase says so at once: a
   * round can go on for long after its listing. When the node has caught up, the rest of that round is a backfill.
   */
  function checkBehind(found: readonly LiveDevnetSignature[]): boolean {
    const last = cursor;
    const isBehind = last !== null && !found.some((row) => row.signature === last.signature || row.slot > last.slot);
    if (isBehind) phase = "behind";
    else if (phase === "behind") phase = "backfilling";
    return isBehind;
  }

  /** Lists, reads and commits everything after the checkpoint. */
  async function runRound(
    endpoint: LiveDevnetEndpoint, isOpen: () => boolean,
  ): Promise<{ unannounced: number; unlisted: boolean; behind: boolean }> {
    if (cursorInDoubt) await loadCursor();
    const complete = group?.startRound(endpoint.id, cursor?.slot ?? null);
    const { found, short } = await list(endpoint);
    const isOld = checkBehind(found);
    const from = cursor?.slot ?? startSlot ?? 0;
    const after = cursor === null ? found.filter((row) => row.slot >= from) : pendingAfter({ kind: "after", checkpoint: cursor }, found);
    const fresh = after.reverse();
    const late = found.filter(isLate).reverse();
    // An old listing lacks every new transaction. So this round does not count against any of them.
    const missing = isOld ? [] : signatures.unlisted(found);

    const read = (row: LiveDevnetSignature, signal: AbortSignal) => signatures.isSettled(row.signature)
      ? { signature: row.signature, slot: row.slot, transaction: null, missing: null, listed: true }
      : revertedRead(row) ?? readListed(endpoint, row, found, signal);
    // Late ones first. A restart starts at the checkpoint, so after a stop only the newer ones would be found again.
    // This runs once without any, too: announced transactions below the checkpoint have to be reported.
    for (let at = 0; at === 0 || at < late.length; at += limits.maxBatch) {
      await deliver(endpoint, found, await readAll(late.slice(at, at + limits.maxBatch), read), [], false);
    }
    // Delivery runs oldest first. So when the oldest row is settled, all before it was delivered too.
    const isShort = short !== null && fresh.length > 0 && !signatures.isSettled(fresh[0]!.signature);
    let slotGaps = isShort ? [gapOf(short, { from, to: lowestSlotOf(found.filter((row) => row.slot >= from))! })] : [];
    let unannounced = 0;
    for (let at = 0, end = 0; at < fresh.length; at = end) {
      // The rest is found again after the reconnect. Nothing would announce new transactions until then.
      if (!isOpen()) return { unannounced, unlisted: false, behind: false };
      end = batchEnd(fresh, at);
      const splitsSlot = fresh[end]?.slot === fresh[end - 1]!.slot;
      unannounced += await deliver(endpoint, found, await readAll(fresh.slice(at, end), read), slotGaps, true, splitsSlot);
      slotGaps = [];
    }
    const overdue = missing.filter((entry) => entry.misses >= limits.maxUnlistedRounds).slice(0, limits.maxBatch);
    if (overdue.length > 0) await deliverUnlisted(endpoint, found, overdue, Math.max(from, found[0]?.slot ?? 0));
    // Every listed transaction is settled now, or else an earlier run covered it. Nobody has to wait for it.
    for (const { signature } of found) signatures.dismiss(signature);
    // Again, because the checkpoint has moved: to the newest row, or past the whole listing after a direct read.
    const behind = checkBehind(found);
    complete?.(behind ? undefined : lowestSlotOf(signatures.unreported(found, lowestSlot(), Number.MAX_SAFE_INTEGER)));
    return { unannounced, unlisted: missing.length > 0, behind };
  }

  async function peek(): Promise<number | null | undefined> {
    if (handedOver === null) return undefined;
    const { endpoint, last } = handedOver;
    try {
      const query = { address, limit: limits.pageSize };
      const reply = await readPort("read-failed", ended.signal, (signal) => endpoint.rpc.getSignaturesForAddress(query, signal));
      const page = checkPage(reply, limits.pageSize, undefined);
      const at = page.map((row) => row.signature).indexOf(last.signature);
      // Without the end of the batch, the node has fallen behind, or the page is full of newer transactions.
      if (at === -1) return page.length > 0 && page[0]!.slot > last.slot ? last.slot : undefined;
      return lowestSlotOf([...page.slice(0, at), ...signatures.unreported(page, last.slot, Number.MAX_SAFE_INTEGER)]);
    } catch (error) {
      if (!(error instanceof Halted)) report(error);
      return undefined;
    }
  }

  /** One connection, from the genesis check to its end. It always throws: a session has no other way to end. */
  async function runSession(endpoint: LiveDevnetEndpoint, onRound: (settled: boolean) => void): Promise<never> {
    phase = "connecting";
    await verifyCluster(endpoint);
    const closed = new AbortController();
    const close = () => {
      closed.abort();
      wake.abort();
    };
    closeSession = close;
    const handlers = {
      onLogs: (notification: LiveDevnetNotification) => {
        if (!closed.signal.aborted) receive(notification);
      },
      onClose: close,
    };
    const subscription = await request("subscribe-failed", ended.signal, async (signal) => {
      const opened = await endpoint.subscriptions.subscribeLogs({ address, commitment: "finalized" }, handlers, signal);
      if (typeof opened?.close !== "function") throw new TypeError("subscribeLogs must resolve to an object with close");
      return opened;
    }, closeQuietly);
    closeSession = () => {
      closeSession = () => {};
      close();
      closeQuietly(subscription);
    };
    counts.sessions += 1;
    phase = "backfilling";
    let idle = false;
    /** Rounds in a row in which the node was behind. */
    let lagging = 0;
    for (let first = true; !closed.signal.aborted; first = false) {
      wake = new AbortController();
      const { unannounced, unlisted, behind } = await runRound(endpoint, () => !closed.signal.aborted);
      onRound(!first && !behind);
      if (idle && unannounced > 0) throw new FeedFailure("subscription-silent");
      if (closed.signal.aborted) break;
      lagging = behind ? lagging + 1 : 0;
      if (lagging >= limits.maxAttempts) {
        throw new FeedFailure("endpoint-behind", new Error("no listing reached the checkpoint in " + lagging + " rounds"));
      }
      if (!behind) phase = "live";
      await pause(limits.roundIntervalMs, closed.signal);
      // `wake` does not count here. On a busy address the announcements would use up all attempts at once.
      if (behind) await pause(backoff(lagging), closed.signal);
      idle = !behind && !unlisted && (await pause(limits.idleMs, wake.signal)) === "elapsed";
    }
    throw new FeedFailure("subscription-closed");
  }

  function report(error: unknown): LiveDevnetFailureCode {
    const { code, cause } = error instanceof FeedFailure ? error : new FeedFailure("internal", error);
    lastFailure = code;
    counts.failures += 1;
    try {
      void Promise.resolve(options.onFailure?.(Object.freeze({ code, endpoint: endpointId, cause }))).catch(() => {});
    } catch {
      // An observer that fails must not end the feed.
    }
    return code;
  }

  async function run(): Promise<"stopped" | "failed"> {
    try {
      await loadCursor();
    } catch (error) {
      report(error);
      return "failed";
    }
    /** Connections in a row without a second round on a node that keeps up. Each one waits longer than the last. */
    let brief = 0;
    while (!ended.signal.aborted) {
      const endpoint = candidates[0]!;
      endpointId = endpoint.id;
      candidates = [...candidates.slice(1), endpoint];
      const error: unknown = await runSession(endpoint, (settled) => {
        stalled = 0;
        if (settled) brief = 0;
      }).catch((reason: unknown) => reason);
      closeSession();
      if (ended.signal.aborted) {
        // A stop ends every session. Only a commit that failed on its way out is news.
        if (error instanceof FeedFailure && error.code !== "subscription-closed") report(error);
        break;
      }
      const code = report(error);
      if (code === "cluster-refused") {
        refusedEndpoints = Object.freeze([...refusedEndpoints, endpoint.id]);
        candidates = candidates.filter((other) => other !== endpoint);
        if (candidates.length === 0) return "failed";
        continue;
      }
      stalled += 1;
      brief += 1;
      if (code === "checkpoint-refused" || code === "internal" || stalled >= limits.maxFailures) return "failed";
      phase = "waiting";
      await pause(backoff(brief), ended.signal);
    }
    return "stopped";
  }

  const done = run().then((last) => {
    phase = last;
    return status();
  });
  return {
    status,
    refresh: () => wake.abort(),
    peek,
    done,
    stop() {
      ended.abort();
      closeSession();
      return done;
    },
  };
}

/** Where a transaction stands in the chain: what the checkpoint orders by. */
function placeOf({ signature, slot, transactionIndex }: RpcTransaction): CheckpointTransaction {
  return { signature, slot, ...(transactionIndex === undefined ? {} : { transactionIndex }) };
}
