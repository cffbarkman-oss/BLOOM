/**
 * Live trade tape: the newest buys, sells and failed transactions of a devnet feed, as a page shows them.
 *
 * The host feeds what its Solana subscriptions report. The tape does no I/O and has no timer. It reads the time only
 * to say how old its newest update is.
 *
 *   observe(event at a commitment)   a decoded trade. Other event kinds are ignored, so a whole stream fits.
 *   observeFailure(transaction)      a transaction that reverted. It moved no tokens, so its row has no amounts.
 *   notice(status or clock)          a signature reached a commitment level, or the chain slot advanced.
 *   rollback(slot)                   the cluster left the fork above this slot.
 *
 * The rules are those of the modules it builds on. canonicalEventId and mergeReplayOccurrence make repeats free,
 * stepCommitment moves a commitment only upwards, applyRollback decides what a fork switch removes, compareEvents
 * gives the order, and createFanoutHub queues updates for the subscribers.
 *
 * The transaction is the unit. Its trades share one commitment level, one block and one fate.
 *
 * - One transaction can run in different blocks on two forks, with different amounts, or fail on one of them. So
 *   when a stronger commitment names another slot, the old rows leave the tape at once. While the new block's
 *   trades are unknown, awaiting() lists the signature. The host then reads that transaction again. Snapshots and
 *   updates carry the same list, each entry with its old block time. So a chart knows which seconds may lack a trade.
 * - A weaker copy from the same block adds a missing trade but never lowers the level. One from another
 *   block is superseded.
 * - Two copies from one block that disagree are both evidence. The first stays, and every row of the transaction
 *   says `disputed`.
 * - A transaction that is not final within maxUnfinalizedSlots leaves the tape. That does not prove it did
 *   not execute. Only a finalized observation brings it back.
 * - After a rollback, a new delivery of a removed trade is new evidence and is shown again, as the dedupe window
 *   does. A dead fork's trade then leaves through the bound above. The row says `abandoned` until a stronger
 *   commitment or a later block proves it. A reader must not count it before that.
 *
 * Bounds. The tape holds at most maxTrades trades. A transaction whose trades are hidden or awaited still counts,
 * as at least one. The oldest transactions in chain order go first, and nothing that sorts at or below an evicted
 * one is taken again, unless a rollback abandoned those slots. So a late copy from an old block cannot come back,
 * and that needs no memory of old ids. A copy without a position could be of any transaction in its slot. If one
 * with a known position was evicted from that slot, only a finalized copy without one is taken. The tape also
 * remembers the last maxTrades finalized transactions that it evicted, and the last maxTrades that a rollback
 * removed. So it refuses a finalized copy of a remembered one. A dead fork's copy from a newer block still
 * shows as processed and leaves through maxUnfinalizedSlots, but its label is never live. For older ones two limits
 * remain: such a finalized copy shows the trade again, and such a dead fork's copy looks like a new trade. There are
 * at most maxSubscribers subscribers with at most maxQueuedUpdates waiting updates each.
 *
 * Freshness. freshness(maxAgeMs, gaps) labels the tape live, partial, stale, awaiting, rolled-back, empty or unknown.
 * liveTapeLabels labels each transaction. See stream-tape-freshness-label.ts. No update carries the label, because it
 * changes with time alone. It covers one revision only, so send it in the same message as the read, or the rows read
 * stale in between. Repeat both, take() and label, once a second or so.
 *
 * A host must pass on clock notices: subscribe to slots too, and call notice({ kind: "clock", observedSlot }) for
 * each new one. Only they show that a block is recent, and only they expire old transactions. No tape is live unless a
 * higher slot came in within maxAgeMs, however many trades come in.
 *
 * It must also say which slots its feed did not read, because the tape cannot see a lost message. `gaps` is what
 * createGapDetector() lists in openRanges(source), with { from, to: null } while a subscription is down. A host that
 * cannot tell passes "unknown", and then no tape is live.
 *
 * Subscribers. The first read is a snapshot, and later reads are updates for applyLiveTapeUpdate. A subscriber
 * that falls behind loses its queue, not its place: its next read is a fresh snapshot with `resync: true`.
 *
 *   for (;;) {
 *     await subscription.ready();
 *     const read = subscription.take();
 *     if (read.status === "ended") break;
 *     const label = tape.freshness(maxAgeMs, gaps);          // before any await, so it describes what was read
 *     if (read.status === "snapshot") await send(read, label);      // resync: replace everything shown so far
 *     if (read.status === "updates") await send(read.updates, label);
 *   }
 *
 * Rows, updates and snapshots are frozen and shared, and an unchanged row stays the same object. Amounts are
 * bigints in raw units, so a host that sends JSON writes them as strings. Revisions mean nothing across two tapes;
 * a host that sends them out adds a tape id.
 *
 * Process memory only. Rows may carry public wallet addresses. The bounds above limit how long they stay. The
 * privacy data map gate does not list the plain records and arrays that this and the other live modules here use.
 */

import type { CoverageGap } from "./bar-coverage.js";
import {
  stepCommitment, expireCommitment,
  type CommitmentNotice, type CommitmentPolicy, type CommitmentStatusNotice, type CommitmentTrack,
} from "./commitment.js";
import {
  canonicalEventId, compareEvents, eventId, validateEvent, type EventEnvelope, type EventOrderKey, type EventSource,
} from "./events.js";
import { createFanoutHub, type FanoutSubscription } from "./fanout-hub.js";
import { mergeReplayOccurrence } from "./replay-merge.js";
import { applyRollback, type CommittedEvent, type RollbackNotice, type StreamCommitment } from "./rollback.js";
import {
  createDepartedTransactions, labelLiveTape, lacksProof, lastGapSlot, type LiveTapeFreshness, type LiveTapeProof,
} from "./stream-tape-freshness-label.js";
import { tradeFactsFromEvent, type TradeFacts } from "./trades.js";

/** Where the trades happened. Every snapshot says so. Mainnet is refused. */
export type LiveTapeNetwork = "devnet" | "localnet" | "synthetic";

/**
 * The slots that the feed of a tape did not read, whatever the reason. An empty list says that nothing is known to be
 * missing. A null `to` says that the gap has no end yet. "unknown": the host cannot tell.
 */
export type LiveTapeGaps = readonly CoverageGap[] | "unknown";

/** Every limit is a positive safe integer. */
export interface LiveTapePolicy {
  network: LiveTapeNetwork;
  /** Most trades on the tape. */
  maxTrades: number;
  /** As in CommitmentPolicy. Solana finalizes in about 32 slots, so 150 leaves room for a slow cluster. */
  maxUnfinalizedSlots: number;
  maxSubscribers: number;
  /** Most updates that wait for one subscriber. One more, and it needs a snapshot. */
  maxQueuedUpdates: number;
  /** Times arrivals, in milliseconds from any fixed start. It must never go back. performance.now by default. */
  now?: () => number;
  /** Unix milliseconds, to compare with block times. Date.now by default. */
  wallNow?: () => number;
}

/** A transaction that landed in a block and reverted. */
export interface FailedTransaction {
  signature: string;
  slot: number;
  /** The venue whose instruction the transaction called. */
  source: EventSource;
  commitment: StreamCommitment;
  transactionIndex?: number;
  /** Unix seconds from the block. A log subscription does not report it: leave it out. */
  blockTime?: number | null;
  mint?: string;
  pool?: string;
  trader?: string;
}

interface LiveTapeRowBase {
  /** Unique on the tape. It stays the same for the life of the row. */
  readonly id: string;
  readonly signature: string;
  readonly slot: number;
  /** Position in the block. Absent means unknown: the order inside the slot is then not proven. */
  readonly transactionIndex?: number;
  readonly index: number;
  readonly source: EventSource;
  /** Only finalized is final. */
  readonly commitment: StreamCommitment;
  /** Two observations of this transaction in this block disagree. The row shows the first one. */
  readonly disputed: boolean;
  /**
   * A rollback abandoned this block, or the transaction is final in another one, and nothing has proven this copy
   * since. It does not depend on time. The proven row is sent again without it. Absent otherwise.
   */
  readonly abandoned?: true;
  readonly mint?: string;
  readonly pool?: string;
  readonly trader?: string;
}

export interface LiveTapeTradeRow extends LiveTapeRowBase, Readonly<Omit<TradeFacts, "side" | "trader">> {
  /** What the trader did. */
  readonly outcome: "buy" | "sell" | "unknown-side";
  readonly blockTime: number;
}

/** It cost the sender a network fee, and nothing was bought or sold. */
export interface LiveTapeFailedRow extends LiveTapeRowBase {
  readonly outcome: "failed";
  /** Null when the feed did not report it. */
  readonly blockTime: number | null;
}

export type LiveTapeRow = LiveTapeTradeRow | LiveTapeFailedRow;

/**
 * Why a row left.
 * evicted: newer trades took its place, or it landed in a block too old for the tape.
 * moved: the transaction landed in another block.
 * not-finalized: see maxUnfinalizedSlots; its outcome is unknown.
 */
export type LiveTapeRemoval = "evicted" | "rolled-back" | "moved" | "not-finalized";

export type LiveTapeChange =
  /** A new row, or the new version of the row with this id. */
  | { readonly type: "set"; readonly row: LiveTapeRow }
  | {
    readonly type: "remove"; readonly id: string; readonly reason: LiveTapeRemoval;
    /** Only with "evicted": the row was from a dead block, and the transaction landed in this one, too old for the tape. */
    readonly slot?: number;
  };

/** A transaction that landed in another block than the one the tape had read. Its trades there are not known yet. */
export interface LiveTapeAwaited {
  readonly signature: string;
  /** The block that holds it. */
  readonly slot: number;
  /** The block that the tape had read, and its time in Unix seconds. Null when the feed did not report it. */
  readonly oldSlot: number;
  readonly oldBlockTime: number | null;
  /** The tokens that it traded in the old block. Null when one of them is unknown. */
  readonly mints: readonly string[] | null;
}

export interface LiveTapeUpdate {
  /** One more than the revision it applies to. */
  readonly revision: number;
  readonly changes: readonly LiveTapeChange[];
  /** All that the tape awaits after this update, not only what is new. Absent when it awaits nothing. */
  readonly awaiting?: readonly LiveTapeAwaited[];
}

export interface LiveTapeSnapshot {
  readonly network: LiveTapeNetwork;
  readonly revision: number;
  /** The most rows a snapshot can hold. */
  readonly limit: number;
  /** Newest first, in the reverse of the shared replay order. */
  readonly rows: readonly LiveTapeRow[];
  /** Transactions whose trades are missing from the rows. Absent when there are none. */
  readonly awaiting?: readonly LiveTapeAwaited[];
}

/**
 * Why an input changed nothing:
 * - not-a-trade: another event kind.
 * - older-than-tape: at or below a transaction that was evicted, or it may be one: its position is unknown.
 * - unknown-signature: a status for a transaction the tape does not hold. Deliver the trade itself.
 * - slot-conflict: another slot at the same or a fixed level (see commitment.ts).
 * - superseded: a weaker copy from a block that a stronger commitment replaced.
 * - not-finalized: the transaction passed its bound, and this is no finalized evidence.
 */
export type LiveTapeIgnored =
  "not-a-trade" | "older-than-tape" | "unknown-signature" | "slot-conflict" | "superseded" | "not-finalized";

export type LiveTapeStep =
  /** The rows changed, or what the tape awaits. */
  | { readonly status: "applied"; readonly revision: number }
  /** Nothing a reader could see: a repeat, for example. */
  | { readonly status: "unchanged" }
  | { readonly status: "ignored"; readonly reason: LiveTapeIgnored }
  /** Malformed input. The tape is as it was. */
  | { readonly status: "refused"; readonly message: string };

export interface LiveTapeRollback {
  /** The tape's revision after the rollback. */
  readonly revision: number;
  /** Ids of the rows that left, in replay order. */
  readonly removed: readonly string[];
  /** Ids of finalized rows above the slot, in replay order. They stay, and they contradict the notice. */
  readonly finalizedAboveSlot: readonly string[];
}

export type LiveTapeRead =
  /** Replace everything. resync: updates were lost because this subscriber fell behind. */
  | { readonly status: "snapshot"; readonly resync: boolean; readonly snapshot: LiveTapeSnapshot }
  /** At least one, oldest first. */
  | { readonly status: "updates"; readonly updates: LiveTapeUpdate[] }
  | { readonly status: "idle" }
  | { readonly status: "ended"; readonly reason: "unsubscribed" | "closed" };

export interface LiveTapeSubscription {
  /** Resolves once take() has something to report. Never rejects. */
  ready(): Promise<void>;
  take(): LiveTapeRead;
  /** False when it had already ended. */
  unsubscribe(): boolean;
}

export type LiveTapeSubscribe =
  | { readonly status: "subscribed"; readonly subscription: LiveTapeSubscription }
  | { readonly status: "refused"; readonly reason: "full" | "closed" };

export interface LiveTapeCounts {
  rows: number;
  /** Transactions held, hidden ones included. */
  transactions: number;
  /** Hidden because they were not final in time. */
  overdue: number;
  subscribers: number;
  /** Updates waiting now, summed over all subscribers. */
  queuedUpdates: number;
  /** Times a subscriber fell behind, since the tape was made. */
  resyncs: number;
}

export interface LiveTape {
  observe(observation: CommittedEvent): LiveTapeStep;
  observeFailure(failure: FailedTransaction): LiveTapeStep;
  /**
   * A status concerns its own signature only. Clock notices expire old transactions, and without them no tape is
   * ever live. Send one for each new slot.
   */
  notice(notice: CommitmentNotice): LiveTapeStep;
  /** Throws RangeError on a malformed notice, as applyRollback does. */
  rollback(notice: RollbackNotice): LiveTapeRollback;
  snapshot(): LiveTapeSnapshot;
  /** Signatures that landed in another block than the one the tape had read. Read them again and observe them. */
  awaiting(): string[];
  /**
   * The label of the tape at this moment. It is stale when the newest update or the last new slot is older than
   * maxAgeMs, and partial when a gap can hide what belongs on it. Throws RangeError unless maxAgeMs is a positive safe
   * integer. Throws TypeError or RangeError when `gaps` is missing or malformed.
   */
  freshness(maxAgeMs: number, gaps: LiveTapeGaps): LiveTapeFreshness;
  subscribe(): LiveTapeSubscribe;
  /** Ends every subscription and refuses new ones. The tape can still be read. False when already closed. */
  close(): boolean;
  counts(): LiveTapeCounts;
}

/** One trade or failure, copied out of the caller's object. The transaction's position is kept on HeldTransaction. */
interface Sighting {
  readonly id: string;
  readonly kind?: "trade";
  readonly signature: string;
  readonly source: EventSource;
  readonly slot: number;
  readonly index: number;
  readonly blockTime?: number;
  readonly mint?: string;
  readonly pool?: string;
  readonly payload: TradeFacts | { readonly failed: true; readonly trader?: string };
}

interface Reading {
  readonly sighting: Sighting;
  readonly commitment: StreamCommitment;
  readonly transactionIndex: number | undefined;
}

interface HeldTransaction {
  readonly signature: string;
  track: CommitmentTrack;
  transactionIndex: number | undefined;
  /** What the block at track.slot says about it. Empty: that block has not been read yet. */
  sightings: readonly Sighting[];
  /** Set exactly while there are no sightings. */
  awaited: LiveTapeAwaited | undefined;
  /** When the first of them came in, by now(). A later level, sibling or field does not renew it. */
  arrivedAtMs: number;
  disputed: boolean;
  /** The level that it must reach to count as live. Undefined when nothing speaks against its block. */
  proof: LiveTapeProof | undefined;
  /** Its rows as subscribers know them, newest first. */
  rows: readonly LiveTapeRow[];
  /** Set once the tape has let go of it. */
  gone: "evicted" | "rolled-back" | undefined;
}

/** The newest trade or failure with a known block time: when it came in, and which block it is in. */
interface NewestUpdate {
  readonly arrivedAtMs: number;
  readonly slot: number;
  /** Unix seconds. */
  readonly blockTime: number;
}

/** Solana runs at most 64 instructions in one transaction, inner ones included, and a swap is at least one. */
const MAX_TRADES_PER_TRANSACTION = 64;
/** Longer than any signature (88 characters) or address (44). It bounds what one row can hold. */
const MAX_TEXT_LENGTH = 128;
const TOPIC = "tape";

const UNCHANGED: LiveTapeStep = Object.freeze({ status: "unchanged" });

function ignored(reason: LiveTapeIgnored): LiveTapeStep {
  return { status: "ignored", reason };
}

function refused(message: string): LiveTapeStep {
  return { status: "refused", message };
}

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function checkPositive(name: string, value: unknown): void {
  if (!isOrdinal(value) || value === 0) {
    throw new RangeError(name + " must be a positive safe integer, got " + String(value));
  }
}

function checkText(name: string, value: unknown): void {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_TEXT_LENGTH) {
    throw new RangeError(name + " must be a string of 1 to " + MAX_TEXT_LENGTH + " characters");
  }
}

function checkOptionalText(name: string, value: unknown): void {
  if (value !== undefined) checkText(name, value);
}

/** The checks that trades and failures share. */
function checkEnvelope(event: EventEnvelope, commitment: unknown): void {
  checkText("signature", event.signature);
  checkOptionalText("mint", event.mint);
  checkOptionalText("pool", event.pool);
  if (typeof commitment !== "string") throw new TypeError("commitment must be a string");
  const errors = validateEvent(event);
  if (errors.length > 0) throw new RangeError(errors.map(({ message }) => message).join("; "));
}

/** Undefined for another event kind. Throws on a malformed trade. Every field is read once. */
function readTrade(observation: CommittedEvent): Reading | undefined {
  const { event: given, commitment } = observation;
  const { id, kind, source, slot, transactionIndex, index, blockTime, signature, mint, pool, payload } = given;
  if (typeof kind !== "string") throw new TypeError("an event needs a kind");
  if (kind !== "trade") return undefined;
  const event: EventEnvelope = { id, kind, source, slot, index, blockTime, signature, payload };
  if (transactionIndex !== undefined) event.transactionIndex = transactionIndex;
  if (mint !== undefined) event.mint = mint;
  if (pool !== undefined) event.pool = pool;
  checkEnvelope(event, commitment);
  const facts = tradeFactsFromEvent(event);
  checkOptionalText("quote mint", facts.quoteMint);
  checkOptionalText("trader", facts.trader);
  const { transactionIndex: position, ...rest } = event;
  return {
    sighting: { ...rest, id: canonicalEventId(event), kind, payload: facts },
    commitment,
    transactionIndex: position,
  };
}

/** Throws on a malformed failure. Every field is read once. */
function readFailure(failure: FailedTransaction): Reading {
  const { signature, slot, source, commitment, transactionIndex, blockTime, mint, pool, trader } = failure;
  const timeKnown = blockTime !== undefined && blockTime !== null;
  // A failure is not an event of the stream. It borrows an envelope only to pass the same identity checks.
  const event: EventEnvelope = {
    id: eventId(signature, 0, source, "trade"), kind: "trade", source, slot, index: 0,
    blockTime: timeKnown ? blockTime : 1, signature, payload: undefined,
  };
  if (transactionIndex !== undefined) event.transactionIndex = transactionIndex;
  if (mint !== undefined) event.mint = mint;
  if (pool !== undefined) event.pool = pool;
  checkEnvelope(event, commitment);
  checkOptionalText("trader", trader);
  if (!isOrdinal(event.blockTime)) throw new RangeError("blockTime must be a safe integer of unix seconds");
  return {
    sighting: {
      id: signature + ":failed", signature, source, slot, index: 0,
      ...(timeKnown ? { blockTime } : {}),
      ...(mint === undefined ? {} : { mint }),
      ...(pool === undefined ? {} : { pool }),
      payload: { failed: true, ...(trader === undefined ? {} : { trader }) },
    },
    commitment,
    transactionIndex,
  };
}

function isFailure(sighting: Sighting): boolean {
  return "failed" in sighting.payload;
}

function rowOf(sighting: Sighting, transaction: HeldTransaction): LiveTapeRow {
  const { id, signature, slot, index, source, blockTime, mint, pool, payload } = sighting;
  const { transactionIndex, disputed, track, proof } = transaction;
  const base = {
    id, signature, slot, index, source, commitment: track.level, disputed,
    ...(proof === undefined ? {} : { abandoned: true as const }),
    ...(transactionIndex === undefined ? {} : { transactionIndex }),
    ...(mint === undefined ? {} : { mint }),
    ...(pool === undefined ? {} : { pool }),
    ...(payload.trader === undefined ? {} : { trader: payload.trader }),
  };
  if ("failed" in payload) return Object.freeze({ ...base, outcome: "failed", blockTime: blockTime ?? null });
  const { side, ...amounts } = payload;
  // Every trade event carries a block time; validateEvent refuses one without it.
  return Object.freeze({ ...base, ...amounts, outcome: side ?? "unknown-side", blockTime: blockTime! });
}

/** What to say about a transaction that a status found in this slot, from what its old block said. */
function awaitedIn(slot: number, { signature, track, sightings, awaited }: HeldTransaction): LiveTapeAwaited {
  if (awaited !== undefined) return Object.freeze({ ...awaited, slot });
  const times = sightings.flatMap(({ blockTime }) => blockTime ?? []);
  const mints = sightings.flatMap(({ mint }) => mint ?? []);
  return Object.freeze({
    signature, slot, oldSlot: track.slot, oldBlockTime: times.length === 0 ? null : Math.min(...times),
    mints: mints.length < sightings.length ? null : Object.freeze(mints.filter((mint, at) => mints.indexOf(mint) === at)),
  });
}

/** The places that a transaction takes on the tape: one for each trade, and one while it has none. */
function placesOf(sightings: readonly Sighting[]): number {
  return Math.max(1, sightings.length);
}

/**
 * The update with the highest block time among `known` and the rows that nothing speaks against. In one second the
 * higher slot is newer. In one block the first arrival counts, so a late trade of a known block does not renew it.
 */
function newestOf(transactions: readonly HeldTransaction[], known?: NewestUpdate): NewestUpdate | undefined {
  let newest = known;
  for (const { rows, proof, track: { slot }, arrivedAtMs } of transactions) {
    if (proof !== undefined) continue;
    for (const { blockTime } of rows) {
      if (blockTime === null) continue;
      const later = newest === undefined ? 1 : blockTime - newest.blockTime || slot - newest.slot;
      if (later > 0 || (later === 0 && arrivedAtMs < newest!.arrivedAtMs)) newest = { arrivedAtMs, slot, blockTime };
    }
  }
  return newest;
}

function newestFirst(a: EventOrderKey, b: EventOrderKey): number {
  return compareEvents(b, a);
}

function orderKey(signature: string, slot: number, transactionIndex: number | undefined): EventOrderKey {
  return { id: signature, signature, index: 0, slot, ...(transactionIndex === undefined ? {} : { transactionIndex }) };
}

function keyOf({ signature, track, transactionIndex }: HeldTransaction): EventOrderKey {
  return orderKey(signature, track.slot, transactionIndex);
}

/** The row that is already out when it says the same, so an unchanged row stays the same object. */
function keepRow(rows: readonly LiveTapeRow[], next: LiveTapeRow): LiveTapeRow {
  const known = rows.find(({ id }) => id === next.id);
  if (known === undefined) return next;
  const [before, after] = [known, next] as unknown as [Record<string, unknown>, Record<string, unknown>];
  const names = Object.keys(after);
  const same = names.length === Object.keys(before).length && names.every((name) => before[name] === after[name]);
  return same ? known : next;
}

/**
 * Applies one update to a snapshot and returns the next one, equal to the tape's own at that revision. An update
 * that the snapshot already contains returns it unchanged. Undefined means updates are missing in between: load
 * a new snapshot.
 */
export function applyLiveTapeUpdate(snapshot: LiveTapeSnapshot, update: LiveTapeUpdate): LiveTapeSnapshot | undefined {
  if (update.revision <= snapshot.revision) return snapshot;
  if (update.revision !== snapshot.revision + 1) return undefined;
  // Null-prototype record: no id can reach Object.prototype.
  const byId: Record<string, LiveTapeRow> = Object.create(null);
  const { awaiting: _before, ...rest } = snapshot;
  for (const row of rest.rows) byId[row.id] = row;
  for (const change of update.changes) {
    if (change.type === "set") byId[change.row.id] = change.row;
    else delete byId[change.id];
  }
  return Object.freeze({
    ...rest,
    revision: update.revision,
    rows: Object.freeze(Object.values(byId).sort(newestFirst)),
    ...(update.awaiting === undefined ? {} : { awaiting: update.awaiting }),
  });
}

/**
 * Throws RangeError on an unknown network or a limit that is not a positive safe integer. Throws TypeError when `now`
 * or `wallNow` is not a function. Reads the policy once.
 */
export function createLiveTape(policy: LiveTapePolicy): LiveTape {
  const {
    network, maxTrades, maxUnfinalizedSlots, maxSubscribers, maxQueuedUpdates,
    now = () => performance.now(), wallNow = Date.now,
  } = policy;
  if (network !== "devnet" && network !== "localnet" && network !== "synthetic") {
    throw new RangeError("a live tape is for devnet, localnet or synthetic trades, got " + String(network));
  }
  checkPositive("maxTrades", maxTrades);
  checkPositive("maxUnfinalizedSlots", maxUnfinalizedSlots);
  checkPositive("maxSubscribers", maxSubscribers);
  checkPositive("maxQueuedUpdates", maxQueuedUpdates);
  if (typeof now !== "function" || typeof wallNow !== "function") {
    throw new TypeError("now and wallNow must be functions");
  }
  const commitmentPolicy: CommitmentPolicy = { maxUnfinalizedSlots };
  const maxPerTransaction = Math.min(maxTrades, MAX_TRADES_PER_TRANSACTION);
  const hub = createFanoutHub<LiveTapeUpdate>({ maxSubscribers, maxQueueDepth: maxQueuedUpdates });

  // Null-prototype record: no signature can reach Object.prototype.
  const bySignature: Record<string, HeldTransaction> = Object.create(null);
  /** The same transactions, oldest first in the shared replay order. */
  const held: HeldTransaction[] = [];
  /** The sum of placesOf over all held transactions. */
  let taken = 0;
  let clock: number | undefined;
  /** When the last clock notice with a new slot came in, by now(). A status is no clock notice. */
  let clockedAtMs: number | undefined;
  /** The highest position given up for capacity. Nothing at or below it is taken again. */
  let floor: EventOrderKey | undefined;
  /** The highest finalized one. A rollback cannot make it valid to take that trade again. */
  let finalizedFloor: EventOrderKey | undefined;
  /**
   * The highest slot that gave up a transaction with a known position, or -1. A copy without one sorts after every
   * known position, so the floor does not stop it.
   */
  let positionedSlot = -1;
  /** The same for finalized ones, which a rollback cannot reopen. */
  let finalizedPositionedSlot = -1;
  const departed = createDepartedTransactions(maxTrades);
  /** The newest update so far. It counts only while the tape has no proven row. */
  let newest: NewestUpdate | undefined;
  /** What the subscribers know to be awaited. Only publish changes it. */
  let waiting: readonly LiveTapeAwaited[] = [];
  let revision = 0;
  let latest: LiveTapeSnapshot | undefined;
  let subscribers = 0;
  let closed = false;

  function place(transaction: HeldTransaction): void {
    const key = keyOf(transaction);
    let low = 0;
    let high = held.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (compareEvents(keyOf(held[middle]!), key) < 0) low = middle + 1;
      else high = middle;
    }
    held.splice(low, 0, transaction);
  }

  function letGo(transaction: HeldTransaction, gone: "evicted" | "rolled-back"): void {
    transaction.gone = gone;
    taken -= placesOf(transaction.sightings);
    held.splice(held.indexOf(transaction), 1);
    delete bySignature[transaction.signature];
  }

  /** Gives up the oldest transactions until the rest fit. Returns the ones that went. */
  function evict(): HeldTransaction[] {
    const evicted: HeldTransaction[] = [];
    while (taken > maxTrades) {
      const oldest = held[0]!;
      letGo(oldest, "evicted");
      evicted.push(oldest);
      const key = keyOf(oldest);
      const positioned = key.transactionIndex === undefined ? -1 : key.slot;
      if (floor === undefined || compareEvents(key, floor) > 0) floor = key;
      positionedSlot = Math.max(positionedSlot, positioned);
      if (oldest.track.phase !== "finalized") continue;
      departed.finalizedLeft(oldest.signature);
      if (finalizedFloor === undefined || compareEvents(key, finalizedFloor) > 0) finalizedFloor = key;
      finalizedPositionedSlot = Math.max(finalizedPositionedSlot, positioned);
    }
    return evicted;
  }

  /** The oldest slot that can still hold news. Anything below it is history. */
  function newsFloor(): number {
    return Math.max(clock ?? 0, held.at(-1)?.track.slot ?? 0) - maxUnfinalizedSlots;
  }

  /** Publishes what new evidence about one transaction changed, and notes how new its block is now. */
  function publishNews(transaction: HeldTransaction, touched: readonly HeldTransaction[]): LiveTapeStep {
    const step = publish(touched);
    newest = newestOf([transaction], newest);
    return step;
  }

  /**
   * Compares the touched transactions with what subscribers know. The difference goes out as one update. `landed` is
   * the slot of the change type.
   */
  function publish(touched: readonly HeldTransaction[], landed?: number): LiveTapeStep {
    const changes: LiveTapeChange[] = [];
    const known = waiting;
    for (const transaction of touched) {
      const { signature, gone, track, rows: before } = transaction;
      const hidden = gone !== undefined || track.phase === "dropped";
      const awaited = hidden ? undefined : transaction.awaited;
      const listed = waiting.find((each) => each.signature === signature);
      if (awaited !== listed) {
        waiting = Object.freeze([...waiting.filter((each) => each !== listed), ...(awaited === undefined ? [] : [awaited])]);
      }
      const after = hidden ? []
        : transaction.sightings.map((sighting) => keepRow(before, rowOf(sighting, transaction))).sort(newestFirst);
      const reason = gone ?? (hidden ? "not-finalized" : "moved");
      for (const { id } of before) {
        if (after.some((row) => row.id === id)) continue;
        changes.push(Object.freeze({ type: "remove", id, reason, ...(landed === undefined ? {} : { slot: landed }) }));
      }
      for (const row of after) {
        if (!before.includes(row)) changes.push(Object.freeze({ type: "set", row }));
      }
      transaction.rows = after;
    }
    if (changes.length === 0 && waiting === known) return UNCHANGED;
    revision += 1;
    latest = undefined;
    hub.publish(TOPIC, Object.freeze({ revision, changes: Object.freeze(changes), ...awaitingField() }));
    return { status: "applied", revision };
  }

  function awaitingField(): { readonly awaiting?: readonly LiveTapeAwaited[] } {
    return waiting.length === 0 ? {} : { awaiting: waiting };
  }

  /** The one way in for evidence about a signature: a level in a slot, and what that block says when it was read. */
  function settle(notice: CommitmentStatusNotice, reading?: Reading): LiveTapeStep {
    const { signature, level, slot } = notice;
    const known = typeof signature === "string" ? bySignature[signature] : undefined;
    const step = stepCommitment(known?.track, notice, commitmentPolicy);
    let track: CommitmentTrack;
    if (step.ok) {
      track = step.track;
    } else {
      const { code, message } = step.refusal;
      if (code === "invalid-notice" || known === undefined) return refused(message);
      if (code === "slot-conflict") return ignored("slot-conflict");
      if (code === "after-drop" && level === "finalized") {
        // Finality settles what the bound left open, so the transaction starts a new track.
        const fresh = stepCommitment(undefined, notice, commitmentPolicy);
        if (!fresh.ok) return refused(fresh.refusal.message);
        track = fresh.track;
      } else if (slot !== known.track.slot) {
        return ignored(code === "demotion" ? "superseded" : "not-finalized");
      } else {
        // It is the same block, so what it says about the transaction still counts. Only the level is old news.
        track = known.track;
      }
    }

    const moved = known !== undefined && track.slot !== known.track.slot;
    const from = known === undefined || moved ? undefined : known;
    let sightings = from?.sightings ?? [];
    let transactionIndex = from?.transactionIndex;
    let disputed = from?.disputed ?? false;
    if (reading !== undefined) {
      const { sighting } = reading;
      const twin = sightings.find(({ id }) => id === sighting.id);
      if (twin !== undefined) {
        const { event, conflictFields } = mergeReplayOccurrence(twin, sighting);
        if (conflictFields.length > 0) disputed = true;
        else sightings = sightings.map((each) => (each === twin ? event : each));
      } else if (sightings.length > 0 && isFailure(sightings[0]!) !== isFailure(sighting)) {
        disputed = true;     // one block cannot hold both a success and a failure of one transaction
      } else if (sightings.length >= maxPerTransaction) {
        return refused("a transaction holds at most " + maxPerTransaction + " trades");
      } else {
        sightings = [...sightings, sighting];
      }
      if (transactionIndex === undefined) transactionIndex = reading.transactionIndex;
      else if (reading.transactionIndex !== undefined && reading.transactionIndex !== transactionIndex) disputed = true;
    } else if (known === undefined) {
      return ignored("unknown-signature");
    }
    const doubt = from === undefined ? departed.missingProof(track) : from.proof;
    const proof = doubt !== undefined && lacksProof(track.level, doubt) ? doubt : undefined;
    if (proof === undefined) departed.proven(signature);

    if (known === undefined || moved) {
      const below = floor !== undefined && compareEvents(orderKey(signature, slot, transactionIndex), floor) <= 0;
      const maybeEvicted = transactionIndex === undefined && slot <= positionedSlot;
      if (below || (level === "finalized" ? departed.hasFinalizedLeft(signature) : maybeEvicted)) {
        if (known === undefined) return ignored("older-than-tape");
        // Its real block is one the tape has given up, where it may have been final. The row of the dead block goes.
        if (level === "finalized") departed.finalizedLeft(signature);
        letGo(known, "evicted");
        // Nobody counted an abandoned row, so no reader lacks a trade from the older block now.
        return publish([known], known.proof === undefined ? slot : undefined);
      }
    }
    // Without a trade, it is a known transaction: a status alone never adds one.
    const awaited = sightings.length > 0 || known === undefined ? undefined : moved ? awaitedIn(slot, known) : known.awaited;
    // The time counts from the first trade of this block, so a transaction that is still awaited has not arrived.
    const arrivedAtMs = from !== undefined && from.sightings.length > 0 ? from.arrivedAtMs : now();
    if (known === undefined) {
      const added: HeldTransaction = {
        signature, track, transactionIndex, sightings, awaited, arrivedAtMs, disputed, proof, rows: [], gone: undefined,
      };
      taken += placesOf(sightings);
      bySignature[signature] = added;
      place(added);
      const result = publishNews(added, [...evict(), added]);
      return added.gone === undefined ? result : ignored("older-than-tape");
    }
    const relocated = moved || transactionIndex !== known.transactionIndex;
    if (relocated) held.splice(held.indexOf(known), 1);
    taken += placesOf(sightings) - placesOf(known.sightings);
    Object.assign(known, { track, transactionIndex, sightings, awaited, arrivedAtMs, disputed, proof });
    if (relocated) place(known);
    return publishNews(known, [known, ...evict()]);
  }

  function observed(read: () => Reading | undefined): LiveTapeStep {
    let reading: Reading | undefined;
    try {
      reading = read();
    } catch (error) {
      // One bad message must not stop a live feed, so the refusal is a result here.
      return refused(error instanceof Error ? error.message : "the observation could not be read");
    }
    if (reading === undefined) return ignored("not-a-trade");
    const { sighting: { signature, slot }, commitment } = reading;
    return settle({ kind: "status", signature, level: commitment, slot, observedSlot: clock ?? slot }, reading);
  }

  function snapshot(): LiveTapeSnapshot {
    if (latest === undefined) {
      const newest: LiveTapeRow[] = [];
      for (let at = held.length - 1; at >= 0; at -= 1) newest.push(...held[at]!.rows);
      latest = Object.freeze({ network, revision, limit: maxTrades, rows: Object.freeze(newest), ...awaitingField() });
    }
    return latest;
  }

  function awaiting(): string[] {
    return held.filter(({ sightings, track }) => sightings.length === 0 && track.phase !== "dropped")
      .map(({ signature }) => signature);
  }

  function subscription(): LiveTapeSubscription {
    // Absent until the first read, so a subscriber that never reads has no queue.
    let feed: FanoutSubscription<LiveTapeUpdate> | undefined;
    let left = false;
    return {
      ready() {
        return feed === undefined || left || closed ? Promise.resolve() : feed.ready();
      },

      take() {
        if (left) return { status: "ended", reason: "unsubscribed" };
        if (closed) return { status: "ended", reason: "closed" };
        if (feed !== undefined) {
          const read = feed.take();
          if (read.status === "idle") return read;
          if (read.status === "events") return { status: "updates", updates: read.events.map(({ payload }) => payload) };
        }
        const joined = hub.subscribe(TOPIC);
        // The hub has the same limit. Every subscriber counted here has at most one place in it.
        if (joined.status !== "subscribed") throw new Error("the tape lost a subscriber's place: " + joined.reason);
        const resync = feed !== undefined;
        feed = joined.subscription;
        return { status: "snapshot", resync, snapshot: snapshot() };
      },

      unsubscribe() {
        if (left || closed) return false;
        left = true;
        subscribers -= 1;
        feed?.unsubscribe();
        return true;
      },
    };
  }

  return {
    observe(observation) {
      return observed(() => readTrade(observation));
    },

    observeFailure(failure) {
      return observed(() => readFailure(failure));
    },

    notice(notice) {
      if (typeof notice !== "object" || notice === null) return refused("a notice must be an object");
      const { kind, observedSlot } = notice;
      if (kind !== "status" && kind !== "clock") return refused("unknown notice kind");
      if (!isOrdinal(observedSlot)) return refused("observedSlot must be a nonnegative safe integer");
      if (clock === undefined) {
        // The tape did not know the age of its trades before. Their time starts here.
        clock = observedSlot;
        for (const transaction of held) {
          const { track } = transaction;
          if (track.phase === "pending") transaction.track = { ...track, firstObservedSlot: observedSlot };
        }
      }
      if (kind === "status") {
        const { signature, level, slot } = notice;
        if (typeof level !== "string") return refused("level must be a string");
        return settle({ kind, signature, level, slot, observedSlot });
      }
      // The first clock notice counts at the slot that the tape has already. After it, only a higher slot is new.
      if (observedSlot < clock || (observedSlot === clock && clockedAtMs !== undefined)) return UNCHANGED;
      clock = observedSlot;
      clockedAtMs = now();
      const expired: HeldTransaction[] = [];
      for (const transaction of held) {
        const step = expireCommitment(transaction.track, observedSlot, commitmentPolicy);
        if (!step.ok || step.change !== "dropped") continue;
        transaction.track = step.track;
        expired.push(transaction);
      }
      return publish(expired);
    },

    rollback(notice) {
      if (typeof notice !== "object" || notice === null) throw new RangeError("a rollback notice must be an object");
      const { slot } = notice;
      // One marker for each transaction, because its trades share one slot and one commitment.
      const result = applyRollback(held.map((transaction) => ({
        event: {
          id: transaction.signature, signature: transaction.signature, kind: "trade" as const, source: "bark" as const,
          slot: transaction.track.slot, index: 0, blockTime: 0, payload: transaction,
          ...(transaction.transactionIndex === undefined ? {} : { transactionIndex: transaction.transactionIndex }),
        },
        commitment: transaction.track.level,
      })), { slot });
      const idsOf = (group: typeof result.removed): string[] =>
        group.flatMap(({ event }) => event.payload.rows.map(({ id }) => id).reverse());
      const removed = idsOf(result.removed);
      const finalizedAboveSlot = idsOf(result.finalizedAboveSlot);
      const abandoned = result.removed.map(({ event }) => event.payload);
      for (const transaction of abandoned) letGo(transaction, "rolled-back");
      departed.rolledBack(abandoned.map(({ track }) => track), slot);
      if (floor !== undefined && floor.slot > slot) {
        // Below every transaction of slot + 1, so the replacement fork is taken and older slots stay closed.
        floor = { id: "", signature: "", index: 0, slot: slot + 1, transactionIndex: 0 };
        if (finalizedFloor !== undefined && compareEvents(finalizedFloor, floor) > 0) floor = finalizedFloor;
      }
      if (positionedSlot > slot) positionedSlot = finalizedPositionedSlot;
      publish(abandoned);
      return { revision, removed, finalizedAboveSlot };
    },

    snapshot,

    awaiting,

    freshness(maxAgeMs, gaps) {
      checkPositive("maxAgeMs", maxAgeMs);
      // Read the caller's list first. A getter in it can feed the tape, but the label must describe a single revision.
      const gapSlot = lastGapSlot(gaps);
      const awaited = awaiting();
      const shown = held.filter(({ rows }) => rows.length > 0);
      const proven = shown.filter(({ proof }) => proof === undefined);
      const update = proven.length > 0 ? newestOf(proven) : newest;
      const { arrivedAtMs = Number.NaN, slot = 0, blockTime = Number.NaN } = update ?? {};
      const atMs = now();
      const floorSlot = newsFloor();
      return labelLiveTape({
        revision, maxAgeMs, gapSlot, hasRows: shown.length > 0, awaiting: awaited,
        oldestSlot: shown.length + awaited.length > 0 ? held[0]!.track.slot : 0,
        sinceClockMs: atMs - (clockedAtMs ?? Number.NaN), sinceArrivalMs: atMs - arrivedAtMs,
        sinceBlockMs: wallNow() - blockTime * 1_000, isHistory: slot < floorSlot,
        rolledBack: [
          ...departed.open(floorSlot).filter((signature) => bySignature[signature] === undefined),
          ...shown.filter(({ proof }) => proof !== undefined).map(({ signature }) => signature),
        ],
      });
    },

    subscribe() {
      if (closed) return { status: "refused", reason: "closed" };
      if (subscribers >= maxSubscribers) return { status: "refused", reason: "full" };
      subscribers += 1;
      return { status: "subscribed", subscription: subscription() };
    },

    close() {
      if (closed) return false;
      closed = true;
      subscribers = 0;
      hub.close();
      return true;
    },

    counts() {
      const { queued, evicted } = hub.counts();
      return {
        rows: held.reduce((sum, { rows }) => sum + rows.length, 0),
        transactions: held.length,
        overdue: held.filter(({ track }) => track.phase === "dropped").length,
        subscribers,
        queuedUpdates: queued,
        resyncs: evicted,
      };
    },
  };
}
