import type { EventEnvelope, TradePayload } from "@bark/stream";
import { assertFixtureEvent, type FixtureEvent, type FixturePayload } from "./source.js";

/** Explicit caller-supplied binding for a synthetic transaction fixture. This is not
 * an RPC provenance or project-identity resolver and does not qualify real data. */
export type FixtureTradeBinding = Pick<FixtureEvent,
  "synthetic" | "projectId" | "chain" | "mint" | "programId" | "commitment" | "observedAt">;
export type IndexedFixtureTrade = FixtureEvent & {
  readonly payload: Extract<FixturePayload, { type: "trade" }> & TradePayload;
};

/** Adapt the existing indexer's trade envelope without changing quantities, computing
 * prices or inferring identity. The decoder's optional quote mint/trader are retained
 * in the durable input even though the current projection does not interpret them. */
export function fixtureTradeFromIndexer(event: EventEnvelope, binding: FixtureTradeBinding): IndexedFixtureTrade {
  if (binding.synthetic !== true || ("synthetic" in event && event.synthetic !== true) ||
      event.kind !== "trade" || event.mint !== binding.mint) {
    throw new Error("Expected an explicitly bound synthetic indexer trade");
  }
  const payload = event.payload as Partial<TradePayload> | null;
  const text = (value: unknown) => typeof value === "string" && value.trim().length > 0;
  if (payload === null || typeof payload !== "object" ||
      typeof payload.price !== "number" || !Number.isFinite(payload.price) || payload.price <= 0 ||
      typeof payload.baseSize !== "bigint" || payload.baseSize <= 0n ||
      typeof payload.quoteSize !== "bigint" || payload.quoteSize < 0n ||
      (payload.quoteMint !== undefined && !text(payload.quoteMint)) ||
      (payload.trader !== undefined && !text(payload.trader)) ||
      (payload.side !== undefined && payload.side !== "buy" && payload.side !== "sell")) {
    throw new Error("Invalid synthetic indexer trade payload");
  }
  const result: IndexedFixtureTrade = {
    ...event,
    synthetic: binding.synthetic, projectId: binding.projectId, chain: binding.chain,
    mint: binding.mint, programId: binding.programId, commitment: binding.commitment,
    observedAt: binding.observedAt,
    payload: {
      type: "trade", price: payload.price, baseSize: payload.baseSize, quoteSize: payload.quoteSize,
      ...(payload.quoteMint === undefined ? {} : { quoteMint: payload.quoteMint }),
      ...(payload.trader === undefined ? {} : { trader: payload.trader }),
      ...(payload.side === undefined ? {} : { side: payload.side }),
    },
  };
  assertFixtureEvent(result);
  return result;
}
