import assert from "node:assert/strict";
import { FileOrderStore } from "../src/order-store.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FrontierPendingError } from "@bark/frontier";
import { describe, test } from "node:test";
import { OrderReconciler, OrderStateError, isTerminal } from "../src/order-state.js";

process.env.BARK_FRONTIER_PROFILE = "test";

const EXPIRY = 445_072_052n;

function quoted(reconciler: OrderReconciler, requestId = "req-1"): void {
  reconciler.register({ requestId, lastValidBlockHeight: EXPIRY, now: 1_000 });
}

test("an order starts quoted and reaches landed through the happy path", () => {
  const reconciler = new OrderReconciler();
  quoted(reconciler);

  assert.equal(reconciler.get("req-1")?.state, "quoted");
  reconciler.markSigned("req-1", "sig-abc", 1_100);
  assert.equal(reconciler.get("req-1")?.state, "signed");
  reconciler.markSubmitted("req-1", 1_200);
  assert.equal(reconciler.get("req-1")?.state, "submitted");

  const landed = reconciler.applyChainStatus(
    "req-1",
    { slot: 445_000_000, err: null, confirmationStatus: "confirmed" },
    EXPIRY,
    1_300,
  );
  assert.equal(landed.state, "landed");
  assert.equal(landed.slot, 445_000_000);
  assert.equal(isTerminal(landed.state), true);
});

test("a reverted transaction is failed, not landed", () => {
  const reconciler = new OrderReconciler();
  quoted(reconciler);
  reconciler.markSigned("req-1", "sig", 1_100);
  reconciler.markSubmitted("req-1", 1_200);

  const failed = reconciler.applyChainStatus(
    "req-1",
    { slot: 445_000_001, err: { InstructionError: [0, "x"] }, confirmationStatus: "confirmed" },
    EXPIRY,
    1_300,
  );
  assert.equal(failed.state, "failed");
  assert.deepEqual(failed.error, { InstructionError: [0, "x"] });
});

test("AUD-006: null lookups across the height deadline keep polling", () => {
  const reconciler = new OrderReconciler();
  reconciler.register({ requestId: "req-1", lastValidBlockHeight: 20n });
  reconciler.markSigned("req-1", "sig", 1_100);
  reconciler.markSubmitted("req-1", 1_200);

  const pending = reconciler.applyChainStatus("req-1", null, 19n, 1_300);
  assert.equal(pending.state, "outcome-unknown");
  assert.equal(pending.history.at(-1)?.note, "Outcome unknown. Don't retry.");
  assert.equal(isTerminal(pending.state), false);

  const unknown = reconciler.applyChainStatus("req-1", null, 21n, 1_400);
  assert.equal(unknown.state, "outcome-unknown");
  assert.equal(unknown.replaceable, false);
  assert.deepEqual(reconciler.inFlight(), [unknown]);
  assert.equal(reconciler.applyChainStatus("req-1", undefined, 22n).replaceable, false);
  assert.throws(() => reconciler.markRejected("req-1", "missing status"), OrderStateError);
});

test("processed but unconfirmed is pending, not landed", () => {
  const reconciler = new OrderReconciler();
  quoted(reconciler);
  reconciler.markSigned("req-1", "sig", 1_100);
  reconciler.markSubmitted("req-1", 1_200);

  const result = reconciler.applyChainStatus(
    "req-1",
    { slot: 445_000_000, err: null, confirmationStatus: "processed" },
    EXPIRY,
    1_300,
  );
  assert.equal(result.state, "pending");
  assert.equal(result.slot, 445_000_000);
});

test("expireStale closes only orders past their block height", () => {
  const reconciler = new OrderReconciler();
  reconciler.register({ requestId: "old", lastValidBlockHeight: 100n, now: 1 });
  reconciler.register({ requestId: "new", lastValidBlockHeight: 200n, now: 2 });
  reconciler.markSigned("old", "sig-old", 3);

  const expired = reconciler.expireStale(150n, 4);
  assert.equal(expired.length, 1);
  assert.equal(expired[0]?.requestId, "old");
  assert.equal(expired[0]?.state, "expired");
  assert.equal(reconciler.get("new")?.state, "quoted");
});

test("a terminal order cannot be moved again", () => {
  const reconciler = new OrderReconciler();
  quoted(reconciler);
  reconciler.markSigned("req-1", "sig", 1_100);
  reconciler.markSubmitted("req-1", 1_200);
  reconciler.applyChainStatus("req-1", { slot: 1, err: "boom", confirmationStatus: "confirmed" }, EXPIRY, 1_300);

  assert.throws(() => reconciler.markRejected("req-1", "late"), OrderStateError);
  // re-reading a terminal order is idempotent, not an error
  const again = reconciler.applyChainStatus("req-1", null, EXPIRY + 5n, 1_400);
  assert.equal(again.state, "failed");
});

test("state order is enforced", () => {
  const reconciler = new OrderReconciler();
  quoted(reconciler);
  assert.throws(() => reconciler.markSubmitted("req-1"), /Can only submit a signed order/);
  reconciler.markSigned("req-1", "sig", 1_100);
  assert.throws(() => reconciler.markSigned("req-1", "sig2", 1_200), /Can only sign a quoted order/);
  assert.throws(() => reconciler.register({ requestId: "req-1", lastValidBlockHeight: 1n }), /already registered/);
  assert.throws(() => reconciler.markSigned("nope", "sig"), OrderStateError);
});

test("history records every transition with a timestamp", () => {
  const reconciler = new OrderReconciler();
  quoted(reconciler);
  reconciler.markSigned("req-1", "sig", 1_100);
  reconciler.markSubmitted("req-1", 1_200);
  const record = reconciler.applyChainStatus(
    "req-1",
    { slot: 9, err: null, confirmationStatus: "finalized" },
    EXPIRY,
    1_300,
  );
  assert.deepEqual(
    record.history.map((entry) => entry.state),
    ["quoted", "signed", "submitted", "landed"],
  );
  assert.equal(record.history[3]?.at, 1_300);
});

test("inFlight lists only orders still awaiting chain", () => {
  const reconciler = new OrderReconciler();
  reconciler.register({ requestId: "a", lastValidBlockHeight: 10n, now: 1 });
  reconciler.register({ requestId: "b", lastValidBlockHeight: 10n, now: 2 });
  reconciler.markSigned("b", "sig-b", 3);
  reconciler.markSubmitted("b", 4);
  assert.deepEqual(reconciler.inFlight().map((order) => order.requestId), ["b"]);
});

test("AUD-006: processed at height 20 remains pollable until finality at 21", () => {
  const r = new OrderReconciler();
  r.register({ requestId: "r", lastValidBlockHeight: 20n });
  r.markSigned("r", "synthetic");
  r.markSubmitted("r");
  r.applyChainStatus("r", { confirmationStatus: "processed", err: null, slot: 2 }, 20n);
  r.expireStale(21n);
  assert.equal(r.inFlight().length, 1);
  assert.equal(r.applyChainStatus("r", { confirmationStatus: "finalized", err: null, slot: 2 }, 21n).state, "landed");
});

test("AUD-151: a provisional error can reconcile to success", () => {
  const r = new OrderReconciler();
  quoted(r);
  r.markSigned("req-1", "synthetic");
  r.markSubmitted("req-1");
  r.applyChainStatus("req-1", { confirmationStatus: "processed", err: "provisional", slot: 1 }, EXPIRY);
  assert.equal(r.inFlight().length, 1);
  assert.equal(r.applyChainStatus("req-1", { confirmationStatus: "confirmed", err: null, slot: 2 }, EXPIRY).state, "landed");
});

test("AUD-157: repeated observations preserve the last transition and write count", () => {
  let saves = 0;
  let snapshot: ReturnType<OrderReconciler["all"]> = [];
  const r = new OrderReconciler({ persister: {
    complete: true, all: () => structuredClone(snapshot),
    save: record => { snapshot = [structuredClone(record)]; saves++; },
  } });
  quoted(r);
  r.markSigned("req-1", "synthetic");
  r.markSubmitted("req-1");
  for (const observation of [null, { confirmationStatus: "processed" as const, err: null, slot: 2 }]) {
    const first = r.applyChainStatus("req-1", observation, EXPIRY, 20);
    const count = saves;
    assert.deepEqual(r.applyChainStatus("req-1", observation, EXPIRY, 21), first);
    assert.equal(saves, count);
  }
});

test("AUD-007: failed saves leave registration and transition retryable", () => {
  let fail = true;
  const durable = new OrderReconciler();
  const r = new OrderReconciler({ persister: {
    complete: true, all: () => durable.all(),
    save(record) {
      if (fail) throw new Error("storage");
      durable.register({ requestId: record.requestId, now: record.createdAt, lastValidBlockHeight: record.lastValidBlockHeight });
    },
  } });
  assert.throws(() => quoted(r), /storage/);
  assert.equal(r.get("req-1"), null);
  fail = false;
  quoted(r);
  fail = true;
  assert.throws(() => r.markSigned("req-1", "synthetic"), /storage/);
  assert.equal(r.get("req-1")?.state, "quoted");
});

test("AUD-007: uncertain acknowledgement fences new writes until durable recovery", () => {
  const snapshot: ReturnType<OrderReconciler["all"]> = [];
  const persister = {
    complete: true, all: () => structuredClone(snapshot),
    save(record: (typeof snapshot)[number]) {
      snapshot.push(structuredClone(record));
      throw new Error("lost acknowledgement");
    },
  };
  const r = new OrderReconciler({ persister });
  assert.throws(() => quoted(r), /acknowledgement/);
  assert.throws(() => quoted(r, "other"), /recovery/);
  assert.equal(snapshot.length, 1);
  assert.throws(() => quoted(new OrderReconciler({ persister })), /already registered/);
});

const terms = { payer: "payer", destination: "destination", startSlot: 2, remainingQuantity: 9007199254740993n };
const proof = {
  synthetic: true, profile: "test", signature: "original", commitment: "finalized", slot: 9,
  blockHeight: EXPIRY + 1n, status: null, historyFromSlot: 2,
  payer: "payer", matchingDebit: false, destination: "destination", matchingCredit: false,
} as const;

function unknownOrder(r: OrderReconciler) {
  r.register({ requestId: "r", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
  r.markSigned("r", "original");
  r.markSubmitted("r");
  r.applyChainStatus("r", null, EXPIRY + 1n);
}

describe("synthetic order recovery in the test profile", () => {
  test("R3-G11-001: a supplied persister must attest complete, readable recovery", () => {
    const save = () => assert.fail("construction must never write");
    for (const persister of [{ save }, { complete: true, save }, { all: () => [], save },
      { complete: false, all: () => [], save }, { complete: true, all: () => null!, save }]) {
      assert.throws(() => new OrderReconciler({ persister }), /incomplete/);
    }
    const store = { complete: true, all: () => [], save };
    const r = new OrderReconciler({ persister: store });
    store.complete = false;
    assert.throws(() => quoted(r), /incomplete/);
  });

  test("AUD-006: only complete order-bound finalized evidence releases an unknown outcome", () => {
    const r = new OrderReconciler();
    unknownOrder(r);
    for (const patch of [{ status: undefined }, { status: {} }, { commitment: "confirmed" },
      { signature: "other" }, { blockHeight: EXPIRY }, { payer: "other" }, { destination: "other" },
      { matchingCredit: true }, { matchingDebit: true }, { matchingDebit: undefined },
      { slot: 1 }, { historyFromSlot: 3 }]) {
      assert.throws(() => r.reconcileAbsence("r", { ...proof, ...patch }), OrderStateError);
    }
    assert.throws(() => r.reconcileAbsence("r", { blockHeight: EXPIRY + 1n }), OrderStateError);
    assert.throws(() => r.requestFreshConsent("r", 40n, Date.now() + 10000), OrderStateError);
    assert.throws(() => r.markSigned("r", "retry"), OrderStateError);
    assert.equal(r.inFlight()[0]?.replaceable, false);
    assert.equal(r.reconcileAbsence("r", proof).state, "reconciled-absent");
    assert.deepEqual(r.inFlight(), []);
    quoted(r, "new-request");
    assert.throws(() => r.markSigned("new-request", "original"), /signature already submitted/);
  });

  test("AUD-006: restart preserves the hold and release, and requires a fresh priced consent", () => {
    const path = join(mkdtempSync(join(tmpdir(), "a65-")), "orders.synthetic.json");
    const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
    unknownOrder(open());
    const r = open();
    assert.equal(r.inFlight()[0]?.state, "outcome-unknown");
    r.reconcileAbsence("r", proof);
    const restored = open();
    const expires = Date.now() + 60_000;
    assert.throws(() => restored.requestFreshConsent("r", 30n, Date.now() - 1), OrderStateError);
    const first = restored.requestFreshConsent("r", 30n, expires);
    const current = restored.requestFreshConsent("r", 40n, expires);
    assert.equal(current.remainingQuantity, terms.remainingQuantity);
    assert.equal(current.currentCost, 40n);
    for (const old of ["original", "r", first.consentId]) {
      assert.throws(() => restored.confirmFreshConsent("r", old), OrderStateError);
    }
    restored.confirmFreshConsent("r", current.consentId);
    assert.throws(() => restored.confirmFreshConsent("r", current.consentId), OrderStateError);
    assert.throws(() => open().requestFreshConsent("r", 40n, expires), OrderStateError);
    assert.throws(() => restored.markSigned("r", "retry"), OrderStateError);
  });

  test("AUD-006: every recovery consent operation is fenced outside the test profile", () => {
    try {
      for (const profile of [undefined, "localnet", "devnet", "mainnet", "production"]) {
        if (profile === undefined) delete process.env.BARK_FRONTIER_PROFILE;
        else process.env.BARK_FRONTIER_PROFILE = profile;
        const r = new OrderReconciler();
        assert.throws(() => r.register({ requestId: "r", lastValidBlockHeight: EXPIRY, recoveryTerms: terms }), FrontierPendingError);
        assert.throws(() => r.reconcileAbsence("r", proof), FrontierPendingError);
        assert.throws(() => r.requestFreshConsent("r", 1n, Date.now() + 1), FrontierPendingError);
        assert.throws(() => r.confirmFreshConsent("r", "old"), FrontierPendingError);
      }
    } finally {
      process.env.BARK_FRONTIER_PROFILE = "test";
    }
  });
});
