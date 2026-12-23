import assert from "node:assert/strict";
import test from "node:test";
import { journalDigest } from "../src/binding.js";
import { consumeConsent } from "../src/consent.js";
import { verifyStoredReview, type ReviewScope } from "../src/quote.js";
import { fitsBudget } from "../src/store.js";
import { benchmark, boundedCharge, minimumGross, networkCost, waterfall, type FeeSheet } from "../src/waterfall.js";
import { clock, consentPolicy, fixture, grant, InMemorySerializableStore, request, reviewQuote } from "./fixtures.synthetic.js";

const u64Max = (1n << 64n) - 1n;
const edges = [0n, 1n, 9_999n, 10n ** 15n, (1n << 53n) + 1n];
const rows = [
  { category: "service", bps: 0n },
  { category: "creator", bps: 3n },
  { category: "restrictedSupport", bps: 5n },
  { category: "venueOrLp", bps: 12n },
];
const single: FeeSheet = { ...fixture, provisional: true, version: "synthetic-v1", stages: [rows] };
const staged: FeeSheet = { ...single, stages: [rows.slice(0, 3), rows.slice(3)] };

function checkConservation(sheet: FeeSheet) {
  for (const gross of [...edges, u64Max]) {
    const result = waterfall(gross, sheet);
    assert.equal(result.gross, gross);
    assert.equal(result.total + result.net, gross);
    assert.equal(result.rows.length, rows.length);
    let balance = gross;
    let offset = 0;
    for (const [index, stage] of sheet.stages.entries()) {
      const rate = stage.reduce((sum, row) => sum + row.bps, 0n);
      // The remaining balance floors the retained fraction independently at each stage.
      const remaining = balance * (10_000n - rate) / 10_000n;
      let paid = 0n;
      let carry = 0n;
      for (const { category, bps } of stage) {
        const row = result.rows[offset++];
        assert.equal(row.category, category);
        assert.equal(row.basis, balance);
        assert.deepEqual(row.exactUnits, { numerator: balance * bps, denominator: 10_000n });
        assert.ok(row.units >= 0n);
        assert.equal(result.carry[category], row.carry);
        assert.ok(row.carry > -10_000n);
        if (bps === 0n) assert.deepEqual([row.units, row.carry], [0n, 0n]);
        paid += row.units;
        carry += row.carry;
      }
      // Individual category carries are signed. The stage must balance exactly.
      assert.equal(carry, 0n);
      assert.equal(paid, balance - remaining);
      assert.equal(result.rounding.roundUps[index], paid * 10_000n - balance * rate);
      balance -= paid;
      assert.ok(balance >= 0n);
    }
    assert.equal(result.net, balance);
  }
}

test("single-stage fees conserve every unit through u64 maximum", () => {
  checkConservation(single);
});

test("sequential charges conserve each opening balance and stage carry", () => {
  checkConservation(staged);
});

test("signed carry changes allocation without shifting the next stage basis", () => {
  const first = waterfall(1_000n, staged);
  assert.deepEqual(first.carry, { service: 0n, creator: 3_000n, restrictedSupport: -3_000n, venueOrLp: 0n });
  const next = waterfall(1_000n, staged, first.carry);
  assert.deepEqual(next.rows.map(row => row.units), [0n, 1n, 0n, 2n]);
  assert.deepEqual(next.rows.map(row => row.basis), [1_000n, 1_000n, 1_000n, 999n]);
  assert.equal(next.net, 997n);
});

test("minimum gross reaches each target with no spare unit", () => {
  for (const sheet of [single, staged]) {
    for (const target of edges) {
      const gross = minimumGross(target, sheet);
      assert.equal(waterfall(gross, sheet).net, target);
      if (target === 0n) assert.equal(gross, 0n);
      else assert.ok(waterfall(gross - 1n, sheet).net < target);
    }
    assert.throws(() => minimumGross(u64Max, sheet), /outside unsigned base-unit range/);
  }
});

test("bounded charges clamp exact fractions before rounding up", () => {
  for (const [basis, bounded, payable] of [
    [0n, 6n, 2n], [3n, 6n, 2n], [4n, 8n, 3n], [6n, 12n, 4n], [7n, 12n, 4n],
  ]) {
    const fee = boundedCharge(basis, 2n, 3n, 2n, 4n);
    assert.deepEqual([fee.raw, fee.bounded, fee.denominator, fee.payable], [basis * 2n, bounded, 3n, payable]);
  }
  assert.equal(boundedCharge(u64Max, u64Max, 1n, 7n, 7n).payable, 7n);
});

test("invalid divisors and reversed bounds fail closed", () => {
  for (const divisor of [0n, -1n]) {
    assert.throws(() => boundedCharge(1n, 1n, divisor, 0n, 1n), /invalid fee bounds/);
  }
  assert.throws(() => boundedCharge(1n, 1n, 1n, 2n, 1n), /invalid fee bounds/);
});

test("message fee must cover the last fractional priority unit", () => {
  assert.throws(() => networkCost(1_000_001n, 1n, 1n), /inconsistent message fee/);
  const cost = networkCost(1_000_001n, 1n, 2n);
  assert.equal(cost.priority.payable, 2n);
  assert.equal(cost.gas, 2n);
  assert.equal(networkCost(1_000_001n, 1n, null).gas, "unknown");
});

test("priority overflow fails before clamping can conceal it", () => {
  assert.equal(networkCost(1_000_000n, u64Max, u64Max).priority.payable, u64Max);
  assert.throws(() => networkCost(1_000_001n, u64Max, null), /priority overflow/);
});

test("benchmark rejects nonpositive references", () => {
  assert.throws(() => benchmark(0n, 1n), /missing benchmark basis/);
  assert.throws(() => benchmark(-1n, 1n), /outside unsigned base-unit range/);
});

test("benchmark deltas are exact and mutually exclusive", () => {
  for (const [reference, execution, adverse, favourable] of [
    [u64Max, 0n, u64Max, 0n], [u64Max, u64Max, 0n, 0n], [u64Max - 1n, u64Max, 0n, 1n],
  ]) {
    const result = benchmark(reference, execution);
    assert.deepEqual([result.basis, result.adverse, result.favourable], [reference, adverse, favourable]);
  }
});

function stagedGrant(id: string, gas = 40n) {
  return grant(id, "op", 1_000n, gas, 1_000n, undefined, undefined, staged);
}

test("review snapshots detach and freeze nested quote, terms and debits", () => {
  const original = stagedGrant("immutable").review;
  const { quote, scope, terms } = structuredClone(original);
  const review = reviewQuote(quote, scope, terms);
  Object.assign(quote.minimumReceipt, { units: 1n });
  Object.assign(scope, { generation: 2n });
  Object.assign(terms.sheet.stages[0][1], { bps: 0n });
  for (const node of [review, review.scope, review.terms.sheet.stages[0][1], review.quote.minimumReceipt,
    review.quote.totalPotentialDebit, review.gross, review.gross[0], review.caps, review.caps[1]]) {
    assert.ok(Object.isFrozen(node));
    assert.throws(() => Object.assign(node, { units: 1n }), TypeError);
  }
  assert.deepEqual(verifyStoredReview(review), original);
});

test("duplicate debit resources fail in both gross and retry caps", () => {
  const { quote, scope, terms } = stagedGrant("duplicate").review;
  const bound = quote.aggregateRetryBound!;
  const duplicate = [...bound.totalPotentialDebit, structuredClone(bound.totalPotentialDebit[0])];
  assert.throws(() => reviewQuote({ ...quote, aggregateRetryBound: { ...bound, totalPotentialDebit: duplicate } },
    scope, terms), /duplicate or missing debit/);
  assert.throws(() => reviewQuote({ ...quote, totalPotentialDebit: [...quote.totalPotentialDebit, quote.totalPotentialDebit[0]] },
    scope, terms), /inconsistent review totalPotentialDebit/);
});

test("stored review rejects a substituted journal digest and altered debit units", () => {
  const review = stagedGrant("stored").review;
  assert.deepEqual(verifyStoredReview(structuredClone(review)), review);
  const digest = journalDigest(review.quote);
  assert.throws(() => verifyStoredReview({ ...review, digest }), /inconsistent stored review|invalid stored grant/);
  const changedQuote = structuredClone(review);
  Object.assign(changedQuote.quote.totalPotentialDebit[0], { units: 1_001n });
  assert.throws(() => verifyStoredReview(changedQuote), /inconsistent review totalPotentialDebit/);
  for (const key of ["gross", "caps"] as const) {
    for (const [index, debit] of review[key].entries()) {
      const changed = structuredClone(review);
      Object.assign(changed[key][index], { units: debit.units + 1n });
      assert.throws(() => verifyStoredReview(changed), /inconsistent stored review/);
    }
  }
});

test("generation and each independent expiry bind the consent digest", async () => {
  const g = stagedGrant("scope");
  const { quote, scope, terms, digest } = g.review;
  const changes: Partial<ReviewScope>[] = [
    { generation: scope.generation + 1n }, { operationExpiry: scope.operationExpiry + 1 },
    { evidenceExpiry: scope.evidenceExpiry + 1 }, { sheetExpiry: scope.sheetExpiry + 1 },
  ];
  for (const change of changes) {
    const revised = { ...scope, ...change };
    const review = reviewQuote(quote, revised, { ...terms, sheetExpiry: revised.sheetExpiry });
    assert.notEqual(review.digest, digest);
    assert.throws(() => verifyStoredReview({ ...review, digest }), /inconsistent stored review|invalid stored grant/);
    const store = new InMemorySerializableStore([{ ...g, review }], review.caps, () => ({
      ...clock(), generation: revised.generation,
    }));
    await assert.rejects(consumeConsent(store, request(g), consentPolicy.matrix), /grant scope mismatch/);
    assert.deepEqual(store.history(), []);
  }
  assert.throws(() => verifyStoredReview({ ...g.review, scope: { ...scope, sheetExpiry: scope.sheetExpiry + 1 } }),
    /sheet or reserve authority mismatch/);
});

test("one extra gas unit invalidates consent even under the same cap", async () => {
  const g = stagedGrant("gas");
  const revised = stagedGrant("gas", 41n);
  assert.deepEqual(revised.review.caps, g.review.caps);
  assert.notEqual(revised.review.digest, g.review.digest);
  const store = new InMemorySerializableStore([g], g.review.caps, clock);
  await assert.rejects(consumeConsent(store, request(revised), consentPolicy.matrix), /grant scope mismatch/);
  assert.deepEqual(store.history(), []);
  assert.equal((await consumeConsent(store, request(g), consentPolicy.matrix)).kind, "committed");
  assert.deepEqual(store.projection("op").holds, g.review.gross);
});

test("budget counts spent, held and proposed units without precision loss", () => {
  assert.equal(fitsBudget(u64Max, u64Max - 3n, 1n, 2n), true);
  assert.equal(fitsBudget(u64Max, u64Max - 3n, 1n, 3n), false);
  assert.equal(fitsBudget(10n, -1n, 1n, 1n), false);
  assert.equal(fitsBudget(10n, 1n, -1n, 1n), false);
  assert.equal(fitsBudget(10n, 1n, 1n, -1n), false);
  assert.equal(fitsBudget(10n, 0n, 0n, "1" as unknown as bigint), false);
});

test("one short resource prevents every hold despite spare funds elsewhere", async () => {
  const g = stagedGrant("balances");
  for (const short of g.review.gross) {
    const balances = g.review.gross.map(row => ({
      ...row, units: row.units + (row.resource === short.resource ? -1n : 1_000n),
    }));
    const store = new InMemorySerializableStore([g], balances, clock);
    await assert.rejects(consumeConsent(store, request(g), consentPolicy.matrix), /insufficient shared funds/);
    assert.deepEqual(store.history(), []);
  }
  const exact = new InMemorySerializableStore([g], g.review.gross, clock);
  assert.equal((await consumeConsent(exact, request(g), consentPolicy.matrix)).kind, "committed");
  assert.deepEqual(exact.projection("op").holds, g.review.gross);
});

test("failed gas leaves exactly forty units under the retry cap", async () => {
  const first = stagedGrant("first");
  const excess = stagedGrant("excess", 41n);
  const exact = stagedGrant("exact");
  const balances = first.review.caps.map(row => ({ ...row, units: 2_000n }));
  const store = new InMemorySerializableStore([first, excess, exact], balances, clock);
  const command = request(first);
  await consumeConsent(store, command, consentPolicy.matrix);
  const actual = first.review.gross.map((row, i) => ({ ...row, units: i === 0 ? 0n : 10n }));
  store.reconcile({ ...fixture, type: "terminal", operation: "op", key: command.idempotencyKey, outcome: "failed", actual });
  const before = store.history();
  await assert.rejects(consumeConsent(store, request(excess, 2n), consentPolicy.matrix), /gross retry cap/);
  assert.deepEqual(store.history(), before);
  const retry = await consumeConsent(store, request(exact, 2n), consentPolicy.matrix);
  assert.equal(retry.status.ordinal, 2n);
  assert.deepEqual(store.projection("op").spent, actual);
  assert.deepEqual(store.projection("op").holds, exact.review.gross);
});

test("replay returns status but releasing holds never restores consent", async () => {
  const g = stagedGrant("once");
  const fresh = stagedGrant("fresh");
  const store = new InMemorySerializableStore([g, fresh], g.review.caps, clock);
  const command = request(g);
  const first = await consumeConsent(store, command, consentPolicy.matrix);
  assert.equal(first.kind, "committed");
  assert.deepEqual(await consumeConsent(store, command, consentPolicy.matrix), { kind: "replayed", status: first.status });
  assert.equal(store.history().length, 1);
  store.reconcile({ ...fixture, type: "terminal", operation: "op", key: command.idempotencyKey,
    outcome: "no-effect", actual: g.review.gross.map(row => ({ ...row, units: 0n })) });
  const before = store.history();
  const reuse = { ...request(g, 2n), idempotencyKey: "second-command" };
  await assert.rejects(consumeConsent(store, reuse, consentPolicy.matrix), /grant unavailable/);
  assert.deepEqual(store.history(), before);
  assert.deepEqual(store.projection("op").holds, []);
  assert.equal((await consumeConsent(store, request(fresh, 2n), consentPolicy.matrix)).kind, "committed");
});

async function checkExpiry(field: "operationExpiry" | "evidenceExpiry" | "sheetExpiry") {
  const g = stagedGrant(field);
  const { quote, scope, terms } = g.review;
  const deadline = 150;
  const revised = { ...scope, [field]: deadline };
  g.review = reviewQuote(quote, revised, { ...terms, sheetExpiry: revised.sheetExpiry });
  assert.equal(g.review.expires, deadline);
  const at = (now: number) => new InMemorySerializableStore([g], g.review.caps, () => ({ ...clock(), now }));
  assert.equal((await consumeConsent(at(deadline - 1), request(g), consentPolicy.matrix)).kind, "committed");
  for (const now of [deadline, deadline + 1]) {
    const store = at(now);
    await assert.rejects(consumeConsent(store, request(g), consentPolicy.matrix), /review expired or stale/);
    assert.deepEqual(store.history(), []);
    assert.equal(await store.replay(request(g).idempotencyKey), undefined);
  }
}

test("operation expiry cuts off a still-fresh quote", () => checkExpiry("operationExpiry"));
test("evidence expiry cuts off a still-fresh quote", () => checkExpiry("evidenceExpiry"));
test("sheet expiry cuts off a still-fresh quote", () => checkExpiry("sheetExpiry"));
