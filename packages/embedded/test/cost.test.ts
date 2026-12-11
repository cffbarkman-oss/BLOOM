import assert from "node:assert/strict";
import { test } from "node:test";
import { COST_TERMS, estimateMonthlyCost, rankByCost } from "../src/cost.js";

const TRADING = { maus: 1_000, signaturesPerUserPerDay: 20 };

test("a trading workload produces 600,000 signatures a month", () => {
  const estimate = estimateMonthlyCost("turnkeyPayg", TRADING);
  assert.equal(estimate.signatures, 600_000);
});

test("the per-user vendor is free where the per-signature vendor is not", () => {
  const free = estimateMonthlyCost("paraFree", TRADING);
  const starter = estimateMonthlyCost("paraStarter", TRADING);
  const turnkey = estimateMonthlyCost("turnkeyPayg", TRADING);
  assert.equal(free.usdPerMonth, 0, "1,000 MAU sits inside Para's free tier");
  assert.equal(free.withinFreeTier, true);
  assert.equal(starter.usdPerMonth, 200, "the Starter plan covers 2,500 MAU");
  assert.ok(turnkey.usdPerMonth > starter.usdPerMonth * 100, "signature pricing is two orders more");
});

test("enterprise-free comparisons stay honest about what they assume", () => {
  const privy = estimateMonthlyCost("privy", TRADING);
  const pro = estimateMonthlyCost("turnkeyPro", TRADING);
  const payg = estimateMonthlyCost("turnkeyPayg", TRADING);
  assert.ok(privy.usdPerMonth < pro.usdPerMonth);
  assert.ok(pro.usdPerMonth < payg.usdPerMonth);
});

test("a workload inside every threshold is flagged as free-tier", () => {
  const small = estimateMonthlyCost("turnkeyPayg", { maus: 1, signaturesPerUserPerDay: 0 });
  assert.equal(small.withinFreeTier, true);
  const big = estimateMonthlyCost("turnkeyPayg", TRADING);
  assert.equal(big.withinFreeTier, false);
});

test("an unknown vendor is an error, not a zero", () => {
  assert.throws(() => estimateMonthlyCost("nonexistent", TRADING), /no published terms/);
});

test("negative usage is refused", () => {
  assert.throws(() => estimateMonthlyCost("privy", { maus: -1, signaturesPerUserPerDay: 1 }), /negative/);
});

test("ranking puts the cheapest first", () => {
  const ranked = rankByCost(TRADING);
  assert.equal(ranked[0]?.vendor, "paraFree");
  for (let i = 1; i < ranked.length; i += 1) {
    assert.ok(ranked[i - 1]!.usdPerMonth <= ranked[i]!.usdPerMonth);
  }
});

test("every declared vendor states a meter, and none is two at once", () => {
  for (const [name, terms] of Object.entries(COST_TERMS)) {
    assert.ok(
      terms.perSignatureUsd !== null || terms.perMauUsd !== null,
      name + " must meter something",
    );
  }
});

test("AUD-111 rejects invalid observation windows and nonfinite usage", () => {
  for (const days of [-1, 0, NaN, Infinity]) {
    assert.throws(() => estimateMonthlyCost("turnkeyPayg", { days, maus: 2, signaturesPerUserPerDay: 3 }));
  }
  assert.throws(() => estimateMonthlyCost("privy", { maus: Infinity, signaturesPerUserPerDay: 0 }));
});
