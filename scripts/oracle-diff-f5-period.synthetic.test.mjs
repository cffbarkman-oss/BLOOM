import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { comparePeriodImplementation, periodHistory } from "./oracle-diff-f5-period.mjs";
import { runF5Diff } from "./oracle-diff-f5.mjs";

const hold = (owner, units) => ({ owner, units });
const fraction = (numerator, denominator = 1n) => ({ numerator, denominator });
const earning = (id, at, n, d) => ({ id, at, creator: fraction(n, d) });
const change = (at, ...holdings) => ({ at, holdings });
const period = overrides => ({
  start: 10n, end: 20n, complete: true,
  opening: [hold("A", 1n)], changes: [],
  earnings: [earning("first", 10n, 1n, 3n)],
  splits: [{ effectiveAt: 0n, directions: [{ kind: "holders", target: "holders", millionths: 1_000_000n }] }],
  ...overrides,
});

// Cross-multiply independently of the ledger's fraction helpers.
function assertConserved({ accrued, allocations, pending }) {
  let n = 0n, d = 1n;
  for (const { amount } of [...allocations, ...pending]) {
    assert.ok(amount.numerator > 0n && amount.denominator > 0n);
    n = n * amount.denominator + d * amount.numerator;
    d *= amount.denominator;
  }
  assert.equal(n * accrued.denominator, accrued.numerator * d);
}

test("F5 distinguishes missing opening, incomplete coverage and verified zero supply", () => {
  const missing = period({ opening: null, changes: [change(12n, hold("B", 1n))] });
  const close = { unavailable: "missing opening snapshot has no account manifest" };
  const held = {
    accrued: fraction(1n, 3n), weights: null, allocations: [],
    pending: [{ target: "holders", amount: fraction(1n, 3n) }],
  };
  assert.deepEqual(periodHistory(missing), close);
  assert.deepEqual(comparePeriodImplementation(missing), { ...held, close });
  assert.deepEqual(comparePeriodImplementation(period({ complete: false })), held);
  const empty = period({ opening: [] });
  assert.equal(periodHistory(empty).supply, 0n);
  assert.deepEqual(comparePeriodImplementation(empty), { ...held, weights: [] });
});

test("F5 rejects a one-unit supply change even if later restored", () => {
  const units = 1n << 60n;
  const close = { unavailable: "eligible supply change has no transfer-only history representation" };
  for (const delta of [-1n, 1n]) {
    const input = period({
      opening: [hold("A", units)],
      changes: [change(12n, hold("A", units + delta)), change(13n, hold("B", units))],
    });
    assert.deepEqual(periodHistory(input), close);
    assert.deepEqual(comparePeriodImplementation(input), {
      accrued: fraction(1n, 3n), weights: null, allocations: [],
      pending: [{ target: "holders", amount: fraction(1n, 3n) }], close,
    });
  }
});

test("F5 rejects malformed holdings before aggregation in either snapshot", () => {
  const badOwner = /invalid normalized eligible holding.*owner/;
  const badUnits = /invalid normalized eligible holding.*units/;
  for (const [invalid, reason] of [
    [hold(" \t", 1n), badOwner], [hold(1, 1n), badOwner], [hold({}, 1n), badOwner],
    [{ units: 1n }, badOwner], [hold("", 1n), badOwner], [null, badOwner],
    [hold("A", -1n), badUnits], [hold("A", 1), badUnits], [hold("A", "1"), badUnits],
    [{ owner: "A" }, badUnits],
  ]) {
    const holdings = [hold("A", 2n), invalid];
    assert.throws(() => periodHistory(period({ opening: holdings })), reason);
    assert.throws(() => periodHistory(period({ changes: [change(15n, ...holdings)] })), reason);
  }
  assert.throws(() => periodHistory(period({ opening: "" })), /invalid normalized eligible holdings/);
});

test("F5 refuses excluded pool units in an eligible snapshot", () => {
  const input = period({ opening: [hold("A", 1n), hold("pool", 2n)] });
  assert.throws(() => comparePeriodImplementation(input), /excluded owner/);
});

test("F5 aggregates duplicate owners and conserves large balances through multiple transfers", () => {
  const large = (1n << 60n) + 1n;
  const input = period({
    opening: [hold("B", 3n), hold("A", large), hold("A", 4n), hold("Z", 0n)],
    changes: [
      change(17n, hold("B", 7n), hold("A", large)),
      change(12n, hold("D", 3n), hold("A", large), hold("C", 2n), hold("D", 2n)),
    ],
  });
  const history = periodHistory(input);
  assert.equal(history.supply, large + 7n);
  assert.deepEqual(history.accounts, [
    { id: "A", owner: "A", opening: large + 4n, closing: large },
    { id: "B", owner: "B", opening: 3n, closing: 7n },
    { id: "C", owner: "C", opening: 0n, closing: 0n },
    { id: "D", owner: "D", opening: 0n, closing: 0n },
    { id: "Z", owner: "Z", opening: 0n, closing: 0n },
  ]);
  assert.deepEqual(history.transfers.map(({ time, ordinal, from, to, units }) => [time, ordinal, from, to, units]), [
    [12n, 0n, "A", "C", 2n], [12n, 1n, "A", "D", 2n], [12n, 2n, "B", "D", 3n],
    [17n, 3n, "C", "B", 2n], [17n, 4n, "D", "B", 5n],
  ]);
  const result = comparePeriodImplementation(input);
  assert.deepEqual(result.weights, [
    { owner: "A", weight: large * 10n + 8n }, { owner: "B", weight: 27n },
    { owner: "C", weight: 10n }, { owner: "D", weight: 25n },
  ]);
  const integral = history.supply * (input.end - input.start);
  assert.equal(result.weights.reduce((sum, row) => sum + row.weight, 0n), integral);
  assert.deepEqual(result.accrued, fraction(1n, 3n));
  assert.deepEqual(result.allocations.map(a => a.owner), ["A", "B", "C", "D"]);
  for (const [i, { amount }] of result.allocations.entries()) {
    assert.equal(amount.numerator * 3n * integral, amount.denominator * result.weights[i].weight);
  }
  assertConserved(result);
});

test("F5 requires ordered nonnegative bigint bounds", () => {
  for (const bounds of [{ start: -1n }, { start: 20n }, { end: 9n }, { start: 10 }, { end: "20" }]) {
    assert.throws(() => periodHistory(period(bounds)), /invalid synthetic period bounds/);
  }
});

test("F5 rejects invalid clocks even for unchanged balances", () => {
  for (const at of [9n, 21n, 10, "20", undefined]) {
    const input = period({ changes: [change(at, hold("A", 1n))] });
    assert.throws(() => periodHistory(input), /outside period/);
  }
});

test("F5 assigns boundary transfers and earnings exactly once across adjacent periods", () => {
  const boundary = change(20n, hold("D", 1n));
  const next = earning("next", 20n, 7n, 5n);
  const first = period({
    changes: [boundary, change(19n, hold("C", 1n)), change(10n, hold("B", 1n))],
    earnings: [earning("start", 10n, 2n), earning("last", 19n, 1n), next],
  });
  const second = period({
    start: 20n, end: 30n, opening: [hold("C", 1n)], changes: [boundary], earnings: [next],
  });
  const history = periodHistory(first);
  assert.deepEqual(history.transfers.map(t => [t.time, t.from, t.to]), [[10n, "A", "B"], [19n, "B", "C"]]);
  assert.deepEqual(history.accounts.map(a => [a.owner, a.closing]), [["A", 0n], ["B", 0n], ["C", 1n]]);
  assert.deepEqual(periodHistory(second).transfers.map(t => [t.time, t.from, t.to]), [[20n, "C", "D"]]);
  assert.deepEqual(comparePeriodImplementation(first), {
    accrued: fraction(3n), weights: [{ owner: "B", weight: 9n }, { owner: "C", weight: 1n }],
    allocations: [{ owner: "B", amount: fraction(27n, 10n) }, { owner: "C", amount: fraction(3n, 10n) }],
    pending: [],
  });
  assert.deepEqual(comparePeriodImplementation(second), {
    accrued: fraction(7n, 5n), weights: [{ owner: "D", weight: 10n }],
    allocations: [{ owner: "D", amount: fraction(7n, 5n) }], pending: [],
  });
});

test("F5 isolates next-period holdings from current instructions and supply", () => {
  const input = period({ changes: [change(20n, hold("", 9n))] });
  assert.deepEqual(periodHistory(input), periodHistory(period()));
  assert.deepEqual(comparePeriodImplementation(input), {
    accrued: fraction(1n, 3n), weights: [{ owner: "A", weight: 10n }],
    allocations: [{ owner: "A", amount: fraction(1n, 3n) }], pending: [],
  });
  assert.throws(() => periodHistory({ ...input, start: 20n, end: 30n }), /owner/);
});

test("F5 preserves exact mixed awards and equal-time order across replays", () => {
  const input = period({
    opening: [hold("B", 3n), hold("A", 1n)],
    changes: [change(17n, hold("C", 4n)), change(13n, hold("X", 4n)), change(13n, hold("A", 4n))],
    earnings: [earning("late", 19n, 2n, 7n), earning("early", 10n, 1n, 3n)],
    splits: [{ effectiveAt: 0n, directions: [
      { kind: "beneficiary", target: "A", millionths: 250_000n },
      { kind: "holders", target: "holders", millionths: 500_000n },
      { kind: "pending", target: "charity", millionths: 250_000n },
    ] }],
  });
  const original = structuredClone(input);
  const result = comparePeriodImplementation(input);
  // A gets 1/4 directly and 19/40 of the holder half. X has zero duration.
  assert.deepEqual(result, {
    accrued: fraction(13n, 21n),
    weights: [{ owner: "A", weight: 19n }, { owner: "B", weight: 9n }, { owner: "C", weight: 12n }],
    allocations: [
      { owner: "A", amount: fraction(169n, 560n) },
      { owner: "B", amount: fraction(39n, 560n) },
      { owner: "C", amount: fraction(13n, 140n) },
    ],
    pending: [{ target: "charity", amount: fraction(13n, 84n) }],
  });
  assertConserved(result);
  assert.deepEqual(comparePeriodImplementation(input), result);
  assert.deepEqual(input, original);
  assert.deepEqual(comparePeriodImplementation({
    ...input, opening: input.opening.toReversed(), earnings: input.earnings.toReversed(),
  }), result);
});

test("F5 refuses non-test profiles on each comparison", t => {
  const previous = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => {
    if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = previous;
  });
  for (const profile of ["devnet", "localnet", "unknown", ""]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    assert.throws(() => comparePeriodImplementation(period()), /F5 differential requires test profile/);
  }
});

test("F5 reproduces the committed synthetic differential byte for byte", async () => {
  const report = new URL("../docs/oracles/f5-diffs.synthetic.json", import.meta.url);
  const actual = Buffer.from(JSON.stringify(await runF5Diff(), null, 2) + "\n");
  assert.deepEqual(actual, readFileSync(report));
});
