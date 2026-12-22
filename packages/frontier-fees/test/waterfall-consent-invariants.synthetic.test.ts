import assert from "node:assert/strict";
import test from "node:test";
import { quoteHash, type ConsentContext } from "@bark/quote";
import { consumeConsent, isConsentValid } from "../src/consent.js";
import { amount, maximum } from "../src/guard.js";
import { boundedCharge, minimumGross, networkCost, notionalWaterfall, waterfall, type FeeSheet } from "../src/waterfall.js";
import { clock, consentPolicy, fixture, grant, InMemorySerializableStore, request } from "./fixtures.synthetic.js";

const sheet: FeeSheet = {
  ...fixture, provisional: true, version: "synthetic-v1",
  stages: [
    [{ category: "service", bps: 0n }, { category: "creator", bps: 1_250n }, { category: "restrictedSupport", bps: 1_250n }],
    [{ category: "venueOrLp", bps: 5_000n }],
  ],
};
const grosses = [0n, 1n, 2n, 3n, 4n, 7n, 8n, 9n, (1n << 53n) + 1n, maximum - 1n, maximum];
const outside = { name: "RangeError", message: "outside unsigned base-unit range" };

function conserved(gross: bigint, result: ReturnType<typeof notionalWaterfall> | ReturnType<typeof waterfall>) {
  let left = gross;
  for (const { units } of result.rows) {
    assert.ok(units >= 0n && units <= left);
    left -= units;
  }
  assert.equal(result.net, left);
  assert.equal(result.total, gross - left);
}

test("notional floors leave all unallocated fractions with the payer", () => {
  for (const gross of grosses) {
    const priced = notionalWaterfall(gross, sheet);
    conserved(gross, priced);
    assert.deepEqual(priced.rows.map(r => [r.category, r.units]), [
      ["service", 0n], ["creator", gross / 8n], ["restrictedSupport", gross / 8n], ["venueOrLp", gross / 2n],
    ]);
    assert.deepEqual(priced.rows.map(r => r.exactUnits), [0n, 1_250n, 1_250n, 5_000n].map(bps =>
      ({ numerator: gross * bps, denominator: 10_000n })));
    assert.equal(priced.disclosedResidual, 0n);
  }
});

test("staged ceilings retain three eighths after both charges", () => {
  for (const gross of grosses) {
    const priced = waterfall(gross, sheet);
    conserved(gross, priced);
    const second = gross * 3n / 4n;
    assert.deepEqual(priced.rows.map(r => r.basis), [gross, gross, gross, second]);
    const [service, creator, support, venue] = priced.rows;
    assert.deepEqual([service.units, service.carry], [0n, 0n]);
    assert.equal(creator.units + support.units, gross - second);
    assert.equal(venue.units, second - second / 2n);
    assert.equal(priced.net, gross * 3n / 8n);
  }
});

test("a tied unit rotates without taxing the next stage twice", () => {
  const first = waterfall(4n, sheet);
  const next = waterfall(4n, sheet, first.carry);
  assert.deepEqual(first.rows.map(r => r.units), [0n, 1n, 0n, 2n]);
  assert.deepEqual(first.carry, { service: 0n, creator: -5_000n, restrictedSupport: 5_000n, venueOrLp: 0n });
  assert.deepEqual(next.rows.map(r => r.units), [0n, 0n, 1n, 2n]);
  assert.deepEqual(next.carry, { service: 0n, creator: 0n, restrictedSupport: 0n, venueOrLp: 0n });
  for (const priced of [first, next]) conserved(4n, priced);
});

test("common notional rejects a full aggregate across individually legal stages", () => {
  const halves = { ...sheet, stages: [[{ category: "creator", bps: 5_000n }], sheet.stages[1]] };
  assert.throws(() => notionalWaterfall(4n, halves), /stage consumes entire basis/);
  const staged = waterfall(4n, halves);
  assert.deepEqual(staged.rows.map(row => row.units), [2n, 1n]);
  conserved(4n, staged);
});

test("minimum gross separates each attainable target from its predecessor", () => {
  const last = maximum * 3n / 8n;
  for (const target of [0n, 1n, 2n, 3n, 4n, (1n << 53n) + 1n, last]) {
    const gross = minimumGross(target, sheet);
    assert.equal(gross, (target * 8n + 2n) / 3n);
    const priced = waterfall(gross, sheet);
    conserved(gross, priced);
    assert.equal(priced.net, target);
    if (target > 0n) assert.equal(waterfall(gross - 1n, sheet).net, target - 1n);
  }
  assert.throws(() => minimumGross(last + 1n, sheet), outside);
});

function reviewed(id: string, gross = 8n) {
  return grant(id, "op", gross, 40n, 8n, undefined, undefined, sheet);
}

test("a zero receipt cannot enter consent review", () => {
  const threshold = minimumGross(1n, sheet);
  assert.equal(reviewed("exact", threshold).review.quote.minimumReceipt.units, 1n);
  for (const gross of [0n, threshold - 1n]) {
    assert.throws(() => reviewed("short", gross), /missing review evidence/);
  }
});

test("unsigned amount guards reject coercion at every pricing boundary", () => {
  assert.equal(maximum, (1n << 64n) - 1n);
  assert.equal(amount(0n), 0n);
  assert.equal(amount(maximum), maximum);
  for (const bad of [-1n, maximum + 1n, 0, "1", NaN, Infinity, -Infinity] as unknown as bigint[]) {
    assert.throws(() => amount(bad), outside);
    assert.throws(() => notionalWaterfall(bad, sheet), outside);
    assert.throws(() => waterfall(bad, sheet), outside);
    assert.throws(() => minimumGross(bad, sheet), outside);
    assert.throws(() => boundedCharge(bad, 1n, 1n, 0n, 1n), outside);
    assert.throws(() => boundedCharge(1n, bad, 1n, 0n, 1n), outside);
    assert.throws(() => boundedCharge(1n, 1n, 1n, bad, 1n), outside);
    assert.throws(() => boundedCharge(1n, 1n, 1n, 0n, bad), outside);
    assert.throws(() => networkCost(bad, 1n, null), outside);
    assert.throws(() => networkCost(1n, bad, null), outside);
    assert.throws(() => networkCost(1n, 1n, bad), outside);
  }
});

test("bounded charges conserve the basis under a gross-sized cap", () => {
  for (const gross of grosses) {
    for (const rate of [0n, 1n, 7n, 8n, maximum]) {
      const fee = boundedCharge(gross, rate, 7n, 0n, gross);
      const raw = gross * rate;
      const cap = gross * 7n;
      const expected = raw > cap ? cap : raw;
      assert.deepEqual([fee.raw, fee.bounded, fee.denominator], [raw, expected, 7n]);
      assert.equal(fee.payable, gross - (cap - expected) / 7n);
      assert.ok(fee.payable >= 0n && fee.payable <= gross);
    }
  }
});

test("clamps preserve fractions just inside both bounds", () => {
  for (const [basis, bounded, payable] of [
    [13n, 14n, 2n], [14n, 14n, 2n], [15n, 15n, 3n],
    [27n, 27n, 4n], [28n, 28n, 4n], [29n, 28n, 4n],
  ]) {
    const fee = boundedCharge(basis, 1n, 7n, 2n, 4n);
    assert.deepEqual([fee.bounded, fee.payable], [bounded, payable]);
  }
  assert.throws(() => boundedCharge(8n, 1n, 7n, 4n, 3n), /invalid fee bounds/);
  for (const divisor of [0n, -1n, NaN, -Infinity] as unknown as bigint[]) {
    assert.throws(() => boundedCharge(8n, 1n, divisor, 0n, 8n), /invalid fee bounds/);
  }
  assert.throws(() => boundedCharge(8n, 1n, Infinity as unknown as bigint, 0n, 8n), TypeError);
});

test("message fee covers priority even one micro-unit above a whole", () => {
  const limit = 2_000_001n;
  assert.throws(() => networkCost(limit, 1n, 2n), /inconsistent message fee/);
  const exact = networkCost(limit, 1n, 3n);
  assert.deepEqual([exact.priority.payable, exact.gas], [3n, 3n]);
  assert.equal(networkCost(limit, 1n, null).gas, "unknown");
  assert.equal(networkCost(limit, 0n, 0n).gas, 0n);
});

test("priority exceeding u64 by one cannot hide behind the cap", () => {
  assert.equal(networkCost(1_000_000n, maximum, maximum).priority.payable, maximum);
  assert.throws(() => networkCost(2_000_000n, 1n << 63n, maximum), /priority overflow/);
});

function advisory(g = reviewed("advisory")) {
  const quote = { ...g.review.quote, aggregateRetryBound: g.review.quote.aggregateRetryBound! };
  const expectedScope = {
    kind: "quote-review", action: quote.action, accountId: g.review.scope.account, quoteId: quote.id,
    routeId: quote.route.id, recipient: quote.recipient, idempotencyKey: quote.idempotencyKey,
  } as const;
  return {
    quote, expectedScope, now: clock().now, attemptsUsed: 0, priorGateRejections: [],
    debitSoFar: quote.totalPotentialDebit.map(row => ({ ...row, units: 0n })),
    consent: { id: g.id, quoteHash: quoteHash(quote), scope: expectedScope, grantedAt: g.grantedAt,
      expiresAt: g.expires, use: { status: "unconsumed" } },
  } satisfies ConsentContext;
}

test("advisory consent starts at grant and stops at either deadline", () => {
  const ctx = advisory();
  const start = ctx.consent.grantedAt;
  assert.equal(isConsentValid({ ...ctx, now: start - 1 }), false);
  assert.equal(isConsentValid({ ...ctx, now: start }), true);
  const quoteEnd = ctx.quote.expiry.expiresAt;
  for (const expiresAt of [ctx.consent.expiresAt, quoteEnd + 1]) {
    const consent = { ...ctx.consent, expiresAt };
    const end = Math.min(expiresAt, quoteEnd);
    assert.equal(isConsentValid({ ...ctx, consent, now: end - 1 }), true);
    assert.equal(isConsentValid({ ...ctx, consent, now: end }), false);
  }
});

test("advisory validity rejects consumed, unknown and rebound consent", () => {
  const ctx = advisory();
  const { consent, expectedScope } = ctx;
  assert.equal(isConsentValid(ctx), true);
  assert.equal(isConsentValid({ ...ctx, consent: { ...consent, use: { status: "consumed", consumedAt: ctx.now } } }), false);
  for (const field of ["consent", "priorGateRejections", "attemptsUsed", "debitSoFar"] as const) {
    assert.equal(isConsentValid({ ...ctx, [field]: "unknown" }), false, field);
  }
  const changed = { ...expectedScope, recipient: "other" };
  assert.equal(isConsentValid({ ...ctx, consent: { ...consent, scope: changed } }), false);
  assert.equal(isConsentValid({ ...ctx, expectedScope: changed, consent: { ...consent, scope: changed } }), false);
  assert.equal(isConsentValid({ ...ctx, quote: { ...ctx.quote, cancellationConditions: "changed" } }), false);
});

test("invalid clocks and counters cannot be coerced into consent", () => {
  const ctx = advisory();
  assert.equal(isConsentValid(ctx), true);
  for (const value of [NaN, Infinity, -Infinity, 101.5, "150"] as unknown as number[]) {
    assert.equal(isConsentValid({ ...ctx, now: value }), false);
    assert.equal(isConsentValid({ ...ctx, consent: { ...ctx.consent, grantedAt: value } }), false);
    assert.equal(isConsentValid({ ...ctx, now: 101, consent: { ...ctx.consent, expiresAt: value } }), false);
  }
  for (const attemptsUsed of [-1, 0.5, NaN, Infinity, "0"] as unknown as number[]) {
    assert.equal(isConsentValid({ ...ctx, attemptsUsed }), false);
  }
});

test("last retry needs exact independent debit headroom per asset", () => {
  const ctx = advisory();
  const [input, gas] = ctx.debitSoFar;
  const spent = { ...gas, units: 10n };
  const retry = { ...ctx, attemptsUsed: 1, debitSoFar: [spent, input] };
  assert.equal(isConsentValid(retry), true);
  assert.equal(isConsentValid({ ...retry, attemptsUsed: 2 }), false);
  for (const units of [11n, -1n, "10", 10, NaN] as unknown as bigint[]) {
    assert.equal(isConsentValid({ ...retry, debitSoFar: [{ ...spent, units }, input] }), false);
  }
  for (const debitSoFar of [[input], [input, input], [gas, { ...input, units: 1n }]]) {
    assert.equal(isConsentValid({ ...retry, debitSoFar }), false);
  }
});

test("reservation and advisory consent agree at both grant boundaries", async () => {
  const g = reviewed("boundary");
  const ctx = advisory(g);
  const command = request(g);
  for (const now of [g.grantedAt - 1, g.grantedAt, g.expires - 1, g.expires, g.expires + 1]) {
    const store = new InMemorySerializableStore([g], g.review.caps, () => ({ ...clock(), now }));
    const eligible = now >= g.grantedAt && now < g.expires;
    assert.equal(isConsentValid({ ...ctx, now }), eligible);
    const result = consumeConsent(store, command, consentPolicy.matrix);
    if (eligible) {
      assert.equal((await result).kind, "committed");
      assert.deepEqual(store.projection(command.operation).holds, g.review.gross);
    } else {
      await assert.rejects(result, /review expired or stale/);
      assert.deepEqual(store.history(), []);
      assert.equal(await store.replay(command.idempotencyKey), undefined);
    }
  }
});

test("invalid clock samples cannot spend or poison a grant", async () => {
  const g = reviewed("clock");
  const command = request(g);
  let sample = clock();
  const store = new InMemorySerializableStore([g], g.review.caps, () => sample);
  for (const now of [NaN, Infinity, -Infinity, 150.5, "150"] as unknown as number[]) {
    sample = { ...clock(), now };
    await assert.rejects(consumeConsent(store, command, consentPolicy.matrix), /untrusted clock or rollback/);
    assert.deepEqual(store.history(), []);
  }
  sample = clock();
  assert.equal((await consumeConsent(store, command, consentPolicy.matrix)).kind, "committed");
});

test("simultaneous duplicates yield one hold and one replayed status", async () => {
  const g = reviewed("race");
  const store = new InMemorySerializableStore([g], g.review.caps, clock);
  const command = request(g);
  const submit = () => consumeConsent(store, command, consentPolicy.matrix);
  const results = await Promise.all([submit(), submit()]);
  assert.deepEqual(results.map(r => r.kind).sort(), ["committed", "replayed"]);
  assert.deepEqual(results[0].status, results[1].status);
  assert.equal(results[0].status.ordinal, 1n);
  assert.equal(store.history().length, 1);
  assert.deepEqual(store.projection(command.operation).holds, g.review.gross);
});

test("replay binds native version types and refuses a second command", async () => {
  const g = reviewed("replay");
  const store = new InMemorySerializableStore([g], g.review.caps, clock);
  const command = request(g);
  const first = await consumeConsent(store, command, consentPolicy.matrix);
  assert.equal(first.kind, "committed");
  const before = store.history();
  const changed = { ...command, operationVersion: "0" as unknown as bigint };
  await assert.rejects(consumeConsent(store, changed, consentPolicy.matrix), /idempotency conflict/);
  const reuse = { ...command, idempotencyKey: "another-command" };
  await assert.rejects(consumeConsent(store, reuse, consentPolicy.matrix), /grant unavailable/);
  assert.equal(await store.replay(reuse.idempotencyKey), undefined);
  assert.deepEqual(await consumeConsent(store, command, consentPolicy.matrix), { kind: "replayed", status: first.status });
  assert.deepEqual(store.history(), before);
});
