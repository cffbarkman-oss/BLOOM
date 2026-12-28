// SYNTHETIC. Invented prices, offline: how `bark basis` prints small, missing and unusable values.
import assert from "node:assert/strict";
import { test } from "node:test";
import { perpBasis, type BackpackBasis, type BackpackTicker } from "@bark/venues";
import { renderBasis } from "../src/basis.js";

const AT = "2026-12-28T00:00:00Z";
const REASON = "one leg has no usable price";

function basisOf(change: Partial<BackpackBasis>): BackpackBasis {
  return { spotSymbol: "SYN_USDC", perpSymbol: "SYN_USDC_PERP", spotPrice: 75.12, perpPrice: 75.13, basisBps: 1.3, direction: "premium", reason: null, ...change };
}

function ticker(symbol: string, lastPrice: string): BackpackTicker {
  return { symbol, lastPrice, firstPrice: null, high: null, low: null, quoteVolume: null, trades: null };
}

/** What the venue package really returns for two last prices. */
function venueBasis(spot: string, perp: string): BackpackBasis {
  return perpBasis("SYN_USDC", ticker("SYN_USDC", spot), "SYN_USDC_PERP", ticker("SYN_USDC_PERP", perp));
}

/** The whole output is compared, so an extra number or a lost line fails too. */
function assertPrints(basis: BackpackBasis, expected: { spot: string; perpetual: string; basis: string }): void {
  assert.equal(renderBasis(basis, AT), [
    "backpack SYN_USDC / SYN_USDC_PERP",
    "",
    "  spot       " + expected.spot,
    "  perpetual  " + expected.perpetual,
    "  basis      " + expected.basis,
    ...(basis.reason === null ? [] : ["  note       " + basis.reason]),
    "",
    "  source     Backpack Exchange public ticker, " + AT,
    "  reading    both legs are one venue's marks: a funding signal, not an arbitrage",
  ].join("\n"));
}

const MISSING = "unavailable";

test("two missing legs print no number and no direction", () => {
  const basis = venueBasis("0", "0");
  assert.deepEqual([basis.spotPrice, basis.perpPrice, basis.basisBps, basis.direction, basis.reason], [0, 0, 0, "flat", REASON]);
  assertPrints(basis, { spot: MISSING, perpetual: MISSING, basis: MISSING });
});

test("one missing leg leaves the measured leg readable", () => {
  assertPrints(venueBasis("0", "75.13"), { spot: MISSING, perpetual: "75.13", basis: MISSING });
  assertPrints(venueBasis("0.00001234", "0"), { spot: "0.00001234", perpetual: MISSING, basis: MISSING });
});

test("a reason hides the basis even when both legs are usable", () => {
  for (const direction of ["premium", "discount", "flat"] as const) {
    assertPrints(basisOf({ direction, reason: "synthetic reason" }), { spot: "75.12", perpetual: "75.13", basis: MISSING });
  }
});

test("a price keeps two decimals from one up and four significant digits below one", () => {
  const cases: Array<[number, string]> = [
    [75.12, "75.12"], [1234.5, "1234.50"], [1.004, "1.00"], [1, "1.00"],
    [0.99, "0.9900"], [0.5, "0.5000"], [0.01, "0.01000"], [0.009, "0.009000"],
    [0.00001234, "0.00001234"], [0.0000123456, "0.00001235"],
    // Below 0.000001 a plain decimal, not 1.234e-9.
    [0.000000001234, "0.000000001234"],
    // Rounding up to a power of ten still leaves four digits.
    [0.99996, "1.000"], [0.0000999999, "0.0001000"],
  ];
  for (const [price, text] of cases) {
    assertPrints(basisOf({ spotPrice: price }), { spot: text, perpetual: "75.13", basis: "+1.3 bps  (premium)" });
    assertPrints(basisOf({ perpPrice: price }), { spot: "75.12", perpetual: text, basis: "+1.3 bps  (premium)" });
  }
});

test("the smallest positive prices still print as a number above zero", () => {
  // toFixed stops at 100 decimals, so the notation changes after 1e-97.
  assertPrints(basisOf({ spotPrice: 1e-97, perpPrice: 1e-98 }), { spot: "0." + "0".repeat(96) + "1000", perpetual: "1.000e-98", basis: "+1.3 bps  (premium)" });
  assertPrints(basisOf({ spotPrice: Number.MIN_VALUE }), { spot: "4.941e-324", perpetual: "75.13", basis: "+1.3 bps  (premium)" });
});

test("an unusable leg never prints, with or without a reason", () => {
  for (const reason of [REASON, null]) {
    for (const bad of [Number.NaN, Infinity, -Infinity, -75.12, -0.00001234, 0, -0]) {
      const spot = basisOf({ spotPrice: bad, basisBps: 0, direction: "flat", reason });
      const perpetual = basisOf({ perpPrice: bad, basisBps: 0, direction: "flat", reason });
      assertPrints(spot, { spot: MISSING, perpetual: "75.13", basis: MISSING });
      assertPrints(perpetual, { spot: "75.12", perpetual: MISSING, basis: MISSING });
      for (const basis of [spot, perpetual]) {
        assert.doesNotMatch(renderBasis(basis, AT), /\b0\.0|NaN|Infinity|flat/);
      }
    }
  }
});

test("a basis too large to represent is unavailable, not Infinity", () => {
  const basis = venueBasis("1e-300", "1e300");
  assert.deepEqual([basis.basisBps, basis.reason], [Infinity, null]);
  assert.match(renderBasis(basis, AT), /^ {2}basis {6}unavailable$/m);
  assertPrints(basisOf({ basisBps: Number.NaN }), { spot: "75.12", perpetual: "75.13", basis: MISSING });
});

test("a measured basis keeps its number, its sign and its direction", () => {
  assertPrints(venueBasis("75.12", "75.12"), { spot: "75.12", perpetual: "75.12", basis: "0.0 bps  (flat)" });
  assertPrints(venueBasis("0.00001234", "0.00001234"), { spot: "0.00001234", perpetual: "0.00001234", basis: "0.0 bps  (flat)" });
  assertPrints(venueBasis("75.12", "75.13"), { spot: "75.12", perpetual: "75.13", basis: "+1.3 bps  (premium)" });
  assertPrints(venueBasis("0.00001234", "0.00001233"), { spot: "0.00001234", perpetual: "0.00001233", basis: "-8.1 bps  (discount)" });
});
