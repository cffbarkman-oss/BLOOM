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
    { slot: 445_000_000, err: null, confirmationStatus: "finalized" },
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
    { slot: 445_000_001, err: { InstructionError: [0, "x"] }, confirmationStatus: "finalized" },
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
  assert.equal(pending.state, "unknown-pending-reconciliation");
  assert.equal(pending.history.at(-1)?.note, "Outcome unknown. Don't retry.");
  assert.equal(isTerminal(pending.state), false);

  const unknown = reconciler.applyChainStatus("req-1", null, 21n, 1_400);
  assert.equal(unknown.state, "unknown-pending-reconciliation");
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

test("expireStale closes only orders past their block height", async (t) => {
  const reconciler = new OrderReconciler();
  reconciler.register({ requestId: "old", lastValidBlockHeight: 100n, now: 1 });
  reconciler.register({ requestId: "new", lastValidBlockHeight: 200n, now: 2 });

  const expired = reconciler.expireStale(150n, 4);
  assert.equal(expired.length, 1);
  assert.equal(expired[0]?.requestId, "old");
  assert.equal(expired[0]?.state, "expired");
  assert.equal(reconciler.get("new")?.state, "quoted");
  assert.deepEqual(reconciler.inFlight(), []);

  await t.test("CLAUDE-execution-001: height closes a quote, never a signature", () => {
    const r = new OrderReconciler();
    r.register({ requestId: "unsigned", lastValidBlockHeight: 100n, now: 1 });
    r.register({ requestId: "signed", lastValidBlockHeight: 100n, now: 2 });
    r.register({ requestId: "fresh", lastValidBlockHeight: 200n, now: 3 });
    r.markSigned("signed", "sig-signed", 4);
    r.markSigned("fresh", "sig-fresh", 5);

    // Only the record that really expired is reported as expired.
    assert.deepEqual(r.expireStale(150n, 6).map((order) => [order.requestId, order.state]), [["unsigned", "expired"]]);

    const held = r.get("signed");
    assert.equal(held?.state, "unknown-pending-reconciliation");
    assert.equal(held?.replaceable, false);
    assert.equal(held?.signature, "sig-signed");
    assert.equal(isTerminal(held!.state), false);
    assert.match(held?.history.at(-1)?.note ?? "", /block 100/);
    // A signed order still inside its height is neither closed nor polled.
    assert.equal(r.get("fresh")?.state, "signed");
    assert.deepEqual(r.inFlight().map((order) => order.requestId), ["signed"]);
    // Its blockhash is dead, so it cannot be sent now, and nothing proves it was not sent before.
    assert.throws(() => r.markSubmitted("signed", 7), /Can only submit a signed order/);
    assert.throws(() => r.markRejected("signed", "never sent", 7), OrderStateError);
    // A second pass changes nothing.
    assert.deepEqual(r.expireStale(151n, 8), []);
    assert.equal(r.get("signed")?.updatedAt, 6);
  });

  await t.test("CLAUDE-execution-001: a signed order past its height can still be recorded as landed", () => {
    for (const [status, state] of [
      [{ slot: 99, err: null, confirmationStatus: "finalized" }, "landed"],
      [{ slot: 99, err: "reverted", confirmationStatus: "finalized" }, "failed"],
      [{ slot: 99, err: null, confirmationStatus: "processed" }, "pending"],
      [null, "unknown-pending-reconciliation"],
    ] as const) {
      const r = new OrderReconciler();
      r.register({ requestId: "r", lastValidBlockHeight: 20n, now: 1 });
      r.markSigned("r", "synthetic", 2);
      r.expireStale(21n, 3);
      const record = r.applyChainStatus("r", status, 21n, 4);
      assert.equal(record.state, state);
      assert.equal(record.replaceable, false);
      assert.equal(r.inFlight().length, isTerminal(record.state) ? 0 : 1);
    }
  });
});

test("a terminal order cannot be moved again", () => {
  const reconciler = new OrderReconciler();
  quoted(reconciler);
  reconciler.markSigned("req-1", "sig", 1_100);
  reconciler.markSubmitted("req-1", 1_200);
  reconciler.applyChainStatus("req-1", { slot: 1, err: "boom", confirmationStatus: "finalized" }, EXPIRY, 1_300);

  assert.throws(() => reconciler.markRejected("req-1", "late"), OrderStateError);
  // re-reading a terminal order is idempotent, not an error
  const again = reconciler.applyChainStatus("req-1", null, EXPIRY + 5n, 1_400);
  assert.equal(again.state, "failed");
});

test("state order is enforced", async (t) => {
  const reconciler = new OrderReconciler();
  quoted(reconciler);
  assert.throws(() => reconciler.markSubmitted("req-1"), /Can only submit a signed order/);
  reconciler.markSigned("req-1", "sig", 1_100);
  assert.throws(() => reconciler.markSigned("req-1", "sig2", 1_200), /Can only sign a quoted order/);
  assert.throws(() => reconciler.register({ requestId: "req-1", lastValidBlockHeight: 1n }), /already registered/);
  assert.throws(() => reconciler.markSigned("nope", "sig"), OrderStateError);

  await t.test("CLAUDE-execution-005: a value the order store could not read back is refused", () => {
    const r = new OrderReconciler();
    const refused = (act: () => unknown, field: string) => assert.throws(act, (error: unknown) =>
      error instanceof OrderStateError && error.message === "Invalid order record: " + field);

    refused(() => r.register({ requestId: "seconds", lastValidBlockHeight: 20n, now: 1.5 }), "createdAt");
    refused(() => r.register({ requestId: "", lastValidBlockHeight: 20n, now: 1 }), "requestId");
    refused(() => r.register({ requestId: 7 as unknown as string, lastValidBlockHeight: 20n, now: 1 }), "requestId");
    refused(() => r.register({ requestId: "negative", lastValidBlockHeight: -1n, now: 1 }), "lastValidBlockHeight");
    refused(() => r.register({ requestId: "number", lastValidBlockHeight: 20 as unknown as bigint, now: 1 }),
      "lastValidBlockHeight");
    refused(() => r.register({ requestId: "missing", now: 1 } as unknown as Parameters<OrderReconciler["register"]>[0]),
      "lastValidBlockHeight");
    assert.deepEqual(r.all(), []);

    // A refused transition leaves the order exactly where it was.
    const before = r.register({ requestId: "ok", lastValidBlockHeight: 20n, now: 1 });
    refused(() => r.markSigned("ok", "sig", Number.NaN), "updatedAt");
    refused(() => r.markSigned("ok", "sig", 2.5), "updatedAt");
    refused(() => r.markSigned("ok", 9 as unknown as string, 2), "signature");
    refused(() => r.markRejected("ok", "no", Number.POSITIVE_INFINITY), "updatedAt");
    assert.throws(() => r.applyChainStatus("ok", null, 21n, 0.1), /Chain status needs a signed order: ok/);
    refused(() => r.expireStale(21n, 3.5), "updatedAt");
    assert.deepEqual(r.get("ok"), before);
    assert.equal(r.markSigned("ok", "sig", 2).state, "signed");
    refused(() => r.applyChainStatus("ok", null, 21n, 0.1), "updatedAt");
  });

  await t.test("CLAUDE-execution-010: chain status for an order with no signature is refused", () => {
    const statuses = [null, undefined, { slot: 9, err: null, confirmationStatus: "finalized" as const },
      { slot: 9, err: "reverted", confirmationStatus: "confirmed" as const }];
    const r = new OrderReconciler();
    const before = r.register({ requestId: "unsigned", lastValidBlockHeight: 20n, now: 1 });
    for (const status of statuses) {
      // Before: null parked it in reconciliation for good; finalized marked it landed with no signature.
      assert.throws(() => r.applyChainStatus("unsigned", status, 19n, 2), (error: unknown) =>
        error instanceof OrderStateError && error.message === "Chain status needs a signed order: unsigned");
    }
    assert.deepEqual(r.get("unsigned"), before);
    assert.deepEqual(r.inFlight(), []);

    // Closed before signing: still no signature, still refused, still closed.
    r.markRejected("unsigned", "synthetic refusal", 3);
    assert.throws(() => r.applyChainStatus("unsigned", null, 19n, 4), /Chain status needs a signed order/);
    assert.equal(r.get("unsigned")?.state, "rejected");

    // A quoted order can still be signed afterwards, and a signed one takes chain status as before.
    const fresh = new OrderReconciler();
    fresh.register({ requestId: "later", lastValidBlockHeight: 20n, now: 1 });
    assert.throws(() => fresh.applyChainStatus("later", null, 19n, 2), OrderStateError);
    fresh.markSigned("later", "synthetic", 3);
    assert.equal(fresh.applyChainStatus("later", statuses[2], 19n, 4).state, "landed");
  });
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
  assert.equal(r.applyChainStatus("req-1", { confirmationStatus: "finalized", err: null, slot: 2 }, EXPIRY).state, "landed");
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
    assert.throws(() => r.markSigned("new-request", "original"), /signature already recorded on another order/);
  });

  test("AUD-006: restart preserves the hold and release, and requires a fresh priced consent", () => {
    const path = join(mkdtempSync(join(tmpdir(), "a65-")), "orders.synthetic.json");
    const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
    unknownOrder(open());
    const r = open();
    assert.equal(r.inFlight()[0]?.state, "unknown-pending-reconciliation");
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

  // rev-fable-pm-52 F7 (prot-01c-unproven-closures): before, a confirmed status ended the order as
  // landed or failed, one level below finality. Only a finalized status ends it now.
  test("rev-fable-pm-52 F7: a confirmed landing or revert stays pending until a finalized status", () => {
    for (const [err, final] of [[null, "landed"], [{ InstructionError: [0, "x"] }, "failed"]] as const) {
      const r = new OrderReconciler();
      quoted(r);
      r.markSigned("req-1", "sig", 1_100);
      r.markSubmitted("req-1", 1_200);
      const confirmed = r.applyChainStatus("req-1", { slot: 7, err, confirmationStatus: "confirmed" }, EXPIRY, 1_300);
      assert.equal(confirmed.state, "pending");
      assert.equal(confirmed.slot, 7);
      assert.deepEqual(confirmed.error, err);
      assert.equal(confirmed.history.at(-1)?.note, "confirmed, awaiting finality");
      assert.equal(isTerminal(confirmed.state), false);
      assert.deepEqual(r.inFlight().map((order) => order.requestId), ["req-1"]);
      // The same observation again writes nothing; a later empty lookup holds it, never closes it.
      assert.deepEqual(r.applyChainStatus("req-1", { slot: 7, err, confirmationStatus: "confirmed" }, EXPIRY, 1_350), confirmed);
      assert.equal(r.applyChainStatus("req-1", null, EXPIRY + 1n, 1_400).state, "unknown-pending-reconciliation");
      const finalized = r.applyChainStatus("req-1", { slot: 7, err, confirmationStatus: "finalized" }, EXPIRY + 1n, 1_500);
      assert.equal(finalized.state, final);
      assert.deepEqual(finalized.history.map((step) => step.state),
        ["quoted", "signed", "submitted", "pending", "unknown-pending-reconciliation", final]);
      assert.deepEqual(r.inFlight(), []);
    }
    // A provisional error followed by a confirmed success is still not final (AUD-151).
    const r = new OrderReconciler();
    quoted(r);
    r.markSigned("req-1", "synthetic");
    r.markSubmitted("req-1");
    r.applyChainStatus("req-1", { confirmationStatus: "processed", err: "provisional", slot: 1 }, EXPIRY);
    const success = r.applyChainStatus("req-1", { confirmationStatus: "confirmed", err: null, slot: 2 }, EXPIRY);
    assert.equal(success.state, "pending");
    assert.equal(success.error, null);
    assert.equal(r.inFlight().length, 1);
  });

  test("rev-fable-pm-52 H2 (a): a sender's refusal holds a signed order; only finalized evidence ends it", () => {
    for (const [status, state] of [
      [{ slot: 9, err: null, confirmationStatus: "finalized" }, "landed"],
      [{ slot: 9, err: "reverted", confirmationStatus: "finalized" }, "failed"],
      [{ slot: 9, err: null, confirmationStatus: "confirmed" }, "pending"],
      [null, "unknown-pending-reconciliation"],
    ] as const) {
      const r = new OrderReconciler();
      r.register({ requestId: "q", lastValidBlockHeight: 20n, now: 1 });
      r.register({ requestId: "s", lastValidBlockHeight: 20n, now: 2 });
      r.markSigned("s", "sig-s", 3);
      const reason = { code: "synthetic-refusal" };

      // Nothing was signed for a quoted order, so a refusal still closes it.
      assert.equal(r.markRejected("q", "synthetic refusal", 4).state, "rejected");

      // Before: rejected and terminal, without replaceable: false, and a later landing was ignored.
      const held = r.markRejected("s", reason, 5);
      assert.equal(held.state, "unknown-pending-reconciliation");
      assert.equal(held.replaceable, false);
      assert.equal(held.signature, "sig-s");
      assert.deepEqual(held.error, reason);
      // The note is a fixed text: the order route shows held notes, never a sender's reason.
      assert.equal(held.history.at(-1)?.note, "sender refused a signed transaction; awaiting reconciliation");
      assert.equal(isTerminal(held.state), false);
      assert.deepEqual(r.inFlight().map((order) => order.requestId), ["s"]);
      // Neither the refusal again, a passed height, a send nor another order with the signature ends or copies it.
      assert.throws(() => r.markRejected("s", reason, 6), OrderStateError);
      assert.deepEqual(r.expireStale(21n, 6), []);
      assert.equal(r.get("s")?.updatedAt, 5);
      assert.throws(() => r.markSubmitted("s", 6), /Can only submit a signed order/);
      r.register({ requestId: "other", lastValidBlockHeight: 30n, now: 6 });
      assert.throws(() => r.markSigned("other", "sig-s", 7), /signature already recorded on another order/);

      const after = r.applyChainStatus("s", status, 21n, 8);
      assert.equal(after.state, state);
      assert.equal(after.replaceable, false);
      assert.equal(after.signature, "sig-s");
      assert.deepEqual(r.inFlight().map((order) => order.requestId), isTerminal(state) ? [] : ["s"]);
    }
  });

  test("rev-fable-pm-52 H2 (b): a quote handed to a wallet is held at its height, and a late signature is recorded", () => {
    const r = new OrderReconciler();
    r.register({ requestId: "silent", lastValidBlockHeight: 100n, now: 1 });
    r.register({ requestId: "answered", lastValidBlockHeight: 100n, now: 2 });
    r.register({ requestId: "declined", lastValidBlockHeight: 100n, now: 3 });
    r.register({ requestId: "plain", lastValidBlockHeight: 100n, now: 4 });
    for (const id of ["silent", "answered", "declined"]) {
      const handed = r.markHandedToWallet(id, 5);
      assert.equal(handed.state, "quoted");
      assert.equal(handed.history.at(-1)?.note, "handed to a wallet; awaiting its answer");
    }
    // Recording the hand-off twice adds nothing; only a quoted order can be handed over.
    assert.equal(r.markHandedToWallet("silent", 6).history.length, 2);
    assert.equal(r.get("silent")?.updatedAt, 5);
    // A wallet answer before the height: a signature signs it, a definite decline closes it.
    assert.equal(r.markSigned("answered", "sig-answered", 7).state, "signed");
    assert.equal(r.markRejected("declined", "wallet declined", 7).state, "rejected");
    assert.throws(() => r.markHandedToWallet("answered", 8), /Can only hand a quoted order to a wallet/);
    assert.throws(() => r.markHandedToWallet("declined", 8), /Can only hand a quoted order to a wallet/);
    // No signature yet, so there is nothing on chain to look up.
    assert.throws(() => r.applyChainStatus("silent", null, 99n, 8), /Chain status needs a signed order/);

    // Before: the silent wallet's quote expired at its height like any quote, and a later landing was lost.
    assert.deepEqual(r.expireStale(101n, 9).map((order) => [order.requestId, order.state]), [["plain", "expired"]]);
    const held = r.get("silent")!;
    assert.equal(held.state, "unknown-pending-reconciliation");
    assert.equal(held.replaceable, false);
    assert.equal(held.signature, null);
    assert.equal(held.history.at(-1)?.note, "handed to a wallet before block 100 passed; awaiting reconciliation");
    assert.equal(r.get("answered")?.state, "unknown-pending-reconciliation");
    // The held order without a signature is not polled: a lookup for it is refused.
    assert.deepEqual(r.inFlight().map((order) => order.requestId), ["answered"]);
    assert.throws(() => r.applyChainStatus("silent", null, 101n, 10), /Chain status needs a signed order/);
    assert.throws(() => r.markRejected("silent", "late decline", 10), OrderStateError);
    assert.throws(() => r.markSubmitted("silent", 10), /Can only submit a signed order/);
    assert.deepEqual(r.expireStale(102n, 10), []);
    assert.equal(r.get("silent")?.updatedAt, 9);

    // A signature found later is recorded on the held order, which stays held until chain status decides.
    assert.throws(() => r.markSigned("silent", "sig-answered", 11), /signature already recorded on another order/);
    const late = r.markSigned("silent", "sig-late", 11);
    assert.equal(late.state, "unknown-pending-reconciliation");
    assert.equal(late.signature, "sig-late");
    assert.equal(late.replaceable, false);
    assert.equal(late.history.at(-1)?.note, "signature recorded after the wallet hand-off; awaiting reconciliation");
    assert.deepEqual(r.inFlight().map((order) => order.requestId).sort(), ["answered", "silent"]);
    assert.throws(() => r.markSigned("silent", "sig-other", 12), /Can only sign a quoted order/);
    assert.equal(r.applyChainStatus("silent", null, 102n, 12).state, "unknown-pending-reconciliation");
    const landed = r.applyChainStatus("silent", { slot: 99, err: null, confirmationStatus: "finalized" }, 102n, 13);
    assert.equal(landed.state, "landed");
    assert.deepEqual(landed.history.map((step) => step.state),
      ["quoted", "quoted", "unknown-pending-reconciliation", "unknown-pending-reconciliation", "unknown-pending-reconciliation", "landed"]);
    // The declined order was never signed and stays closed; a late signature cannot reopen it.
    assert.throws(() => r.markSigned("declined", "sig-declined", 14), /Can only sign a quoted order/);
  });

  test("rev-fable-pm-52 H2: a held order with no recorded send is released only by the same proofs", () => {
    const held = new OrderReconciler();
    // A sender refused it after signing, or its height passed before a send was recorded.
    held.register({ requestId: "refused", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    held.markSigned("refused", "original");
    held.markRejected("refused", "synthetic refusal");
    held.register({ requestId: "stale", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    held.markSigned("stale", "stale-signature");
    held.expireStale(EXPIRY + 1n);
    // A wallet that never answered: held with no signature, then a signature turns up.
    held.register({ requestId: "silent", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    held.markHandedToWallet("silent");
    held.expireStale(EXPIRY + 1n);
    assert.deepEqual(held.all().map((order) => order.state), Array(3).fill("unknown-pending-reconciliation"));

    for (const [id, signature] of [["refused", "original"], ["stale", "stale-signature"]] as const) {
      const evidence = { ...proof, signature };
      for (const patch of [{ commitment: "confirmed" }, { blockHeight: EXPIRY }, { matchingDebit: true },
        { signature: "other" }, { status: {} }]) {
        assert.throws(() => held.reconcileAbsence(id, { ...evidence, ...patch }), OrderStateError);
      }
      // Before: refused (a closed rejection could not be reconciled, and a held order needed a recorded send).
      assert.equal(held.reconcileAbsence(id, evidence).state, "reconciled-absent");
    }
    // No signature, so no proof can be bound to it: B2's absence proofs for a silent wallet are not built here.
    for (const signature of [null, undefined, "late-signature"]) {
      assert.throws(() => held.reconcileAbsence("silent", { ...proof, signature }), OrderStateError);
    }
    held.markSigned("silent", "late-signature");
    assert.equal(held.reconcileAbsence("silent", { ...proof, signature: "late-signature" }).state, "reconciled-absent");
    assert.deepEqual(held.inFlight(), []);
  });

  test("rev-fable-pm-52 H2: a release with no recorded send loads again after a restart", () => {
    const path = join(mkdtempSync(join(tmpdir(), "h2-absence-")), "orders.synthetic.json");
    const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
    const first = open();
    // Held after a sender refused it, after its height passed unsent, and after a late wallet answer.
    first.register({ requestId: "refused", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    first.markSigned("refused", "original");
    first.markRejected("refused", "synthetic refusal");
    first.register({ requestId: "stale", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    first.markSigned("stale", "stale-signature");
    first.register({ requestId: "silent", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    first.markHandedToWallet("silent");
    first.expireStale(EXPIRY + 1n);
    first.markSigned("silent", "late-signature");
    const released = [["refused", "original"], ["stale", "stale-signature"], ["silent", "late-signature"]]
      .map(([id, signature]) => first.reconcileAbsence(id, { ...proof, signature }));

    // Before: the loader asked for a recorded send, so each receipt refused the whole store on restart.
    const restarted = open();
    for (const record of released) {
      assert.equal(record.state, "reconciled-absent");
      assert.equal(record.history.some((step) => step.state === "submitted"), false);
      assert.deepEqual(restarted.get(record.requestId), record);
    }
    assert.equal(new FileOrderStore(path).complete, true);
    assert.deepEqual(restarted.inFlight(), []);
    // The reloaded receipt still leads to a fresh priced consent, and nothing reopens the order.
    const review = restarted.requestFreshConsent("refused", 30n, Date.now() + 60_000);
    assert.equal(review.remainingQuantity, terms.remainingQuantity);
    restarted.confirmFreshConsent("refused", review.consentId);
    assert.equal(open().get("refused")?.state, "reconciled-absent");
    assert.throws(() => restarted.markSigned("stale", "retry"), OrderStateError);
  });
});
