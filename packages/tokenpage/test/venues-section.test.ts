import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BARK_POOL_FEE_BPS, buildVenuesSection, type VenueRouteFact, type VenuesSectionInput } from "../src/venues-section.js";

// Synthetic identifiers only; no recorded chain data.
const MINT = "TokenMintSynthetic1111111111111111111111111";
const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "QuoteMintSyntheticUsdc111111111111111111111";

const observedAt = 1_765_700_000;

const cpmm: VenueRouteFact = {
  venue: "raydium-cpmm",
  pool: "PoolCpmmSynthetic",
  quoteMint: WSOL,
  liquidity: { status: "observed", value: { quoteAtomic: 12_500_000_000n }, source: "fixture", observedAt },
  venueFeeBps: { status: "observed", value: 25, source: "fixture", observedAt },
};
const dlmm: VenueRouteFact = {
  venue: "meteora-dlmm",
  pool: "PoolDlmmSynthetic",
  quoteMint: USDC,
  liquidity: { status: "observed", value: { quoteAtomic: 0n }, source: "fixture", observedAt },
  venueFeeBps: { status: "observed", value: 0, source: "fixture", observedAt },
};

describe("token page venues section", () => {
  test("full input lists every pool with liquidity, venue fee and a zero Bark fee", () => {
    const section = buildVenuesSection({ mint: MINT, routes: [cpmm, dlmm] });
    assert.equal(section.status, "listed");
    assert.equal(section.mint, MINT);
    assert.deepEqual(section.barkFee, { bps: 0, basis: "zero-fee-policy" });
    assert.equal(BARK_POOL_FEE_BPS, 0);
    // Ordered by venue, then pool; the observed zero liquidity and zero venue fee stay observed values.
    assert.deepEqual(section.pools, [
      {
        venue: "meteora-dlmm",
        pool: "PoolDlmmSynthetic",
        quoteMint: USDC,
        liquidity: { status: "observed", value: { quoteAtomic: 0n }, source: "fixture", observedAt },
        venueFeeBps: { status: "observed", value: 0, source: "fixture", observedAt },
        barkFeeBps: 0,
      },
      {
        venue: "raydium-cpmm",
        pool: "PoolCpmmSynthetic",
        quoteMint: WSOL,
        liquidity: { status: "observed", value: { quoteAtomic: 12_500_000_000n }, source: "fixture", observedAt },
        venueFeeBps: { status: "observed", value: 25, source: "fixture", observedAt },
        barkFeeBps: 0,
      },
    ]);
    assert.deepEqual(section.coverage, {
      pools: 2,
      liquidityObserved: 2,
      liquidityUnknown: 0,
      liquidityUnavailable: 0,
      venueFeeObserved: 2,
      venueFeeUnknown: 0,
      venueFeeUnavailable: 0,
    });
  });

  test("partial input keeps unreported facts unknown and unreadable ones unavailable", () => {
    const section = buildVenuesSection({
      mint: MINT,
      routes: [
        { venue: "pumpswap", pool: "PoolPumpSynthetic", quoteMint: WSOL },
        {
          venue: "orca-whirlpool",
          pool: "PoolOrcaSynthetic",
          quoteMint: WSOL,
          liquidity: { status: "unavailable", reason: "provider-failure" },
          venueFeeBps: { status: "unknown" },
        },
        cpmm,
      ],
    });
    const byVenue = Object.fromEntries(section.pools.map((line) => [line.venue, line]));
    assert.deepEqual(byVenue["pumpswap"]?.liquidity, { status: "unknown" });
    // An unreported venue fee is unknown, never 0 bps (owner decision 8 Dec 2026 F5).
    assert.deepEqual(byVenue["pumpswap"]?.venueFeeBps, { status: "unknown" });
    assert.deepEqual(byVenue["orca-whirlpool"]?.liquidity, { status: "unavailable", reason: "provider-failure" });
    assert.deepEqual(byVenue["orca-whirlpool"]?.venueFeeBps, { status: "unknown" });
    assert.equal(section.pools.every((line) => line.barkFeeBps === 0), true);
    assert.deepEqual(section.pools.map((line) => line.venue), ["orca-whirlpool", "pumpswap", "raydium-cpmm"]);
    assert.deepEqual(section.coverage, {
      pools: 3,
      liquidityObserved: 1,
      liquidityUnknown: 1,
      liquidityUnavailable: 1,
      venueFeeObserved: 1,
      venueFeeUnknown: 2,
      venueFeeUnavailable: 0,
    });
  });

  test("empty input reads as none observed, still with a zero Bark fee", () => {
    const section = buildVenuesSection({ mint: MINT, routes: [] });
    assert.equal(section.status, "none-observed");
    assert.deepEqual(section.pools, []);
    assert.deepEqual(section.barkFee, { bps: 0, basis: "zero-fee-policy" });
    assert.equal(section.coverage.pools, 0);
  });

  test("output order does not depend on input order", () => {
    const forward = buildVenuesSection({ mint: MINT, routes: [cpmm, dlmm, { venue: "meteora-dlmm", pool: "PoolA", quoteMint: WSOL }] });
    const reverse = buildVenuesSection({ mint: MINT, routes: [{ venue: "meteora-dlmm", pool: "PoolA", quoteMint: WSOL }, dlmm, cpmm] });
    assert.deepEqual(forward, reverse);
    assert.deepEqual(forward.pools.map((line) => line.pool), ["PoolA", "PoolDlmmSynthetic", "PoolCpmmSynthetic"]);
  });

  test("a caller-supplied Bark fee field cannot reach the output", () => {
    const smuggled = { ...cpmm, barkFeeBps: 68 } as unknown as VenueRouteFact;
    const section = buildVenuesSection({ mint: MINT, routes: [smuggled] });
    assert.equal(section.pools[0]?.barkFeeBps, 0);
  });

  test("the output does not alias caller fact objects", () => {
    const liquidity = { status: "observed" as const, value: { quoteAtomic: 7n }, source: "fixture", observedAt };
    const section = buildVenuesSection({ mint: MINT, routes: [{ ...cpmm, liquidity }] });
    liquidity.value.quoteAtomic = 9n;
    const line = section.pools[0];
    assert.equal(line?.liquidity.status === "observed" ? line.liquidity.value.quoteAtomic : null, 7n);
  });

  test("refuses inputs it cannot represent honestly", () => {
    const refused: Array<[string, VenuesSectionInput, RegExp]> = [
      ["blank mint", { mint: " ", routes: [] }, /mint must be/],
      ["blank venue", { mint: MINT, routes: [{ ...cpmm, venue: "" }] }, /route venue/],
      ["blank pool", { mint: MINT, routes: [{ ...cpmm, pool: "" }] }, /route pool/],
      ["self pair", { mint: MINT, routes: [{ ...cpmm, quoteMint: MINT }] }, /different quote mint/],
      ["duplicate pool", { mint: MINT, routes: [cpmm, { ...cpmm, quoteMint: USDC }] }, /listed twice/],
      ["negative liquidity", { mint: MINT, routes: [{ ...cpmm, liquidity: { status: "observed", value: { quoteAtomic: -1n }, source: "fixture", observedAt } }] }, /quoteAtomic/],
      ["fee above 10000", { mint: MINT, routes: [{ ...cpmm, venueFeeBps: { status: "observed", value: 10_001, source: "fixture", observedAt } }] }, /venue fee must be an integer/],
      ["fractional fee", { mint: MINT, routes: [{ ...cpmm, venueFeeBps: { status: "observed", value: 2.5, source: "fixture", observedAt } }] }, /venue fee must be an integer/],
      ["negative fee", { mint: MINT, routes: [{ ...cpmm, venueFeeBps: { status: "observed", value: -1, source: "fixture", observedAt } }] }, /venue fee must be an integer/],
      ["blank source", { mint: MINT, routes: [{ ...cpmm, venueFeeBps: { status: "observed", value: 25, source: "", observedAt } }] }, /venue fee source/],
      ["negative time", { mint: MINT, routes: [{ ...cpmm, venueFeeBps: { status: "observed", value: 25, source: "fixture", observedAt: -1 } }] }, /observedAt/],
      ["blank reason", { mint: MINT, routes: [{ ...cpmm, liquidity: { status: "unavailable", reason: "" } }] }, /liquidity reason/],
    ];
    for (const [label, input, message] of refused) {
      assert.throws(() => buildVenuesSection(input), message, label);
    }
    const untyped = [
      { mint: MINT, routes: [{ ...cpmm, venueFeeBps: { status: "safe" } }] },
      { mint: MINT, routes: [{ ...cpmm, liquidity: { status: "observed", value: { quoteAtomic: 5 }, source: "fixture", observedAt } }] },
      { mint: MINT, routes: [null] },
      { mint: MINT, routes: "none" },
      null,
    ];
    for (const input of untyped) {
      assert.throws(() => buildVenuesSection(input as unknown as VenuesSectionInput));
    }
  });

  test("a fee of exactly 10000 bps and an explicit unknown are accepted", () => {
    const section = buildVenuesSection({
      mint: MINT,
      routes: [{ ...cpmm, liquidity: { status: "unknown" }, venueFeeBps: { status: "observed", value: 10_000, source: "fixture", observedAt } }],
    });
    assert.deepEqual(section.pools[0]?.venueFeeBps, { status: "observed", value: 10_000, source: "fixture", observedAt });
    assert.deepEqual(section.pools[0]?.liquidity, { status: "unknown" });
  });
});
