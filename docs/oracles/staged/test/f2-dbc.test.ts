import assert from "node:assert/strict";
import test from "node:test";
import { dbcBuy } from "../src/f2-dbc.js";
import { dbcBoundaryVectors, dbcExample } from "../src/f2-dbc-vectors.synthetic.js";

const Q = 1n << 64n;

function predict(input: Parameters<typeof dbcBuy>[0]) {
  const result = dbcBuy(input);
  assert.equal(result.status, "predicted", JSON.stringify(result, (_, value) =>
    typeof value === "bigint" ? value.toString() : value));
  if (result.status !== "predicted") throw new Error("not a prediction");
  return result;
}

test("DBC F2/F6 §5a F documented caps and exact-out", () => {
  const below = predict(dbcExample({ maxDebit: 13n }));
  assert.deepEqual([below.curveInput, below.grossBase, below.walletDebit, below.unusedCap, below.nextSqrtPrice],
    [11n, 5n, 13n, 0n, Q + 11n * Q / 12n]);
  assert.equal(below.graduationCandidate, false);
  for (const maxDebit of [14n, 15n]) {
    const finish = predict(dbcExample({ maxDebit }));
    assert.deepEqual([finish.curveInput, finish.grossBase, finish.walletDebit, finish.unusedCap, finish.nextSqrtPrice],
      [12n, 6n, 14n, maxDebit - 14n, 2n * Q]);
    assert.equal(finish.graduationCandidate, true);
    assert.equal(finish.fee.total, 2n);
    const exactOut = predict(dbcExample({ mode: "exact-out", targetNetReceipt: 6n, maxDebit }));
    assert.deepEqual([exactOut.curveInput, exactOut.walletDebit, exactOut.walletReceipt], [12n, 14n, 6n]);
  }
  assert.deepEqual(dbcBuy(dbcExample({ mode: "exact-in", maxDebit: 15n })), { status: "blocked", reason: "crossing-exact-in" });
  assert.deepEqual(dbcBuy(dbcExample({ mode: "exact-out", targetNetReceipt: 6n, maxDebit: 13n })), { status: "blocked", reason: "cap" });
  assert.deepEqual(dbcBuy(dbcExample({ mode: "exact-out", targetNetReceipt: 7n })), { status: "blocked", reason: "crossing-exact-out" });
  assert.deepEqual(dbcBuy(dbcExample({ minimumReceipt: 7n })), { status: "blocked", reason: "minimum" });
});

test("DBC F2 §5a F two segments round each output independently", () => {
  const finish = predict(dbcExample({
    segments: [{ endSqrtPrice: 2n * Q, liquidity: 3n * Q }, { endSqrtPrice: 3n * Q, liquidity: 11n * Q }],
    migrationSqrtPrice: 3n * Q, remainingSale: 2n, quoteThreshold: 14n, maxDebit: 14n,
    fee: { side: "input-quote", numerator: 0n, referralEligible: false, rate: "static" },
  }));
  assert.deepEqual([finish.curveInput, finish.grossBase, finish.walletReceipt, finish.nextSqrtPrice],
    [14n, 2n, 2n, 3n * Q]);
  assert.equal(finish.graduationCandidate, true);
});

test("DBC F2 §5a G output fee net receipt and fee split", () => {
  const fee = { side: "output-base", numerator: 100_000_000n, referralEligible: false, rate: "static" } as const;
  const finish = predict(dbcExample({ fee, maxDebit: 12n, minimumReceipt: 5n }));
  assert.deepEqual([finish.grossBase, finish.walletReceipt, finish.fee.total, finish.fee.asset], [6n, 5n, 1n, "base"]);
  assert.equal(predict(dbcExample({ fee, mode: "exact-out", targetNetReceipt: 5n, maxDebit: 12n })).walletReceipt, 5n);
  assert.deepEqual(dbcBuy(dbcExample({ fee, mode: "exact-out", targetNetReceipt: 6n, maxDebit: 12n })),
    { status: "blocked", reason: "crossing-exact-out" });
  assert.deepEqual(dbcBuy(dbcExample({ fee, maxDebit: 12n, minimumReceipt: 6n })), { status: "blocked", reason: "minimum" });
  for (const [cap, expected] of [
    [240n, [24n, 20n, 4n, 0n]],
    [250n, [25n, 20n, 4n, 1n]],
  ] as const) {
    const result = predict(dbcExample({ segments: [{ endSqrtPrice: 2n * Q, liquidity: 1000n * Q }],
      quoteThreshold: 1000n, remainingSale: 500n, maxDebit: cap,
      fee: { ...fee, side: "input-quote", referralEligible: true } }));
    assert.deepEqual([result.fee.total, result.fee.trading, result.fee.protocol, result.fee.referral], expected);
  }
});

test("DBC known zero fee is distinct from unknown and threshold conflict", () => {
  assert.deepEqual(dbcBuy(dbcExample({ fee: null })), { status: "blocked", reason: "unknown-fee" });
  assert.deepEqual(dbcBuy(dbcExample({ transferExtensions: "unknown" })), { status: "blocked", reason: "unsupported-extensions" });
  assert.deepEqual(dbcBuy(dbcExample({ quoteThreshold: 13n })), { status: "blocked", reason: "threshold-conflict" });
  assert.deepEqual(dbcBuy(dbcExample({ quoteThreshold: 11n, maxDebit: 13n })), { status: "blocked", reason: "threshold-conflict" });
  assert.deepEqual(dbcBuy(dbcExample({ realQuote: 12n })), { status: "blocked", reason: "threshold-conflict" });
});

test("DBC finite boundary cohort: minimal cap, nonzero ceil, final unit and dust", () => {
  assert.ok(dbcBoundaryVectors.length >= 50);
  assert.equal(new Set(dbcBoundaryVectors.map(vector => vector.id)).size, dbcBoundaryVectors.length);
  let ceilings = 0, exactCaps = 0, unusedCaps = 0, finalUnits = 0, dust = 0;
  for (const vector of dbcBoundaryVectors) {
    const { input, expected } = vector;
    assert.equal(vector.synthetic, true);
    const actual = dbcBuy(input);
    assert.equal(actual.status, expected.status, vector.id);
    if (expected.status === "blocked") {
      assert.deepEqual(actual, expected, vector.id);
      if (expected.reason === "dust") dust++;
      continue;
    }
    assert.equal(actual.status, "predicted");
    if (actual.status !== "predicted") throw new Error(vector.id);
    assert.deepEqual([actual.curveInput, actual.grossBase, actual.walletDebit, actual.unusedCap, actual.graduationCandidate],
      [expected.curveInput, expected.grossBase, expected.walletDebit, expected.unusedCap, expected.graduationCandidate], vector.id);
    assert.ok(actual.walletDebit <= input.maxDebit, vector.id);
    assert.equal(actual.walletDebit + actual.unusedCap, input.maxDebit, vector.id);
    assert.equal(actual.fee.total, actual.fee.trading + actual.fee.protocol + actual.fee.referral, vector.id);
    assert.equal(actual.walletDebit, actual.curveInput + (actual.fee.asset === "quote" ? actual.fee.total : 0n), vector.id);
    assert.equal(actual.grossBase, actual.walletReceipt + (actual.fee.asset === "base" ? actual.fee.total : 0n), vector.id);
    if (actual.graduationCandidate) {
      assert.equal(actual.grossBase, input.remainingSale, vector.id);
      const n = input.segments[0].liquidity * (input.migrationSqrtPrice - input.sqrtPrice);
      const d = Q * Q;
      assert.ok(actual.curveInput * d >= n && (actual.curveInput - 1n) * d < n, vector.id);
      if (n % d !== 0n) ceilings++;
      if (actual.unusedCap === 0n) exactCaps++;
      if (actual.unusedCap > 0n) unusedCaps++;
      if (actual.grossBase === 1n) finalUnits++;
    }
  }
  assert.ok(ceilings >= 20 && exactCaps >= 10 && unusedCaps >= 10 && finalUnits >= 1 && dust >= 1);
});

test("DBC width, fee rate and extension refusal domains", () => {
  for (const input of [
    dbcExample({ maxDebit: 0n }),
    dbcExample({ maxDebit: 1n << 64n }),
    dbcExample({ sqrtPrice: 0n }),
    dbcExample({ segments: [{ endSqrtPrice: 2n * Q, liquidity: 0n }] }),
    dbcExample({ fee: { side: "input-quote", numerator: 1_000_000_000n, referralEligible: false, rate: "static" } }),
  ]) assert.deepEqual(dbcBuy(input), { status: "blocked", reason: "invalid-domain" });
});

test("DBC keeps full-consumption fee plateau and blocks coarse exact-out ambiguity", () => {
  // §3: Full-excluded-input consumption preserves the original cap, even
  // when fee steps make the minimal possible gross a unit lower.
  const plateau = predict(dbcExample({
    mode: "exact-in", maxDebit: 11n, quoteThreshold: 9n, remainingSale: 4n,
    segments: [{ endSqrtPrice: 2n * Q, liquidity: 9n * Q }],
  }));
  assert.deepEqual([plateau.curveInput, plateau.walletDebit, plateau.fee.total, plateau.unusedCap], [9n, 11n, 2n, 0n]);
  // For the stated square-root delta formula, the first representable
  // positive sqrt tick removes at least one extra base unit for this
  // high-liquidity fixture. The docs do not specify that exact-out policy.
  // Choose u=Q/4 so one sqrt tick removes >1 base unit.
  const u = Q / 4n;
  assert.deepEqual(dbcBuy(dbcExample({
    sqrtPrice: u, migrationSqrtPrice: u + 100n, quoteThreshold: 50n, remainingSale: 799n,
    segments: [{ endSqrtPrice: u + 100n, liquidity: Q * Q / 2n }],
    mode: "exact-out", targetNetReceipt: 1n, maxDebit: 14n,
  })), { status: "blocked", reason: "doc-ambiguity" });
});

test("DBC §5a D u64 input fee witness remains exact", () => {
  const max = (1n << 64n) - 1n;
  const result = predict(dbcExample({
    segments: [{ endSqrtPrice: 2n * Q, liquidity: max * Q }],
    quoteThreshold: max, remainingSale: max / 2n, maxDebit: max,
  }));
  assert.equal(result.fee.total, 1844674407370955162n);
  assert.equal(result.curveInput, 16602069666338596453n);
  assert.equal(result.walletDebit, max);
});
