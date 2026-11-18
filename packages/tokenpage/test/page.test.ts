import assert from "node:assert/strict";
import { test } from "node:test";
import { composeTokenPage, fairnessVerdict, type TokenPageInput } from "../src/page.js";
import { buildCandles, type Trade } from "@bark/chart";

function trade(timestamp: number, price: number): Trade {
  return { timestamp, price, baseSize: 10n, quoteSize: 10n };
}

function input(overrides: Partial<TokenPageInput> = {}): TokenPageInput {
  const candles = buildCandles([trade(60, 1), trade(120, 2), trade(180, 3)], "1m");
  return {
    identity: { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK", name: "Bonk", decimals: 5 },
    candles,
    markers: [
      { time: 180, kind: "graduation", label: "graduated" },
      { time: 60, kind: "launch", label: "launch" },
      { time: 9_999, kind: "fee-change", label: "far future" },
    ],
    cost: { platformFeeBps: 95, priorityLamports: 1_000n, rentLamports: 2_000n, totalLamports: 3_000n },
    risks: [
      { id: "mint-authority", severity: "medium", sentence: "mint authority is live" },
      { id: "top10", severity: "high", sentence: "top ten wallets hold 41% of supply" },
      { id: "lookalike", severity: "low", sentence: "symbol collides with an older token" },
    ],
    concentration: { holders: 1_020_153, top10Bps: 4_100, hhi: 0.08 },
    flow: { lateBuyerNetLamports: -5_000n, earlyBuyerNetLamports: 12_000n, topClusterVolumeBps: 1_800 },
    launch: { targetLamports: 85_000_000_000n, raisedLamports: 85_500_000_000n, reservedReleasedBps: 2_000 },
    authenticity: { verified: false, warnings: ["creator claim not signed"] },
    now: 1_700_000_000,
    ...overrides,
  };
}

test("the page composes and derives the graduated phase", () => {
  const page = composeTokenPage(input());
  assert.equal(page.phase, "graduated");
  assert.equal(page.identity.symbol, "BONK");
  assert.equal(page.generatedAt, 1_700_000_000);
});

test("a launch below its target is still on the curve", () => {
  const page = composeTokenPage(
    input({ launch: { targetLamports: 85_000_000_000n, raisedLamports: 40_000_000_000n, reservedReleasedBps: 0 } }),
  );
  assert.equal(page.phase, "curve");
});

test("markers are windowed to the candles and sorted", () => {
  const page = composeTokenPage(input());
  assert.deepEqual(page.markers.map((m) => m.kind), ["launch", "graduation"]);
});

test("risks are ordered by severity and the highest is surfaced", () => {
  const page = composeTokenPage(input());
  assert.deepEqual(page.risks.map((r) => r.severity), ["high", "medium", "low"]);
  assert.equal(page.highestRisk?.id, "top10");
});

test("a page with no risks has no highest risk", () => {
  const page = composeTokenPage(input({ risks: [] }));
  assert.equal(page.highestRisk, null);
});

test("invalid candles are refused before composition", () => {
  const broken = buildCandles([trade(60, 1)], "1m");
  const impossible = [{ ...broken[0]!, high: 0, low: 10 }];
  assert.throws(() => composeTokenPage(input({ candles: impossible })), /high is below its low/);
});

test("impossible costs are refused", () => {
  assert.throws(
    () => composeTokenPage(input({ cost: { platformFeeBps: 20_000, priorityLamports: 1n, rentLamports: 1n, totalLamports: 2n } })),
    /platform fee/,
  );
});

test("the fairness verdict states the flow instead of scoring it", () => {
  const page = composeTokenPage(input());
  assert.equal(fairnessVerdict(page), "late buyers are net down 5000 lamports");
  const flat = composeTokenPage(input({ flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 } }));
  assert.equal(fairnessVerdict(flat), "no late-buyer flow recorded yet");
});
