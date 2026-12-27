import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { assertGatesPass, evaluateGates, GateRejectionError, type GateContext, type GateName } from "../src/gates.js";
import {
  DEFAULT_POLICY, MAX_PRIORITY_PLUS_TIP_LAMPORTS, WARN_PRIORITY_PLUS_TIP_LAMPORTS, parsePolicy,
} from "../src/policy.js";
import {
  FreshConsentRequiredError, isTerminal, OrderReconciler, OrderStateError, type OrderState,
} from "../src/order-state.js";

// Synthetic amounts above Number.MAX_SAFE_INTEGER distinguish adjacent lamports.
const size = 9_007_199_254_740_992n;
const cap = BigInt(MAX_PRIORITY_PLUS_TIP_LAMPORTS);
const boundary: GateContext = {
  now: 110, quoteReceivedAt: 100, maxQuoteAgeSeconds: 10,
  currentBlockHeight: 50, lastValidBlockHeight: 50,
  expectedOutLamports: size + 1n, minOutLamports: size + 1n,
  feeLamports: cap, maxFeeLamports: cap,
  sizeLamports: size, maxSizeLamports: size,
  balanceLamports: size + cap, requiredLamports: size + cap,
};

function denied(change: Partial<GateContext>, ...expected: GateName[]) {
  const context = { ...boundary, ...change };
  const reasons = evaluateGates(context);
  assert.deepEqual(reasons.map(reason => reason.gate).sort(), expected.sort());
  assert.throws(() => assertGatesPass(context), (error: unknown) => {
    assert.ok(error instanceof GateRejectionError);
    assert.deepEqual(error.rejections, reasons);
    return true;
  });
}

function closed(book: OrderReconciler, state: OrderState) {
  const before = book.get("order");
  assert.equal(before?.state, state);
  assert.equal(isTerminal(state), true);
  assert.deepEqual(book.inFlight(), []);
  assert.throws(() => book.markSigned("order", "synthetic-second", 20), OrderStateError);
  assert.throws(() => book.markHandedToWallet("order", 20), OrderStateError);
  assert.throws(() => book.markSubmitted("order", 20), OrderStateError);
  assert.throws(() => book.markRejected("order", "late", 20), OrderStateError);
  assert.throws(() => book.register({ requestId: "order", lastValidBlockHeight: 60n, now: 20 }), OrderStateError);
  assert.deepEqual(book.expireStale(55n, 21), []);
  assert.deepEqual(book.get("order"), before);
}

function quoted() {
  const book = new OrderReconciler();
  book.register({ requestId: "order", lastValidBlockHeight: 50n, now: 1 });
  return book;
}

function costWarning(total: string) {
  return "priority fee plus tip is " + total + " SOL per transaction, above 0.001 SOL";
}

// Recovery needs the explicit test profile. Keep it local to a worker.
function consentScenario() {
  const book = new OrderReconciler();
  const recoveryTerms = { payer: "synthetic-payer", destination: "synthetic-target", startSlot: 40, remainingQuantity: size };
  const quote = { lastValidBlockHeight: 60n, recoveryTerms };
  book.register({ ...quote, requestId: "order", lastValidBlockHeight: 50n, now: 1 });
  book.markSigned("order", "synthetic-original", 2);
  book.markSubmitted("order", 3);
  book.applyChainStatus("order", null, 51n, 4);
  const old = book.register({ ...quote, requestId: "old", now: 5 });
  const evidence = {
    synthetic: true, profile: "test", signature: "synthetic-original", commitment: "finalized",
    slot: 55, historyFromSlot: 40, blockHeight: 51n, status: null,
    payer: recoveryTerms.payer, destination: recoveryTerms.destination, matchingDebit: false, matchingCredit: false,
  };
  assert.throws(() => book.reconcileAbsence("order", { ...evidence, blockHeight: 50n }, 6), OrderStateError);
  assert.throws(() => book.requestFreshConsent("order", size, 100, 7), OrderStateError);
  book.reconcileAbsence("order", evidence, 8);
  closed(book, "reconciled-absent");

  assert.throws(() => book.markSigned("old", "synthetic-old", 22), FreshConsentRequiredError);
  assert.throws(() => book.markHandedToWallet("old", 22), FreshConsentRequiredError);
  assert.deepEqual(book.get("old"), old);
  const retry = { ...quote, requestId: "retry" };
  assert.throws(() => book.register({ ...retry, now: 22 }), FreshConsentRequiredError);
  const first = book.requestFreshConsent("order", size + 1n, 100, 23);
  const review = book.requestFreshConsent("order", size, 100, 24);
  assert.throws(() => book.confirmFreshConsent("order", first.consentId, 25), OrderStateError);
  const replaces = { requestId: "order", consentId: review.consentId, currentCost: size };
  assert.throws(() => book.register({ ...retry, replaces, now: 26 }), FreshConsentRequiredError);
  const confirmed = book.confirmFreshConsent("order", review.consentId, 27);
  assert.deepEqual(confirmed.consentReceipt, { consentId: review.consentId, currentCost: size.toString(), expiresAt: 100 });

  const replacement = { ...retry, replaces, now: 30 };
  for (const change of [
    { replaces: { ...replaces, currentCost: size + 1n } },
    { replaces: { ...replaces, consentId: first.consentId } },
    { recoveryTerms: { ...recoveryTerms, remainingQuantity: size + 1n } },
    { recoveryTerms: { ...recoveryTerms, destination: "elsewhere" } },
    { recoveryTerms: { ...recoveryTerms, payer: "other" } },
  ]) {
    assert.throws(() => book.register({ ...replacement, ...change }), FreshConsentRequiredError);
    assert.equal(book.get("retry"), null);
  }
  assert.throws(() => book.register({ ...replacement, now: 100 }), FreshConsentRequiredError);
  assert.equal(book.get("retry"), null);
  const refreshed = book.requestFreshConsent("order", size + 1n, 200, 101);
  book.confirmFreshConsent("order", refreshed.consentId, 102);
  const repriced = {
    ...retry, now: 199,
    replaces: { requestId: "order", consentId: refreshed.consentId, currentCost: size + 1n },
  };
  assert.equal(book.register(repriced).state, "quoted");
  const duplicate = { ...repriced, requestId: "duplicate" };
  assert.throws(() => book.register(duplicate), FreshConsentRequiredError);
  book.markSigned("retry", "synthetic-retry", 199);
  assert.throws(() => book.register(duplicate), FreshConsentRequiredError);
  assert.equal(book.get("duplicate"), null);

  // Later positive evidence contradicts absence and blocks an already signed retry.
  const incident = book.applyChainStatus("order", { slot: 49, confirmationStatus: "finalized", err: null }, 61n, 201);
  assert.equal(incident.state, "landed");
  assert.equal(incident.contradiction?.replacement, "retry");
  assert.throws(() => book.markSubmitted("retry", 202), OrderStateError);
  assert.equal(book.get("retry")?.state, "signed");
}

if (!isMainThread) {
  consentScenario();
  parentPort!.postMessage("consent checked");
} else {

test("default policy budgets one million lamports each for priority and tip", () => {
  assert.deepEqual(DEFAULT_POLICY, { priorityFeeSol: 0.001, bribeSol: 0.001, slippageBps: 50, mev: "reduced" });
  assert.deepEqual(parsePolicy(), {
    policy: DEFAULT_POLICY,
    lamports: { priorityFee: 1_000_000, bribe: 1_000_000 },
    warnings: [costWarning("0.002")],
  });
});

test("split costs warn only above the exact threshold", () => {
  assert.equal(WARN_PRIORITY_PLUS_TIP_LAMPORTS, 1_000_000);
  for (const [bribe, total] of [[599_999, null], [600_000, null], [600_001, "0.001000001"]] as const) {
    const result = parsePolicy({ priorityFeeSol: 0.0004, bribeSol: bribe / 1_000_000_000 });
    assert.deepEqual(result.lamports, { priorityFee: 400_000, bribe });
    assert.deepEqual(result.warnings, total ? [costWarning(total)] : []);
  }
});

test("policy and pre-trade gates agree at the inclusive cap", () => {
  assert.equal(MAX_PRIORITY_PLUS_TIP_LAMPORTS, 10_000_000);
  for (const mev of ["off", "reduced", "secure"] as const) {
    for (const bribe of [3_999_999, 4_000_000]) {
      const result = parsePolicy({ mev, priorityFeeSol: 0.006, bribeSol: bribe / 1_000_000_000 });
      assert.deepEqual(result.lamports, { priorityFee: 6_000_000, bribe });
      assert.deepEqual(result.warnings.filter(warning => warning.startsWith("priority fee plus tip")),
        [costWarning(bribe === 4_000_000 ? "0.01" : "0.009999999")]);
      const feeLamports = BigInt(result.lamports.priorityFee) + BigInt(result.lamports.bribe);
      const context = { ...boundary, feeLamports };
      assert.deepEqual(evaluateGates(context), []);
      assert.doesNotThrow(() => assertGatesPass(context));
    }
  }
});

test("one excess lamport in either component refuses every MEV mode", () => {
  for (const mev of ["off", "reduced", "secure"] as const) {
    for (const [priority, tip] of [[6_000_000, 4_000_001], [6_000_001, 4_000_000], [0, 10_000_001], [10_000_001, 0]]) {
      assert.throws(() => parsePolicy({ mev, priorityFeeSol: priority / 1_000_000_000, bribeSol: tip / 1_000_000_000 }),
        { name: "RangeError", message: /priorityFeeSol plus bribeSol .*at most 0\.01 SOL/ });
      denied({ feeLamports: BigInt(priority) + BigInt(tip), balanceLamports: size + cap + 1n }, "fee-above-limit");
    }
  }
});

test("a missing cost component still consumes its default allowance", () => {
  for (const field of ["priorityFeeSol", "bribeSol"]) {
    assert.throws(() => parsePolicy({ [field]: 0.009000001 }), /priorityFeeSol plus bribeSol/);
    assert.throws(() => parsePolicy({ [field]: 0.0090000001 }), /whole number of lamports/);
    for (const value of [-1, NaN, Infinity, "0"]) {
      assert.throws(() => parsePolicy({ [field]: value }), /non-negative number/);
    }
  }
});

test("stale or impossible quote ages refuse submission", () => {
  for (const now of [111, 99, NaN, 110.5]) denied({ now }, "quote-stale");
  denied({ maxQuoteAgeSeconds: -1 }, "quote-stale");
});

test("expired or unverifiable block heights refuse submission", () => {
  for (const currentBlockHeight of [51, -1, Infinity, 49.5]) denied({ currentBlockHeight }, "blockhash-expired");
  denied({ lastValidBlockHeight: Number.MAX_SAFE_INTEGER + 1 }, "blockhash-expired");
});

test("one lamport below the output floor fails slippage", () => {
  denied({ expectedOutLamports: size }, "slippage");
});

test("zero and oversize inputs fail distinct gates", () => {
  denied({ sizeLamports: 0n }, "amount-not-positive");
  denied({ sizeLamports: size + 1n, balanceLamports: size + cap + 1n }, "size-above-limit");
});

test("balance covers the greater of stated and derived requirements", () => {
  denied({ requiredLamports: 0n, balanceLamports: size + cap - 1n }, "insufficient-balance");
  denied({ requiredLamports: size + cap + 1n }, "insufficient-balance");
});

test("missing amounts close every dependent gate", () => {
  const missing: [keyof GateContext, ...GateName[]][] = [
    ["feeLamports", "fee-above-limit", "insufficient-balance"],
    ["sizeLamports", "amount-not-positive", "insufficient-balance"],
    ["balanceLamports", "insufficient-balance"], ["requiredLamports", "insufficient-balance"],
    ["expectedOutLamports", "slippage"], ["minOutLamports", "slippage"],
    ["maxSizeLamports", "size-above-limit"], ["maxFeeLamports", "fee-above-limit"],
  ];
  for (const [field, ...gates] of missing) {
    for (const value of [undefined, -1n, 0]) denied({ [field]: value }, ...gates);
  }
});

test("one refusal reports all concurrent breaches", () => {
  denied({ now: 111, currentBlockHeight: 51, expectedOutLamports: size, feeLamports: cap + 1n, sizeLamports: size + 1n },
    "quote-stale", "blockhash-expired", "slippage", "fee-above-limit", "size-above-limit", "insufficient-balance");
});

test("unsigned expiry is strictly past the last valid height", () => {
  const book = quoted();
  assert.deepEqual(book.expireStale(50n, 2), []);
  assert.equal(book.get("order")?.state, "quoted");
  assert.deepEqual(book.expireStale(51n, 3).map(row => row.requestId), ["order"]);
  closed(book, "expired");
});

test("only an unsigned refusal closes immediately", () => {
  const book = quoted();
  assert.throws(() => book.markSubmitted("order", 2), OrderStateError);
  book.markRejected("order", "declined", 3);
  closed(book, "rejected");
  const signed = quoted();
  signed.markSigned("order", "synthetic-signed", 2);
  signed.markRejected("order", "refused", 3);
  assert.equal(signed.get("order")?.state, "unknown-pending-reconciliation");
  assert.equal(signed.inFlight()[0]?.replaceable, false);
  assert.throws(() => signed.markSubmitted("order", 4), OrderStateError);
});

test("missing evidence holds a submission until finality", () => {
  for (const err of [null, "synthetic-revert"]) {
    const book = quoted();
    book.markSigned("order", "synthetic-signed", 2);
    book.markSubmitted("order", 3);
    assert.throws(() => book.markSubmitted("order", 4), OrderStateError);
    assert.throws(() => book.markRejected("order", "late", 4), OrderStateError);
    const held = book.applyChainStatus("order", null, 51n, 5);
    assert.equal(held.state, "unknown-pending-reconciliation");
    assert.deepEqual(book.inFlight(), [held]);
    const status = { slot: 49, err };
    const pending = book.applyChainStatus("order", { ...status, confirmationStatus: "confirmed" }, 52n, 6);
    assert.equal(pending.state, "pending");
    assert.throws(() => book.markSubmitted("order", 7), OrderStateError);
    const final = book.applyChainStatus("order", { ...status, confirmationStatus: "finalized" }, 53n, 8);
    const outcome = err === null ? "landed" : "failed";
    assert.equal(final.error, err);
    assert.deepEqual(final.history.map(step => [step.state, step.at]), [
      ["quoted", 1], ["signed", 2], ["submitted", 3], ["unknown-pending-reconciliation", 5], ["pending", 6], [outcome, 8],
    ]);
    for (const step of final.history.slice(0, -1)) assert.equal(isTerminal(step.state), false);
    const opposite = { slot: 50, err: err === null ? "synthetic-revert" : null, confirmationStatus: "finalized" } as const;
    assert.deepEqual(book.applyChainStatus("order", opposite, 54n, 9), final);
    closed(book, outcome);
  }
});

test("fresh consent binds one replacement to exact terms before expiry", async () => {
  const worker = new Worker(new URL(import.meta.url), { env: { BARK_FRONTIER_PROFILE: "test" } });
  const messages: unknown[] = [];
  worker.on("message", value => messages.push(value));
  assert.deepEqual(await once(worker, "exit"), [0]);
  assert.deepEqual(messages, ["consent checked"]);
});

}
