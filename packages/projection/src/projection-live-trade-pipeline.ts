/**
 * Live trades and holders: what one observed devnet or localnet transaction says, and how
 * several observations of the same transaction combine.
 *
 * `LiveProjectionFeed` (pipeline.ts) keeps the state and decides which copy of a transaction
 * counts. This module has no network, clock, environment or kept state.
 *
 * Rules every value here follows:
 * - Live data says `synthetic: false` and names its network. Anything that carries a synthetic
 *   marker is refused with an error, never relabelled.
 * - Amounts are exact `bigint` base units within u64, the range of the token program.
 * - What was not observed stays unknown. It is never zero and never guessed.
 * - Combining observations does not depend on their order or on repeats. If two observations at
 *   the same commitment contradict each other, neither is shown: the fact is `disputed`.
 * - `blockTime` is in whole seconds, as the chain gives it. `observedAt` is in milliseconds, as a
 *   JavaScript clock gives it. Here only `epochMillisecondsFromUnixSeconds` turns the first unit into the second.
 */

import { decodeBase58 } from "@bark/solana";
import { compareEvents, type EventEnvelope, type EventSource, type SlotRange } from "@bark/stream";
import type { EvidenceReference, ProjectId } from "@bark/project";
import { isDeepStrictEqual } from "node:util";
import { unknown, type Coverage, type Observation, type Observed } from "./observations.js";
import type { LiveHolderFact } from "./holders.js";
import type { ProjectTrack, TradeFact } from "./projection.js";
import type { Commitment } from "./source.js";

/** The clusters a live read model may show. Mainnet is not one of them. */
export type LiveNetwork = "devnet" | "localnet";
export type LiveChain = "solana-devnet" | "solana-localnet";

/** The chain name of an admitted network. Throws for mainnet, synthetic data and anything else. */
export function liveChain(network: unknown): LiveChain {
  if (network === "devnet") return "solana-devnet";
  if (network === "localnet") return "solana-localnet";
  throw new RangeError("Live projection supports only devnet and localnet");
}

/** One live token is one project. A link to a Bark project goes through the track's `tokenId`. */
export const liveProjectId = (chain: LiveChain, mint: string): ProjectId => chain + ":" + mint;

/** Refuse data that carries a synthetic marker. Only its absence or an explicit `false` passes. */
export function assertLive(value: unknown, what: string): void {
  if (typeof value === "object" && value !== null && "synthetic" in value && value.synthetic !== false) {
    throw new Error("Synthetic " + what + " cannot enter a live read model");
  }
}

export const isSlot = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** The base58 form of exactly 64 bytes. Each byte value has only one such text, so a single decode is enough. */
export function isTransactionSignature(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 64 || value.length > 88) return false;
  try { return decodeBase58(value).length === 64; } catch { return false; }
}

/** Whole seconds since 1970-01-01T00:00:00Z: the unit of a Solana block time. */
export type UnixSeconds = number;
/** Milliseconds since 1970-01-01T00:00:00Z: the unit of `Date.now()`. */
export type EpochMilliseconds = number;

/** Whether a value is a time in milliseconds that a `Date` can hold. NaN, the infinities and non-numbers are not. */
export const isEpochMilliseconds = (value: unknown): value is EpochMilliseconds =>
  typeof value === "number" && !Number.isNaN(new Date(value).getTime());

/**
 * The unit boundary: the only place in this module and in `indexer-adapter.ts` where seconds become milliseconds.
 *
 * The result is exact, because every time that a `Date` can hold is below 2^53 milliseconds. Null means that the
 * time is unknown: the input is not a finite whole number of seconds, or no `Date` can hold it. It is never rounded.
 */
export function epochMillisecondsFromUnixSeconds(seconds: unknown): EpochMilliseconds | null {
  if (!Number.isSafeInteger(seconds)) return null;
  const milliseconds = seconds as UnixSeconds * 1000;
  return isEpochMilliseconds(milliseconds) ? milliseconds : null;
}

/** Where a fact comes from. Every live record carries it. */
interface LiveOrigin {
  readonly source: EventSource;
  readonly programId: string;
  readonly signature: string;
  readonly slot: number;
  /** Position in the block. Absent when unknown. */
  readonly transactionIndex?: number;
  readonly commitment: Commitment;
  /** When this process first saw it. */
  readonly observedAt: EpochMilliseconds;
}

/** What one swap did. Null means that the decoder did not say. */
export interface LiveTradeFacts {
  readonly baseSize: bigint;
  readonly quoteSize: bigint | null;
  readonly quoteMint: string | null;
  readonly quoteDecimals: number | null;
  readonly price: number | null;
  readonly side: "buy" | "sell" | null;
  readonly trader: string | null;
  readonly pool: string | null;
  readonly layout: "extended-unknown" | null;
}

export interface LiveTradeRecord extends LiveOrigin {
  /** Canonical event id. */
  readonly id: string;
  readonly mint: string;
  readonly index: number;
  /** When the chain made the block. `liveTradeTimes` names the unit of this time and of `observedAt`. */
  readonly blockTime: UnixSeconds;
  /** Whether the token balances of this trade's transaction were read too. */
  readonly balancesRead: boolean;
  /** Null when the trade cannot be shown; `problem` then says why. */
  readonly facts: LiveTradeFacts | null;
  readonly problem: "unreadable" | "disputed" | null;
}

/** One token account around one transaction. */
export interface LiveTokenBalance {
  readonly address: string;
  readonly mint: string;
  readonly owner: string | null;
  readonly before: bigint;
  /** 0n also for an account that the transaction closed. */
  readonly after: bigint;
  readonly decimals: number;
}
export interface LiveBalanceChange extends LiveTokenBalance, LiveOrigin {
  readonly disputed: boolean;
}

/** What one RPC transaction reply says about token balances. `readTransactionBalances` (holders.ts) makes it. */
export interface LiveTransactionReading {
  readonly signature: string;
  readonly slot: number;
  readonly failed: boolean;
  /** Null when the reply has no complete, valid balance lists. Null is not "no balances". */
  readonly balances: readonly LiveTokenBalance[] | null;
}

/** One transaction as observed in one slot at one commitment. */
export interface LiveTransactionCopy {
  readonly signature: string;
  readonly slot: number;
  readonly trades: readonly LiveTradeRecord[];
  /** Changes of the traded tokens only. Null when the balances were not read. */
  readonly changes: readonly LiveBalanceChange[] | null;
}

const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

// ---------------------------------------------------------------- combining observations

/**
 * One transaction with one of its trades and, if read, that token's balances. `joinCopies` adds
 * the other trades.
 *
 * Balances of a token that this same transaction does not trade are left out. Otherwise it would depend
 * on the delivery order whether a transfer that came before a token's first trade counts.
 */
export function transactionCopy(trade: LiveTradeRecord, reading: LiveTransactionReading | undefined): LiveTransactionCopy {
  const { source, programId, signature, slot, transactionIndex, commitment, observedAt, mint } = trade;
  const balances = reading?.slot === slot ? reading.balances : null;
  if (balances === null) return { signature, slot, trades: [trade], changes: null };
  return { signature, slot, trades: [{ ...trade, balancesRead: true }],
    changes: balances.filter(balance => balance.mint === mint).map(balance => ({ ...balance, source, programId, signature, slot,
      ...(transactionIndex === undefined ? {} : { transactionIndex }), commitment, observedAt, disputed: false })) };
}

/** The known one of two values, or undefined when both are known and differ. */
function known<T>(a: T | null, b: T | null): T | null | undefined {
  return a === null ? b : b === null || a === b ? a : undefined;
}

function joinedFacts(a: LiveTradeFacts, b: LiveTradeFacts): LiveTradeFacts | null {
  const joined = {
    baseSize: known(a.baseSize, b.baseSize), quoteSize: known(a.quoteSize, b.quoteSize),
    quoteMint: known(a.quoteMint, b.quoteMint), quoteDecimals: known(a.quoteDecimals, b.quoteDecimals),
    price: known(a.price, b.price), side: known(a.side, b.side), trader: known(a.trader, b.trader),
    pool: known(a.pool, b.pool), layout: known(a.layout, b.layout),
  };
  return Object.values(joined).includes(undefined) ? null : joined as LiveTradeFacts;
}

/**
 * The origin of two observations of one fact in one transaction at one commitment, and whether they
 * agree on it. Where they do not, the smaller value stands, so the result does not depend on order.
 */
function joinedOrigin<T extends LiveOrigin>(a: T, b: T): { origin: LiveOrigin; agrees: boolean } {
  const named = compareText(a.source, b.source) || compareText(a.programId, b.programId);
  const { source, programId } = named <= 0 ? a : b;
  const position = known(a.transactionIndex ?? null, b.transactionIndex ?? null);
  const transactionIndex = position === undefined ? Math.min(a.transactionIndex!, b.transactionIndex!) : position;
  return {
    origin: { source, programId, signature: a.signature, slot: Math.min(a.slot, b.slot), commitment: a.commitment,
      observedAt: Math.min(a.observedAt, b.observedAt), ...(transactionIndex === null ? {} : { transactionIndex }) },
    agrees: a.slot === b.slot && position !== undefined,
  };
}

/** Two observations of one trade at one commitment. Returns `a` itself when `b` adds nothing. */
export function joinTrades(a: LiveTradeRecord, b: LiveTradeRecord): LiveTradeRecord {
  const { origin, agrees } = joinedOrigin(a, b);
  const facts = a.facts === null ? b.facts : b.facts === null ? a.facts : joinedFacts(a.facts, b.facts);
  const disputed = !agrees || a.blockTime !== b.blockTime || a.programId !== b.programId || a.mint !== b.mint ||
    a.problem === "disputed" || b.problem === "disputed" || (facts === null && a.facts !== null);
  const joined: LiveTradeRecord = { ...origin, id: a.id, mint: a.mint < b.mint ? a.mint : b.mint, index: a.index,
    blockTime: Math.min(a.blockTime, b.blockTime), balancesRead: a.balancesRead || b.balancesRead,
    facts: disputed ? null : facts, problem: disputed ? "disputed" : facts === null ? "unreadable" : null };
  return isDeepStrictEqual(a, joined) ? a : joined;
}

function joinChanges(a: LiveBalanceChange, b: LiveBalanceChange): LiveBalanceChange {
  const { origin, agrees } = joinedOrigin(a, b);
  const owner = known(a.owner, b.owner);
  const disputed = a.disputed || b.disputed || !agrees || owner === undefined ||
    a.before !== b.before || a.after !== b.after || a.decimals !== b.decimals;
  const least = (left: bigint, right: bigint) => left < right ? left : right;
  const joined: LiveBalanceChange = { ...origin, address: a.address, mint: a.mint, disputed,
    owner: disputed ? null : owner ?? null, before: least(a.before, b.before), after: least(a.after, b.after),
    decimals: Math.min(a.decimals, b.decimals) };
  return isDeepStrictEqual(a, joined) ? a : joined;
}

/** `list` with `item` joined to its match, or added. Returns `list` itself when nothing changes. */
function joinInto<T>(list: readonly T[], item: T, same: (other: T) => boolean, join: (a: T, b: T) => T): readonly T[] {
  const match = list.find(same);
  if (match === undefined) return [...list, item];
  const joined = join(match, item);
  return joined === match ? list : list.map(other => other === match ? joined : other);
}

/** Two copies of one transaction in one slot at one commitment. Returns `a` itself when `b` adds nothing. */
export function joinCopies(a: LiveTransactionCopy, b: LiveTransactionCopy): LiveTransactionCopy {
  const trades = b.trades.reduce((list, trade) => joinInto(list, trade, other => other.id === trade.id, joinTrades), a.trades);
  const changes = a.changes === null || b.changes === null ? a.changes ?? b.changes
    : b.changes.reduce((list, change) => joinInto(list, change,
      other => other.address === change.address && other.mint === change.mint, joinChanges), a.changes);
  return trades === a.trades && changes === a.changes ? a : { ...a, trades, changes };
}

/**
 * The changes of one token account in the two newest slots that have any.
 *
 * The newest slot decides the balance. The one before it can be needed to put several changes in one
 * slot in order. Nothing older can matter again, so a late older change is dropped here. Returns
 * `history` itself when `change` adds nothing.
 */
export function addChange(history: readonly LiveBalanceChange[], change: LiveBalanceChange): readonly LiveBalanceChange[] {
  const all = joinInto(history, change, other => other.signature === change.signature, joinChanges);
  if (all === history) return history;
  const slots = all.map(item => item.slot);
  const newest = Math.max(...slots);
  const second = Math.max(-1, ...slots.filter(slot => slot < newest));
  if (change.slot < second) return history;
  return all.filter(item => item.slot >= second);
}

/** Which trades go first when only some can be kept: older slots, then a fixed order. It does not use the
 * block position, which can become known later and would then change what was already dropped. */
export const compareAge = (a: LiveTradeRecord, b: LiveTradeRecord): number =>
  a.slot - b.slot || compareText(a.signature, b.signature) || compareText(a.id, b.id);

/** Slot ranges in ascending order, joined where they touch. Above `limit`, the oldest ones become a single range
 * that also covers the slots between them: it can report too many slots as missing, never too few. */
export function mergeSlotRanges(ranges: readonly SlotRange[], limit: number): readonly SlotRange[] {
  const merged: SlotRange[] = [];
  for (const { from, to } of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = merged[merged.length - 1];
    if (last && from <= last.to + 1) merged[merged.length - 1] = { from: last.from, to: Math.max(last.to, to) };
    else merged.push({ from, to });
  }
  const extra = merged.length - limit;
  if (extra <= 0) return merged;
  return [{ from: merged[0]!.from, to: merged[extra]!.to }, ...merged.slice(extra + 1)];
}

// ---------------------------------------------------------------- the read model

/** One live trade. Unlike a fixture trade, its quote amount can be unknown. */
export interface LiveTradeFact extends Omit<TradeFact, "quoteSize" | "extension" | "signature" | "eventIndex"> {
  readonly signature: string;
  readonly eventIndex: number;
  /** The same value as `blockTime`, under a name that states its unit. */
  readonly blockTimeSeconds: UnixSeconds;
  readonly quoteSize: Observation<bigint>;
  /** Decimals of the quote token. Absent when unknown. */
  readonly quoteDecimals?: number;
  /** The decoder met bytes after the layout it knows, so the venue program may have changed. */
  readonly layout?: "extended-unknown";
}

/**
 * What is known of a live token at one commitment. The fields are those of the synthetic
 * `ProjectTrack`, with live trades and holders. What a live source does not supply is unknown.
 *
 * A finalized trade also counts in the confirmed track, where the trade itself still says `commitment: "finalized"`.
 * A confirmed one never appears in the finalized track.
 */
export interface LiveProjectTrack extends Omit<ProjectTrack, "holderSnapshotReference" | "holderSnapshot" | "tradeHistory"> {
  readonly holderSnapshot: Observation<LiveHolderFact>;
  /** The newest trades in replay order, oldest first. It is "truncated" when older ones
   * were dropped, or may have been dropped with the token. */
  readonly tradeHistory: Observation<readonly Observed<LiveTradeFact>[]>;
}
export interface LiveProject {
  readonly synthetic: false;
  readonly id: ProjectId;
  readonly network: LiveNetwork;
  readonly confirmed: LiveProjectTrack;
  readonly finalized: LiveProjectTrack;
}
export interface LiveStreamCoverage {
  readonly chain: LiveChain;
  readonly commitment: Commitment;
  /** The oldest and the newest slot with an observation. Null when there is none. */
  readonly window: SlotRange | null;
  /** Never complete: the sources read chosen programs, not whole blocks. */
  readonly coverage: "partial";
  /** Slots in which a source reported that transactions are or may be missing. */
  readonly gaps: readonly SlotRange[];
  /** Transactions that a source named but has not delivered yet. Their slots are in `gaps`. */
  readonly missingTransactions: number;
}
export interface LiveReadModel {
  readonly synthetic: false;
  readonly network: LiveNetwork;
  readonly chain: LiveChain;
  /** Grows with every change of the content. A repeated observation does not change it. */
  readonly revision: number;
  /** The newest finalized slot that a source reported. */
  readonly finalizedSlot: number | null;
  readonly projects: ReadonlyMap<ProjectId, LiveProject>;
  readonly streamCoverage: readonly LiveStreamCoverage[];
}

/** `observedAt` is the ISO form of `from.observedAt`. Formatting a time is slow, so it is done once for each record. The view of
 * the record then remembers it. */
function seen<T>(from: LiveOrigin, observedAt: string, id: string, value: T, coverage: Coverage = "observed"): Observed<T> {
  const { source, programId, slot, commitment } = from;
  return { status: "observed", value, coverage, source, programId, slot, commitment, observedAt,
    evidence: { id, source, observedAt } };
}

/** What a track shows of one trade. It follows from the record alone, so it can be kept with it. */
export interface LiveTradeView {
  readonly reference: Observed<EvidenceReference>;
  /** Null when the trade cannot be shown. `unavailable` then says so. */
  readonly fact: Observed<LiveTradeFact> | null;
  readonly unavailable: Observation<string> | null;
}
export function liveTradeView(record: LiveTradeRecord): LiveTradeView {
  const observedAt = new Date(record.observedAt).toISOString();
  const { evidence, value: _, ...rest } = seen(record, observedAt, record.id, null);
  const reference: Observed<EvidenceReference> = { ...rest, evidence, value: evidence };
  if (record.facts === null) {
    return { reference, fact: null, unavailable: { ...rest, evidence, status: "unavailable", coverage: "unknown",
      reason: record.problem === "disputed" ? "Observations of this trade contradict each other" : "Trade payload could not be read" } };
  }
  const fact = <T>(value: T | null): Observation<T> => value === null ? unknown(record.commitment) : seen(record, observedAt, record.id, value);
  const { baseSize, quoteSize, quoteMint, quoteDecimals, price, side, trader, pool, layout } = record.facts;
  return { reference, unavailable: null, fact: seen(record, observedAt, record.id, {
    id: record.id, blockTime: record.blockTime, blockTimeSeconds: record.blockTime, signature: record.signature, eventIndex: record.index,
    ...(record.transactionIndex === undefined ? {} : { transactionIndex: record.transactionIndex }),
    baseSize, quoteSize: fact(quoteSize), price: fact(price), side: fact(side), pool: fact(pool),
    block0Fee: unknown(record.commitment),
    ...(quoteMint === null ? {} : { quoteMint }), ...(quoteDecimals === null ? {} : { quoteDecimals }),
    ...(trader === null ? {} : { trader }), ...(layout === null ? {} : { layout }),
  }) };
}

/** Trades in replay order, oldest first, and what a track shows of them. It follows from the trades alone, so tracks of
 * both commitments can share it. */
export interface LiveTradeLists {
  readonly trades: readonly LiveTradeRecord[];
  readonly facts: readonly Observed<LiveTradeFact>[];
  readonly references: readonly Observed<EvidenceReference>[];
  readonly unavailable: readonly Observation<string>[];
  /** How many of the trades came without token balances. */
  readonly unread: number;
  /** The newest trade that can be shown: of all, on a curve and in a pool. */
  readonly readable: LiveTradeRecord | undefined;
  readonly onCurve: LiveTradeRecord | undefined;
  readonly inPool: LiveTradeRecord | undefined;
}
/** The lists of trades that are in replay order already. */
export function liveTradeLists(trades: readonly LiveTradeRecord[], { view: viewOf, isCurve }: Pick<LiveTrackInput, "view" | "isCurve">): LiveTradeLists {
  const facts: Observed<LiveTradeFact>[] = [], references: Observed<EvidenceReference>[] = [], unavailable: Observation<string>[] = [];
  let unread = 0, readable: LiveTradeRecord | undefined, onCurve: LiveTradeRecord | undefined, inPool: LiveTradeRecord | undefined;
  for (const record of trades) {
    const view = viewOf(record);
    references.push(view.reference);
    if (view.fact) facts.push(view.fact);
    if (view.unavailable) unavailable.push(view.unavailable);
    if (!record.balancesRead) unread++;
    if (record.facts === null) continue;
    readable = record;
    if (isCurve(record.programId)) onCurve = record;
    else inPool = record;
  }
  return { trades, facts, references, unavailable, unread, readable, onCurve, inPool };
}

/** The place of a trade among trades in replay order: that of the first one that does not come before it. */
export function replayPosition(ordered: readonly LiveTradeRecord[], trade: LiveTradeRecord, from = 0): number {
  let low = from, high = ordered.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (compareEvents(ordered[middle]!, trade) < 0) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The newest `limit` trades in replay order. `ordered` is in that order already, and `more` is in any. */
function newestInOrder(ordered: readonly LiveTradeRecord[], more: readonly LiveTradeRecord[], limit: number): readonly LiveTradeRecord[] {
  const all: LiveTradeRecord[] = [];
  let next = 0;
  for (const trade of [...more].sort(compareEvents)) {
    for (const end = replayPosition(ordered, trade, next); next < end; next++) all.push(ordered[next]!);
    all.push(trade);
  }
  for (; next < ordered.length; next++) all.push(ordered[next]!);
  const extra = all.length - limit;
  if (extra <= 0) return all;
  // Age and replay order both start with the slot. So the newest trade that has to go is in the same slot in either
  // order, and no trade of a later slot needs sorting by age.
  const { slot } = all[extra - 1]!, last = all.filter(trade => trade.slot <= slot).sort(compareAge)[extra - 1]!;
  return all.filter(trade => compareAge(trade, last) > 0);
}

export interface LiveTrackInput {
  readonly chain: LiveChain;
  readonly mint: string;
  readonly commitment: Commitment;
  /** Trades that are in replay order already, with their lists. Without `trades` the track takes the lists as they are. */
  readonly ordered?: LiveTradeLists;
  /** The other trades, in any order. Each trade is here or in `ordered`, and once. */
  readonly trades: readonly LiveTradeRecord[];
  readonly maxTrades: number;
  /** Older trades than these were dropped before, or may have been. */
  readonly tradesDropped: boolean;
  /** The holders, given how many of the shown trades came without token balances. */
  readonly holders: (unreadTrades: number) => Observation<LiveHolderFact>;
  /** Whether a program sells tokens on a bonding curve, as opposed to a pool. */
  readonly isCurve: (programId: string) => boolean;
  readonly view: (record: LiveTradeRecord) => LiveTradeView;
}

/** The track of one token. All of it is unknown if this commitment has no observation. */
export function liveTrack(input: LiveTrackInput): LiveProjectTrack {
  const { commitment, mint, chain } = input;
  const nothing = unknown<never>(commitment);
  const unobserved: LiveProjectTrack = {
    tokenId: nothing, stage: nothing, curveProgramId: nothing, poolProgramId: nothing, lastObservedActivity: nothing,
    tradeHistory: nothing, holderSnapshot: nothing, evidenceReferences: [], unavailableEvents: [],
    // A token can trade in several pools, and each trade names its own. None is singled out here.
    poolId: nothing, poolLinks: [], poolState: nothing, curveId: nothing, curveState: nothing, launch: nothing,
    migrationObservations: [], migrationTime: nothing, swapState: nothing, createdAtSlot: nothing, taxExemptCreator: nothing,
    globalBlock0TaxBps: nothing, globalMinConfigurableCreatorFeeBps: nothing, risk: nothing,
  };
  const { ordered, trades, maxTrades } = input, held = ordered?.trades ?? [];
  const lists = ordered && trades.length === 0 && held.length <= maxTrades ? ordered
    : liveTradeLists(newestInOrder(held, trades, maxTrades), input);
  const newest = lists.trades[lists.trades.length - 1], last = lists.readable;
  if (newest === undefined) return unobserved;
  const say = <T>(record: LiveTradeRecord, value: T, coverage?: Coverage): Observed<T> =>
    seen(record, input.view(record).reference.observedAt, record.id, value, coverage);
  const programOf = (record: LiveTradeRecord | undefined): Observation<string> => record === undefined ? nothing : say(record, record.programId);
  const lastBlockTime = last === undefined ? null : epochMillisecondsFromUnixSeconds(last.blockTime);
  const truncated = input.tradesDropped || held.length + trades.length > lists.trades.length;
  return {
    ...unobserved,
    tokenId: say(newest, { chain, address: mint }),
    // A curve trade shows that the token was trading on its curve then. A pool trade proves neither a
    // graduation nor that there was none, so the stage is unknown after one.
    stage: last !== undefined && last === lists.onCurve ? say(last, "curve-trading") : nothing,
    curveProgramId: programOf(lists.onCurve), poolProgramId: programOf(lists.inPool),
    lastObservedActivity: last === undefined || lastBlockTime === null ? nothing
      : say(last, new Date(lastBlockTime).toISOString(), "partial"),
    // The list can hold both commitments, and the newest trade does not speak for all of it.
    tradeHistory: last === undefined ? nothing : { ...say(last, lists.facts, truncated ? "truncated" : "partial"), commitment },
    holderSnapshot: input.holders(lists.unread),
    evidenceReferences: lists.references,
    unavailableEvents: lists.unavailable,
  };
}

// ---------------------------------------------------------------- the input of the feed

/** A transaction by name, for example one that a source could not deliver. */
export interface LiveHole {
  readonly slot: number;
  readonly signature: string;
}
/** A place where a source knows that something may be missing. `LiveDevnetGap` of @bark/indexer satisfies it. */
export interface LiveGap {
  readonly range: SlotRange;
  /** The missing transactions, if they are known. */
  readonly holes?: readonly LiveHole[];
}

/** One delivery of a finalized source. `LiveDevnetBatch` of @bark/indexer satisfies it. */
export interface LiveTradeBatch {
  readonly events: readonly EventEnvelope[];
  readonly gaps?: readonly LiveGap[];
  /** How many transactions had evidence that the decoder could not read in full. */
  readonly incomplete?: { readonly transactions: number };
  /** Never here. A batch of `startMultiMarketFeed` has its gaps in this field, and `connectMarkets` takes it. */
  readonly markets?: never;
}

export interface LiveObservation extends LiveTradeBatch {
  readonly commitment: Commitment;
  /** The venue program whose decoder made the events. */
  readonly programId: string;
  /** `getTransaction` replies for the events. Without them the holders of a token stay unknown. */
  readonly transactions?: readonly unknown[];
}

/** What one delivery says about one program. */
export interface LiveDelivery {
  readonly programId: string;
  readonly events: readonly EventEnvelope[];
  readonly ranges: readonly SlotRange[];
  /** Transactions that are missing by name. A reply to one of them is not an arrival. */
  readonly holes: readonly LiveHole[];
  readonly incomplete: number;
  readonly replies: (signature: string) => readonly LiveTransactionReading[];
  /** The transactions that came with this delivery, also those without a trade in them. */
  readonly arrived: readonly LiveHole[];
}

/** What a source says about missing data, read once. A gap whose transactions are not all named properly counts with its whole range. */
export function readGaps(gaps: unknown, incomplete: LiveTradeBatch["incomplete"]): Pick<LiveDelivery, "ranges" | "holes" | "incomplete"> {
  if (!Array.isArray(gaps)) throw new TypeError("Live gaps must be an array");
  const ranges: SlotRange[] = [], holes: LiveHole[] = [];
  for (const { range, holes: named = [] } of gaps as readonly LiveGap[]) {
    const { from, to } = range;
    if (!isSlot(from) || !isSlot(to) || from > to || !Array.isArray(named)) throw new RangeError("Invalid live gap");
    const found = (named as readonly LiveHole[]).map(hole => ({ signature: hole?.signature, slot: hole?.slot }));
    if (found.length > 0 && found.every(hole => isTransactionSignature(hole.signature) && isSlot(hole.slot))) holes.push(...found);
    else ranges.push({ from, to });
  }
  const transactions = incomplete?.transactions;
  return { ranges, holes, incomplete: isSlot(transactions) ? transactions : 0 };
}
