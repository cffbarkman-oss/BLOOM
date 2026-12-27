import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { JupiterTokenFieldError, JupiterVenue, type JupiterMarketSnapshot } from "../src/jupiter.js";
import { priceConsensus, type PriceObservation } from "../src/price-consensus.js";
import type { MarketSnapshot, VenueAdapter } from "../src/types.js";

// Synthetic Tokens V2 search records, in the shape jupiter-token-fields.test.ts uses. Offline: every
// fetch is a stub. Each test pins the reader's clock, so a clock-timed snapshot would carry CLOCK.

const MINT = encodeBase58(new Uint8Array(32).fill(3));
const OTHER_MINT = encodeBase58(new Uint8Array(32).fill(4));
/** The reader's clock: 18 Dec 2026, 12:00 UTC. */
const CLOCK = Date.UTC(2026, 11, 18, 12);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const UNKNOWN_TIME = { status: "unknown", field: "updatedAt", reason: "field-missing" } as const;

/** One search record for MINT, plus `extra` keys (for example `updatedAt`). */
function record(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: MINT, name: "Synthetic", symbol: "SYN", decimals: 6,
    usdPrice: 0.5, mcap: 500_000, fdv: 500_000, liquidity: 25_000, priceBlockId: 386_123_456,
    ...extra,
  };
}

function venueFor(...records: Record<string, unknown>[]): JupiterVenue {
  return new JupiterVenue({ fetch: async () => Response.json(records) });
}

async function marketOf(...records: Record<string, unknown>[]): Promise<JupiterMarketSnapshot> {
  const market = await venueFor(...records).getMarket(MINT);
  assert.ok(market !== null, "Jupiter has a record for the mint");
  return market;
}

function pinClock(t: TestContext): void {
  t.mock.method(Date, "now", () => CLOCK);
}

/** The package's freshness rule: Jupiter's time beside one fresh source, one minute max age. */
function consensusWith(observedAtMs: number) {
  // Jupiter's usdPrice 0.5 as an integer mantissa: 5 at one decimal.
  const observations: PriceObservation[] = [
    { source: "jupiter", price: 5n, decimals: 1, observedAtMs },
    { source: "pyth", price: 5n, decimals: 1, observedAtMs: CLOCK - 1_000 },
  ];
  return priceConsensus(observations, { nowMs: CLOCK, maxAgeMs: MINUTE, maxDeviationBps: 100n });
}

describe("jupiter getMarket observation time", () => {
  test("a present updatedAt times the snapshot, not the reader's clock", async (t) => {
    pinClock(t);
    const at = Date.UTC(2026, 11, 18, 11, 59, 30, 250);
    assert.deepEqual(await marketOf(record({ updatedAt: "2026-12-18T11:59:30.250Z" })), {
      mint: MINT,
      priceUsd: 0.5,
      marketCapUsd: 500_000,
      fdvUsd: 500_000,
      liquidityUsd: 25_000,
      volume24hUsd: null,
      priceChange24h: null,
      observedAt: at,
      source: "jupiter",
      updatedAt: { status: "observed", field: "updatedAt", value: at },
    });
    // Offsets, extra fraction digits and even the epoch are observed times.
    const cases: [string, number][] = [
      ["2026-12-18T13:59:30+02:00", Date.UTC(2026, 11, 18, 11, 59, 30)],
      ["2026-12-18T09:29:30-02:30", Date.UTC(2026, 11, 18, 11, 59, 30)],
      ["2026-12-18T11:59:30.250999Z", at],
      ["1970-01-01T00:00:00Z", 0],
    ];
    for (const [sent, expected] of cases) {
      const market = await marketOf(record({ updatedAt: sent }));
      assert.equal(market.observedAt, expected, sent);
      assert.deepEqual(market.updatedAt, { status: "observed", field: "updatedAt", value: expected }, sent);
    }
  });

  test("a stale updatedAt stays stale for the freshness rule", async (t) => {
    pinClock(t);
    const market = await marketOf(record({ updatedAt: "2026-12-17T12:00:00Z" }));
    assert.equal(CLOCK - market.observedAt, DAY);
    // A day-old Jupiter price no longer counts toward a consensus.
    const result = consensusWith(market.observedAt);
    assert.equal(result.status, "no-consensus");
    assert.equal(result.reason, "too-few-fresh");
    assert.deepEqual(result.sources.map(({ source, verdict, ageMs }) => [source, verdict, ageMs]), [
      ["jupiter", "stale", DAY],
      ["pyth", "agrees", 1_000],
    ]);
  });

  test("a missing or null updatedAt is unknown, never fresh", async (t) => {
    pinClock(t);
    // A fresh time on another mint's record, listed first, never times this mint.
    const other = { ...record({ updatedAt: "2026-12-18T11:59:59Z" }), id: OTHER_MINT };
    const bodies: [string, Record<string, unknown>[]][] = [
      ["absent", [record()]],
      ["null", [record({ updatedAt: null })]],
      ["absent, after another mint", [other, record()]],
    ];
    for (const [label, records] of bodies) {
      const market = await marketOf(...records);
      assert.deepEqual(market.updatedAt, UNKNOWN_TIME, label);
      assert.equal(market.observedAt, Number.NEGATIVE_INFINITY, label);
      assert.equal(Number.isFinite(market.observedAt), false, label);
      // Every age is infinite: a staleness check fires and a freshness check fails.
      const age = CLOCK - market.observedAt;
      assert.equal(age > MINUTE, true, label);
      assert.equal(age <= MINUTE, false, label);
      // JSON carries the unknown time as null.
      assert.equal(JSON.parse(JSON.stringify(market)).observedAt, null, label);
      // The figures Jupiter sent stay observed; only their time is unknown.
      assert.equal(market.priceUsd, 0.5, label);
      // The freshness rule refuses the unknown time instead of reading it as fresh.
      assert.throws(() => consensusWith(market.observedAt), {
        name: "RangeError",
        message: "source jupiter: observedAtMs must be a safe integer",
      }, label);
    }
  });

  test("a malformed updatedAt refuses the read", async (t) => {
    pinClock(t);
    // Unix milliseconds (CLOCK) are not an ISO instant either.
    const malformed: unknown[] = [
      "2026-12-18T11:59:30", "2026-12-18", "2026-02-30T00:00:00Z", "2026-12-18T23:59:60Z",
      "1969-12-31T23:59:59Z", "", "yesterday", CLOCK, true, {}, [],
    ];
    for (const updatedAt of malformed) {
      await assert.rejects(marketOf(record({ updatedAt })), (error: unknown) => {
        assert.ok(error instanceof JupiterTokenFieldError, String(error));
        assert.equal(error.field, "updatedAt");
        assert.equal(error.expected, "an ISO 8601 UTC or offset timestamp");
        return true;
      }, JSON.stringify(updatedAt));
    }
  });

  test("a time ahead of the reader's clock is passed on unchanged", async (t) => {
    pinClock(t);
    const market = await marketOf(record({ updatedAt: "2026-12-18T12:05:00Z" }));
    assert.equal(market.observedAt, CLOCK + 5 * MINUTE);
    // The consumer's clock judges it: the freshness rule sets it aside as future.
    const [jupiter] = consensusWith(market.observedAt).sources;
    assert.deepEqual([jupiter?.verdict, jupiter?.reason, jupiter?.ageMs], ["future", "timestamp-after-now", -5 * MINUTE]);
  });

  test("callers typed by the shared contract still compile and read", async (t) => {
    pinClock(t);
    const adapter: VenueAdapter = venueFor(record({ updatedAt: "2026-12-18T11:00:00Z" }));
    const snapshot: MarketSnapshot | null | undefined = await adapter.getMarket?.(MINT);
    assert.equal(snapshot?.observedAt, CLOCK - 60 * MINUTE);
    assert.equal(snapshot?.source, "jupiter");
    // With no record for the mint, getMarket still returns null.
    assert.equal(await venueFor().getMarket(MINT), null);
  });
});
