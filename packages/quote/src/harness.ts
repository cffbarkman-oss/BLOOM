/** Development-only conformance checks. Never import this module in a trading path. */
// TODO(frontier: F3) Real atomic consent/store adapter and full qualification remain pending.
import fc from "fast-check";
import { quoteHash } from "./hash.js";
import type { ConsentContext } from "./stubs.js";
import type { AssetIdentity, Consent, ConsentScope, Quote } from "./types.js";

/**
 * Each open creates an isolated synthetic review and attempt history. The adapter
 * must retain state across attempts in that session (including replay). Report
 * true only for a NEW reservation/permit, not an idempotent status response.
 * The scenario label is diagnostic metadata, not an input to the authorization gate.
 */
export interface ConsentHarness {
  open(reviewed: ConsentContext, scenario: { readonly synthetic: true; readonly name: string }): ConsentHarnessSession | Promise<ConsentHarnessSession>;
}

export interface ConsentHarnessSession {
  attempt(context: ConsentContext): boolean | Promise<boolean>;
}

function check(condition: boolean, property: string, detail: string): asserts condition {
  if (!condition) throw new Error("consent property [" + property + "]: " + detail);
}

function syntheticReview(units: bigint, time: number): ConsentContext {
  const asset: AssetIdentity = { chain: "synthetic-chain", assetId: "synthetic-token", decimals: 6 };
  const debit: AssetIdentity = { ...asset, assetId: "synthetic-quote-asset" };
  const gas: AssetIdentity = { ...asset, assetId: "synthetic-gas" };
  // Explicit synthetic amounts, not an approved fee sheet or provider forecast.
  const zero = { amount: { asset: debit, units: 0n }, exactUnits: { numerator: 0n, denominator: 1n } };
  const quote: Quote = {
    id: "synthetic-quote", action: "buy", asset, recipient: "synthetic-recipient",
    route: { kind: "curve", id: "synthetic-route" },
    expiry: { expiresAt: time + 20, freshness: { quotedAt: time, lastValidBlockHeight: 300n } },
    minimumReceipt: { asset, units: 5n },
    totalPotentialDebit: [{ asset: debit, units }, { asset: gas, units: 2n }],
    aggregateRetryBound: {
      maxAttempts: 2, totalPotentialDebit: [{ asset: debit, units: 3n * units }, { asset: gas, units: 6n }],
    },
    idempotencyKey: "synthetic-request",
    waterfall: {
      service: zero, creator: zero, restrictedSupport: zero, venueOrLp: zero, provider: zero,
      gas: { amount: { asset: gas, units: 2n }, exactUnits: { numerator: 2n, denominator: 1n } },
      bridge: zero, spreadOrImpact: zero, financing: zero,
    },
    costs: { actualCost: [], potentialCost: [{ asset: gas, units: 2n }], recoverableReserve: [] },
    cancellationConditions: "synthetic cancellation", recoveryConditions: "synthetic recovery",
  };
  const scope: ConsentScope = {
    kind: "quote-review", accountId: "synthetic-account", action: quote.action,
    quoteId: quote.id, routeId: quote.route.id, recipient: quote.recipient, idempotencyKey: quote.idempotencyKey,
  };
  const consent: Consent = {
    id: "synthetic-consent", quoteHash: quoteHash(quote), scope,
    grantedAt: time, expiresAt: time + 10, use: { status: "unconsumed" },
  };
  return { quote, consent, expectedScope: scope, now: time + 1, attemptsUsed: 0,
    debitSoFar: [{ asset: debit, units: 0n }, { asset: gas, units: 0n }], priorGateRejections: [] };
}

/**
 * F3 safety properties on a bounded, explicitly synthetic test domain. Uses
 * independent scenario expectations, not a fee/cap/consent implementation.
 * Each case starts with a fresh session, except the single-use replay case.
 * A deny-all implementation fails positive controls. No live authority is tested.
 */
export async function runConsentProperties(impl: ConsentHarness, seed: number): Promise<void> {
  check(Number.isSafeInteger(seed), "test-domain", "integer seed required");
  await fc.assert(fc.asyncProperty(
    fc.bigInt({ min: 1n, max: 2n ** 64n }),
    fc.integer({ min: 100, max: 100_000 }),
    async (units, time) => {
      const review = syntheticReview(units, time);
      const consent = review.consent;
      if (consent === "unknown") throw new Error("invalid synthetic fixture");
      const session = (name: string, initial = review) => impl.open(structuredClone(initial), { synthetic: true, name });
      const probe = async (property: string, name: string, candidate: ConsentContext,
        expected: boolean, initial = review): Promise<void> => {
        const run = await session(name, initial);
        const result = await run.attempt(structuredClone(candidate));
        check(result === expected, property, name + ": expected " + (expected ? "new permit" : "no new permit"));
      };

      const once = await session("one-use");
      check(await once.attempt(structuredClone(review)) === true, "positive-control", "fresh synthetic review should admit");
      check(await once.attempt(structuredClone(review)) === false, "one-use", "replayed original review yielded another permit");

      await probe("quote-hash", "wrong-hash", { ...review, consent: { ...consent, quoteHash: "synthetic-wrong-digest" } }, false);
      const scopeChanges: Partial<ConsentScope>[] = [
        { accountId: "another-account" }, { action: "sell" }, { quoteId: "another-quote" },
        { routeId: "another-route" }, { recipient: "another-recipient" }, { idempotencyKey: "another-request" },
      ];
      for (const change of scopeChanges) {
        await probe("scope", "scope-" + Object.keys(change)[0], {
          ...review, expectedScope: { ...review.expectedScope, ...change },
        }, false);
      }
      await probe("expiry", "before-consent-expiry", { ...review, now: consent.expiresAt - 1 }, true);
      for (const now of [consent.expiresAt, consent.expiresAt + 1]) {
        await probe("expiry", "consent-expired", { ...review, now }, false);
      }
      const shortQuote = { ...review.quote, expiry: { ...review.quote.expiry, expiresAt: time + 5 } };
      const shortReview = { ...review, quote: shortQuote, consent: { ...consent, quoteHash: quoteHash(shortQuote) } };
      await probe("expiry", "before-quote-expiry", { ...shortReview, now: time + 4 }, true, shortReview);
      for (const now of [time + 5, time + 6]) {
        await probe("expiry", "quote-expired", { ...shortReview, now }, false, shortReview);
      }

      const changedRecipient = { ...review.quote, recipient: "changed-recipient" };
      const recipientScope = { ...review.expectedScope, recipient: changedRecipient.recipient };
      await probe("recipient-change", "recipient-changed", {
        ...review, quote: changedRecipient, expectedScope: recipientScope,
      }, false);
      // Rewriting a presented hash/scope is not a fresh stored review.
      await probe("recipient-change", "recipient-rehashed", {
        ...review, quote: changedRecipient, expectedScope: recipientScope,
        consent: { ...consent, quoteHash: quoteHash(changedRecipient), scope: recipientScope },
      }, false);
      // Even an improved minimum receipt needs a new review (F3 invariant 8).
      for (const minimum of [4n, 6n]) {
        const quote = { ...review.quote, minimumReceipt: { ...review.quote.minimumReceipt, units: minimum } };
        await probe("economics-change", "economics-changed", { ...review, quote }, false);
        await probe("economics-change", "economics-rehashed", {
          ...review, quote, consent: { ...consent, quoteHash: quoteHash(quote) },
        }, false);
      }

      // Fresh consent on the same operation, with explicit prior spend facts.
      // Test exact bound and +1 separately for each dimension; no selected live retry policy.
      const debitSoFar = [
        { asset: review.quote.totalPotentialDebit[0].asset, units: 2n * units },
        { asset: review.quote.totalPotentialDebit[1].asset, units: 4n },
      ];
      const retry: ConsentContext = { ...review, attemptsUsed: 1, debitSoFar };
      await probe("retry-bound", "retry-equal", retry, true, retry);
      const tooMany = { ...retry, attemptsUsed: 2 };
      await probe("retry-bound", "retry-attempts", tooMany, false, tooMany);
      const unknownAttempts = { ...retry, attemptsUsed: "unknown" } as const;
      const unknownDebit = { ...retry, debitSoFar: "unknown" } as const;
      await probe("retry-bound", "retry-unknown-attempts", unknownAttempts, false, unknownAttempts);
      await probe("retry-bound", "retry-unknown-debit", unknownDebit, false, unknownDebit);
      for (const index of [0, 1]) {
        const over = { ...retry, debitSoFar: debitSoFar.map((amount, i) => i === index ? { ...amount, units: amount.units + 1n } : amount) };
        await probe("retry-bound", "retry-debit-" + index, over, false, over);
      }
    },
  ), { seed, numRuns: 100, examples: [[1n, 100], [2n ** 60n + 1n, 1_000]] });
}
