import assert from "node:assert/strict";
import { test } from "node:test";
import { analyseConcentration, giniCoefficient, herfindahlIndex } from "../src/holders.js";

const HOLDERS = [
  { owner: "whale", amount: 500n },
  { owner: "large", amount: 300n },
  { owner: "mid", amount: 150n },
  { owner: "small", amount: 50n },
];

test("computes top-N shares against total supply", () => {
  const report = analyseConcentration(HOLDERS, 2_000n);
  assert.equal(report.holderCount, 4);
  assert.equal(report.topShares["1"], 0.25);
  assert.equal(report.topShares["10"], 0.5);
});

test("excludes infrastructure accounts from the distribution", () => {
  const report = analyseConcentration(
    [...HOLDERS, { owner: "liquidity-pool", amount: 1_000n }],
    2_000n,
    { exclude: ["liquidity-pool"] },
  );
  assert.equal(report.holderCount, 4);
  assert.equal(report.topShares["10"], 0.5);
});

test("rejects observed balances above total supply using exact integers", () => {
  for (const [supply, a, b] of [[100n, 80n, 80n], [9007199254740992n, 9007199254740992n, 1n]] as const) {
    const holders = [{ owner: "a", amount: a }, { owner: "b", amount: b }];
    assert.throws(() => analyseConcentration(holders, supply), {
      name: "RangeError",
      message: /holder balances exceed total supply/,
    });
    const report = analyseConcentration(holders, a + b);
    assert.equal(report.observedSupply, a + b);
    assert.equal(report.totalSupply, a + b);
  }
});

test("excluded owners cannot hide a snapshot whose balances exceed total supply", () => {
  const holders = [...HOLDERS, { owner: "liquidity-pool", amount: 1_000n }];
  const options = { exclude: ["liquidity-pool"] };
  assert.throws(() => analyseConcentration(holders, 1_999n, options), {
    name: "RangeError",
    message: /holder balances exceed total supply/,
  });
  const report = analyseConcentration(holders, 2_000n, options);
  assert.equal(report.observedSupply, 1_000n);
  assert.equal(report.totalSupply, 2_000n);
  assert.equal(report.topShares["10"], 0.5);
});

test("merges duplicate balances for the same owner", () => {
  const report = analyseConcentration(
    [
      { owner: "a", amount: 100n },
      { owner: "a", amount: 400n },
      { owner: "b", amount: 600n },
    ],
    1_100n,
  );
  assert.equal(report.holderCount, 2);
  assert.equal(report.top[0]?.owner, "b");
  assert.equal(report.top[1]?.amount, 500n);
  assert.equal(report.observedSupply, 1_100n);
  assert.equal(report.totalSupply, 1_100n);
});

test("hhi and effective holders move in opposite directions", () => {
  const concentrated = analyseConcentration([{ owner: "a", amount: 1_000n }], 1_000n);
  const spread = analyseConcentration(
    Array.from({ length: 10 }, (_, i) => ({ owner: "w" + i, amount: 100n })),
    1_000n,
  );
  assert.equal(concentrated.hhi, 1);
  assert.equal(concentrated.effectiveHolders, 1);
  assert.ok(spread.hhi < concentrated.hhi);
  assert.equal(Math.round(spread.effectiveHolders), 10);
});

test("gini is zero for perfect equality and approaches one for capture", () => {
  assert.equal(giniCoefficient([1, 1, 1, 1]), 0);
  assert.ok(giniCoefficient([1, 1, 1, 97]) > 0.7);
  assert.equal(giniCoefficient([0, 0, 0, 100]), 0, "zero balances are not holders");
  assert.equal(giniCoefficient([]), 0);
});

test("herfindahl index sums squared shares", () => {
  assert.equal(herfindahlIndex([0.5, 0.5]), 0.5);
  assert.equal(herfindahlIndex([]), 0);
});

test("counts whales above the configured share", () => {
  const report = analyseConcentration(HOLDERS, 2_000n, { whaleShare: 0.1 });
  assert.equal(report.whaleCount, 2);
});

test("AUD-117: whale counts use the exact inclusive integer threshold", () => {
  for (const [supply, expectedThreshold] of [
    [99n, 1n],
    [100n, 1n],
    [101n, 2n],
    [18_446_744_073_709_551_615n, 184_467_440_737_095_517n],
  ] as const) {
    const holders = [
      { owner: "below", amount: expectedThreshold - 1n },
      { owner: "equal", amount: expectedThreshold },
      { owner: "above", amount: expectedThreshold + 1n },
    ];
    const report = analyseConcentration(holders, supply);
    assert.equal(report.whaleThreshold, expectedThreshold);
    assert.equal(report.whaleCount, 2);
  }
});

test("AUD-117: fractional and scientific-notation whale shares have explicit endpoints", () => {
  const holders = [{ owner: "a", amount: 40n }, { owner: "b", amount: 60n }];
  assert.equal(analyseConcentration(holders, 100n, { whaleShare: 0 }).whaleCount, 2);
  assert.equal(analyseConcentration(holders, 100n, { whaleShare: 1 }).whaleCount, 0);
  assert.equal(analyseConcentration(holders, 100n, { whaleShare: 0.4 }).whaleCount, 2);
  assert.equal(analyseConcentration(holders, 100n, { whaleShare: 1e-9 }).whaleThreshold, 1n);
  assert.throws(() => analyseConcentration([], 0n, { whaleShare: 0 }), /total supply is zero; concentration unavailable/);
  for (const whaleShare of [NaN, Infinity, -1, 1.1]) {
    assert.throws(() => analyseConcentration(holders, 100n, { whaleShare }), /whaleShare/);
  }
});
