import assert from "node:assert/strict";
import { test } from "node:test";
import { xirr, type XirrCashflow } from "../src/xirr.js";

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const flow = (years: number, amount: bigint): XirrCashflow & { synthetic: true } =>
  ({ synthetic: true, atMs: years * YEAR_MS, amount });

function closeTo(rows: readonly XirrCashflow[], expected: number, guess?: number, tolerance = 1e-9): void {
  const result = xirr(rows, guess);
  assert.equal(result.purpose, "reporting-only");
  assert.equal(result.status, "observed", JSON.stringify(result));
  assert.ok(Number.isFinite(result.value));
  assert.ok(Math.abs(result.value - expected) <= Math.abs(expected) * tolerance,
    `expected ${expected}, got ${result.value}`);
}

test("XIRR one year gain, loss, break-even and two year compounding", () => {
  closeTo([flow(0, -100n), flow(1, 110n)], 0.1);
  closeTo([flow(0, -100n), flow(1, 80n)], -0.2);
  closeTo([flow(0, -100n), flow(1, 100n)], 0);
  closeTo([flow(0, -100n), flow(2, 121n)], 0.1);
});

test("XIRR uses actual elapsed time and intermediate investor cashflows", () => {
  closeTo([flow(0, -100n), flow(0.5, 150n)], 1.25);
  closeTo([flow(0, -100n), flow(1, 10n), flow(2, 110n)], 0.1);
});

test("XIRR converges to a certified unique root with interleaved withdrawals and deposits", () => {
  closeTo([flow(0, -10_000n), flow(1, 2_500n), flow(2, -2_000n), flow(3, 12_485n)], 0.1);
  closeTo([flow(0, -1_000n), flow(1, 200n), flow(2, -100n), flow(3, 657n)], -0.1);
  closeTo([flow(0, -1_000n), flow(1, 200n), flow(2, -100n), flow(3, 900n)], 0);
});

test("XIRR exact same-time netting and sorted chronology are independent of array order", () => {
  const rows = [flow(0, -150n), flow(1, 120n), flow(1, -10n), flow(0, 50n)];
  const before = [...rows];
  const sorted = [flow(0, -100n), flow(1, 110n)];
  assert.deepEqual(xirr(rows), xirr(sorted));
  assert.deepEqual(xirr([...rows].reverse()), xirr(sorted));
  assert.deepEqual(xirr(rows.map(row => ({ ...row, amount: -row.amount }))), xirr(sorted));
  assert.deepEqual(rows, before);
});

test("XIRR bounded Newton fallback converges despite poor guesses", () => {
  const rows = [flow(0, -100n), flow(0.5, 150n)];
  for (const guess of [-0.999, 0, 1_000_000, 1e300]) closeTo(rows, 1.25, guess);
  const loss = [flow(0, -100n), flow(1, 5n)];
  closeTo(loss, -0.95, 10);
});

test("XIRR normalizes huge bigint amounts and preserves a tiny exact nominal gain", () => {
  const scale = 10n ** 400n;
  closeTo([flow(0, -100n * scale), flow(1, 110n * scale)], 0.1);
  closeTo([flow(0, -scale), flow(1, 2n * scale)], 1);
  const large = 10n ** 30n;
  closeTo([flow(0, -large), flow(1, large + 1n)], 1e-30);
  closeTo([flow(0, -large), flow(1, large - 1n)], -1e-30);
});

test("XIRR does not confuse a short-window tiny NPV residual with annualized convergence", () => {
  const rows = [flow(0, -1_000_000_000n), flow(1000 / YEAR_MS, 1_000_000_001n)];
  closeTo(rows, Math.expm1(Math.log1p(1e-9) * YEAR_MS / 1000));
  const outside = xirr([flow(0, -1n), flow(1 / YEAR_MS, 2n)]);
  assert.deepEqual(outside, { purpose: "reporting-only", status: "unavailable", reason: "no-convergence" });
  assert.deepEqual(xirr([flow(0, -(10n ** 100n)), flow(1, 1n)]), outside);
  // The true rate is in (-1, 0), but no double near -1 retains an accurate NPV.
  assert.deepEqual(xirr([flow(0, -(10n ** 15n)), flow(1, 1n)]), outside);
});

test("XIRR missing signs including same-timestamp cancellation are unavailable", () => {
  for (const rows of [[], [flow(0, -1n)], [flow(0, 0n)], [flow(0, -1n), flow(0, 1n)],
    [flow(0, -10n), flow(1, -1n)], [flow(0, 1n), flow(1, 10n)]]) {
    assert.deepEqual(xirr(rows), { purpose: "reporting-only", status: "unavailable", reason: "no-sign-change" });
  }
});

test("XIRR refuses possible multiple roots independent of guess", () => {
  const rows = [flow(0, -100n), flow(1, 230n), flow(2, -132n)];
  const unavailable = { purpose: "reporting-only", status: "unavailable", reason: "ambiguous-root" };
  // Both 10% and 20% solve this NPV; neither should be privileged by the guess.
  for (const guess of [0.1, 0.2, 1]) assert.deepEqual(xirr(rows, guess), unavailable);
  assert.deepEqual(xirr([flow(0, -100n), flow(1, 200n), flow(2, -100n)]), unavailable);
  assert.deepEqual(xirr([flow(0, -10n), flow(1, 20n), flow(2, -30n), flow(3, 40n)]), unavailable);
});

test("XIRR rejects malformed timestamps, amounts and guesses without nonfinite outputs", () => {
  for (const invalid of [
    { atMs: NaN, amount: 1n }, { atMs: Infinity, amount: 1n }, { atMs: -1, amount: 1n },
    { atMs: 0.5, amount: 1n }, { atMs: Number.MAX_SAFE_INTEGER + 1, amount: 1n },
    { atMs: 1, amount: 1 }, null,
  ]) {
    assert.deepEqual(xirr([flow(0, -1n), invalid as XirrCashflow]),
      { purpose: "reporting-only", status: "unavailable", reason: "invalid-cashflows" });
  }
  for (const guess of [NaN, Infinity, -Infinity, -1, -2]) {
    assert.deepEqual(xirr([flow(0, -100n), flow(1, 110n)], guess),
      { purpose: "reporting-only", status: "unavailable", reason: "invalid-guess" });
  }
});
