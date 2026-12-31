/**
 * Batches of many live markets: what stands between `startMultiMarketFeed` of @bark/indexer and the live read model.
 *
 * `LiveProjectionFeed.connectMarkets` (pipeline.ts) keeps the state. This module only reads a batch and tells
 * what it means for the decoded transactions that wait. The port of a single feed is not enough for such a batch:
 * - Gaps. The batch holds them per market, in `markets`. A reader of `gaps` would lose every one of them without a word.
 * - Balances. A market decodes its batch and then waits for its turn, while others deliver. So the token balances of a
 *   transaction have to stay until the market that decoded it delivers.
 * - Venues. One batch can hold trades of several programs. The source of an event names the decoder, and with it the program.
 */

import { isReadRecord } from "@bark/solana";
import type { EventEnvelope, EventSource, SlotRange } from "@bark/stream";
import { assertLive, isSlot, readGaps, type LiveDelivery, type LiveGap, type LiveTransactionReading } from "./projection-live-trade-pipeline.js";

/** What the reads of one market said besides the events. `MultiMarketPart` of @bark/indexer satisfies it. */
export interface LiveMarketPart {
  readonly address: string;
  readonly source: EventSource;
  /** The slots that the checkpoint of the market passes. Null for what turned up below that checkpoint. */
  readonly slots: SlotRange | null;
  /** True when the last of those slots goes on in a later batch. */
  readonly splitsSlot: boolean;
  readonly gaps: readonly LiveGap[];
  readonly incomplete: { readonly transactions: number };
}
/** One delivery of many markets. `MultiMarketBatch` of @bark/indexer satisfies it, in slot order and in market order. */
export interface LiveMarketBatch {
  readonly events: readonly EventEnvelope[];
  /** Every held event up to this slot has left. Null in market order, where a market always delivers in full. */
  readonly through: number | null;
  /** Each market, but only in the first batch that has anything from its reads. The rest can follow without its name. */
  readonly markets: readonly LiveMarketPart[];
}

/** The program and the decoder behind each source. An event does not name its program, so a source has only one. */
export type LiveMarketPrograms = {
  readonly [source in EventSource]?: { readonly programId: string; readonly decode: (transaction: never) => unknown };
};
/** The callbacks that `startMultiMarketFeed` needs. They can be passed on without their object. */
export interface LiveMarketsPort<Programs extends LiveMarketPrograms> {
  /** The given decoders. They also note the token balances of each transaction until its market delivers it. */
  readonly indexers: {
    readonly [source in keyof Programs]: Programs[source] extends { readonly decode: infer Decode } ? { readonly decode: Decode } : never };
  /** Take one batch. It throws, and changes nothing, if the batch as a whole is not usable. */
  readonly commit: (batch: LiveMarketBatch) => void;
}

/** The share of one program in a batch, with the slots that its named markets have passed in full. */
export interface LiveMarketShare extends Omit<LiveDelivery, "replies" | "arrived"> {
  readonly source: EventSource;
  readonly passed: readonly (readonly [address: string, slots: SlotRange | null])[];
}

/** Read a batch once and split it by program. It throws if a part of it cannot be read or belongs to no program at all. */
export function readMarketBatch(batch: LiveMarketBatch, lanes: readonly { readonly source: EventSource; readonly programId: string }[]):
{ readonly through: number | null; readonly shares: readonly LiveMarketShare[] } {
  assertLive(batch, "batch");
  const { events, markets, through } = batch;
  if (!Array.isArray(events) || !Array.isArray(markets)) throw new TypeError("A multi-market batch needs its events and its markets");
  if (through !== null && !isSlot(through)) throw new RangeError("A multi-market batch needs a slot or null for how far it goes");
  const sold = (events as readonly EventEnvelope[]).map(event => ({ event, source: event?.source }));
  const parts = (markets as readonly LiveMarketPart[]).map(part => {
    assertLive(part, "market");
    const { address, source, slots, splitsSlot, gaps, incomplete } = part;
    if (typeof address !== "string") throw new TypeError("A market of a batch needs its address");
    // The slots have the form and the rules of a gap without names. The last one counts only when it is known to be complete.
    const range = slots === null ? null : readGaps([{ range: slots }], undefined).ranges[0]!;
    const passed = range && { from: range.from, to: splitsSlot === false ? range.to : range.to - 1 };
    return { source, passed: [address, passed] as const, ...readGaps(gaps, incomplete) };
  });
  if ([...sold, ...parts].some(({ source }) => !lanes.some(lane => lane.source === source))) {
    throw new Error("A multi-market batch names a source that is not connected");
  }
  return { through, shares: lanes.map(({ source, programId }) => {
    const own = parts.filter(part => part.source === source);
    return { source, programId, events: sold.filter(item => item.source === source).map(item => item.event),
      passed: own.map(part => part.passed), ranges: own.flatMap(part => part.ranges), holes: own.flatMap(part => part.holes),
      incomplete: own.reduce((sum, part) => sum + part.incomplete, 0) };
  }) };
}

/** A decoded transaction that waits for the delivery of its market. */
export interface DecodedTransaction {
  readonly source: EventSource;
  readonly signature: string;
  readonly slot: number;
  /** Several when markets that share the transaction got different replies. */
  readonly replies: readonly LiveTransactionReading[];
  /** Every account that it names. Its markets are among them: the listing of a market holds only what names the market. */
  readonly accounts: readonly string[];
  /** The decoder found no trade in its logs. */
  readonly isEmpty: boolean;
}

/** What the wait needs to know from a `getTransaction` reply and the outcome of its decoder. Null when there is nothing
 * to wait for: without logs, "no trade" only means that nobody knows. The feed reports a gap for it. */
export function decodedFacts(reply: unknown, outcome: unknown): Pick<DecodedTransaction, "accounts" | "isEmpty"> | null {
  const { transaction, meta } = isReadRecord(reply) ? reply : {};
  const message = isReadRecord(transaction) ? transaction.message : null;
  const { logMessages, loadedAddresses } = isReadRecord(meta) ? meta : {};
  const { writable, readonly: readable } = isReadRecord(loadedAddresses) ? loadedAddresses : {};
  const trades = outcome === null ? [] : isReadRecord(outcome) ? outcome.trades : outcome;
  const isEmpty = Array.isArray(trades) && trades.length === 0;
  if (isEmpty && !Array.isArray(logMessages)) return null;
  const accounts = [isReadRecord(message) ? message.accountKeys : null, writable, readable]
    .flatMap((keys): readonly unknown[] => Array.isArray(keys) ? keys : [])
    .map(key => isReadRecord(key) ? key.pubkey : key).filter(key => typeof key === "string");
  return { accounts, isEmpty };
}

/** Whether the wait for a transaction is over after a batch. One with a trade waits for its event. That does not come again if
 * another market has delivered it before, which only the port knows. The wait then ends when a market of the transaction has
 * passed its slot and all that it held there has left. Without a trade, the word of any of its markets is enough for that. */
export function isOver({ signature, slot, accounts, isEmpty }: DecodedTransaction, { through, passed, sold, missing }: {
  readonly through: number | null;
  readonly passed: ReadonlyMap<string, SlotRange | null>;
  /** The signatures of the events, and those that a gap names. */
  readonly sold: ReadonlySet<string>;
  readonly missing: ReadonlySet<string>;
}): boolean {
  if (sold.has(signature)) return true;
  // The gap is from another market than the one that has read it in full and may still have to deliver it.
  if (missing.has(signature)) return false;
  return accounts.some(account => {
    const slots = passed.get(account);
    if (slots === undefined) return false;
    // Nothing tells which transactions a batch below the checkpoint holds.
    return slots === null ? isEmpty : slot >= slots.from && slot <= slots.to && (isEmpty || through === null || slot <= through);
  });
}
