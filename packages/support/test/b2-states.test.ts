import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inMemoryCaseRepository } from "../src/index.js";
import type { Case, CaseRepository } from "../src/index.js";
import { B2_STEP_LABELS, OUTCOME_UNKNOWN, b2View } from "../src/b2-states.js";
import type { B2OrderSource, B2View, HeightReading, HistoryReading } from "../src/b2-states.js";
import { openOrderCase } from "../src/openers.js";

// Execution's recovery terms and absence proofs run only in the synthetic test profile (owner decision N1).
process.env.BARK_FRONTIER_PROFILE = "test";

// Real execution records prove the structural input type matches the package that writes them.
// Loaded from the built package by URL: support declares no dependency on @bark/execution.
interface Terms { payer: string; destination: string; startSlot: number; remainingQuantity: bigint }
interface Reconciler {
  register(input: { requestId: string; lastValidBlockHeight: bigint; recoveryTerms?: Terms; now?: number }): B2OrderSource;
  markHandedToWallet(requestId: string, now?: number, message?: Uint8Array): B2OrderSource;
  markSigned(requestId: string, signature: string, now?: number): B2OrderSource;
  markSubmitted(requestId: string, now?: number): B2OrderSource;
  applyChainStatus(requestId: string, status: { slot: number; err: unknown; confirmationStatus: string } | null,
    height: bigint, now?: number): B2OrderSource;
  expireStale(height: bigint, now?: number): B2OrderSource[];
  reconcileAbsence(requestId: string, evidence: Readonly<Record<string, unknown>>, now?: number): B2OrderSource;
  requestFreshConsent(requestId: string, currentCost: bigint, expiresAt: number, now?: number): { consentId: string };
  confirmFreshConsent(requestId: string, consentId: string, now?: number): B2OrderSource;
  get(requestId: string): B2OrderSource | null;
}
const execution = await import(new URL("../../../execution/dist/src/order-state.js", import.meta.url).href) as {
  OrderReconciler: new () => Reconciler;
};
const executionRecord = await import(new URL("../../../execution/dist/src/order-record.js", import.meta.url).href) as {
  WALLET_HANDOFF_NOTE: string;
};

const EXPIRY = 100n;
const TERMS: Terms = { payer: "payer-1", destination: "destination-1", startSlot: 2, remainingQuantity: 9007199254740993n };
const SIGNATURE = "sig-held-order";
/** The evidence reconcileAbsence accepts for the held order: one finalized bank past its height. */
const PROOF = {
  synthetic: true, profile: "test", signature: SIGNATURE, commitment: "finalized", slot: 9, blockHeight: EXPIRY + 1n,
  status: null, historyFromSlot: 2, payer: TERMS.payer, destination: TERMS.destination, matchingDebit: false, matchingCredit: false,
} as const;
const HANDOFF: [string, string] = ["quoted", "handed to a wallet; awaiting its answer"];

type ObservedHeight = Extract<HeightReading, { state: "observed" }>;
type ObservedHistory = Extract<HistoryReading, { state: "observed" }>;

/** The same evidence as the two readings support links: proof A (height) and proof B (history). */
function readings(evidence: Readonly<Record<string, unknown>> = PROOF): { height: ObservedHeight; history: ObservedHistory } {
  const { commitment, slot, blockHeight, signature, status, historyFromSlot, payer, destination, matchingDebit, matchingCredit } =
    evidence as Record<string, never>;
  return {
    height: { state: "observed", commitment, slot, blockHeight },
    history: { state: "observed", commitment, slot, signature, status, historyFromSlot, payer, destination, matchingDebit, matchingCredit },
  };
}

/** A real execution order, sent and then held with an unknown outcome after an empty status lookup. */
function heldOrder(): { reconciler: Reconciler; order: B2OrderSource } {
  const reconciler = new execution.OrderReconciler();
  reconciler.register({ requestId: "req-1", lastValidBlockHeight: EXPIRY, recoveryTerms: TERMS, now: 1 });
  reconciler.markSigned("req-1", SIGNATURE, 2);
  reconciler.markSubmitted("req-1", 3);
  const order = reconciler.applyChainStatus("req-1", null, EXPIRY + 1n, 4);
  assert.equal(order.state, "unknown-pending-reconciliation");
  return { reconciler, order };
}

/** A synthetic order record in the shape OrderReconciler.get() presents. */
function record(state: string, steps: readonly (string | [string, string])[], extra: Partial<B2OrderSource> = {}): B2OrderSource {
  return {
    requestId: "req-1", state, signature: null, slot: null, lastValidBlockHeight: EXPIRY,
    recoveryTerms: { payer: TERMS.payer, destination: TERMS.destination, startSlot: 2, remainingQuantity: "5" },
    history: steps.map((step, at) => typeof step === "string" ? { state: step, at } : { state: step[0], at, note: step[1] }),
    ...extra,
  };
}

function inFlow(view: B2View): Extract<B2View, { flow: "b2" }> {
  assert.equal(view.flow, "b2", JSON.stringify(view));
  return view as Extract<B2View, { flow: "b2" }>;
}

function stepOf(view: B2View): number | string {
  return view.flow === "b2" ? view.step : view.flow;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

test("the step labels are the support-visible states of the B2 table in the spec, word for word", () => {
  const spec = readFileSync(new URL("../../../../docs/bark/engineering/support/SPEC.md", import.meta.url), "utf8");
  for (const [step, label] of Object.entries(B2_STEP_LABELS)) {
    assert.ok(spec.includes("| " + step + " | **" + label + "**"), "step " + step + " label");
  }
  assert.equal(B2_STEP_LABELS[1], OUTCOME_UNKNOWN);
  assert.equal(HANDOFF[1], executionRecord.WALLET_HANDOFF_NOTE, "the hand-off note matches execution");
});

test("an order held with an unknown outcome sits at step 1 until a proof is read", () => {
  const { order } = heldOrder();
  const view = inFlow(b2View({ order }));
  assert.deepEqual(view, {
    flow: "b2", step: 1, label: OUTCOME_UNKNOWN, notice: OUTCOME_UNKNOWN,
    proofA: { state: "unknown", reason: "not read yet" }, proofB: { state: "unknown", reason: "not read yet" },
    newOrder: "refused", remaining: { quantity: "9007199254740993", cost: "unknown" }, freshConsent: null,
  });
  // Without recovery terms the remaining quantity is named unknown, never left out or set to zero.
  const bare = record("unknown-pending-reconciliation", ["quoted", "signed", "unknown-pending-reconciliation"],
    { signature: SIGNATURE, recoveryTerms: undefined });
  assert.deepEqual(inFlow(b2View({ order: bare })).remaining, { quantity: "unknown", cost: "unknown" });
});

test("expiry alone stays at step 2 or 3 and never reaches step 4", () => {
  // An order expired after a wallet hand-off: the spec's own example of expiry alone.
  const expired = record("expired", ["quoted", HANDOFF, "expired"]);
  const alone = inFlow(b2View({ order: expired }));
  assert.equal(alone.step, 2);
  assert.deepEqual(alone.proofA, { state: "unknown", reason: "expiry alone: no finalized height read" });
  const past = { state: "observed", slot: 9, blockHeight: EXPIRY + 1n } as const;
  for (const commitment of ["processed", "confirmed"] as const) {
    const view = inFlow(b2View({ order: expired, proofs: { height: { ...past, commitment } } }));
    assert.equal(view.step, 2, commitment);
    assert.equal(view.proofA.reason, "height read at " + commitment + "; only a finalized height counts");
  }
  // At finality the window has passed, but the history check alone cannot release an unsigned, unheld order.
  const unsigned = readings({ ...PROOF, signature: null });
  const finalized = inFlow(b2View({ order: expired, proofs: unsigned }));
  assert.equal(finalized.step, 3);
  assert.deepEqual(finalized.proofB, { state: "unknown", reason: "the order has no signature to look up" });
  assert.equal(finalized.notice, OUTCOME_UNKNOWN);
  assert.equal(finalized.newOrder, "refused");

  // A real signed order held by expireStale when its height passed.
  const reconciler = new execution.OrderReconciler();
  reconciler.register({ requestId: "req-1", lastValidBlockHeight: EXPIRY, recoveryTerms: TERMS, now: 1 });
  reconciler.markSigned("req-1", SIGNATURE, 2);
  reconciler.expireStale(EXPIRY + 1n, 3);
  const stale = reconciler.get("req-1")!;
  assert.equal(stale.state, "unknown-pending-reconciliation");
  const { height } = readings();
  assert.equal(stepOf(b2View({ order: stale, proofs: { height: { ...past, commitment: "confirmed" } } })), 2);
  assert.equal(stepOf(b2View({ order: stale, proofs: { height } })), 3);
  for (const state of ["unknown", "unavailable"] as const) {
    const view = inFlow(b2View({ order: stale, proofs: { height, history: { state } } }));
    assert.equal(view.step, 3, state);
    assert.deepEqual(view.proofB, { state, reason: "history reading " + state });
  }
});

test("proof A without proof B never reaches step 4, and neither does proof B without proof A", () => {
  const { order } = heldOrder();
  const { height, history } = readings();
  assert.equal(stepOf(b2View({ order, proofs: { height, history } })), 4);
  const shortOf: [string, Partial<ObservedHistory>, string][] = [
    ["confirmed history", { commitment: "confirmed" }, "history read at confirmed; only finalized history counts"],
    ["history that starts late", { historyFromSlot: 3 }, "history starts after the order's start slot"],
    ["history that ends before proof A's bank", { slot: 8 }, "history ends before the bank of proof A"],
  ];
  for (const [label, patch, reason] of shortOf) {
    const view = inFlow(b2View({ order, proofs: { height, history: { ...history, ...patch } as HistoryReading } }));
    assert.equal(view.step, 3, label);
    assert.deepEqual(view.proofA, { state: "observed", reason: "finalized height past lastValidBlockHeight" });
    assert.deepEqual(view.proofB, { state: "unknown", reason }, label);
  }
  assert.equal(stepOf(b2View({ order, proofs: { height } })), 3);
  // A history taken through a later bank than proof A's still covers the window.
  assert.equal(stepOf(b2View({ order, proofs: { height, history: { ...history, slot: 12 } } })), 4);

  const notYet: [string, HeightReading | undefined, string][] = [
    ["no height", undefined, "not read yet"],
    ["unknown height", { state: "unknown" }, "height reading unknown"],
    ["unavailable height", { state: "unavailable" }, "height reading unavailable"],
    ["height at its expiry", { ...height, blockHeight: EXPIRY } as HeightReading,
      "finalized height not past lastValidBlockHeight; it can still land"],
    ["height before the window", { ...height, slot: 1 } as HeightReading, "height read at a bank before the order's window"],
  ];
  for (const [label, reading, reason] of notYet) {
    const view = inFlow(b2View({ order, proofs: { height: reading, history } }));
    assert.equal(view.step, 2, label);
    assert.equal(view.proofA.reason, reason, label);
    assert.deepEqual(view.proofB, { state: "unknown", reason: "waits for proof A: the window's end is not proven" });
    assert.equal(view.notice, OUTCOME_UNKNOWN);
  }
});

test("both proofs reach step 4 exactly where execution's reconcileAbsence accepts the same evidence", () => {
  const cases: [string, Record<string, unknown>, string | number][] = [
    ["accepted as is", {}, 4],
    ["a status found", { status: {} }, "left"],
    ["confirmed", { commitment: "confirmed" }, 2],
    ["height at expiry", { blockHeight: EXPIRY }, 2],
    ["bank before the start slot", { slot: 1 }, 2],
    ["history starts late", { historyFromSlot: 3 }, 3],
    ["matching credit", { matchingCredit: true }, "left"],
    ["matching debit", { matchingDebit: true }, "left"],
    ["another signature", { signature: "other" }, "refused"],
    ["another payer", { payer: "other" }, "refused"],
    ["another destination", { destination: "other" }, "refused"],
    ["no status field", { status: undefined }, "refused"],
    ["no debit field", { matchingDebit: undefined }, "refused"],
  ];
  for (const [label, patch, expected] of cases) {
    const { reconciler, order } = heldOrder();
    const evidence = { ...PROOF, ...patch };
    let seen: string | number;
    try {
      seen = stepOf(b2View({ order, proofs: readings(evidence) }));
    } catch (error) {
      assert.match(String(error), /B2 view refused: /, label);
      seen = "refused";
    }
    assert.equal(seen, expected, label);
    let accepted = true;
    try {
      reconciler.reconcileAbsence("req-1", evidence, 5);
    } catch {
      accepted = false;
    }
    assert.equal(accepted, seen === 4, label + ": support and the order side agree");
  }
});

test("a released order is at step 4 from its receipt alone; a fresh consent moves it to step 5", () => {
  const { reconciler } = heldOrder();
  const released = reconciler.reconcileAbsence("req-1", PROOF, 5);
  assert.equal(released.state, "reconciled-absent");
  const step4 = inFlow(b2View({ order: released }));
  assert.deepEqual(step4, {
    flow: "b2", step: 4, label: "Proven not executed. You may place a new order.", notice: null,
    proofA: { state: "observed", reason: "in the order's absence receipt" },
    proofB: { state: "observed", reason: "in the order's absence receipt" },
    newOrder: "fresh-consent-required", remaining: { quantity: "9007199254740993", cost: "unknown" }, freshConsent: null,
  });
  // Later readings that prove nothing do not undo the receipt.
  assert.equal(stepOf(b2View({ order: released, proofs: { height: { state: "unknown" }, history: { state: "unavailable" } } })), 4);
  const review = reconciler.requestFreshConsent("req-1", 40n, 60_000, 10);
  const consented = reconciler.confirmFreshConsent("req-1", review.consentId, 11);
  const step5 = inFlow(b2View({ order: consented }));
  assert.equal(step5.step, 5);
  assert.equal(step5.label, "New order needs fresh consent.");
  assert.equal(step5.notice, null);
  assert.equal(step5.newOrder, "fresh-consent-required");
  assert.deepEqual(step5.remaining, { quantity: "9007199254740993", cost: "40" });
  assert.deepEqual(step5.freshConsent, { consentId: review.consentId, expiresAt: 60_000 });
});

test("a landed match leaves B2, whether a reading finds it or a chain status records it", () => {
  const { order } = heldOrder();
  const { height, history } = readings();
  for (const patch of [{ status: { slot: 9, err: null } }, { matchingDebit: true }, { matchingCredit: true }]) {
    for (const proofs of [{ history: { ...history, ...patch } }, { height, history: { ...history, ...patch } },
      { history: { ...history, ...patch, commitment: "processed" as const } }]) {
      assert.deepEqual(b2View({ order, proofs }),
        { flow: "left", reason: "proof B found a matching transaction: reconcile it as landed or as failed" });
    }
  }
  for (const [status, state] of [[{ slot: 9, err: null, confirmationStatus: "finalized" }, "landed"],
    [{ slot: 9, err: "reverted", confirmationStatus: "finalized" }, "failed"],
    [{ slot: 9, err: null, confirmationStatus: "confirmed" }, "pending"]] as const) {
    const { reconciler } = heldOrder();
    const seen = reconciler.applyChainStatus("req-1", status, EXPIRY + 1n, 5);
    assert.equal(seen.state, state);
    assert.deepEqual(b2View({ order: seen }),
      { flow: "left", reason: "a chain status for its signature shows " + state + "; reconciled outside B2" });
  }
  // A wallet that sent the transaction itself after a hand-off: it landed, so the flow is over.
  assert.equal(b2View({ order: record("landed", ["quoted", HANDOFF, "signed", "landed"], { signature: SIGNATURE }) }).flow, "left");
  // A status after the release contradicts it: an incident, never step 4 again.
  const { reconciler } = heldOrder();
  reconciler.reconcileAbsence("req-1", PROOF, 5);
  assert.equal(b2View({ order: reconciler.get("req-1")!, proofs: { history: { ...history, matchingCredit: true } } }).flow, "left");
  const contradicted = reconciler.applyChainStatus("req-1", { slot: 10, err: null, confirmationStatus: "processed" }, EXPIRY + 1n, 6);
  assert.deepEqual(b2View({ order: contradicted }),
    { flow: "left", reason: "a chain status contradicts the absence release; incident recorded" });
});

test("a contradicted order that execution holds again stays an incident and never returns to step 4", () => {
  const incident = { flow: "left", reason: "a chain status contradicts the absence release; incident recorded" };
  const { reconciler } = heldOrder();
  reconciler.reconcileAbsence("req-1", PROOF, 5);
  reconciler.applyChainStatus("req-1", { slot: 10, err: null, confirmationStatus: "processed" }, EXPIRY + 1n, 6);
  // The status disappears again: execution puts the incident order on hold, with its receipt and incident.
  const reheld = reconciler.applyChainStatus("req-1", null, EXPIRY + 1n, 7);
  assert.equal(reheld.state, "unknown-pending-reconciliation");
  assert.notEqual(reheld.absence, undefined);
  assert.notEqual(reheld.contradiction, undefined);
  assert.deepEqual(b2View({ order: reheld }), incident);
  // Even with both proofs read again, support never shows the release step, and the order side agrees.
  assert.deepEqual(b2View({ order: reheld, proofs: readings() }), incident);
  assert.throws(() => reconciler.reconcileAbsence("req-1", PROOF, 8), /inconclusive/);
  // A later finalized landing keeps the incident view.
  const landed = reconciler.applyChainStatus("req-1", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 1n, 9);
  assert.equal(landed.state, "landed");
  assert.deepEqual(b2View({ order: landed }), incident);
  // An incident record on any other state is still refused.
  for (const state of ["quoted", "signed", "submitted", "expired", "rejected"]) {
    assert.throws(() => b2View({ order: { ...reheld, state, history: [...reheld.history, { state }] } }),
      /B2 view refused: contradiction record/, state);
  }
});

test("a wallet that never answered stays short of step 4: the order side cannot release it", () => {
  const reconciler = new execution.OrderReconciler();
  reconciler.register({ requestId: "req-1", lastValidBlockHeight: EXPIRY, recoveryTerms: TERMS, now: 1 });
  reconciler.markHandedToWallet("req-1", 2);
  assert.deepEqual(b2View({ order: reconciler.get("req-1")! }), { flow: "outside", reason: "wallet attempt still in progress" });
  reconciler.expireStale(EXPIRY + 1n, 3);
  const silent = reconciler.get("req-1")!;
  assert.equal(silent.signature, null);
  const evidence = { ...PROOF, signature: null };
  const view = inFlow(b2View({ order: silent, proofs: readings(evidence) }));
  assert.equal(view.step, 3);
  assert.deepEqual(view.proofB, { state: "unknown", reason: "the order has no signature to look up" });
  assert.throws(() => reconciler.reconcileAbsence("req-1", evidence, 4), /inconclusive/);
  // A matching debit on the payer's history still ends the flow: the wallet may have sent it.
  assert.equal(b2View({ order: silent, proofs: readings({ ...evidence, matchingDebit: true }) }).flow, "left");
});

test("the notice and a refused new order hold at steps 1 to 3 only, never at 4, 5 or outside the flow", () => {
  const { reconciler, order } = heldOrder();
  const { height, history } = readings();
  const views: B2View[] = [
    b2View({ order }), b2View({ order, proofs: { height: { state: "unknown" } } }), b2View({ order, proofs: { height } }),
    b2View({ order, proofs: { height, history } }), b2View({ order: reconciler.reconcileAbsence("req-1", PROOF, 5) }),
  ];
  const review = reconciler.requestFreshConsent("req-1", 7n, 60_000, 10);
  views.push(b2View({ order: reconciler.confirmFreshConsent("req-1", review.consentId, 11) }));
  assert.deepEqual(views.map(stepOf), [1, 2, 3, 4, 4, 5]);
  for (const view of views) {
    const flow = inFlow(view);
    assert.equal(flow.notice, flow.step <= 3 ? OUTCOME_UNKNOWN : null);
    assert.equal(flow.newOrder, flow.step <= 3 ? "refused" : "fresh-consent-required");
    assert.equal(flow.label === OUTCOME_UNKNOWN, flow.step === 1);
  }
  const elsewhere = [
    b2View({ order: record("submitted", ["quoted", "signed", "submitted"], { signature: SIGNATURE }) }),
    b2View({ order: record("landed", ["quoted", "signed", "unknown-pending-reconciliation", "landed"], { signature: SIGNATURE }) }),
    b2View({ order: record("expired", ["quoted", "expired"]) }),
  ];
  assert.deepEqual(elsewhere.map(view => view.flow), ["outside", "left", "outside"]);
  for (const view of elsewhere) assert.doesNotMatch(JSON.stringify(view), /Outcome unknown|retry/i);
});

test("closing the attempt at step 4 leaves the case open, and nothing is written", () => {
  const { reconciler, order } = heldOrder();
  const repository = inMemoryCaseRepository(() => "2026-12-19T10:00:00.000Z");
  const links = { accountId: "account-1", reconciliationId: "recon-1" };
  const opening = openOrderCase({ repository, at: "2026-12-19T10:00:00.000Z", synthetic: true }, { order, links });
  assert.equal(opening.outcome, "opened");
  const opened = (opening as { case: Case }).case;
  const released = deepFreeze(reconciler.reconcileAbsence("req-1", PROOF, 5));
  const proofs = deepFreeze(readings());
  const before = structuredClone({ released, proofs });
  assert.equal(stepOf(b2View({ order: released, proofs })), 4);
  assert.deepEqual({ released, proofs }, before);
  assert.equal(repository.history(opened.id).length, 1);
  assert.equal(repository.get(opened.id)?.status, "open");
  assertUnresolvable(repository, opened);
  // The case opener still returns the same open case for the released order.
  assert.deepEqual(openOrderCase({ repository, at: "2026-12-19T11:00:00.000Z", synthetic: true }, { order: released, links }),
    { outcome: "existing", case: repository.get(opened.id) });
});

/** Records a matched reconciliation, then tries to resolve: a money case must still refuse. */
function assertUnresolvable(repository: CaseRepository, record: Case): void {
  const base = { synthetic: true, caseId: record.id, actorId: "agent-1", role: "support-agent", at: "2026-12-19T12:00:00.000Z" } as const;
  const reconciliation = { kind: "reconciliation", id: "recon-1" } as const;
  repository.append({ ...base, id: record.id + ":recon", type: "reconciliation-recorded",
    observation: { reconciliationId: "recon-1", state: "observed", verdict: "matched" } }, 1);
  assert.throws(() => repository.append({ ...base, id: record.id + ":resolve", type: "status-changed", status: "resolved",
    resolution: { summary: "Attempt closed.", evidence: [{ reference: reconciliation, state: "observed" }] } }, 2),
  /unresolved: frontier-pending/);
  assert.equal(repository.get(record.id)?.status, "open");
}

test("orders that never entered the flow, or whose attempt still runs, are outside it", () => {
  const outside: [B2OrderSource, string][] = [
    [record("quoted", ["quoted"]), "order quoted is not in the B2 flow"],
    [record("quoted", ["quoted", HANDOFF]), "wallet attempt still in progress"],
    [record("signed", ["quoted", HANDOFF, "signed"], { signature: SIGNATURE }), "wallet attempt still in progress"],
    [record("submitted", ["quoted", HANDOFF, "signed", "submitted"], { signature: SIGNATURE }), "order submitted is not in the B2 flow"],
    [record("expired", ["quoted", "expired"]), "order expired is not in the B2 flow"],
    [record("rejected", ["quoted", "rejected"]), "order rejected is not in the B2 flow"],
    [record("landed", ["quoted", "signed", "submitted", "landed"], { signature: SIGNATURE }), "order landed is not in the B2 flow"],
    [record("failed", ["quoted", "signed", "submitted", "failed"], { signature: SIGNATURE }), "order failed is not in the B2 flow"],
  ];
  for (const [order, reason] of outside) assert.deepEqual(b2View({ order }), { flow: "outside", reason }, reason);
  // A wallet decline after a hand-off is still in the flow: the wallet may have signed anyway.
  assert.equal(stepOf(b2View({ order: record("rejected", ["quoted", HANDOFF, "rejected"]) })), 1);
});

test("an O-1 or O-1b case means the order is in the flow or has left it, and the reverse", () => {
  const records = [
    record("unknown-pending-reconciliation", ["quoted", "signed", "submitted", "unknown-pending-reconciliation"], { signature: SIGNATURE }),
    record("unknown-pending-reconciliation", ["quoted", HANDOFF, "unknown-pending-reconciliation"]),
    record("expired", ["quoted", HANDOFF, "expired"]), record("rejected", ["quoted", HANDOFF, "rejected"]),
    record("landed", ["quoted", HANDOFF, "signed", "landed"], { signature: SIGNATURE }),
    record("failed", ["quoted", HANDOFF, HANDOFF, "signed", "failed"], { signature: SIGNATURE }),
    record("expired", ["quoted", "expired"]), record("rejected", ["quoted", "rejected"]), record("quoted", ["quoted", HANDOFF]),
    record("submitted", ["quoted", "signed", "submitted"], { signature: SIGNATURE }),
    record("landed", ["quoted", "signed", "submitted", "landed"], { signature: SIGNATURE }),
  ];
  const links = { accountId: "account-1", reconciliationId: "recon-1" };
  for (const order of records) {
    const repository = inMemoryCaseRepository(() => "2026-12-19T10:00:00.000Z");
    const opening = openOrderCase({ repository, at: "2026-12-19T10:00:00.000Z", synthetic: true },
      { order, settlement: { status: "filled" }, links });
    const rule = opening.outcome === "opened" ? opening.rule : null;
    const view = b2View({ order });
    const label = order.state + " " + JSON.stringify(order.history);
    if (rule === "O-1" || rule === "O-1b") assert.ok(view.flow !== "outside", label);
    if (view.flow === "b2") assert.ok(rule === "O-1" || rule === "O-1b", label);
  }
});

test("malformed orders, receipts and readings are refused, never read as outside the flow or as a proof", () => {
  const { order } = heldOrder();
  const { height, history } = readings();
  const receipt = { slot: 9, blockHeight: "101", historyFromSlot: 2 };
  const released = record("reconciled-absent",
    ["quoted", "signed", "unknown-pending-reconciliation", "reconciled-absent"], { signature: SIGNATURE, absence: receipt });
  assert.equal(stepOf(b2View({ order: released })), 4);
  const bad: [string, () => unknown][] = [
    ["no order", () => b2View({} as unknown as Parameters<typeof b2View>[0])],
    ["unknown state", () => b2View({ order: { ...order, state: "settled" } })],
    ["history ends elsewhere", () => b2View({ order: { ...order, state: "expired" } })],
    ["empty history", () => b2View({ order: { ...order, history: [] } })],
    ["unknown history state", () => b2View({ order: { ...order, history: [{ state: "teleported" }, ...order.history] } })],
    ["height as a number", () => b2View({ order: { ...order, lastValidBlockHeight: 100 as unknown as bigint } })],
    ["negative slot", () => b2View({ order: { ...order, slot: -1 } })],
    ["zero remaining quantity", () => b2View({ order: { ...order, recoveryTerms: { ...order.recoveryTerms!, remainingQuantity: "0" } } })],
    ["receipt on a held order", () => b2View({ order: { ...order, absence: receipt } })],
    ["raw stored release row", () => b2View({ order: { ...released, state: "rejected",
      history: [...released.history.slice(0, -1), { state: "rejected" }] } })],
    ["released with no receipt", () => b2View({ order: { ...released, absence: undefined } })],
    ["receipt at the expiry height", () => b2View({ order: { ...released, absence: { ...receipt, blockHeight: "100" } } })],
    ["receipt history starts late", () => b2View({ order: { ...released, absence: { ...receipt, historyFromSlot: 3 } } })],
    ["receipt bank before the start", () => b2View({ order: { ...released, absence: { ...receipt, slot: 1 } } })],
    ["receipt with no signature", () => b2View({ order: { ...released, signature: null } })],
    ["receipt never held", () => b2View({ order: { ...released, history: [{ state: "quoted" }, { state: "reconciled-absent" }] } })],
    ["consent without a release", () => b2View({ order: { ...order, consentReceipt: { consentId: "c-1", currentCost: "1", expiresAt: 9 } } })],
    ["consent with a fractional cost", () => b2View({ order: { ...released,
      consentReceipt: { consentId: "c-1", currentCost: "1.5", expiresAt: 9 } } })],
    ["contradiction while released", () => b2View({ order: { ...released, contradiction: { slot: 9 } } })],
    ["null proofs", () => b2View({ order, proofs: null as unknown as undefined })],
    ["unknown reading state", () => b2View({ order, proofs: { height: { state: "seen" } as unknown as HeightReading } })],
    ["reading height as a number", () => b2View({ order, proofs: { height: { ...height, blockHeight: 101 } as unknown as HeightReading } })],
    ["unknown commitment", () => b2View({ order, proofs: { height: { ...height, commitment: "safe" } as unknown as HeightReading } })],
    ["another signature", () => b2View({ order, proofs: { height, history: { ...history, signature: "other" } } })],
    ["another payer", () => b2View({ order, proofs: { history: { ...history, payer: "other" } } })],
    ["no recovery terms", () => b2View({ order: { ...order, recoveryTerms: undefined }, proofs: { history } })],
    ["status with no signature", () => b2View({ order: record("expired", ["quoted", HANDOFF, "expired"]),
      proofs: { history: { ...history, signature: null, status: {} } } })],
  ];
  for (const [label, call] of bad) assert.throws(call, /B2 view refused: /, label);
});

test("an unanswered wallet hand-off with a message digest reaches step 4 and 5 via exec-06", () => {
  const reconciler = new execution.OrderReconciler();
  const message = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  reconciler.register({ requestId: "req-u1", lastValidBlockHeight: EXPIRY, recoveryTerms: TERMS, now: 1 });
  reconciler.markHandedToWallet("req-u1", 2, message);
  assert.deepEqual(b2View({ order: reconciler.get("req-u1")! }), { flow: "outside", reason: "wallet attempt still in progress" });
  reconciler.expireStale(EXPIRY + 1n, 3);
  const silent = reconciler.get("req-u1")!;
  assert.equal(silent.signature, null);
  assert.ok(silent.handoff?.messageSha256);

  const height = { state: "observed" as const, commitment: "finalized" as const, slot: 10, blockHeight: EXPIRY + 1n };
  const msgHistory = {
    state: "observed" as const,
    commitment: "finalized" as const,
    slot: 10,
    messageSha256: silent.handoff.messageSha256,
    historyFromSlot: TERMS.startSlot,
    payer: TERMS.payer,
    matchingMessage: false,
  };
  const step4 = inFlow(b2View({ order: silent, proofs: { height, history: msgHistory } }));
  assert.equal(step4.step, 4);
  assert.equal(step4.notice, null);
  assert.equal(step4.newOrder, "fresh-consent-required");

  assert.equal(b2View({ order: silent, proofs: { height, history: { ...msgHistory, matchingMessage: true } } }).flow, "left");
  assert.throws(() => b2View({ order: silent, proofs: { height, history: { ...msgHistory, messageSha256: "0".repeat(64) } } }),
    /B2 view refused: history reading names another message/);

  const released = reconciler.reconcileAbsence("req-u1", {
    synthetic: true,
    profile: "test",
    messageSha256: silent.handoff.messageSha256,
    commitment: "finalized",
    blockHeight: EXPIRY + 1n,
    slot: 10,
    historyFromSlot: TERMS.startSlot,
    payer: TERMS.payer,
    matchingMessage: false,
  }, 4);
  assert.equal(released.signature, null);
  assert.equal(released.state, "reconciled-absent");
  const releasedView = inFlow(b2View({ order: released }));
  assert.equal(releasedView.step, 4);
  assert.equal(releasedView.proofA.state, "observed");
  assert.equal(releasedView.proofB.state, "observed");

  const review = reconciler.requestFreshConsent("req-u1", 9n, 60_000, 10);
  const consented = reconciler.confirmFreshConsent("req-u1", review.consentId, 11);
  const step5 = inFlow(b2View({ order: consented }));
  assert.equal(step5.step, 5);
  assert.deepEqual(step5.freshConsent, { consentId: review.consentId, expiresAt: 60_000 });
});
