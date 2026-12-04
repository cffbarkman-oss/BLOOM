/** Development-only abstract F3 checks. Not a fee policy or authorization gate. */
// TODO(frontier: F3) The full reviewed effect, authority and durable retry contracts require richer ports and qualified vectors.
import assert from "node:assert/strict";
import { isFrontierPending } from "@bark/frontier";
import { consumeConsent, isConsentValid } from "../src/stubs.js";
import type { computeWaterfall, ConsentContext } from "../src/stubs.js";
import type { ExactFraction, FeeAmount } from "../src/types.js";
import { feeVectors, feeRequest, feeSheet, clockReview, retryReview } from "./vectors.synthetic.js";

export interface QuoteContractImplementation {
  readonly computeWaterfall: typeof computeWaterfall;
  readonly isConsentValid: typeof isConsentValid;
  readonly consumeConsent: typeof consumeConsent;
}

export interface ContractKitResult {
  readonly id: string;
  readonly source: string;
  readonly status: "pass" | "fail" | "frontier-pending" | "vector-needed";
  readonly reason?: string;
}

const doc = "docs/frontier/fees-and-consent.md";
const categories = ["service", "creator", "restrictedSupport", "venueOrLp"] as const;

function compareExact(actual: ExactFraction | "unknown", expected: ExactFraction): void {
  assert.notEqual(actual, "unknown", "exact charge witness missing");
  if (actual === "unknown") throw new Error("exact charge witness missing");
  assert.equal(typeof actual.numerator, "bigint");
  assert.equal(typeof actual.denominator, "bigint");
  assert.ok(actual.denominator > 0n, "denominator must be positive");
  // Test-only rational equality; does not calculate a fee or derive a vector.
  assert.equal(actual.numerator * expected.denominator, expected.numerator * actual.denominator,
    "exact charge witness differs from the document");
}

function knownAmount(amount: FeeAmount): Exclude<FeeAmount, "unknown"> {
  if (amount === "unknown") throw new Error("documented category unexpectedly unknown");
  return amount;
}

/**
 * An adapter must run in an isolated synthetic domain. Resolve the synthetic
 * sheet IDs in vectors.synthetic.ts to the document's stated sheets, not
 * production data. Local scalar consent probes assume other qualified synthetic fixture facts
 * have been installed independently by the adapter (the v1 context cannot
 * represent them). These tests do not establish a durable grant, reservation,
 * valid native plan or permission for real effects.
 *
 * No unavailable-vector case is counted as passed. An ordinary error (even one
 * spelling the frontier marker) fails a positive check; untyped consumption
 * refusals cannot establish a pass either. Only the shared F3 error identity
 * or the exact legacy always-false validation stub reports frontier-pending.
 */
export function runContractKit(impl: QuoteContractImplementation): readonly ContractKitResult[] {
  const results: ContractKitResult[] = [];
  function run(id: string, section: string, check: () => void | "frontier-pending" | { readonly unresolvedRefusal: string }, missing?: string): void {
    const source = doc + " " + section;
    try {
      const status = check();
      results.push(status === "frontier-pending"
        ? { id, source, status, reason: "unchanged fail-closed F3 validation stub" }
        : status !== undefined
          ? { id, source, status: "vector-needed", reason: status.unresolvedRefusal }
          : missing === undefined
            ? { id, source, status: "pass" }
            : { id, source, status: "vector-needed", reason: missing });
    } catch (error) {
      if (isFrontierPending(error) && error.item === "F3") {
        results.push({ id, source, status: "frontier-pending", reason: error.site });
      } else {
        results.push({ id, source, status: "fail", reason: error instanceof Error ? error.message : "unexpected non-Error throw" });
      }
    }
  }
  function validate(context: ConsentContext, expected?: boolean): void | "frontier-pending" {
    const valid = impl.isConsentValid(structuredClone(context));
    if (impl.isConsentValid === isConsentValid && valid === false) return "frontier-pending";
    assert.equal(typeof valid, "boolean");
    if (expected !== undefined) assert.equal(valid, expected, "local synthetic consent decision");
  }

  // Tables A/B are copied verbatim in the synthetic vectors; the present return
  // type exposes only the four allocation columns and the exact line witness.
  for (const vector of [...feeVectors.common, ...feeVectors.illustrative]) {
    run("waterfall-" + vector.id, vector.id.startsWith("common-") && vector.id !== "common-six"
      ? "§5 #1–2; §5a A" : "§5 #1–3; §5a B", () => {
      const request = feeRequest(vector);
      const actual = impl.computeWaterfall(structuredClone(request), feeSheet(vector));
      const exact = "exact" in vector ? vector.exact : undefined;
      const lpExact = "lpExact" in vector ? vector.lpExact : undefined;
      for (const [index, category] of categories.entries()) {
        const observed = knownAmount(actual[category]);
        assert.deepEqual(observed.amount.asset, request.requestedAmount.asset, category + " denomination");
        assert.equal(observed.amount.units, vector.allocation[index], category + " payable units");
        const witness = exact?.[index] ?? (category === "venueOrLp" ? lpExact : undefined);
        if (witness !== undefined) compareExact(observed.exactUnits, witness);
      }
    });
  }

  for (const sheet of [{ status: "unknown" }, { status: "unavailable", reason: "synthetic observation unavailable" }] as const) {
    run("waterfall-sheet-" + sheet.status, "§5 #4; §5a every_category_evidence", () => {
      const actual = impl.computeWaterfall(feeRequest(feeVectors.common[8]), sheet);
      for (const category of categories) assert.equal(actual[category], "unknown", category + " has no supplied rule evidence");
    });
  }

  // All time/cap amounts are copied from §5a; changed non-economic scope fields
  // are merely local synthetic identifiers. Clock tests assert only the
  // local advisory scalar time gate, with other synthetic qualification facts
  // installed independently. Full authority/consumption is explicitly blocked.
  run("consent-clock-before-expiry", "§5 #9; §5a D clock fixture", () => validate(clockReview("clock").context, true));
  for (const now of [100, 190, 191]) {
    run("consent-clock-" + now, "§5 #9; §5a D clock fixture", () => validate({ ...clockReview("clock-" + now).context, now }, false));
  }
  run("consent-hash-mismatch", "§5 #8; §5a scope_expiry_and_revocation", () => {
    const { context } = clockReview("hash");
    if (context.consent === "unknown") throw new Error("missing synthetic consent");
    return validate({ ...context, consent: { ...context.consent, quoteHash: "synthetic-different-reviewed-digest" } }, false);
  });
  const scopeChanges = {
    accountId: "different-account", action: "sell", quoteId: "different-quote",
    routeId: "different-route", recipient: "different-recipient", idempotencyKey: "different-review",
  } as const;
  for (const [key, value] of Object.entries(scopeChanges)) {
    run("consent-scope-" + key, "§5 #8–10; §5a scope_expiry_and_revocation", () => {
      const { context } = clockReview("scope-" + key);
      return validate({ ...context, expectedScope: { ...context.expectedScope, [key]: value } }, false);
    });
  }
  run("consent-changed-recipient", "§5 #8; §5a canonical_review_and_projection", () => {
    const { context } = clockReview("recipient");
    return validate({
      ...context, quote: { ...context.quote, recipient: "different-recipient" },
      expectedScope: { ...context.expectedScope, recipient: "different-recipient" },
    }, false);
  });
  run("consent-changed-economic-terms", "§5 #8; §5a A (9,999 and 10,000 rows); scope_expiry_and_revocation", () => {
    const { context } = clockReview("economics");
    return validate({ ...context, quote: { ...context.quote, minimumReceipt: { ...context.quote.minimumReceipt, units: 9_919n } } }, false);
  });
  run("consent-consumed", "§5 #9,11; §5a D first trace", () => {
    const { context } = clockReview("consumed");
    if (context.consent === "unknown") throw new Error("missing synthetic consent");
    return validate({ ...context, consent: { ...context.consent, use: { status: "consumed", consumedAt: 189 } } }, false);
  });
  for (const key of ["consent", "attemptsUsed", "debitSoFar", "priorGateRejections"] as const) {
    run("consent-unknown-" + key, "§5 #4,10,13–14; §5a every_category_evidence; D", () => {
      const { context } = clockReview(key);
      return validate({ ...context, [key]: "unknown" }, false);
    });
  }
  run("consent-attempt-cap", "§5 #13; §5a D (two reconciled no-effects)", () =>
    validate({ ...clockReview("attempt-cap").context, attemptsUsed: 2 }, false));
  run("consent-retry-over-gas-cap", "§5 #13; §5a D (G:10+41 exceeds G:50)", () =>
    validate(retryReview("over-cap", 41n).context, false));

  run("consent-consume-expired", "§5 #9,11; §5a D clock fixture", () => {
    const context = { ...clockReview("consume-expired").context, now: 190 };
    // The v1 port has no typed denial or journal/hold observation. Do not
    // infer a successful no-effect test from arbitrary thrown exceptions.
    let result: ReturnType<typeof consumeConsent>;
    try {
      result = impl.consumeConsent(context);
    } catch (error) {
      if (isFrontierPending(error)) throw error;
      return { unresolvedRefusal: "needs typed refusal and no-effect evidence; untyped exception: " +
        (error instanceof Error ? error.message : "non-Error throw") };
    }
    assert.notEqual(result.use.status, "consumed", "expired review was consumed");
  }, "needs typed refusal and no-effect evidence; unconsumed response alone is not a durable denial");

  run("consent-consume-durable-reservation", "§5 #11; §5a D (grant and reserve first)", () => {
    // No complete reservation input or typed denial is available. Invoke only
    // the known inert stub; never request a possible effect from an implemented
    // consumption port without the qualified fixture and observable journal.
    if (impl.consumeConsent === consumeConsent) impl.consumeConsent(clockReview("consume").context);
  }, "needs complete trusted review, reservation input, typed denial and durable journal/hold observations");

  // Missing expected fractions or missing observable fields are tracked
  // explicitly. These probes report frontier-pending against the actual stub
  // but cannot turn a future implementation's returned data into a pass.
  const feeProbe = () => { impl.computeWaterfall(feeRequest(feeVectors.common[8]), feeSheet(feeVectors.common[8])); };
  const blockedFees = [
    ["waterfall-exclusive-charge-graph", "§5 #1,6; §5a native_allocation_once", "needs parent/child charge graph, source, destination, gross/net and per-asset/payer totals"],
    ["waterfall-complete-rounding-inverse", "§5 #2–3; §5a A/B", "needs remaining literal exact-fraction vectors, net/total and exact-out inverse ports; no derived values"],
    ["waterfall-branch-expense-reserve", "§5 #5,19; §5a C; creation_funding_distinct", "needs branch schedule, per-payer caps, cost, reserve and recovery-authority output"],
    ["waterfall-referral-and-ledger", "§5 #6,17; §5a native_allocation_once; final_receipt_order_and_ledger", "needs allocation lineage, segregation, finality and ledger observation ports"],
    ["waterfall-evidence-qualified-sheet", "§5 #4,18; §5a every_category_evidence; wire_integer_ingress", "needs resolved rule applicability/evidence and raw integer wire input ports"],
    ["waterfall-benchmark-and-message", "§5 #1,4–5,15; §5a B; impact_and_message_cost", "needs qualified comparable benchmark and full message fee evidence, not a FeeSheet reference only"],
  ] as const;
  for (const [id, section, reason] of blockedFees) run(id, section, feeProbe, reason);

  const blockedConsent = [
    ["consent-domain-canonical-hash", "§5 #7–8,19; §5a canonical_review_and_projection", "needs complete domain-bound reviewed payload, reference digest and effect projection"],
    ["consent-stored-review-immutable", "§5 #8; §5a scope_expiry_and_revocation", "needs independent immutable stored review and generation; scalar context alone is insufficient"],
    ["consent-height-hash-revocation", "§5 #9,16; §5a D clock fixture", "needs current qualified height/hash, authority, clock trust, evidence and policy generations"],
    ["consent-trusted-authority", "§5 #10,18; §5a market_paper_read_only", "needs account mode, trusted eligibility, principal/session role and signer evidence; not mere caller-supplied scope"],
    ["consent-linearizable-reservation", "§5 #11–12,20; §5a D; challenge_reservation_handoff_races", "needs durable grant/reservation journal, idempotency outcomes, challenge and atomic concurrency ports"],
    ["consent-retry-equality-and-ledger", "§5 #13; §5a D (G:10+40=50)", "needs complete fee-category evidence, holds, immutable operation counters and exact terminal facts; existing over-cap refusal alone cannot isolate the cap"],
    ["consent-unknown-effect-fence", "§5 #14,17; §5a D; final_receipt_order_and_ledger", "needs authoritative terminal/no-dispatch proof, possible-exposure markers, gross actuals and holds"],
    ["consent-native-outcome-limits", "§5 #15,19; §5a C; qualified_native_limit_matrix", "needs qualified non-mainnet effect evidence and per-destination/payer outcome constraints"],
    ["consent-plan-handoff-fences", "§5 #16,20; §5a durable_fault_replay", "needs fenced durable plan/exposure transitions and fault-replay observations"],
  ] as const;
  for (const [id, section, reason] of blockedConsent) run(id, section,
    () => validate(id === "consent-retry-equality-and-ledger" ? retryReview(id, 40n).context : clockReview(id).context), reason);
  return results;
}
