/**
 * A trade count that a replay cannot raise twice.
 *
 * The live devnet feed can hand over a trade twice. After a crash between `commit` and the checkpoint write, the batch
 * comes again. A replay of a gap reads whole slots, delivered trades included. The checkpoint cannot tell: it names only
 * the signatures of its own slot. So `createTradeCounter` keeps the count, its ids and the open gaps in one record, and
 * replaces it in one write. Its memory is bounded. Where ids were given up, a trade it does not know can be new or a
 * repeat. Such a trade is `undecided`: it is not counted, and the count stays "incomplete" for good.
 *
 * Contract for the host:
 * - Await `count(batch)` in `commit` of `startLiveDevnetFeed`, with one counter and one store per feed.
 * - Read each range of `openGaps` again, split by `planBackfill` if it is long. Index all finalized transactions of the
 *   address in it. Give both to `replay`. Give nothing after a read that failed or lacks one: the gap stays open. It also
 *   stays open when a node returns one without its metadata, block time or logs. Read the range again later.
 * - Restore a backup of this store only with the checkpoint of the same moment. An older count lacks trades.
 * - Keep other totals, such as volume, in a store that drops repeated ids. A crash can come before they are saved.
 */

import type { EventEnvelope, SlotRange } from "@bark/stream";
import {
  CHECKPOINT_VERSION, CheckpointError, advanceTradeCount, decodeTradeCount, encodeTradeCount, ownElements, slotUnion, tradesIn,
  type CheckpointStore, type TradeCount, type TradeDelivery, type TradeOutcome,
} from "./checkpoint.js";
import type { IndexResult, RpcTransaction } from "./indexer.js";
import type { LiveDevnetBatch, LiveDevnetGap } from "./indexer-live-devnet.js";

export interface TradeCounterOptions {
  /** Holds only this count, for example a FileTradeCountStore. This counter is its only writer. */
  readonly store: CheckpointStore;
  readonly network: TradeCount["network"];
  /** The address that the feed watches. The stored count of another feed is refused. */
  readonly address: string;
  /** Most ids and gaps in the record. A delivery that needs more is refused, so raise it then. At the default, 10,000, a write has about 1 MB. */
  readonly maxEntries?: number;
}

/** What the stored count proves. When that is nothing, every field but `status` and `openGaps` is null, never zero. */
export interface TradeCountReport {
  /**
   * - "unknown": nothing was ever counted. That is not a count of zero.
   * - "incomplete": trades may be missing, in `openGaps` or, when `partial`, for good.
   * - "no-open-gap": every trade that the feed knows of from `fromSlot` to `throughSlot` is counted. It does not say that the
   *   feed is live or has caught up with the chain. Only the phase of the feed says that.
   */
  readonly status: "unknown" | "incomplete" | "no-open-gap";
  readonly trades: number | null;
  readonly fromSlot: number | null;
  readonly throughSlot: number | null;
  /** Slots that may hold missing trades. A replay settles them. */
  readonly openGaps: readonly SlotRange[];
  readonly partial: boolean | null;
}

/** The trades of one delivery. Only `counted` raised the count. `undecided` ones are new or repeats: nothing can tell. */
export interface TradeCountStep extends Readonly<Record<TradeOutcome, readonly EventEnvelope[]>> {
  readonly report: TradeCountReport;
}

/** Calls run one after the other. So a replay and a live batch never overwrite each other. */
export interface TradeCounter {
  /** Counts one batch of the live feed and opens its gaps. */
  count(batch: LiveDevnetBatch): Promise<TradeCountStep>;
  /** Counts what a replay of `range` adds. Closes the gaps in it, unless a transaction lacks evidence. `result` is what
   *  `indexTransactions` made of `transactions`. It does not say when logs were missing. Refused when their numbers differ.
   *  Also refused below `fromSlot`, where nothing was watched. */
  replay(range: SlotRange, transactions: readonly RpcTransaction[], result: IndexResult): Promise<TradeCountStep>;
  /** The stored count, once the calls before this one have ended. */
  report(): Promise<TradeCountReport>;
}

/** Why `indexTransactions` can have left a trade unread. */
const UNREAD = ["missing-metadata", "missing-block-time", "decode-failed", "venue-program-changed"];

/** The rule of the live feed for a "transaction-incomplete" gap. Without logs, a decoder reports no trade at all. */
function hasEvidence({ meta, blockTime }: RpcTransaction): boolean {
  if (meta == null || meta.err === undefined) return false;
  return meta.err !== null || (Number.isSafeInteger(blockTime) && Array.isArray(meta.logMessages));
}

function reportOf(count: TradeCount | null): TradeCountReport {
  const { trades = null, fromSlot = null, throughSlot = null, gaps = [], partial = null } = count ?? {};
  const status = count === null ? "unknown" : throughSlot === null || partial || gaps.length > 0 ? "incomplete" : "no-open-gap";
  return Object.freeze({ status, trades, fromSlot, throughSlot, openGaps: Object.freeze(gaps.map((gap) => Object.freeze({ ...gap }))), partial });
}

export function createTradeCounter(options: TradeCounterOptions): TradeCounter {
  const { store, network, address, maxEntries = 10_000 } = options;
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) throw new RangeError("maxEntries must be a positive safe integer");
  const start: TradeCount = {
    version: CHECKPOINT_VERSION, network, address, trades: 0, fromSlot: null, throughSlot: null, partial: false, gaps: [], floorSlot: 0, counted: [],
  };
  encodeTradeCount(start); // Throws for a network or address that no record can have.
  /** The stored record. Undefined before the first read, and after a write that failed: it may have landed. */
  let held: TradeCount | null | undefined;
  let last: Promise<unknown> = Promise.resolve();

  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = last.then(work);
    last = turn.catch(() => {});
    return turn;
  }

  async function load(): Promise<TradeCount | null> {
    if (held !== undefined) return held;
    const text = await store.read();
    const stored = text === null ? null : decodeTradeCount(text);
    if (stored !== null && (stored.network !== network || stored.address !== address)) {
      throw new CheckpointError("corrupt", "trade count refused: it belongs to another address or network");
    }
    return (held = stored);
  }

  /** Reads everything from the caller's objects before the first wait. A later change of them changes nothing. */
  function apply(events: unknown, delivery: Omit<TradeDelivery, "trades">): Promise<TradeCountStep> {
    const read = tradesIn(events);
    return inTurn(async () => {
      const { next, outcomes } = advanceTradeCount((await load()) ?? start, { ...delivery, trades: read.map(({ trade }) => trade) }, maxEntries);
      const text = encodeTradeCount(next);
      held = undefined;
      await store.write(text);
      held = next;
      const those = (outcome: TradeOutcome) => Object.freeze(read.filter((_, at) => outcomes[at] === outcome).map(({ event }) => event));
      return Object.freeze({ counted: those("counted"), repeated: those("repeated"), undecided: those("undecided"), report: reportOf(next) });
    });
  }

  return Object.freeze({
    async count(batch: LiveDevnetBatch) {
      const { events, gaps, slots, splitsSlot, incomplete } = batch;
      const missing = slotUnion(ownElements(gaps).map((gap) => (gap as LiveDevnetGap).range));
      // A split slot goes on in a later batch, so the feed has not passed it yet.
      const [passed = null] = slots === null ? [] : slotUnion([slots]).map(({ from, to }) => ({ from, through: splitsSlot === false ? to : to - 1 }));
      return apply(events, { missing, passed, replayed: null, partial: incomplete.transactions !== 0 });
    },
    async replay(range: SlotRange, transactions: readonly RpcTransaction[], result: IndexResult) {
      const { events, stats: { seen, unclassifiedReasons }, incomplete } = result;
      const read = ownElements(transactions) as RpcTransaction[];
      if (read.length !== seen) throw new CheckpointError("invalid-transaction", "the replay read " + read.length + " transactions, but its result is of " + seen);
      const partial = incomplete.transactions !== 0 || !read.every(hasEvidence) || UNREAD.some((reason) => Object.hasOwn(unclassifiedReasons, reason));
      return apply(events, { missing: [], passed: null, replayed: slotUnion([range])[0]!, partial });
    },
    report: () => inTurn(async () => reportOf(await load())),
  });
}
