/** Literal F3 projection vectors from docs/frontier/fees-and-consent.md §5a A/B.
 * The total and net columns are retained as source data, not checked using a
 * newly derived oracle: FeeWaterfall has no total/net field.
 */
import type { AssetIdentity, ExactFraction, FeeWaterfall, Quote } from "../src/types.js";
import type { ConsentContext } from "../src/stubs.js";
import type { FeeSheetObservation, QuoteRequest } from "../src/interfaces.js";
import { quoteHash } from "../src/hash.js";

export type FourComponents = readonly [bigint, bigint, bigint, bigint];
type FourExact = readonly [ExactFraction, ExactFraction, ExactFraction, ExactFraction];

interface FeeVector {
  readonly id: string;
  readonly decimals: number;
  readonly gross: bigint;
  readonly total: bigint;
  readonly allocation: FourComponents;
  readonly net: bigint;
  readonly exact?: FourExact;
  readonly lpExact?: ExactFraction;
}

/** These names are test-only resolved policy identities. An implementation's
 * adapter must install the corresponding synthetic sheets from the source doc,
 * never resolve these identifiers to a live provider or production policy.
 */
export const feeVectors = {
  synthetic: true,
  common: [
    { id: "common-0", decimals: 0, gross: 0n, total: 0n, allocation: [0n, 0n, 0n, 0n], net: 0n },
    { id: "common-1", decimals: 0, gross: 1n, total: 1n, allocation: [1n, 0n, 0n, 0n], net: 0n },
    { id: "common-2", decimals: 0, gross: 2n, total: 1n, allocation: [1n, 0n, 0n, 0n], net: 1n },
    { id: "common-125", decimals: 0, gross: 125n, total: 1n, allocation: [1n, 0n, 0n, 0n], net: 124n },
    { id: "common-126", decimals: 0, gross: 126n, total: 2n, allocation: [1n, 0n, 0n, 1n], net: 124n,
      exact: [
        { numerator: 7_560n, denominator: 10_000n },
        { numerator: 378n, denominator: 10_000n },
        { numerator: 630n, denominator: 10_000n },
        { numerator: 1_512n, denominator: 10_000n },
      ] },
    { id: "common-208", decimals: 0, gross: 208n, total: 2n, allocation: [1n, 0n, 0n, 1n], net: 206n },
    { id: "common-209", decimals: 0, gross: 209n, total: 2n, allocation: [2n, 0n, 0n, 0n], net: 207n },
    { id: "common-9999", decimals: 0, gross: 9_999n, total: 80n, allocation: [60n, 3n, 5n, 12n], net: 9_919n },
    { id: "common-10000", decimals: 0, gross: 10_000n, total: 80n, allocation: [60n, 3n, 5n, 12n], net: 9_920n },
    { id: "common-10001", decimals: 0, gross: 10_001n, total: 81n, allocation: [61n, 3n, 5n, 12n], net: 9_920n },
    { id: "common-u64-max", decimals: 0, gross: 18_446_744_073_709_551_615n, total: 147_573_952_589_676_413n,
      allocation: [110_680_464_442_257_310n, 5_534_023_222_112_865n, 9_223_372_036_854_776n, 22_136_092_888_451_462n],
      net: 18_299_170_121_119_875_202n },
  ] satisfies readonly FeeVector[],
  illustrative: [
    { id: "sequential-six", decimals: 6, gross: 1_000_000_000n, total: 7_991_840n,
      allocation: [6_000_000n, 300_000n, 500_000n, 1_191_840n], net: 992_008_160n,
      lpExact: { numerator: 1_191_840n, denominator: 1n } },
    { id: "common-six", decimals: 6, gross: 1_000_000_000n, total: 8_000_000n,
      allocation: [6_000_000n, 300_000n, 500_000n, 1_200_000n], net: 992_000_000n,
      lpExact: { numerator: 1_200_000n, denominator: 1n } },
    { id: "sequential-two", decimals: 2, gross: 100_000n, total: 800n,
      allocation: [600n, 30n, 50n, 120n], net: 99_200n,
      lpExact: { numerator: 14_898n, denominator: 125n } },
  ] satisfies readonly FeeVector[],
} as const;

function asset(assetId: string, decimals = 0): AssetIdentity {
  return { chain: "synthetic-chain", assetId, decimals };
}

export function feeRequest(vector: FeeVector): QuoteRequest {
  const x = asset("X", vector.decimals);
  return {
    // Arithmetic-only probe of the documented gross basis, not a tradable quote.
    action: "buy", asset: x, recipient: "recipient-R", route: { kind: "curve", id: "synthetic-f3-fee-probe" },
    requestedAmount: { asset: x, units: vector.gross }, idempotencyKey: "synthetic-" + vector.id,
  };
}

export function feeSheet(vector: FeeVector): FeeSheetObservation {
  return { status: "observed", sheet: {
    id: vector.id.startsWith("sequential") ? "synthetic-f3-sequential-68-12" : "synthetic-f3-common-60-3-5-12",
    version: "synthetic-v1", evidenceReference: "synthetic:fees-and-consent:5a",
  } };
}

function fee(units: bigint, denomination: AssetIdentity) {
  return { amount: { asset: denomination, units }, exactUnits: { numerator: units, denominator: 1n } };
}

/** §5a Table A (gross 10,000 row) plus the clock fixture in D.
 * Local scalar consent probe only: the doc's additional eligibility, policy,
 * valid hash/block-height and live exposure checks are not representable here.
 * No provider calls and no assertion of actual signing/dispatch permission.
 * All fee categories not applicable in this synthetic projection are explicit
 * zeros; no inference from missing observations.
 */
export function clockReview(id: string): { synthetic: true; context: ConsentContext } {
  const x = asset("X");
  const quote: Quote = {
    id: "synthetic-quote-" + id, action: "transfer", asset: x, recipient: "recipient-R",
    route: { kind: "other", id: "synthetic-review-route" },
    expiry: { expiresAt: 200, freshness: { quotedAt: 100, lastValidBlockHeight: 500n } },
    minimumReceipt: { asset: x, units: 9_920n },
    totalPotentialDebit: [{ asset: x, units: 10_000n }],
    idempotencyKey: "synthetic-review-" + id,
    waterfall: {
      service: fee(60n, x), creator: fee(3n, x), restrictedSupport: fee(5n, x), venueOrLp: fee(12n, x),
      provider: fee(0n, x), gas: fee(0n, x), bridge: fee(0n, x), spreadOrImpact: fee(0n, x), financing: fee(0n, x),
    },
    costs: { actualCost: [], potentialCost: [{ asset: x, units: 80n }], recoverableReserve: [] },
    aggregateRetryBound: { maxAttempts: 2, totalPotentialDebit: [{ asset: x, units: 10_000n }] },
    cancellationConditions: "synthetic-no-dispatch-proof", recoveryConditions: "synthetic-review-only",
    payer: "payer-A",
  };
  const scope = {
    kind: "quote-review", accountId: "payer-A", action: quote.action, quoteId: quote.id,
    routeId: quote.route.id, recipient: quote.recipient, idempotencyKey: quote.idempotencyKey,
  } as const;
  return { synthetic: true, context: {
    quote, expectedScope: scope, now: 189, consent: {
      id: "synthetic-consent-" + id, quoteHash: quoteHash(quote), scope, grantedAt: 101, expiresAt: 190,
      use: { status: "unconsumed" },
    },
    attemptsUsed: 0, debitSoFar: [{ asset: x, units: 0n }], priorGateRejections: [],
  } };
}

/** §5a D standalone retry trace. The incomplete fee projection is intentional:
 * the trace does not supply fee-category allocations. It supports necessary
 * refusal checks only, not a claim that every other authorization gate passes.
 */
export function retryReview(id: string, gas: 40n | 41n): { synthetic: true; context: ConsentContext } {
  const { context } = clockReview(id);
  const x = asset("X"), g = asset("G"), y = asset("Y");
  const unknownFees: FeeWaterfall = {
    service: "unknown", creator: "unknown", restrictedSupport: "unknown", venueOrLp: "unknown",
    provider: "unknown", gas: fee(10n, g), bridge: "unknown", spreadOrImpact: "unknown", financing: "unknown",
  };
  const quote: Quote = {
    ...context.quote, action: "buy", asset: y, minimumReceipt: { asset: y, units: 1_995n },
    // Table D is one payer, not Table C's sponsorship scenario.
    totalPotentialDebit: [{ asset: x, units: 1_000n }, { asset: g, units: gas }],
    aggregateRetryBound: { maxAttempts: 2, totalPotentialDebit: [{ asset: x, units: 1_000n }, { asset: g, units: 50n }] },
    waterfall: unknownFees, costs: { actualCost: [], potentialCost: "unknown", recoverableReserve: "unknown" },
  };
  const expectedScope = { ...context.expectedScope, action: quote.action };
  if (context.consent === "unknown") throw new Error("synthetic fixture has no consent");
  return { synthetic: true, context: {
    ...context, quote, expectedScope, attemptsUsed: 1,
    debitSoFar: [{ asset: x, units: 0n }, { asset: g, units: 10n }],
    consent: { ...context.consent, scope: expectedScope, quoteHash: quoteHash(quote) },
  } };
}
