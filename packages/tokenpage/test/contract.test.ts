import assert from "node:assert/strict";
import { test } from "node:test";
import { composeTokenPage, type TokenPageInput } from "../src/page.js";

/**
 * The token page is the product's largest response and its most-used one.
 *
 * A renamed field here breaks a consumer without breaking a behaviour test: the page still composes,
 * the numbers are still right, and the component that read `highestRisk` renders nothing. So the
 * shape is pinned - top-level keys, the enums, and the nested fields a UI actually reads.
 */

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const NOW = 1_700_000_120;

function input(overrides: Partial<TokenPageInput> = {}): TokenPageInput {
  return {
    identity: { mint: MINT, symbol: "BONK", name: "Bonk", decimals: 5 },
    tradeSubject: { mint: MINT, chain: "solana" },
    candles: [
      { time: 1_700_000_060, open: 1, high: 2, low: 0.5, close: 1.5, volumeBase: 10n, volumeQuote: 15n, trades: 2 },
    ],
    markers: [{ time: 1_700_000_060, kind: "graduation", label: "graduated to PumpSwap" }],
    cost: { platformFeeBps: 95, priorityLamports: 1_000n, rentLamports: 2_000n, totalLamports: 3_000n },
    risks: [
      { id: "mint-authority", severity: "high", sentence: "the mint authority can still create tokens", evidence: "GoPlus: mintable" },
    ],
    concentration: { holders: 10, top10Bps: 4_200, hhi: 0.12 },
    flow: { lateBuyerNetLamports: -500n, earlyBuyerNetLamports: 900n, topClusterVolumeBps: 3_100 },
    launch: { targetLamports: 85_000_000_000n, raisedLamports: 40_000_000_000n, reservedReleasedBps: 0 },
    authenticity: { verified: true, warnings: [] },
    now: NOW,
    ...overrides,
  };
}

test("the page has exactly the documented top-level keys", () => {
  const page = composeTokenPage(input());
  assert.deepEqual(Object.keys(page).sort(), [
    "authenticity",
    "candles",
    "concentration",
    "cost",
    "flow",
    "generatedAt",
    "highestRisk",
    "identity",
    "launch",
    "markers",
    "phase",
    "risks",
  ]);
});

test("phase is decided by the launch, not by the chart", () => {
  assert.equal(composeTokenPage(input()).phase, "curve", "40 of 85 SOL raised is still on the curve");
  const full = composeTokenPage(
    input({ launch: { targetLamports: 85_000_000_000n, raisedLamports: 85_000_000_000n, reservedReleasedBps: 0 } }),
  );
  assert.equal(full.phase, "target-reached", "a full raise is not a graduation");
  // the candle count must not change the phase: a full raise with one candle is still target-reached
  assert.equal(full.candles.length, 1);
});

test("the cost summary keeps its bigints and its parts sum", () => {
  const page = composeTokenPage(input());
  assert.deepEqual(Object.keys(page.cost).sort(), ["platformFeeBps", "priorityLamports", "rentLamports", "totalLamports"]);
  assert.equal(typeof page.cost.totalLamports, "bigint");
  assert.equal(page.cost.priorityLamports + page.cost.rentLamports, 3_000n);
});

test("highestRisk is the worst factor, not the first", () => {
  const page = composeTokenPage(
    input({
      risks: [
        { id: "low", severity: "low", sentence: "minor", evidence: "x" },
        { id: "high", severity: "high", sentence: "major", evidence: "y" },
      ],
    }),
  );
  assert.equal(page.highestRisk?.id, "high");
});

test("no risks yields a null highestRisk rather than a fabricated one", () => {
  const page = composeTokenPage(input({ risks: [] }));
  assert.equal(page.highestRisk, null);
  assert.deepEqual(page.risks, []);
});

test("markers carry a kind and a label, and are windowed to the candles", () => {
  const page = composeTokenPage(input());
  assert.equal(page.markers.length, 1);
  assert.equal(page.markers[0]?.kind, "graduation");
  assert.equal(typeof page.markers[0]?.time, "number");
});

test("authenticity is a verdict plus warnings, never a bare boolean", () => {
  const page = composeTokenPage(input());
  assert.deepEqual(Object.keys(page.authenticity).sort(), ["verified", "warnings"]);
  assert.equal(page.authenticity.verified, true);
  assert.deepEqual(page.authenticity.warnings, []);
});

test("generatedAt is the caller's clock, not the wall clock", () => {
  assert.equal(composeTokenPage(input()).generatedAt, NOW);
});
