import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { isFrontierPending } from "@bark/frontier";
import { runConsentProperties } from "../src/harness.js";
import type { ConsentHarness } from "../src/harness.js";
import { computeWaterfall, consumeConsent, FakeQuoteSource, isConsentValid, quoteHash } from "../src/index.js";
import type { ConsentContext, ConsentScope, QuoteRequest } from "../src/index.js";
import { feeRequest, feeSheet, feeVectors } from "../test-kit/vectors.synthetic.js";
import { syntheticConsentRecord } from "./fixtures/consent.synthetic.js";
import { syntheticQuoteRecord } from "./fixtures/quote.synthetic.js";

function expectPending(site: "computeWaterfall" | "consumeConsent", call: () => unknown): void {
  assert.throws(call, error => {
    assert.ok(isFrontierPending(error));
    assert.equal(error.item, "F3");
    assert.equal(error.question, "Q03");
    assert.equal(error.site, "@bark/quote." + site);
    return true;
  });
}

// F3 returns no allocations. Only the synthetic reference tables have gross and net.
function checkProjection(vector: Parameters<typeof feeRequest>[0]): void {
  const request = feeRequest(vector);
  const sheet = feeSheet(vector);
  const before = structuredClone({ request, sheet });
  expectPending("computeWaterfall", () => computeWaterfall(request, sheet));
  assert.deepEqual({ request, sheet }, before, vector.id);
  assert.equal(request.requestedAmount.units, vector.gross, vector.id);
  assert.ok(vector.net >= 0n && vector.allocation.every(units => units >= 0n), vector.id);
  const paid = vector.allocation.reduce((sum, units) => sum + units, 0n);
  assert.equal(paid, vector.total, vector.id);
  assert.equal(paid + vector.net, request.requestedAmount.units, vector.id);
}

test("common waterfall vectors conserve gross through the u64 ceiling", () => {
  const rows = feeVectors.common;
  assert.deepEqual(rows.map(row => row.gross),
    [0n, 1n, 2n, 125n, 126n, 208n, 209n, 9_999n, 10_000n, 10_001n, (1n << 64n) - 1n]);
  for (const row of rows) {
    checkProjection(row);
    // Section 5a A rounds the synthetic group once.
    const excess = row.total * 10_000n - row.gross * 80n;
    assert.ok(excess >= 0n && excess < 10_000n, row.id);
    // Paying smaller remainders first puts errors over one unit apart.
    const rates = [60n, 3n, 5n, 12n];
    const errors = row.allocation.map((paid, i) => paid * 10_000n - row.gross * rates[i]);
    for (const error of errors) {
      assert.ok(error > -10_000n && error < 10_000n, row.id);
      assert.ok(errors.every(other => error - other <= 10_000n), row.id);
    }
  }
});

test("common waterfall dust moves between recipients without changing total", () => {
  const pair = feeVectors.common.filter(row => row.gross === 208n || row.gross === 209n);
  assert.deepEqual(pair.map(row => row.allocation), [[1n, 0n, 0n, 1n], [2n, 0n, 0n, 0n]]);
  assert.deepEqual(pair.map(row => row.total), [2n, 2n]);
});

test("illustrative waterfalls conserve net across distinct pool charge bases", () => {
  const rows = feeVectors.illustrative;
  assert.deepEqual(rows.map(row => row.id), ["sequential-six", "common-six", "sequential-two"]);
  for (const row of rows) {
    checkProjection(row);
    const { numerator, denominator } = row.lpExact;
    const rounding = row.allocation[3] * denominator - numerator;
    assert.ok(rounding >= 0n && rounding < denominator, row.id);
  }
  assert.deepEqual(rows.map(row => row.allocation[3]), [1_191_840n, 1_200_000n, 120n]);
});

test("waterfall stub refuses signed and oversized inputs without clamping", () => {
  const vector = feeVectors.common[0];
  for (const units of [-1n, 1n << 64n, (1n << 128n) + 1n]) {
    const request = feeRequest({ ...vector, gross: units });
    expectPending("computeWaterfall", () => computeWaterfall(request, feeSheet(vector)));
    assert.equal(request.requestedAmount.units, units);
  }
});

function expectDenied(context: ConsentContext): void {
  const before = structuredClone(context);
  assert.equal(isConsentValid(context), false);
  assert.deepEqual(context, before);
  expectPending("consumeConsent", () => consumeConsent(context));
  assert.deepEqual(context, before);
}

test("both consent stubs deny either expiry and its adjacent seconds", () => {
  const { context } = syntheticConsentRecord();
  const { consent, quote } = context;
  if (consent === "unknown") assert.fail("missing synthetic consent");
  for (const expiresAt of [consent.expiresAt, quote.expiry.expiresAt + 10]) {
    const firstExpiry = Math.min(expiresAt, quote.expiry.expiresAt);
    for (const now of [firstExpiry - 1, firstExpiry, firstExpiry + 1]) {
      expectDenied({ ...context, consent: { ...consent, expiresAt }, now });
    }
  }
});

test("rolling back time cannot revive consumed consent", () => {
  const { context } = syntheticConsentRecord();
  if (context.consent === "unknown") assert.fail("missing synthetic consent");
  const use = { status: "consumed", consumedAt: context.now } as const;
  const consumed = { ...context.consent, use };
  for (const now of [context.now + 1, context.now - 1, context.now]) {
    expectDenied({ ...context, consent: structuredClone(consumed), now });
  }
});

test("both stubs reject transplanted hashes and individually altered token fields", () => {
  const { context } = syntheticConsentRecord();
  const { consent, quote } = context;
  if (consent === "unknown") assert.fail("missing synthetic consent");
  const changed = { ...quote, minimumReceipt: { ...quote.minimumReceipt, units: quote.minimumReceipt.units + 1n } };
  const otherHash = quoteHash(changed);
  assert.notEqual(otherHash, consent.quoteHash);
  expectDenied({ ...context, consent: { ...consent, id: "synthetic-other-consent" } });
  expectDenied({ ...context, consent: { ...consent, quoteHash: otherHash } });
  expectDenied({ ...context, quote: changed });
  const changes: Partial<ConsentScope>[] = [
    { accountId: "synthetic-other-account" }, { action: "sell" }, { quoteId: "synthetic-other-quote" },
    { routeId: "synthetic-other-route" }, { recipient: "synthetic-other-recipient" },
    { idempotencyKey: "synthetic-other-request" },
  ];
  for (const change of changes) {
    expectDenied({ ...context, consent: { ...consent, scope: { ...consent.scope, ...change } } });
  }
});

const seed = 1206;

// Synthetic sessions use the review data, independently of scenario labels.
function syntheticSessions(fault?: "replay" | "revival"): ConsentHarness {
  return {
    open(review) {
      let spent = false;
      return {
        async attempt(candidate) {
          if (spent && fault !== "replay") return false;
          if (!isDeepStrictEqual({ ...candidate, now: review.now }, review)) return false;
          const { consent, quote, now, attemptsUsed, debitSoFar } = candidate;
          if (consent === "unknown" || consent.use.status !== "unconsumed") return false;
          const expiry = Math.min(consent.expiresAt, quote.expiry.expiresAt);
          if (now >= expiry && !(fault === "revival" && now === expiry + 1)) return false;
          const bound = quote.aggregateRetryBound;
          if (attemptsUsed === "unknown" || attemptsUsed >= bound.maxAttempts || debitSoFar === "unknown") return false;
          for (const debit of quote.totalPotentialDebit) {
            const prior = debitSoFar.find(item => isDeepStrictEqual(item.asset, debit.asset));
            const cap = bound.totalPotentialDebit.find(item => isDeepStrictEqual(item.asset, debit.asset));
            if (!prior || !cap || prior.units + debit.units > cap.units) return false;
          }
          spent = true;
          return true;
        },
      };
    },
  };
}

async function expectCounterexample(impl: ConsentHarness, reason: RegExp): Promise<void> {
  await assert.rejects(runConsentProperties(impl, seed), error => {
    assert.ok(error instanceof Error && error.cause instanceof Error);
    assert.match(error.message, /Counterexample: \[1n,100\]/);
    assert.match(error.cause.message, reason);
    return true;
  });
}

test("the real deny-all stub fails the harness positive control", async () => {
  // F3 cannot issue even the initial permit.
  await expectCounterexample({ open: () => ({ attempt: isConsentValid }) }, /\[positive-control\]/);
});

test("the harness accepts isolated single-use synthetic sessions", async () => {
  const sessions = syntheticSessions();
  const examples = new Set<bigint>();
  await runConsentProperties({
    open(review, scenario) {
      const { service } = review.quote.waterfall;
      if (service === "unknown") assert.fail("missing synthetic service fee");
      assert.equal(service.amount.units, 0n);
      assert.deepEqual(service.exactUnits, { numerator: 0n, denominator: 1n });
      examples.add(review.quote.totalPotentialDebit[0].units);
      return sessions.open(review, scenario);
    },
  }, seed);
  assert.ok(examples.has(1n));
  assert.ok(examples.has((1n << 60n) + 1n));
});

test("the harness detects a second permit for an identical review", async () => {
  await expectCounterexample(syntheticSessions("replay"), /\[one-use\]/);
});

test("the harness detects revival one second after expiry", async () => {
  await expectCounterexample(syntheticSessions("revival"), /\[expiry\].*consent-expired/);
});

function syntheticRequest(): QuoteRequest {
  const { action, asset, recipient, route, minimumReceipt, idempotencyKey } = structuredClone(syntheticQuoteRecord.quote);
  return { action, asset, recipient, route, requestedAmount: minimumReceipt, idempotencyKey };
}

test("fake lookup uses only the key and preserves caller terms", async () => {
  const source = new FakeQuoteSource([structuredClone(syntheticQuoteRecord)]);
  const base = syntheticRequest();
  const request: QuoteRequest = {
    ...base, action: "sell", recipient: "synthetic-other-recipient",
    route: { kind: "venue", id: "synthetic-other-route" },
    requestedAmount: { ...base.requestedAmount, units: (1n << 64n) - 1n },
  };
  const before = structuredClone(request);
  assert.deepEqual(await source.getQuote(request), { status: "synthetic", ...syntheticQuoteRecord });
  assert.deepEqual(request, before);
  const missing = { ...request, idempotencyKey: "synthetic-other-request" };
  assert.equal((await source.getQuote(missing)).status, "unavailable");
  assert.deepEqual(missing, { ...before, idempotencyKey: "synthetic-other-request" });
});

test("fake sources snapshot shared fee fractions independently", async () => {
  const record = structuredClone(syntheticQuoteRecord);
  const first = new FakeQuoteSource([record]);
  const fee = record.quote.waterfall.creator;
  if (fee === "unknown" || fee.exactUnits === "unknown") assert.fail("missing synthetic fraction");
  Object.assign(fee.exactUnits, { numerator: (1n << 100n) + 1n });
  const before = structuredClone(record);
  const second = new FakeQuoteSource([record]);
  assert.deepEqual(record, before);
  const request = syntheticRequest();
  const observed = await first.getQuote(request);
  assert.deepEqual(observed, { status: "synthetic", ...syntheticQuoteRecord });
  if (observed.status !== "synthetic") assert.fail("missing synthetic quote");
  const copy = observed.quote.waterfall.creator;
  if (copy === "unknown" || copy.exactUnits === "unknown") assert.fail("missing synthetic fraction");
  Object.assign(copy.exactUnits, { denominator: 0n });
  assert.deepEqual(await second.getQuote(request), { status: "synthetic", ...before });
  assert.deepEqual(await first.getQuote(request), { status: "synthetic", ...syntheticQuoteRecord });
  assert.deepEqual(record, before);
});
