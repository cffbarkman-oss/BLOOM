import { canonicalEventId, tradeFactsFromEvent, validateEvent, type EventEnvelope, type EventSource, type TradePayload } from "@bark/stream";
import { assertFixtureEvent, type Commitment, type FixtureEvent, type FixturePayload } from "./source.js";
import { isPublicAddress } from "./projection-live-balances.js";
import {
  assertLive, epochMillisecondsFromUnixSeconds, isEpochMilliseconds, isTransactionSignature,
  type EpochMilliseconds, type LiveTradeFacts, type LiveTradeRecord, type UnixSeconds,
} from "./projection-live-trade-pipeline.js";

export { epochMillisecondsFromUnixSeconds, type EpochMilliseconds, type UnixSeconds } from "./projection-live-trade-pipeline.js";

/** Explicit caller-supplied binding for a synthetic transaction fixture. This is not
 * an RPC provenance or project-identity resolver and does not qualify real data. */
export type FixtureTradeBinding = Pick<FixtureEvent,
  "synthetic" | "projectId" | "chain" | "mint" | "programId" | "commitment" | "observedAt">;
export type IndexedFixtureTrade = FixtureEvent & {
  readonly payload: Extract<FixturePayload, { type: "trade" }> & TradePayload;
};

const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
/** The address shape assertFixtureEvent accepts for quote mints and traders. */
const address = (value: unknown): value is string => text(value) && !/\s/.test(value);
/** The quote precision domain documented on TradePayload: 0 to 18, or null when unknown. */
const precision = (value: unknown): value is number | null => value === null ||
  (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 18);

/** Adapt the existing indexer's trade envelope without changing quantities, computing
 * prices or inferring identity. The decoder's optional quote mint/precision, trader, side
 * and event-position metadata are retained in the durable input. A missing event or binding
 * is refused as unbound. Two absent mints never count as a match. Each payload field is read
 * once, so the result holds only values that passed. The caller's objects are only read. */
export function fixtureTradeFromIndexer(event: EventEnvelope, binding: FixtureTradeBinding): IndexedFixtureTrade {
  if (typeof event !== "object" || event === null || typeof binding !== "object" || binding === null ||
      binding.synthetic !== true || ("synthetic" in event && event.synthetic !== true) ||
      event.kind !== "trade" || !text(binding.mint) || event.mint !== binding.mint) {
    throw new Error("Expected an explicitly bound synthetic indexer trade");
  }
  const payload = event.payload as Partial<TradePayload> | null;
  if (payload === null || typeof payload !== "object") throw new Error("Invalid synthetic indexer trade payload");
  const { price, baseSize, quoteSize, quoteMint, quoteDecimals, trader, side } = payload;
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0 ||
      typeof baseSize !== "bigint" || baseSize <= 0n ||
      typeof quoteSize !== "bigint" || quoteSize < 0n ||
      (quoteMint !== undefined && (!address(quoteMint) || quoteMint === binding.mint)) ||
      (quoteDecimals !== undefined && !precision(quoteDecimals)) ||
      (trader !== undefined && !address(trader)) ||
      (side !== undefined && side !== "buy" && side !== "sell")) {
    throw new Error("Invalid synthetic indexer trade payload");
  }
  const result: IndexedFixtureTrade = {
    ...event,
    synthetic: binding.synthetic, projectId: binding.projectId, chain: binding.chain,
    mint: binding.mint, programId: binding.programId, commitment: binding.commitment,
    observedAt: binding.observedAt,
    payload: {
      type: "trade", price, baseSize, quoteSize,
      ...(quoteMint === undefined ? {} : { quoteMint }),
      ...(quoteDecimals === undefined ? {} : { quoteDecimals }),
      ...(trader === undefined ? {} : { trader }),
      ...(side === undefined ? {} : { side }),
    },
  };
  assertFixtureEvent(result);
  return result;
}

/** What the host knows about a live delivery, beyond what the events say. */
export interface LiveTradeBinding {
  readonly programId: string;
  /** The event sources that this program's decoder may name. */
  readonly sources: readonly EventSource[];
  readonly commitment: Commitment;
  /** When this process saw the delivery. */
  readonly observedAt: EpochMilliseconds;
}

/** The two times of a live trade under names that state their unit. Null means unknown. */
export interface LiveTradeTimes {
  /** `blockTime`, unchanged. */
  readonly blockTimeSeconds: UnixSeconds | null;
  /** The same instant as `blockTimeSeconds`, comparable with `observedAtMilliseconds`. */
  readonly blockTimeMilliseconds: EpochMilliseconds | null;
  /** `observedAt`, unchanged. */
  readonly observedAtMilliseconds: EpochMilliseconds | null;
}

/**
 * Read the times of a live trade by unit. They are derived on every call and not stored next to `blockTime` and
 * `observedAt`, so an alias cannot disagree with its field after the feed has moved `observedAt` to the first sighting.
 */
export function liveTradeTimes(trade: Pick<LiveTradeRecord, "blockTime" | "observedAt">): LiveTradeTimes {
  const { blockTime, observedAt } = trade;
  const blockTimeMilliseconds = epochMillisecondsFromUnixSeconds(blockTime);
  return { blockTimeSeconds: blockTimeMilliseconds === null ? null : blockTime, blockTimeMilliseconds,
    observedAtMilliseconds: isEpochMilliseconds(observedAt) ? observedAt : null };
}

/** Why an event of a live source cannot become a trade of any token. */
export type LiveTradeRefusal =
  /** The envelope is malformed, its time is no date, or its signature or mint is not a canonical base58 value. */
  | "invalid-event"
  /** Not a trade. */
  | "unsupported-kind"
  /** The event names a venue other than that of the program. */
  | "venue-source-mismatch";

const U64_MAX = (1n << 64n) - 1n;
const units = (value: bigint | undefined): boolean => value === undefined || value <= U64_MAX;

/** The facts of a trade event, or null when any of them is invalid. */
function liveTradeFacts(event: EventEnvelope): LiveTradeFacts | null {
  try {
    const { baseSize, quoteSize, quoteMint: quote, quoteDecimals, price, side, trader, layout } = tradeFactsFromEvent(event);
    // Decoders write "unknown" for a quote token that they cannot name.
    const quoteMint = quote === "unknown" ? undefined : quote;
    const pool = event.pool;
    if (!units(baseSize) || !units(quoteSize) || quoteMint === event.mint ||
        ![quoteMint, trader, pool].every(value => value === undefined || isPublicAddress(value))) return null;
    return { baseSize, quoteSize: quoteSize ?? null, quoteMint: quoteMint ?? null, quoteDecimals: quoteDecimals ?? null, price,
      side: side ?? null, trader: trader ?? null, pool: pool ?? null, layout: layout ?? null };
  } catch { return null; }
}

/**
 * One trade event of a live indexer. Nothing is added or guessed. This is the live counterpart of
 * `fixtureTradeFromIndexer`: neither accepts what the other one is for.
 *
 * An event with a synthetic marker throws. An event that names no usable trade gives the reason. When only
 * the payload is bad, the token and the transaction are still known: the result then has `facts: null`, so
 * that the token can show an unread trade instead of hiding it.
 *
 * Both times keep the unit they came in: `blockTime` in seconds, `observedAt` in milliseconds. A block time that is
 * no whole number of seconds makes the event invalid. An `observedAt` that is no time is a fault of the host and throws.
 */
export function liveTradeFromIndexer(event: EventEnvelope, binding: LiveTradeBinding): LiveTradeRecord | LiveTradeRefusal {
  const { programId, sources, commitment, observedAt } = binding;
  if (!isEpochMilliseconds(observedAt)) throw new RangeError("Live observation time must be a valid time in milliseconds");
  assertLive(event, "event");
  if (typeof event !== "object" || event === null || typeof event.signature !== "string" ||
      validateEvent(event).length > 0) return "invalid-event";
  assertLive(event.payload, "event payload");
  const { kind, source, mint, signature, slot, index, blockTime, transactionIndex } = event;
  if (kind !== "trade") return "unsupported-kind";
  if (!sources.includes(source)) return "venue-source-mismatch";
  if (!isTransactionSignature(signature) || !isPublicAddress(mint) ||
      epochMillisecondsFromUnixSeconds(blockTime) === null) return "invalid-event";
  const facts = liveTradeFacts(event);
  return { id: canonicalEventId(event), source, programId, mint, signature, slot, index, blockTime,
    ...(transactionIndex === undefined ? {} : { transactionIndex }), commitment, observedAt,
    balancesRead: false, facts, problem: facts === null ? "unreadable" : null };
}
