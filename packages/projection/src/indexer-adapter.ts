import type { EventEnvelope, TradePayload } from "@bark/stream";
import { assertFixtureEvent, type FixtureEvent, type FixturePayload } from "./source.js";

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
