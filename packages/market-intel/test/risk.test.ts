import assert from "node:assert/strict";
import { test } from "node:test";
import { assessRisk, type RiskInput } from "../src/risk.js";
import { analyseConcentration } from "../src/holders.js";
import { detectBundles } from "../src/bundles.js";
import { buildDevProfile } from "../src/dev.js";

test("returns low risk for a healthy distribution", () => {
  const assessment = assessRisk({
    concentration: analyseConcentration(
      Array.from({ length: 500 }, (_, i) => ({ owner: "w" + i, amount: 2n })),
      1_000n,
    ),
    liquidityUsd: 5_000_000,
    holderCount: 5_000,
    ageMinutes: 60 * 24,
  });
  assert.equal(assessment.level, "low");
  assert.ok(assessment.score < 25);
});

test("returns critical risk when everything is bad", () => {
  const concentration = analyseConcentration(
    [
      { owner: "insider-1", amount: 400n },
      { owner: "insider-2", amount: 300n },
      { owner: "retail", amount: 300n },
    ],
    1_000n,
  );
  const bundles = detectBundles([
    { wallet: "insider-1", slot: 1, txIndex: 1, tokens: 800n, sol: 1n, funder: "f" },
    { wallet: "insider-2", slot: 1, txIndex: 2, tokens: 200n, sol: 1n, funder: "f" },
  ]);
  const dev = buildDevProfile(
    "creator",
    Array.from({ length: 5 }, (_, i) => ({
      mint: "mint" + i,
      createdAt: 0,
      peakMarketCap: 1_000_000n,
      currentMarketCap: 1n,
    })),
  );

  const assessment = assessRisk({
    concentration,
    bundles,
    dev,
    liquidityUsd: 500,
    holderCount: 12,
    ageMinutes: 2,
  });

  assert.equal(assessment.level, "critical");
  assert.ok(assessment.score >= 75);
  assert.ok(assessment.factors.length >= 5);
});

test("every factor carries an explanation", () => {
  const assessment = assessRisk({ holderCount: 50, liquidityUsd: 1_000 });
  for (const factor of assessment.factors) {
    assert.ok(factor.detail.length > 0);
    assert.ok(factor.severity >= 0 && factor.severity <= 1);
  }
});

test("handles an empty input", () => {
  assert.deepEqual(assessRisk({}), { score: 0, level: "low", factors: [] });
});

test("does not elevate bundled-entry risk for repeated buys from a single wallet", () => {
  const bundles = detectBundles([
    { wallet: "buyer", slot: 1, txIndex: 1, tokens: 100n, sol: 1n },
    { wallet: "buyer", slot: 1, txIndex: 2, tokens: 200n, sol: 2n },
  ]);
  const assessment = assessRisk({ bundles });
  assert.equal(assessment.score, 0);
  assert.equal(assessment.level, "low");
  assert.equal(assessment.factors.find((factor) => factor.id === "bundled-entry")?.severity, 0);
});

test("rejects invalid numeric risk evidence, including nested metrics and explanation counts", () => {
  const concentration = analyseConcentration([], 1n);
  const bundles = detectBundles([]);
  const dev = buildDevProfile("creator", []);
  const fields: [string, (value: number) => RiskInput, number[]][] = [
    ["liquidityUsd", (value) => ({ liquidityUsd: value }), []],
    ["ageMinutes", (value) => ({ ageMinutes: value }), []],
    ["holderCount", (value) => ({ holderCount: value }), [0.5]],
    ["concentration.holderCount", (value) => ({ concentration: { ...concentration, holderCount: value } }), [0.5]],
    ["concentration.topShares", (value) => ({ concentration: { ...concentration, topShares: { "10": value } } }), [1.1]],
    ["bundles.bundledTokenShare", (value) => ({ bundles: { ...bundles, bundledTokenShare: value } }), [1.1]],
    ["bundles.bundledWallets", (value) => ({ bundles: { ...bundles, bundledWallets: value } }), [0.5]],
    ["dev.collapseRate", (value) => ({ dev: { ...dev, collapseRate: value } }), [1.1]],
    ["dev.collapsed", (value) => ({ dev: { ...dev, collapsed: value } }), [0.5]],
    ["dev.launches", (value) => ({ dev: { ...dev, launches: value } }), [0.5]],
  ];
  for (const [field, makeInput, otherInvalid] of fields) {
    for (const value of [NaN, Infinity, -Infinity, -1, ...otherInvalid]) {
      assert.throws(
        () => assessRisk(makeInput(value)),
        { name: "RangeError", message: new RegExp(field) },
        field + " = " + value,
      );
    }
  }
  // An explicit holder count must not mask invalid supplied concentration evidence.
  assert.throws(() => assessRisk({ concentration: { ...concentration, holderCount: NaN }, holderCount: 10 }), /concentration\.holderCount/);
});

test("preserves valid zero and upper-endpoint risk severities", () => {
  const concentration = analyseConcentration([], 1n);
  // Observed zeros are examined buys without a bundle and judged launches without a collapse.
  // Empty buy sets and empty histories add no factor (risk-unknown-inputs.test.ts).
  const bundles = detectBundles([
    { wallet: "a", slot: 1, txIndex: 1, tokens: 100n, sol: 1n },
    { wallet: "b", slot: 500, txIndex: 1, tokens: 100n, sol: 1n },
  ]);
  const dev = buildDevProfile("creator", [{ mint: "a", createdAt: 0, peakMarketCap: 100n, currentMarketCap: 90n }]);
  const low = assessRisk({ concentration, bundles, dev, liquidityUsd: 25_000, holderCount: 200, ageMinutes: 60 });
  assert.equal(low.score, 0);
  assert.deepEqual(low.factors.map((factor) => factor.severity), [0, 0, 0, 0, 0, 0]);

  const high = assessRisk({
    concentration: { ...concentration, topShares: { "10": 1 } },
    bundles: { ...bundles, bundledTokenShare: 1, bundledWallets: 2 },
    dev: { ...dev, collapseRate: 1, collapsed: 1, launches: 1 },
    liquidityUsd: 0,
    holderCount: 0,
    ageMinutes: 0,
  });
  assert.equal(high.score, 100);
  assert.deepEqual(high.factors.map((factor) => factor.severity), [1, 1, 1, 1, 1, 1]);
});

test("accepts rounding at the upper endpoint of computed holder concentration", () => {
  const concentration = analyseConcentration(
    Array.from({ length: 9 }, (_, i) => ({ owner: "w" + i, amount: 1n })),
    9n,
  );
  const assessment = assessRisk({ concentration });
  assert.equal(assessment.factors.find((factor) => factor.id === "holder-concentration")?.severity, 1);
});
