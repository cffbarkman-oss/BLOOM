import assert from "node:assert/strict";
import test from "node:test";
import { predictFinalFill, type FinalFillInput } from "../src/f2-final-fill.js";
import { f2FinalFillVectors } from "../src/f2-final-fill.synthetic.js";

const toy: FinalFillInput = {
  path: "raydium", policy: "integer", sale: 12n, pool: 3n, target: 9n,
  sold: 9n, backing: 4n, feeBps: [1000n, 0n, 0n, 0n],
  mode: "exact-out", amount: 3n, cap: 7n, minimum: 3n,
};

test("F2 section 5a A last-unit and nonzero principal ceiling", () => {
  const result = predictFinalFill(toy);
  assert.equal(result.status, "quoted");
  if (result.status !== "quoted") return assert.fail();
  assert.equal(result.debit, 7n);
  assert.equal(result.principal, 6n);
  assert.equal(result.receipt, 3n);
  assert.equal(result.fee, 1n);
  assert.deepEqual(result.principalExcess, { numerator: 3n, denominator: 4n });
  assert.equal(result.remaining, 0n);
  const smaller = predictFinalFill({ ...toy, mode: "bounded-exact-in", amount: 6n, cap: 6n, minimum: 0n });
  assert.equal(smaller.status, "quoted");
  if (smaller.status !== "quoted") return assert.fail();
  assert.equal(smaller.receipt, 2n);
  assert.equal(smaller.remaining, 1n);
  assert.equal(predictFinalFill({ ...toy, cap: 6n }).status, "outside-intent");
  assert.equal(predictFinalFill({ ...toy, mode: "bounded-exact-in", amount: 8n, cap: 8n }).status, "refused");
});

test("F2 section 5a B excess raw output remains visible at cap", () => {
  const result = predictFinalFill({ ...toy, sale: 10n, pool: 6n, target: 1n, sold: 0n, backing: 0n,
    feeBps: [0n, 0n, 0n, 0n], mode: "partial-fill", amount: 3n, cap: 3n, minimum: 10n });
  assert.equal(result.status, "quoted");
  if (result.status !== "quoted") return assert.fail();
  assert.equal(result.debit, 2n);
  assert.equal(result.unused, 1n);
  assert.equal(result.receipt, 10n);
  assert.equal(result.rawFloor, 12n);
  assert.deepEqual(result.principalExcess, { numerator: 2n, denominator: 3n });
});

test("F2 synthetic boundary inventory and independent discrete witnesses for both paths and policies", () => {
  assert.equal(new Set(f2FinalFillVectors.map(v => v.id)).size, f2FinalFillVectors.length);
  for (const path of ["meteora", "raydium"] as const) {
    for (const policy of ["rational", "integer"] as const) {
      const rows = f2FinalFillVectors.filter(v => v.input.path === path && v.input.policy === policy);
      assert.ok(rows.length >= 50, path + "/" + policy);
      const seen = new Set<string>();
      let nonzero = 0, exactCap = 0, last = 0, dust = 0, fee = 0, unused = 0, refused = 0;
      for (const row of rows) {
        assert.equal(row.synthetic, true);
        const input = row.input;
        const result = predictFinalFill(input);
        const key = JSON.stringify(input, (_, value) => typeof value === "bigint" ? value.toString() : value);
        assert.ok(!seen.has(key), row.id); seen.add(key);
        if (result.status === "refused") { refused++; continue; }
        const { debit, principal, receipt, fee: f, rawFloor, required, principalExcess, stage } = result;
        const bps = input.feeBps.reduce((a, b) => a + b, 0n);
        // Reconstruct numerator/denominator pairs directly, without reference rounding helpers.
        let d = input.sale - input.pool;
        let x = input.sale * input.sale, y = input.target * input.pool;
        if (policy === "integer") { x /= d; y = (y + d - 1n) / d; d = 1n; }
        x -= input.sold * d; y += input.backing * d;
        assert.equal(required.numerator * (x - receipt * d), required.denominator * y * receipt, row.id);
        assert.equal(stage.numerator * (y + principal * d), stage.denominator * x * principal, row.id);
        assert.equal(result.feeParts.reduce((a, b) => a + b, 0n), f, row.id);
        for (let k = 0; k < 4; k++) {
          const product = debit * input.feeBps[k];
          const share = result.feeParts[k];
          assert.ok(share >= product / 10000n && share <= (product + 9999n) / 10000n, row.id);
        }
        assert.equal(debit, principal + f, row.id);
        assert.equal(f, (debit * bps + 9999n) / 10000n, row.id);
        // Check ceiling witness by inequality rather than recomputing the quotient.
        if (input.mode === "exact-out") {
          assert.ok(principal * required.denominator >= required.numerator, row.id);
          assert.ok((principal - 1n) * required.denominator < required.numerator, row.id);
          const predecessor = debit - 1n;
          assert.ok(predecessor * (10000n - bps) < principal * 10000n, row.id);
          assert.equal(principalExcess.numerator * required.denominator,
            (principal * required.denominator - required.numerator) * principalExcess.denominator, row.id);
          assert.ok(principalExcess.numerator < principalExcess.denominator, row.id);
          if (principalExcess.numerator > 0n) nonzero++;
        }
        assert.ok(rawFloor * stage.denominator <= stage.numerator
          && (rawFloor + 1n) * stage.denominator > stage.numerator, row.id);
        assert.equal(result.remaining, input.sale - input.sold - receipt, row.id);
        if (result.status === "quoted") {
          assert.ok(debit <= input.cap && receipt >= input.minimum && receipt > 0n);
          assert.equal(result.unused, input.cap - debit);
          if (debit === input.cap && result.remaining === 0n) exactCap++;
          if (input.sold + 1n === input.sale && result.remaining === 0n) last++;
          if (f > 0n) fee++;
          if (result.unused > 0n) unused++;
        }
        if (result.status === "dust") dust++;
      }
      assert.ok(nonzero > 0 && exactCap > 0 && last > 0 && dust > 0 && fee > 0 && unused > 0 && refused > 0,
        JSON.stringify({ path, policy, nonzero, exactCap, last, dust, fee, unused, refused }));
    }
  }
});

test("F2 section 5a D u64-scale finish and missing fee differ from known zero", () => {
  const a = ((1n << 64n) - 4n) / 4n;
  const large: FinalFillInput = { ...toy, policy: "rational", sale: 2n * a, pool: a,
    target: a, sold: 0n, backing: 0n, feeBps: [0n, 0n, 0n, 0n],
    mode: "bounded-exact-in", amount: a, cap: a, minimum: 0n };
  const exact = predictFinalFill(large);
  assert.equal(exact.status, "quoted");
  if (exact.status !== "quoted") return assert.fail();
  assert.equal(exact.receipt, 2n * a);
  const below = predictFinalFill({ ...large, amount: a - 1n, cap: a - 1n });
  assert.equal(below.status, "quoted");
  if (below.status !== "quoted") return assert.fail();
  assert.equal(below.remaining, 2n);
  assert.equal(predictFinalFill({ ...large, amount: a + 1n, cap: a + 1n }).status, "refused");
  assert.equal(predictFinalFill({ ...large, feeBps: undefined } as unknown as FinalFillInput).status, "refused");
  assert.equal(predictFinalFill({ ...large, feeBps: [10000n, 0n, 0n, 0n] }).status, "refused");
});
