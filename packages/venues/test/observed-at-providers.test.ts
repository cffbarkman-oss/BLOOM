import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { ReadTransportError, encodeBase58, type FetchLike } from "@bark/solana";
import { BirdeyeVenue } from "../src/birdeye.js";
import { priceConsensus, type PriceObservation } from "../src/price-consensus.js";
import { PumpFunVenue } from "../src/pumpfun.js";
import type { MarketSnapshot, VenueAdapter } from "../src/types.js";

// Synthetic bodies, in the shapes the two adapters read. This repository holds no recorded Birdeye
// `/defi/token_overview` or pump.fun `/coins/{mint}` response. Birdeye answers 401 without a key,
// and pump.fun a Cloudflare challenge. So no provider field times their figures, and both
// snapshots carry an unknown time, as in #385.
// Offline: every fetch is a stub. Each test pins the reader's clock, so a clock-timed snapshot
// would carry CLOCK.

const MINT = encodeBase58(new Uint8Array(32).fill(5));
/** The reader's clock: 19 Dec 2026, 12:00 UTC. */
const CLOCK = Date.UTC(2026, 11, 19, 12);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

interface Provider {
  name: string;
  /** A keyed venue whose every request is answered with `body` and HTTP `status`. */
  venue(body: unknown, status?: number): BirdeyeVenue | PumpFunVenue;
  /** The provider's figures for MINT, with `extra` keys beside them. */
  body(extra?: Record<string, unknown>): unknown;
  /** What `body()` reads to. */
  expected: MarketSnapshot;
  /**
   * Time-shaped keys, named as a provider might name them, each set to `ms` in its likely unit.
   * None is pinned by a recorded response.
   */
  timeKeys(ms: number): Record<string, unknown>;
  /** An answer with no figures for the mint. */
  empty: unknown;
  /** The provider's refusal without credentials, as the class note records it. */
  refusal: { status: number; body: unknown };
}

function answer(body: unknown, status: number): FetchLike {
  return async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const unixSeconds = (ms: number): number => Math.floor(ms / SECOND);
const iso = (ms: number): string => new Date(ms).toISOString();

const BIRDEYE: Provider = {
  name: "Birdeye",
  venue: (body, status = 200) => new BirdeyeVenue({ apiKey: "synthetic-key", fetch: answer(body, status) }),
  body: (extra = {}) => ({
    success: true,
    data: {
      address: MINT, symbol: "SYN", name: "Synthetic", decimals: 6,
      price: 0.5, mc: 500_000, fdv: 520_000, liquidity: 25_000, v24hUSD: 120_000, v24hChangePercent: -3.5,
      ...extra,
    },
  }),
  expected: {
    mint: MINT,
    priceUsd: 0.5,
    marketCapUsd: 500_000,
    fdvUsd: 520_000,
    liquidityUsd: 25_000,
    volume24hUsd: 120_000,
    priceChange24h: -3.5,
    observedAt: Number.NEGATIVE_INFINITY,
    source: "birdeye",
  },
  timeKeys: (ms) => ({
    updateUnixTime: unixSeconds(ms), updateHumanTime: iso(ms),
    lastTradeUnixTime: unixSeconds(ms), lastTradeHumanTime: iso(ms),
    updatedAt: iso(ms), observedAt: ms, timestamp: ms,
  }),
  empty: { success: true },
  refusal: { status: 401, body: { success: false, message: "Unauthorized" } },
};

const PUMP_FUN: Provider = {
  name: "pump.fun",
  venue: (body, status = 200) => new PumpFunVenue({ apiKey: "synthetic-key", fetch: answer(body, status) }),
  body: (extra = {}) => ({
    mint: MINT, name: "Synthetic", symbol: "SYN", complete: false,
    price: 0.5, usd_market_cap: 500_000,
    ...extra,
  }),
  expected: {
    mint: MINT,
    priceUsd: 0.5,
    marketCapUsd: 500_000,
    fdvUsd: null,
    liquidityUsd: null,
    volume24hUsd: null,
    priceChange24h: null,
    observedAt: Number.NEGATIVE_INFINITY,
    source: "pumpfun-frontend",
  },
  timeKeys: (ms) => ({
    created_timestamp: ms, last_trade_timestamp: ms, king_of_the_hill_timestamp: ms, last_reply: ms,
    updated_at: iso(ms), observedAt: ms, timestamp: ms,
  }),
  empty: null,
  refusal: { status: 403, body: { error: "challenge" } },
};

/** Pins the reader's clock to CLOCK and counts each read. */
function pinClock(t: TestContext) {
  return t.mock.method(Date, "now", () => CLOCK);
}

async function marketOf(provider: Provider, body: unknown): Promise<MarketSnapshot> {
  const market = await provider.venue(body).getMarket(MINT);
  assert.ok(market !== null, provider.name + " has figures for the mint");
  return market;
}

/** The package's freshness rule: the snapshot's time beside one fresh source, at most a minute old. */
function consensusWith(market: MarketSnapshot) {
  // The price 0.5 as an integer mantissa: 5 at one decimal.
  const observations: PriceObservation[] = [
    { source: market.source, price: 5n, decimals: 1, observedAtMs: market.observedAt },
    { source: "pyth", price: 5n, decimals: 1, observedAtMs: CLOCK - SECOND },
  ];
  return priceConsensus(observations, { nowMs: CLOCK, maxAgeMs: MINUTE, maxDeviationBps: 100n });
}

for (const provider of [BIRDEYE, PUMP_FUN]) {
  describe(provider.name + " getMarket observation time", () => {
    test(provider.name + ": figures stay observed and the time is unknown, never the read time", async (t) => {
      const clock = pinClock(t);
      assert.deepEqual(await marketOf(provider, provider.body()), provider.expected);
      // getMarket never reads the clock, so no read time stands in for the provider's.
      assert.equal(clock.mock.callCount(), 0);
    });

    test(provider.name + ": time-shaped keys never time the snapshot, stale, fresh or ahead", async (t) => {
      const clock = pinClock(t);
      const times: [string, number][] = [
        ["a day stale", CLOCK - DAY],
        ["a second old", CLOCK - SECOND],
        ["exactly now", CLOCK],
        ["five minutes ahead", CLOCK + 5 * MINUTE],
      ];
      for (const [label, at] of times) {
        const keys = provider.timeKeys(at);
        // All keys together, then each key alone.
        const bodies = [keys, ...Object.entries(keys).map(([key, value]) => ({ [key]: value }))];
        for (const extra of bodies) {
          const what = label + " via " + Object.keys(extra).join(",");
          const market = await marketOf(provider, provider.body(extra));
          assert.deepEqual(market, provider.expected, what);
          // A stale provider time stays stale. The snapshot never reads fresher than the provider's claim.
          assert.ok(CLOCK - market.observedAt >= CLOCK - at, what);
        }
      }
      assert.equal(clock.mock.callCount(), 0);
    });

    test(provider.name + ": an unknown time is never fresh, and the freshness rule refuses it", async (t) => {
      pinClock(t);
      const market = await marketOf(provider, provider.body());
      assert.equal(Number.isFinite(market.observedAt), false);
      // Every age is infinite: a staleness check fires and a freshness check fails.
      const age = CLOCK - market.observedAt;
      assert.equal(age, Number.POSITIVE_INFINITY);
      assert.equal(age > DAY, true);
      assert.equal(age <= MINUTE, false);
      // JSON carries the unknown time as null.
      assert.equal(JSON.parse(JSON.stringify(market)).observedAt, null);
      // The figures the provider sent stay observed. Only their time is unknown.
      assert.equal(market.priceUsd, 0.5);
      assert.equal(market.marketCapUsd, 500_000);
      // The freshness rule refuses the unknown time instead of reading it as fresh.
      assert.throws(() => consensusWith(market), {
        name: "RangeError",
        message: "source " + provider.expected.source + ": observedAtMs must be a safe integer",
      });
    });

    test(provider.name + ": no figures, no snapshot, and refusals stay errors", async (t) => {
      const clock = pinClock(t);
      // An answer without figures is no snapshot, not one stamped with a time.
      assert.equal(await provider.venue(provider.empty).getMarket(MINT), null);
      // The provider's refusal stays an error; nothing is stamped or fabricated.
      const { status, body } = provider.refusal;
      await assert.rejects(provider.venue(body, status).getMarket(MINT), (error: unknown) => {
        assert.ok(error instanceof ReadTransportError, String(error));
        assert.equal(error.status, status);
        return true;
      });
      assert.equal(clock.mock.callCount(), 0);
    });
  });
}

describe("shared market contract", () => {
  test("callers typed by the shared contract still compile and read", async (t) => {
    pinClock(t);
    for (const provider of [BIRDEYE, PUMP_FUN]) {
      const adapter: VenueAdapter = provider.venue(provider.body());
      const snapshot: MarketSnapshot | null | undefined = await adapter.getMarket?.(MINT);
      assert.equal(snapshot?.observedAt, Number.NEGATIVE_INFINITY, provider.name);
      assert.equal(snapshot?.source, provider.expected.source, provider.name);
    }
  });
});
