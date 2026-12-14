import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Observation } from "../src/observation.js";
import {
  buildRouteTable, canonicalPair, type PoolObservation, type PoolReserves, type RouteTableRequest, type VenueRoute,
} from "../src/route-table.js";

// Synthetic identities and reserves only; nothing here was read from a chain.
const NOW = 1_765_000_000_000;
const MAX_AGE = 60_000;
const X = "synthetic-mint-x";
const Y = "synthetic-mint-y";
const Z = "synthetic-mint-z";
const REQUEST: RouteTableRequest = { chainId: "solana", mints: [X, Y], rankBy: Y, now: NOW, maxAgeMs: MAX_AGE };

function pool(
  venue: string, pairAddress: string, baseMint: string, quoteMint: string,
  reserves?: readonly [bigint, bigint] | Observation<PoolReserves>, observedAt = NOW - 1_000,
): PoolObservation {
  const observation: PoolObservation = { chainId: "solana", venue, pairAddress, baseMint, quoteMint, observedAt };
  if (reserves === undefined) return observation;
  observation.reserves = "status" in reserves ? reserves
    : { status: "observed", value: { baseReserve: reserves[0], quoteReserve: reserves[1] } };
  return observation;
}

function summary(routes: VenueRoute[]): string[] {
  return routes.map((route) => route.venue + "/" + route.pairAddress + " " + (route.liquidity.status === "observed"
    ? route.liquidity.reserveA + ":" + route.liquidity.reserveB : "unknown " + route.liquidity.reason));
}

describe("venue route table", () => {
  test("orders observed depth by the rank mint, then venue id and pool address; unknown depth last and labelled", () => {
    const observations = [
      pool("raydium-cpmm", "pool-4", X, Y, [7n, 500n]),
      pool("pumpswap", "pool-5", X, Y),
      pool("raydium-cpmm", "pool-1", X, Y, [1_000n, 500n]),
      pool("bonkswap", "pool-6", X, Y, { status: "unavailable", reason: "timeout" }),
      pool("orca-whirlpool", "pool-2", X, Y, [10n, 900n]),
      pool("raydium-amm-v4", "pool-7", X, Y, { status: "empty", value: { baseReserve: 0n, quoteReserve: 0n } }),
      pool("meteora-dlmm", "pool-3", X, Y, [5n, 500n]),
    ];
    const table = buildRouteTable(observations, REQUEST);
    assert.deepEqual(table.pair, { chainId: "solana", mintA: X, mintB: Y });
    assert.equal(table.rankBy, Y);
    assert.equal(table.skipped, 0);
    assert.deepEqual(summary(table.routes), [
      "orca-whirlpool/pool-2 10:900",
      "meteora-dlmm/pool-3 5:500",
      "raydium-cpmm/pool-1 1000:500",
      "raydium-cpmm/pool-4 7:500",
      // An explicit empty pool is observed zero depth, above every unknown.
      "raydium-amm-v4/pool-7 0:0",
      "bonkswap/pool-6 unknown timeout",
      "pumpswap/pool-5 unknown not-reported",
    ]);
    // Ranking by the other mint reorders the observed routes only.
    assert.deepEqual(summary(buildRouteTable(observations, { ...REQUEST, rankBy: X }).routes).slice(0, 5), [
      "raydium-cpmm/pool-1 1000:500",
      "orca-whirlpool/pool-2 10:900",
      "raydium-cpmm/pool-4 7:500",
      "meteora-dlmm/pool-3 5:500",
      "raydium-amm-v4/pool-7 0:0",
    ]);
    // Input order never changes the table.
    const reversed = buildRouteTable([...observations].reverse(), REQUEST);
    const rotated = buildRouteTable([...observations.slice(3), ...observations.slice(0, 3)], REQUEST);
    assert.deepEqual(reversed, table);
    assert.deepEqual(rotated, table);
  });

  test("inverted pairs share one canonical table with reserves oriented to the canonical mints", () => {
    const observations = [
      pool("raydium-cpmm", "pool-a", X, Y, [100n, 40n]),
      // Reported the other way round: base Y, quote X.
      pool("orca-whirlpool", "pool-b", Y, X, [60n, 300n]),
    ];
    const table = buildRouteTable(observations, REQUEST);
    assert.deepEqual(summary(table.routes), ["orca-whirlpool/pool-b 300:60", "raydium-cpmm/pool-a 100:40"]);
    // The pool's own orientation stays visible for quote builders.
    assert.deepEqual(table.routes.map((route) => [route.baseMint, route.quoteMint]), [[Y, X], [X, Y]]);
    // Asking for Y/X gives the identical table: the key is the canonical pair, not the request order.
    assert.deepEqual(buildRouteTable(observations, { ...REQUEST, mints: [Y, X] }), table);
    assert.deepEqual(canonicalPair("solana", Y, X), { chainId: "solana", mintA: X, mintB: Y });
    assert.deepEqual(canonicalPair("solana", X, Y), canonicalPair("solana", Y, X));
  });

  test("duplicate readings of one pool merge into one route; the newest reading with reserves decides", () => {
    const older = pool("raydium-cpmm", "pool-1", X, Y, [100n, 50n], NOW - 30_000);
    const inverted = pool("raydium-cpmm", "pool-1", Y, X, [110n, 60n], NOW - 10_000);
    const newest = pool("raydium-cpmm", "pool-1", X, Y, [120n, 60n], NOW - 1_000);
    const merged = buildRouteTable([older, newest, inverted], REQUEST);
    assert.equal(merged.routes.length, 1);
    assert.deepEqual(merged.routes[0], {
      venue: "raydium-cpmm", pairAddress: "pool-1", baseMint: X, quoteMint: Y,
      liquidity: { status: "observed", reserveA: 120n, reserveB: 60n }, observedAt: NOW - 1_000, observations: 3,
    });

    // A later reading without reserves (or a failed one) is no depth evidence and hides nothing.
    const listed = pool("raydium-cpmm", "pool-1", X, Y, undefined, NOW - 500);
    const failed = pool("raydium-cpmm", "pool-1", X, Y, { status: "unavailable", reason: "provider-failure" }, NOW - 200);
    const withGaps = buildRouteTable([listed, older, failed, newest], REQUEST).routes;
    assert.deepEqual(summary(withGaps), ["raydium-cpmm/pool-1 120:60"]);
    assert.equal(withGaps[0]?.observedAt, NOW - 1_000);
    assert.equal(withGaps[0]?.observations, 4);

    // The same reserves reported in both orientations at the same time agree.
    const sameTimeInverted = pool("raydium-cpmm", "pool-1", Y, X, [60n, 120n], NOW - 1_000);
    assert.deepEqual(summary(buildRouteTable([newest, sameTimeInverted], REQUEST).routes), ["raydium-cpmm/pool-1 120:60"]);

    // Contradictions keep the pool listed once, with unknown depth.
    const sameTimeOther = pool("raydium-cpmm", "pool-1", X, Y, [121n, 60n], NOW - 1_000);
    const otherVenue = pool("raydium-amm-v4", "pool-1", X, Y, [120n, 60n], NOW - 2_000);
    const otherPair = pool("raydium-cpmm", "pool-1", X, Z, [120n, 60n], NOW - 2_000);
    for (const contradiction of [sameTimeOther, otherVenue, otherPair]) {
      for (const order of [[newest, contradiction], [contradiction, newest]]) {
        assert.deepEqual(summary(buildRouteTable(order, REQUEST).routes), ["raydium-cpmm/pool-1 unknown conflicting"]);
      }
    }
    // The X/Z table lists the same address as conflicting too, from the reading that names X/Z.
    const xz = buildRouteTable([newest, otherPair], { ...REQUEST, mints: [X, Z], rankBy: Z });
    assert.deepEqual(summary(xz.routes), ["raydium-cpmm/pool-1 unknown conflicting"]);
    assert.deepEqual([xz.routes[0]?.baseMint, xz.routes[0]?.quoteMint], [X, Z]);
  });

  test("stale observations keep the route but report its depth as unknown and sort it with the unknowns", () => {
    const boundary = pool("orca-whirlpool", "pool-b", X, Y, [1n, 10n], NOW - MAX_AGE);
    const stale = pool("raydium-cpmm", "pool-s", X, Y, [1n, 1_000_000n], NOW - MAX_AGE - 1);
    const notReported = pool("bonkswap", "pool-n", X, Y);
    const table = buildRouteTable([stale, notReported, boundary], REQUEST);
    assert.deepEqual(summary(table.routes), [
      "orca-whirlpool/pool-b 1:10",
      "bonkswap/pool-n unknown not-reported",
      "raydium-cpmm/pool-s unknown stale",
    ]);
    // The time of the stale reading stays visible so the label can say when it was seen.
    assert.equal(table.routes[2]?.observedAt, NOW - MAX_AGE - 1);

    // A fresh duplicate supersedes the stale reading; a newer failed read does not.
    const fresh = pool("raydium-cpmm", "pool-s", X, Y, [2n, 20n], NOW - 5);
    const failed = pool("raydium-cpmm", "pool-s", X, Y, { status: "unavailable", reason: "timeout" }, NOW - 5);
    assert.deepEqual(summary(buildRouteTable([stale, fresh], REQUEST).routes), ["raydium-cpmm/pool-s 2:20"]);
    assert.deepEqual(summary(buildRouteTable([stale, failed], REQUEST).routes), ["raydium-cpmm/pool-s unknown stale"]);
    // maxAgeMs 0 accepts only readings taken at `now`.
    assert.deepEqual(summary(buildRouteTable([pool("orca-whirlpool", "pool-0", X, Y, [1n, 1n], NOW)], { ...REQUEST, maxAgeMs: 0 }).routes),
      ["orca-whirlpool/pool-0 1:1"]);
  });

  test("a reading stamped far ahead of now is a bad time: skipped, never observed, never hiding a fresh reading", () => {
    // Microseconds where milliseconds belong, and a clock ten days fast.
    const micros = pool("raydium-cpmm", "pool-1", X, Y, [9n, 9n], NOW * 1_000);
    const tenDaysAhead = pool("raydium-cpmm", "pool-1", X, Y, [8n, 8n], NOW + 10 * 86_400_000);
    const fresh = pool("raydium-cpmm", "pool-1", X, Y, [1n, 2n], NOW - 10);
    for (const order of [[micros, tenDaysAhead, fresh], [fresh, tenDaysAhead, micros]]) {
      const table = buildRouteTable(order, REQUEST);
      assert.equal(table.skipped, 2);
      assert.deepEqual(table.routes, [{
        venue: "raydium-cpmm", pairAddress: "pool-1", baseMint: X, quoteMint: Y,
        liquidity: { status: "observed", reserveA: 1n, reserveB: 2n }, observedAt: NOW - 10, observations: 1,
      }]);
    }
    // Alone, a future-dated reading lists nothing rather than old depth shown as current.
    const alone = buildRouteTable([tenDaysAhead], REQUEST);
    assert.deepEqual([alone.routes, alone.skipped], [[], 1]);

    // Forward skew up to maxAgeMs stays valid (a caller may take `now` before fetching); one more ms does not.
    const skewEdge = pool("orca-whirlpool", "pool-2", X, Y, [3n, 4n], NOW + MAX_AGE);
    const pastEdge = pool("meteora-dlmm", "pool-3", X, Y, [5n, 6n], NOW + MAX_AGE + 1);
    const edges = buildRouteTable([skewEdge, pastEdge], REQUEST);
    assert.deepEqual(summary(edges.routes), ["orca-whirlpool/pool-2 3:4"]);
    assert.equal(edges.skipped, 1);
    // A reading stamped slightly ahead, within the allowed skew, is the newest and decides.
    const skewed = pool("raydium-cpmm", "pool-1", X, Y, [7n, 7n], NOW + 5);
    assert.deepEqual(summary(buildRouteTable([fresh, skewed], REQUEST).routes), ["raydium-cpmm/pool-1 7:7"]);
    // maxAgeMs 0 allows no forward skew.
    const zero = buildRouteTable([pool("orca-whirlpool", "pool-0", X, Y, [1n, 1n], NOW + 1)], { ...REQUEST, maxAgeMs: 0 });
    assert.deepEqual([zero.routes, zero.skipped], [[], 1]);
  });

  test("malformed readings are skipped or labelled, and other chains and pairs stay out", () => {
    const valid = pool("raydium-cpmm", "pool-1", X, Y, [3n, 4n]);
    const malformed = [
      { ...valid, pairAddress: "" },
      { ...valid, venue: " raydium" },
      { ...valid, quoteMint: X },
      { ...valid, observedAt: Number.NaN },
      { ...valid, observedAt: -1 },
      { ...valid, observedAt: "1" } as unknown as PoolObservation,
      null as unknown as PoolObservation,
    ];
    const otherChain = { ...pool("raydium-cpmm", "pool-9", X, Y, [9n, 9n]), chainId: "base" };
    const otherPair = pool("raydium-cpmm", "pool-8", X, Z, [8n, 8n]);
    const badReserves = [
      pool("venue-neg", "pool-n", X, Y, [-1n, 4n]),
      pool("venue-empty", "pool-e", X, Y, { status: "empty", value: { baseReserve: 1n, quoteReserve: 0n } }),
      pool("venue-num", "pool-u", X, Y, { status: "observed", value: { baseReserve: 1, quoteReserve: 2 } } as unknown as Observation<PoolReserves>),
      pool("venue-status", "pool-t", X, Y, { status: "guessed", value: { baseReserve: 1n, quoteReserve: 2n } } as unknown as Observation<PoolReserves>),
      { ...pool("venue-null", "pool-z", X, Y), reserves: null } as unknown as PoolObservation,
    ];
    const table = buildRouteTable([...malformed, otherChain, otherPair, valid, ...badReserves], REQUEST);
    assert.equal(table.skipped, malformed.length);
    assert.deepEqual(summary(table.routes), [
      "raydium-cpmm/pool-1 3:4",
      "venue-empty/pool-e unknown malformed-response",
      "venue-neg/pool-n unknown malformed-response",
      "venue-null/pool-z unknown malformed-response",
      "venue-num/pool-u unknown malformed-response",
      "venue-status/pool-t unknown malformed-response",
    ]);
    assert.deepEqual(buildRouteTable([], REQUEST).routes, []);
  });

  test("an unusable request is refused before any observation is read", () => {
    const refusals: Partial<RouteTableRequest>[] = [
      { mints: [X, X] },
      { mints: [X, ""] },
      { chainId: "" },
      { rankBy: Z },
      { now: Number.NaN },
      { maxAgeMs: -1 },
      { maxAgeMs: Number.POSITIVE_INFINITY },
    ];
    for (const change of refusals) {
      assert.throws(() => buildRouteTable([], { ...REQUEST, ...change }), RangeError);
    }
    assert.throws(() => canonicalPair("solana", Y, Y), RangeError);
  });

  test("the table is a pure function of its arguments", () => {
    const observations = [pool("raydium-cpmm", "pool-1", Y, X, [5n, 6n]), pool("orca-whirlpool", "pool-2", X, Y)];
    for (const observation of observations) {
      Object.freeze(observation.reserves);
      Object.freeze(observation);
    }
    const first = buildRouteTable(Object.freeze([...observations]), REQUEST);
    const route = first.routes[0] as VenueRoute;
    route.venue = "changed";
    route.liquidity = { status: "unknown", reason: "stale" };
    const second = buildRouteTable(observations, REQUEST);
    assert.deepEqual(summary(second.routes), ["raydium-cpmm/pool-1 6:5", "orca-whirlpool/pool-2 unknown not-reported"]);
    assert.notEqual(second.routes[0], route);
  });
});
