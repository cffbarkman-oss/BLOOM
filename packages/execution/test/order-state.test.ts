import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { FileOrderStore } from "../src/order-store.js";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FrontierPendingError } from "@bark/frontier";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import { describe, test } from "node:test";
import { FreshConsentRequiredError, OrderReconciler, OrderStateError, isTerminal, type OrderRecord } from "../src/order-state.js";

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
      { slot: 1 }, { historyFromSlot: 3 }, { synthetic: false }, { profile: "devnet" }, { profile: undefined }]) {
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
    // All three share recovery terms, so each is signed or handed to a wallet before any is held
    // (rev12-w-008 holds a later one while one is outcome-unknown).
    // A sender refused it after signing, or its height passed before a send was recorded.
    held.register({ requestId: "refused", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    held.markSigned("refused", "original");
    held.register({ requestId: "stale", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    held.markSigned("stale", "stale-signature");
    // A wallet that never answered: held with no signature, then a signature turns up.
    held.register({ requestId: "silent", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    held.markHandedToWallet("silent");
    held.markRejected("refused", "synthetic refusal");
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
    // Handed over without message bytes: no proof binds to it (exec-06).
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
    // Each is signed or handed over before any is held: they share recovery terms (rev12-w-008).
    first.register({ requestId: "refused", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    first.markSigned("refused", "original");
    first.register({ requestId: "stale", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    first.markSigned("stale", "stale-signature");
    first.register({ requestId: "silent", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    first.markHandedToWallet("silent");
    first.markRejected("refused", "synthetic refusal");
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

  /** The note of the step that records a chain status found after an absence release (rev12-w-007). */
  const CONTRADICTED = "Chain status contradicts the absence release; incident recorded. Don't retry.";

  // rev12-w-007 (rev-12a-astra-money-review): before, a chain status for the signature of an order
  // already released by the absence proofs was ignored, so the order still read "no execution" and
  // fresh consent could be asked for and given. The status contradicts the release: it is recorded
  // as an incident, the order shows what the chain shows, and no consent follows.
  test("rev12-w-007: a chain status after the absence release is recorded as an incident and ends consent", async (t) => {
    for (const [status, state] of [
      [{ slot: 11, err: null, confirmationStatus: "finalized" }, "landed"],
      [{ slot: 11, err: "reverted", confirmationStatus: "finalized" }, "failed"],
      [{ slot: 11, err: null, confirmationStatus: "confirmed" }, "pending"],
      [{ slot: 11, err: "provisional", confirmationStatus: "processed" }, "pending"],
    ] as const) {
      const r = new OrderReconciler();
      // An order for the same payer and destination, signed before the first was held: its transaction
      // exists already, so the consent rule leaves its send alone, but a pending incident holds it.
      const next = { ...terms, startSlot: 20 };
      r.register({ requestId: "prior", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now: 1 });
      r.markSigned("prior", "prior-signature", 2);
      unknownOrder(r);
      // An order for the same payer and destination, quoted while the first was held, before its release
      // (t253u: after the release only a replacement may be quoted).
      r.register({ requestId: "early", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now: 45 });
      const released = r.reconcileAbsence("r", proof, 50);
      const review = r.requestFreshConsent("r", 30n, Date.now() + 60_000);
      // No status, or one that cannot be read, is no evidence: the release stands and nothing is written.
      for (const nothing of [null, undefined, { slot: -1, err: null, confirmationStatus: "finalized" as const },
        { slot: 11, err: null, confirmationStatus: null }]) {
        assert.deepEqual(r.applyChainStatus("r", nothing, EXPIRY + 2n, 60), released);
      }
      // It is no replacement either, so while the release stands it is not signed or handed to a wallet
      // (t253u). Before: signed at 66, and sent once the status below was finalized.
      assert.throws(() => r.markSigned("early", "early-signature", 66), FreshConsentRequiredError);
      assert.throws(() => r.markHandedToWallet("early", 66), FreshConsentRequiredError);
      assert.equal(r.get("early")?.history.length, 1);
      const after = r.applyChainStatus("r", status, EXPIRY + 2n, 70);
      assert.equal(after.state, state);
      assert.equal(after.slot, 11);
      assert.deepEqual(after.error, status.err);
      // Quoted before the release and neither signed nor handed over after it, "early" is not its
      // replacement, nor is "prior", signed before it; no order was made after it.
      assert.deepEqual(after.contradiction, { slot: 11, commitment: status.confirmationStatus, at: 70, replacement: null });
      assert.deepEqual(after.history.slice(-2).map((step) => [step.state, step.note]),
        [["reconciled-absent", "Finalized reconciliation found no execution."], [state, CONTRADICTED]]);
      assert.deepEqual(after.absence, released.absence);
      assert.equal(after.replaceable, false);
      assert.equal(isTerminal(after.state), state !== "pending");
      // Neither the review already shown nor a new one leads to consent.
      assert.throws(() => r.confirmFreshConsent("r", review.consentId), OrderStateError);
      assert.throws(() => r.requestFreshConsent("r", 30n, Date.now() + 60_000), OrderStateError);
      assert.equal(r.get("r")?.consentReceipt, undefined);
      // A status short of finality is polled until a finalized one decides it. The absence proofs
      // never release this order again, even after an empty lookup holds it.
      assert.deepEqual(r.inFlight().map((order) => order.requestId), isTerminal(state) ? [] : ["r"]);
      if (state === "pending") {
        // Before: only an outcome-unknown order held others. A contradicted order still short of a
        // finalized status may yet land, so no order for the same payer and destination is signed,
        // handed to a wallet or sent, whether it was quoted or signed before the incident or not.
        r.register({ requestId: "same", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now: 71 });
        for (const step of [() => r.markSigned("same", "same-signature", 72), () => r.markHandedToWallet("same", 72),
          () => r.markSigned("early", "early-signature", 72), () => r.markSubmitted("prior", 72)]) {
          assert.throws(step, /incident recorded\. Don't retry\./);
        }
        assert.deepEqual([r.get("same")?.history.length, r.get("early")?.history.length, r.get("prior")?.state],
          [1, 1, "signed"]);
        assert.equal(r.applyChainStatus("r", null, EXPIRY + 3n, 80).state, "unknown-pending-reconciliation");
        // The evidence is read at slot 12, at or after the contradicting status, so the earlier
        // release is its only defect.
        assert.throws(() => r.reconcileAbsence("r", { ...proof, slot: 12 }, 90), OrderStateError);
        assert.equal(r.get("r")?.state, "unknown-pending-reconciliation");
        assert.throws(() => r.requestFreshConsent("r", 30n, Date.now() + 60_000), OrderStateError);
        assert.equal(r.applyChainStatus("r", { slot: 12, err: null, confirmationStatus: "finalized" }, EXPIRY + 3n, 100).state, "landed");
        assert.equal(r.get("r")?.contradiction?.at, 70);
        // A finalized status decided it, so the hold ends.
        assert.equal(r.markSigned("same", "same-signature", 110).state, "signed");
      }
      // A finalized status decided the order, so the release no longer stands: "early" goes on as a new
      // order, as after any decided order (rev12-w-008), and "prior" is sent.
      assert.equal(r.markSigned("early", "early-signature", 120).state, "signed");
      assert.equal(r.markSubmitted("early", 121).state, "submitted");
      assert.equal(r.markSubmitted("prior", 122).state, "submitted");
    }

    await t.test("the incident names the replacement that used the consent, and an unsigned replacement is held", () => {
      const r = new OrderReconciler();
      unknownOrder(r);
      r.reconcileAbsence("r", proof);
      const review = r.requestFreshConsent("r", 30n, Date.now() + 60_000);
      r.confirmFreshConsent("r", review.consentId);
      const next = { ...terms, startSlot: 20 };
      const replaces = { requestId: "r", consentId: review.consentId, currentCost: 30n };
      r.register({ requestId: "replacement", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, replaces });
      const after = r.applyChainStatus("r", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n);
      assert.equal(after.contradiction?.replacement, "replacement");
      assert.equal(after.consentReceipt?.consentId, review.consentId);
      // The released transaction may have executed after all, so its replacement is not signed or
      // handed to a wallet, and the receipt makes no other replacement.
      assert.throws(() => r.markSigned("replacement", "replacement-signature"), /replaced order is no longer released as absent/);
      assert.throws(() => r.markHandedToWallet("replacement"), /replaced order is no longer released as absent/);
      assert.deepEqual(r.get("replacement")?.history.map((step) => step.state), ["quoted"]);
      assert.throws(() => r.register({ requestId: "another", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, replaces }),
        OrderStateError);

      // Before: a replacement signed before the incident, or by a wallet answering a hand-off made
      // before it, was still sent. Its signature is recorded, but the send is refused.
      for (const before of ["signed", "handed"] as const) {
        const book = new OrderReconciler();
        unknownOrder(book);
        book.reconcileAbsence("r", proof);
        const consent = book.requestFreshConsent("r", 30n, Date.now() + 60_000);
        book.confirmFreshConsent("r", consent.consentId);
        book.register({ requestId: "replacement", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next,
          replaces: { ...replaces, consentId: consent.consentId } });
        if (before === "signed") book.markSigned("replacement", "replacement-signature");
        else book.markHandedToWallet("replacement");
        book.applyChainStatus("r", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n);
        if (before === "handed") assert.equal(book.markSigned("replacement", "replacement-signature").state, "signed");
        assert.throws(() => book.markSubmitted("replacement"), /replaced order is no longer released as absent/);
        assert.equal(book.get("replacement")?.state, "signed");
      }
    });

    await t.test("a contradicted release loads again after a restart and still gives no consent", () => {
      const path = join(mkdtempSync(join(tmpdir(), "w007-")), "orders.synthetic.json");
      const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
      const first = open();
      unknownOrder(first);
      first.reconcileAbsence("r", proof, 50);
      const pending = first.applyChainStatus("r", { slot: 11, err: null, confirmationStatus: "processed" }, EXPIRY + 2n, 70);
      const restarted = open();
      assert.deepEqual(restarted.get("r"), pending);
      assert.equal(new FileOrderStore(path).complete, true);
      assert.throws(() => restarted.requestFreshConsent("r", 30n, Date.now() + 60_000), OrderStateError);
      const landed = restarted.applyChainStatus("r", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 3n, 80);
      assert.equal(landed.state, "landed");
      assert.deepEqual(open().get("r"), landed);

      // The loader takes a contradiction only right after the release it contradicts.
      const stored = new FileOrderStore(path).all()[0]!;
      const save = () => assert.fail("loading must never write");
      const loads = (record: typeof stored) => new OrderReconciler({ persister: { complete: true, all: () => [record], save } });
      loads(stored);
      const { contradiction, ...uncontradicted } = stored;
      for (const broken of [
        uncontradicted,
        { ...stored, contradiction: { ...contradiction!, commitment: "rumoured" } },
        { ...stored, contradiction: { ...contradiction!, slot: -1 } },
        { ...stored, contradiction: { ...contradiction!, replacement: "" } },
        { ...stored, absence: undefined },
        { ...stored, history: stored.history.filter((step) => step.note !== CONTRADICTED) },
        { ...stored, replaces: { requestId: "r", consentId: "" } },
      ]) {
        assert.throws(() => loads(broken as typeof stored), /incomplete/);
      }
    });
  });

  // rev12-w-008: before, "Don't retry" held only the order itself. Another order for the same payer
  // and destination could be signed, or handed to a wallet, while the first was outcome-unknown.
  test("rev12-w-008: an order for the same payer and destination is held while one is outcome-unknown", () => {
    const r = new OrderReconciler();
    const same = { ...terms, startSlot: 3, remainingQuantity: 5n };
    const later = EXPIRY + 100n;
    // Handed to a wallet before the first order was held; the wallet answers later.
    r.register({ requestId: "early", lastValidBlockHeight: later, recoveryTerms: same, now: 1 });
    r.markHandedToWallet("early", 2);
    unknownOrder(r);
    r.register({ requestId: "again", lastValidBlockHeight: later, recoveryTerms: same, now: 3 });
    r.register({ requestId: "handed", lastValidBlockHeight: later, recoveryTerms: same, now: 3 });
    assert.throws(() => r.markSigned("again", "retry-signature", 4), /Outcome unknown\. Don't retry\./);
    assert.throws(() => r.markHandedToWallet("handed", 4), /Outcome unknown\. Don't retry\./);
    assert.deepEqual([r.get("again")?.history.length, r.get("again")?.signature, r.get("handed")?.history.length], [1, null, 1]);
    // A wallet's answer to a hand-off made before the hold names a transaction that exists: recorded.
    // It is not sent while the hold lasts (before: it was).
    assert.equal(r.markSigned("early", "early-signature", 5).state, "signed");
    assert.throws(() => r.markSubmitted("early", 5), /Outcome unknown\. Don't retry\./);
    // Another payer, another destination, or no recovery terms at all: not held.
    for (const [id, other] of [["other-payer", { ...same, payer: "other-payer" }],
      ["other-destination", { ...same, destination: "other-destination" }], ["no-terms", undefined]] as const) {
      r.register({ requestId: id, lastValidBlockHeight: later, now: 6, ...(other && { recoveryTerms: other }) });
      assert.equal(r.markSigned(id, id + "-signature", 7).state, "signed");
    }
    // The hold ends when the held order is resolved, here released by the absence proofs. Then only its
    // replacement is signed or handed to a wallet (t253u): the retries quoted during the hold are not
    // (before: both were). The wallet's answer to the hand-off made before the hold is sent.
    r.reconcileAbsence("r", proof);
    assert.throws(() => r.markSigned("again", "retry-signature", 8), FreshConsentRequiredError);
    assert.throws(() => r.markHandedToWallet("handed", 8), FreshConsentRequiredError);
    assert.deepEqual([r.get("again")?.history.length, r.get("again")?.signature, r.get("handed")?.history.length], [1, null, 1]);
    assert.equal(r.markSubmitted("early", 9).state, "submitted");

    // A held order with no signature (a wallet that never answered) holds the same way.
    const silent = new OrderReconciler();
    silent.register({ requestId: "silent", lastValidBlockHeight: EXPIRY, recoveryTerms: terms, now: 1 });
    silent.markHandedToWallet("silent", 2);
    silent.expireStale(EXPIRY + 1n, 3);
    silent.register({ requestId: "retry", lastValidBlockHeight: later, recoveryTerms: same, now: 4 });
    assert.throws(() => silent.markSigned("retry", "retry-signature", 5), /Outcome unknown\. Don't retry\./);
  });

  // rev12-w-008 and rev12-w-009: before, the consent receipt was recorded and then used by nothing,
  // and the cost it records was never compared with a quote.
  test("rev12-w-008: a consent receipt is used once, by a replacement at the consented quantity and cost", () => {
    const path = join(mkdtempSync(join(tmpdir(), "w008-")), "orders.synthetic.json");
    const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
    const r = open();
    unknownOrder(r);
    r.reconcileAbsence("r", proof);
    const now = Date.now();
    const next = { ...terms, startSlot: 20 };
    const quote = (book: OrderReconciler, requestId: string, consentId: string, patch: object = {}) =>
      book.register({ requestId, lastValidBlockHeight: EXPIRY + 500n, now: now + 1, recoveryTerms: next,
        replaces: { requestId: "r", consentId, currentCost: 30n }, ...patch });
    // Released, but no consent yet: nothing to use.
    const review = r.requestFreshConsent("r", 30n, now + 60_000, now);
    assert.throws(() => quote(r, "unconfirmed", review.consentId), /fresh consent required/);
    r.confirmFreshConsent("r", review.consentId, now);
    const replaces = { requestId: "r", consentId: review.consentId, currentCost: 30n };
    for (const patch of [
      { replaces: { ...replaces, consentId: "other-consent" } },
      // A quote at another cost is not what was consented to: it needs its own review.
      { replaces: { ...replaces, currentCost: 31n } },
      { replaces: { ...replaces, currentCost: 30 } },
      { replaces: { ...replaces, requestId: "missing" } },
      { recoveryTerms: { ...next, remainingQuantity: next.remainingQuantity - 1n } },
      { recoveryTerms: { ...next, payer: "other-payer" } },
      { recoveryTerms: { ...next, destination: "other-destination" } },
      { recoveryTerms: undefined },
      // The consent has run out.
      { now: review.expiresAt },
    ]) {
      assert.throws(() => quote(r, "refused", review.consentId, patch), OrderStateError);
    }
    assert.deepEqual(r.all().map((order) => order.requestId), ["r"]);
    const replacement = quote(r, "replacement", review.consentId);
    assert.deepEqual(replacement.replaces, { requestId: "r", consentId: review.consentId });
    // One use only, also after a restart; the replacement goes on like any quote.
    assert.throws(() => quote(r, "second", review.consentId), /fresh consent required/);
    const restarted = open();
    assert.deepEqual(restarted.get("replacement"), replacement);
    assert.throws(() => quote(restarted, "second", review.consentId), /fresh consent required/);
    assert.equal(restarted.markSigned("replacement", "replacement-signature", now + 2).state, "signed");

    // An order that landed was never released, so it has no consent to replace it with.
    const landed = new OrderReconciler();
    landed.register({ requestId: "r", lastValidBlockHeight: EXPIRY, recoveryTerms: terms });
    landed.markSigned("r", "original");
    landed.applyChainStatus("r", { slot: 9, err: null, confirmationStatus: "finalized" }, EXPIRY);
    assert.throws(() => quote(landed, "replacement", review.consentId), /fresh consent required/);
  });

  // rev12-w-009: before, a review's expiry was compared with the wall clock, while every other step
  // takes the caller's clock, and any expiry however late was accepted.
  test("rev12-w-009: a review runs on the caller's clock and lasts at most two minutes", () => {
    const r = new OrderReconciler();
    unknownOrder(r);
    r.reconcileAbsence("r", proof);
    const at = 1_000;
    for (const expiresAt of [at, at - 1, at + 120_001, Number.MAX_SAFE_INTEGER, at + 0.5, Number.NaN]) {
      assert.throws(() => r.requestFreshConsent("r", 30n, expiresAt, at), OrderStateError);
    }
    assert.throws(() => r.requestFreshConsent("r", 30n, at + 60_000, Number.NaN), OrderStateError);
    const review = r.requestFreshConsent("r", 30n, at + 120_000, at);
    assert.equal(review.expiresAt, at + 120_000);
    // Confirmation takes the same clock: refused at the expiry, recorded just before it.
    assert.throws(() => r.confirmFreshConsent("r", review.consentId, at + 120_000), OrderStateError);
    const consented = r.confirmFreshConsent("r", review.consentId, at + 119_999);
    assert.deepEqual(consented.consentReceipt, { consentId: review.consentId, currentCost: "30", expiresAt: at + 120_000 });
    assert.equal(consented.updatedAt, at + 119_999);
  });

  // ---------------------------------------------------------------------------------------------------
  // t253u (T3 for Charlie, 16 Dec 2026): fresh consent after an absence release is mandatory. Probes P1
  // and P5 are from the round-2 review of exec-aud006-hold-and-contradiction (BLOOM #279).

  /** Refused for want of a fresh consent, with the typed error, which is also an OrderStateError. */
  const needsConsent = (act: () => unknown) => assert.throws(act, (error: unknown) =>
    error instanceof FreshConsentRequiredError && error instanceof OrderStateError &&
    (error as Error).name === "FreshConsentRequiredError" && error.message.startsWith("fresh consent required"));

  /** Reviews and confirms a fresh consent for a released order at `at`; returns what a replacement names. */
  function consentFor(r: OrderReconciler, requestId: string, at: number, cost = 30n) {
    const review = r.requestFreshConsent(requestId, cost, at + 60_000, at);
    r.confirmFreshConsent(requestId, review.consentId, at);
    return { requestId, consentId: review.consentId, currentCost: cost };
  }

  // Rule 1, probe P1: before, consent bound only an order that passed `replaces`. An order for the same
  // payer and destination quoted after the release without it was signed and sent; if a status then
  // contradicted the release, already finalized and landed, no hold started and the incident named no
  // replacement: the trade could run twice.
  test("t253u rule 1 (P1): after an absence release only its replacement is quoted for the same payer and destination", () => {
    const path = join(mkdtempSync(join(tmpdir(), "t253u-1-")), "orders.synthetic.json");
    const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
    const r = open();
    unknownOrder(r);
    r.reconcileAbsence("r", proof, 50);
    const next = { ...terms, startSlot: 20 };
    const quote = (book: OrderReconciler, requestId: string, now: number, patch: object = {}) =>
      book.register({ requestId, lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now, ...patch });
    // Refused whatever its quantity or start slot, after a restart, and while a review is shown but not
    // yet confirmed. Before: each was quoted, then signed and sent like any order.
    needsConsent(() => quote(r, "retry", 60));
    needsConsent(() => quote(r, "smaller", 60, { recoveryTerms: { ...next, remainingQuantity: 1n } }));
    needsConsent(() => quote(open(), "after-restart", 60));
    const review = r.requestFreshConsent("r", 30n, 60 + 60_000, 60);
    needsConsent(() => quote(r, "reviewed", 61));
    assert.deepEqual(r.all().map((order) => order.requestId), ["r"]);
    // Another payer, another destination, or no recovery terms: not compared, as for the holds.
    for (const [id, patch] of [["other-payer", { recoveryTerms: { ...next, payer: "other-payer" } }],
      ["other-destination", { recoveryTerms: { ...next, destination: "other-destination" } }],
      ["no-terms", { recoveryTerms: undefined }]] as const) {
      assert.equal(quote(r, id, 61, patch).state, "quoted");
    }
    // With consent the replacement is quoted. Until it is signed or handed to a wallet the consent is
    // unused, so no other order for the payer and destination is quoted beside it.
    r.confirmFreshConsent("r", review.consentId, 62);
    const replaces = { requestId: "r", consentId: review.consentId, currentCost: 30n };
    assert.deepEqual(quote(r, "replacement", 63, { replaces }).replaces, { requestId: "r", consentId: review.consentId });
    needsConsent(() => quote(r, "beside", 64));
    needsConsent(() => quote(r, "second-replacement", 64, { replaces }));
    // Signing it uses the consent. A later order is a new order: quoted and signed.
    r.markSigned("replacement", "replacement-signature", 65);
    assert.equal(quote(r, "later", 66).state, "quoted");
    assert.equal(r.markSigned("later", "later-signature", 67).state, "signed");

    // P1: the status that contradicts the release arrives already finalized and landed. The order quoted
    // after the release without consent was refused, so nothing was signed or sent under the release.
    const book = new OrderReconciler();
    unknownOrder(book);
    book.reconcileAbsence("r", proof, 50);
    needsConsent(() => quote(book, "unconsented", 60));
    const landed = book.applyChainStatus("r", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n, 70);
    assert.deepEqual(landed.contradiction, { slot: 11, commitment: "finalized", at: 70, replacement: null });
    // The status decided the order, so the release no longer stands: a later order is a new order.
    assert.equal(quote(book, "after-incident", 71).state, "quoted");
    assert.equal(book.markSigned("after-incident", "after-incident-signature", 72).state, "signed");
  });

  // Rule 2, probe P5: before, quoting a replacement used the consent up; if it then closed unsigned, no
  // second replacement was possible. A consent is used once its replacement is signed or handed to a
  // wallet. One that closed unsigned leaves it for one new replacement while the receipt lasts.
  test("t253u rule 2 (P5): a consent is used once its replacement is signed or handed to a wallet", () => {
    for (const close of ["expired", "refused", "declined"] as const) {
      const path = join(mkdtempSync(join(tmpdir(), "t253u-2-")), "orders.synthetic.json");
      const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
      const r = open();
      unknownOrder(r);
      r.reconcileAbsence("r", proof, 50);
      const replaces = consentFor(r, "r", 1_000);
      const quote = (book: OrderReconciler, requestId: string, now: number, patch: object = {}) =>
        book.register({ requestId, lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: { ...terms, startSlot: 20 }, now, replaces, ...patch });
      quote(r, "first", 1_001, { lastValidBlockHeight: EXPIRY + 100n });
      // While the first is open, no second replacement is quoted beside it.
      needsConsent(() => quote(r, "beside", 1_002));
      if (close === "expired") assert.equal(r.expireStale(EXPIRY + 101n, 1_003).length, 1);
      if (close === "refused") r.markRejected("first", "synthetic refusal before any hand-off", 1_003);
      if (close === "declined") {
        r.markHandedToWallet("first", 1_003);
        r.markRejected("first", "synthetic wallet decline", 1_003);
      }
      assert.deepEqual([isTerminal(r.get("first")!.state), r.get("first")?.signature], [true, null]);
      const restarted = open();
      if (close === "declined") {
        // Handed to a wallet: the consent is used, whatever the wallet answered. A later order is new.
        needsConsent(() => quote(restarted, "second", 1_004));
        assert.equal(quote(restarted, "new-order", 1_004, { replaces: undefined }).state, "quoted");
        // Round-2 review: the wallet declined "first", so it closed unsigned and nothing of it can run. A
        // status that contradicts the release names the new order, signed after it, and holds its send.
        // Before: it named the declined "first", and "new-order" was sent, so the trade could run twice.
        restarted.markSigned("new-order", "new-order-signature", 1_005);
        const incident = restarted.applyChainStatus("r", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n, 1_006);
        assert.equal(incident.contradiction?.replacement, "new-order");
        assert.throws(() => restarted.markSubmitted("new-order", 1_007), /replaced order is no longer released as absent: new-order/);
        assert.equal(restarted.get("new-order")?.state, "signed");
        continue;
      }
      // Before: refused, and nothing could replace the released order. Also after a restart.
      assert.deepEqual(quote(restarted, "second", 1_004).replaces, { requestId: "r", consentId: replaces.consentId });
      // The consent is still unused, so an order that is not a replacement is still refused.
      needsConsent(() => quote(restarted, "not-a-replacement", 1_005, { replaces: undefined }));
      // Handing the second to a wallet uses it: no third replacement, and a later order is a new order.
      restarted.markHandedToWallet("second", 1_006);
      needsConsent(() => quote(restarted, "third", 1_007));
      assert.equal(quote(restarted, "new-order", 1_007, { replaces: undefined }).state, "quoted");
      // A status that contradicts the release names the replacement that used the consent: not the one
      // that closed unsigned, nor the new order made after it.
      const after = restarted.applyChainStatus("r", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n, 1_008);
      assert.equal(after.contradiction?.replacement, "second");
    }
  });

  // P5, the other half: before, a released order took one consent for good, so a consent left to run out
  // unused ended every retry. It is reviewed again once it ran out with no replacement holding it.
  test("t253u (P5): a consent that ran out unused is reviewed again; one a replacement holds is not", () => {
    for (const use of ["none", "open", "signed"] as const) {
      const r = new OrderReconciler();
      unknownOrder(r);
      r.reconcileAbsence("r", proof, 50);
      const at = 1_000;
      const first = consentFor(r, "r", at);
      const quote = (requestId: string, now: number, replaces: typeof first) => r.register({ requestId,
        lastValidBlockHeight: EXPIRY + 100n, recoveryTerms: { ...terms, startSlot: 20 }, now, replaces });
      if (use !== "none") quote("replacement", at + 1, first);
      if (use === "signed") r.markSigned("replacement", "replacement-signature", at + 2);
      // While the receipt lasts there is no new review.
      assert.throws(() => r.requestFreshConsent("r", 40n, at + 119_999, at + 59_999), OrderStateError);
      const lapsed = at + 60_000;
      if (use !== "none") {
        // Ran out, but a replacement holds it: still none.
        assert.throws(() => r.requestFreshConsent("r", 40n, lapsed + 60_000, lapsed), OrderStateError);
        if (use === "signed") continue;
        r.expireStale(EXPIRY + 101n, lapsed);
      }
      // Before: refused for good.
      const again = r.requestFreshConsent("r", 40n, lapsed + 60_000, lapsed);
      assert.notEqual(again.consentId, first.consentId);
      // Confirmation takes the same clock: refused while the earlier receipt still lasts on it.
      assert.throws(() => r.confirmFreshConsent("r", again.consentId, lapsed - 1), OrderStateError);
      const consented = r.confirmFreshConsent("r", again.consentId, lapsed + 1);
      assert.deepEqual(consented.consentReceipt, { consentId: again.consentId, currentCost: "40", expiresAt: lapsed + 60_000 });
      // The earlier consent is gone; the new one makes one replacement at the new cost.
      needsConsent(() => quote("under-earlier", lapsed + 2, first));
      const replaces = { requestId: "r", consentId: again.consentId, currentCost: 40n };
      assert.deepEqual(quote("under-new", lapsed + 2, replaces).replaces, { requestId: "r", consentId: again.consentId });
    }
  });

  // Rule 3: before, an incident named only an order that passed `replaces` for the contradicted order.
  // Every order for the same payer and destination made after the release is now its replacement: the
  // incident names one, never null when one exists, and the named order is held as a replacement is.
  test("t253u rule 3: an incident names an order made after the release and holds it", async (t) => {
    // Two lost orders for the same payer and destination, both released at 50.
    const r = new OrderReconciler();
    for (const id of ["a", "b"]) {
      r.register({ requestId: id, lastValidBlockHeight: EXPIRY, recoveryTerms: terms, now: 10 });
      r.markSigned(id, id + "-signature", 11);
    }
    for (const id of ["a", "b"]) r.markRejected(id, "synthetic refusal", 12);
    for (const id of ["a", "b"]) r.reconcileAbsence(id, { ...proof, signature: id + "-signature" }, 50);
    const next = { ...terms, startSlot: 20 };
    // "c" replaces b and is signed. Later, a's own replacement is quoted and expires unsigned.
    r.register({ requestId: "c", lastValidBlockHeight: EXPIRY + 1_000n, recoveryTerms: next, now: 60, replaces: consentFor(r, "b", 55) });
    r.markSigned("c", "c-signature", 61);
    r.register({ requestId: "a-own", lastValidBlockHeight: EXPIRY + 100n, recoveryTerms: next, now: 70, replaces: consentFor(r, "a", 65) });
    assert.deepEqual(r.expireStale(EXPIRY + 101n, 75).map((order) => order.requestId), ["a-own"]);
    // A status shows a landed after all, already finalized. Before: the incident named "a-own", which was
    // never signed, and "c", made after the release and signed, was sent. Now "c" is named and not sent.
    const after = r.applyChainStatus("a", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n, 80);
    assert.deepEqual(after.contradiction, { slot: 11, commitment: "finalized", at: 80, replacement: "c" });
    assert.throws(() => r.markSubmitted("c", 81), /replaced order is no longer released as absent: c/);
    assert.equal(r.get("c")?.state, "signed");

    await t.test("an order stored without `replaces` after the release, before t253u, is named and never signed", () => {
      const rows = new Map<string, OrderRecord>();
      const persister = {
        complete: true, all: () => [...rows.values()].map((row) => structuredClone(row)),
        save: (row: OrderRecord) => { rows.set(row.requestId, structuredClone(row)); },
      };
      const first = new OrderReconciler({ persister });
      unknownOrder(first);
      first.reconcileAbsence("r", proof, 50);
      // What an earlier version let through: quoted at 60, after the release, with no `replaces`. Another
      // was quoted at 40, while the first was held, before the release: that one is not a replacement.
      for (const [requestId, at] of [["legacy", 60], ["before", 40]] as const) {
        rows.set(requestId, {
          requestId, principal: null, state: "quoted", signature: null, slot: null, error: null,
          recoveryTerms: { ...next, remainingQuantity: next.remainingQuantity.toString(), synthetic: true, profile: "test" },
          lastValidBlockHeight: EXPIRY + 500n, createdAt: at, updatedAt: at, history: [{ state: "quoted", at }],
        });
      }
      const book = new OrderReconciler({ persister });
      // Neither is a replacement, so while the release stands neither is signed or handed to a wallet.
      // Before: "before" was signed at 61, and sent after the incident below.
      for (const requestId of ["before", "legacy"]) {
        needsConsent(() => book.markSigned(requestId, requestId + "-signature", 61));
        needsConsent(() => book.markHandedToWallet(requestId, 61));
      }
      const incident = book.applyChainStatus("r", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n, 70);
      // Before: null, and "legacy" was then signed and sent (probe P1).
      assert.equal(incident.contradiction?.replacement, "legacy");
      for (const step of [() => book.markSigned("legacy", "legacy-signature", 71), () => book.markHandedToWallet("legacy", 71)]) {
        assert.throws(step, /replaced order is no longer released as absent: legacy/);
      }
      for (const requestId of ["legacy", "before"]) {
        assert.deepEqual(book.get(requestId)?.history.map((step) => step.state), ["quoted"]);
      }
    });
  });

  // Round-0 review of this item: rule 1 ran only at registration. An order for the same payer and
  // destination quoted while the first was held, before its release, was signed or handed to a wallet after
  // the release with no consent and sent; a status that then contradicted the release, already finalized
  // and landed, named no replacement, so both trades ran (probe P1 by another route).
  test("t253u rule 1: an order quoted during the hold is not signed or handed to a wallet after the release", () => {
    for (const act of ["sign", "hand"] as const) {
      const path = join(mkdtempSync(join(tmpdir(), "t253u-hold-")), "orders.synthetic.json");
      const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
      const r = open();
      unknownOrder(r);
      const next = { ...terms, startSlot: 20 };
      r.register({ requestId: "during-hold", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now: 40 });
      r.reconcileAbsence("r", proof, 50);
      const step = (book: OrderReconciler, requestId: string, now: number) => act === "sign"
        ? book.markSigned(requestId, requestId + "-signature", now) : book.markHandedToWallet(requestId, now);
      // Before: signed or handed over at 52, then sent. Refused also after a restart, while a review is
      // shown, and while a consent is given but its replacement is only quoted.
      needsConsent(() => step(r, "during-hold", 52));
      needsConsent(() => step(open(), "during-hold", 52));
      const replaces = consentFor(r, "r", 1_000);
      needsConsent(() => step(r, "during-hold", 1_001));
      r.register({ requestId: "replacement", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now: 1_002, replaces });
      needsConsent(() => step(r, "during-hold", 1_003));
      assert.equal(r.get("during-hold")?.history.length, 1);
      // The replacement goes on and uses the consent; the earlier quote is then a new order.
      step(r, "replacement", 1_004);
      assert.equal(step(r, "during-hold", 1_005).history.length, 2);
      // An order of another payer or destination, or with no recovery terms, is not compared.
      const other = new OrderReconciler();
      unknownOrder(other);
      for (const [id, own] of [["other-payer", { ...next, payer: "other-payer" }],
        ["other-destination", { ...next, destination: "other-destination" }], ["no-terms", undefined]] as const) {
        other.register({ requestId: id, lastValidBlockHeight: EXPIRY + 500n, now: 40, ...(own && { recoveryTerms: own }) });
      }
      other.reconcileAbsence("r", proof, 50);
      for (const id of ["other-payer", "other-destination", "no-terms"]) assert.equal(step(other, id, 52).history.length, 2);
    }

    // The probe: quoted at 40 during the hold, the release at 50, then a status already finalized and
    // landed. Before: signed at 52, submitted at 53, and the incident named no replacement.
    const book = new OrderReconciler();
    unknownOrder(book);
    book.register({ requestId: "b", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: { ...terms, startSlot: 20 }, now: 40 });
    book.reconcileAbsence("r", proof, 50);
    needsConsent(() => book.markSigned("b", "b-signature", 52));
    needsConsent(() => book.markHandedToWallet("b", 52));
    assert.throws(() => book.markSubmitted("b", 53), /Can only submit a signed order/);
    const incident = book.applyChainStatus("r", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n, 60);
    // Nothing of "b" was signed or handed over, so the incident names no replacement, and only "r" was sent.
    assert.deepEqual(incident.contradiction, { slot: 11, commitment: "finalized", at: 60, replacement: null });
    assert.deepEqual(book.all().filter((order) => order.signature !== null).map((order) => order.requestId), ["r"]);
  });

  // Rule 3, round-0 review of this item: before, an incident counted only orders created at or after the
  // release. One quoted before it and signed or handed to a wallet after it was never named, so it was sent.
  test("t253u rule 3: an order signed or handed to a wallet after the release is made after it", () => {
    const next = { ...terms, startSlot: 20 };
    const landed = { slot: 11, err: null, confirmationStatus: "finalized" } as const;
    // Handed to a wallet before the hold; the wallet answers after the release. The answer is recorded
    // (its hand-off was checked when it was made), but the incident names it and its send is refused.
    const r = new OrderReconciler();
    r.register({ requestId: "early", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now: 1 });
    r.markHandedToWallet("early", 2);
    unknownOrder(r);
    r.reconcileAbsence("r", proof, 50);
    assert.equal(r.markSigned("early", "early-signature", 52).state, "signed");
    // Before: null, and "early" was then sent.
    assert.equal(r.applyChainStatus("r", landed, EXPIRY + 2n, 60).contradiction?.replacement, "early");
    assert.throws(() => r.markSubmitted("early", 61), /replaced order is no longer released as absent: early/);
    assert.equal(r.get("early")?.state, "signed");

    // Quoted before the release and stored signed, or handed to a wallet, after it by an earlier version.
    for (const [after, last] of [
      ["signed", { state: "signed", at: 52 }],
      ["handed", { state: "quoted", at: 52, note: "handed to a wallet; awaiting its answer" }],
    ] as const) {
      const rows = new Map<string, OrderRecord>();
      const persister = {
        complete: true, all: () => [...rows.values()].map((row) => structuredClone(row)),
        save: (row: OrderRecord) => { rows.set(row.requestId, structuredClone(row)); },
      };
      const first = new OrderReconciler({ persister });
      unknownOrder(first);
      first.reconcileAbsence("r", proof, 50);
      rows.set("stored", {
        requestId: "stored", principal: null, state: last.state, signature: after === "signed" ? "stored-signature" : null,
        slot: null, error: null,
        recoveryTerms: { ...next, remainingQuantity: next.remainingQuantity.toString(), synthetic: true, profile: "test" },
        lastValidBlockHeight: EXPIRY + 500n, createdAt: 40, updatedAt: 52, history: [{ state: "quoted", at: 40 }, { ...last }],
      });
      const book = new OrderReconciler({ persister });
      // Before: null.
      assert.equal(book.applyChainStatus("r", landed, EXPIRY + 2n, 60).contradiction?.replacement, "stored");
      if (after === "handed") assert.equal(book.markSigned("stored", "stored-signature", 61).state, "signed");
      assert.throws(() => book.markSubmitted("stored", 62), /replaced order is no longer released as absent: stored/);
    }
  });

  // Round-2 review nits: the edges of rule 3. An order quoted at the release step's own time is made after
  // the release; one quoted before it is not, even later in the book.
  test("t253u rule 3: an order quoted at the time of the release step is made after it", () => {
    const next = { ...terms, startSlot: 20 };
    const r = new OrderReconciler();
    unknownOrder(r);
    // Both quoted while "r" was held: one at 50, the release step's time, then one at 49.
    r.register({ requestId: "at-release", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now: 50 });
    r.register({ requestId: "before", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now: 49 });
    r.reconcileAbsence("r", proof, 50);
    const incident = r.applyChainStatus("r", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n, 60);
    assert.equal(incident.contradiction?.replacement, "at-release");
    assert.throws(() => r.markSigned("at-release", "at-release-signature", 61),
      /replaced order is no longer released as absent: at-release/);
    // The status decided "r", so its release no longer stands: the order quoted before it is a new order.
    assert.equal(r.markSigned("before", "before-signature", 62).state, "signed");
  });

  // Of two orders that rank the same (here two replacements that each closed unsigned), the incident
  // names the later in the book.
  test("t253u rule 3: of two orders of equal rank, the incident names the later in the book", () => {
    const r = new OrderReconciler();
    unknownOrder(r);
    r.reconcileAbsence("r", proof, 50);
    const replaces = consentFor(r, "r", 1_000);
    const quote = (requestId: string, now: number) => r.register({ requestId, lastValidBlockHeight: EXPIRY + 100n,
      recoveryTerms: { ...terms, startSlot: 20 }, now, replaces });
    quote("first", 1_001);
    assert.equal(r.expireStale(EXPIRY + 101n, 1_002).length, 1);
    quote("second", 1_003);
    r.markRejected("second", "synthetic refusal before any hand-off", 1_004);
    assert.deepEqual(["first", "second"].map((id) => r.get(id)?.state), ["expired", "rejected"]);
    const incident = r.applyChainStatus("r", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n, 1_005);
    assert.equal(incident.contradiction?.replacement, "second");
  });

  // Round-3 review of this item: a signed replacement that ended without a trade still ranked as one that may
  // run. It reverted (finalized as failed), or the absence proofs released it in turn. The incident named it,
  // so the order made after it that may still run was not held and was sent: the trade could run twice.
  test("t253u rule 3: an incident ranks a replacement that reverted or was released as absent as closed", () => {
    const next = { ...terms, startSlot: 20 };
    const landed = { slot: 11, err: null, confirmationStatus: "finalized" } as const;
    const quote = (book: OrderReconciler, requestId: string, now: number, replaces?: ReturnType<typeof consentFor>) =>
      book.register({ requestId, lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now, ...(replaces && { replaces }) });
    // (a) The replacement reverted. Its signature used the consent, so the user's retry is a new order. Before:
    // the incident named "R" and "N" was sent, signed before the incident or only quoted then.
    for (const step of ["signed", "quoted"] as const) {
      const path = join(mkdtempSync(join(tmpdir(), "t253u-failed-")), "orders.synthetic.json");
      const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
      const r = open();
      unknownOrder(r);
      r.reconcileAbsence("r", proof, 50);
      quote(r, "R", 1_001, consentFor(r, "r", 1_000));
      r.markSigned("R", "R-signature", 1_002);
      r.markSubmitted("R", 1_003);
      r.applyChainStatus("R", { slot: 30, err: { InstructionError: [0, "x"] }, confirmationStatus: "finalized" }, EXPIRY + 2n, 1_004);
      assert.equal(r.get("R")?.state, "failed");
      // "R" holds the consent: no new review for "r" once its receipt ran out at 61,000.
      assert.throws(() => r.requestFreshConsent("r", 30n, 70_000 + 60_000, 70_000), OrderStateError);
      assert.equal(quote(r, "N", 70_001).state, "quoted");
      if (step === "signed") r.markSigned("N", "N-signature", 70_002);
      const book = open();
      const incident = book.applyChainStatus("r", landed, EXPIRY + 3n, 70_003);
      assert.equal(incident.contradiction?.replacement, "N");
      if (step === "quoted") {
        assert.throws(() => book.markSigned("N", "N-signature", 70_004), /replaced order is no longer released as absent: N/);
        assert.throws(() => book.markHandedToWallet("N", 70_004), /replaced order is no longer released as absent: N/);
      } else {
        assert.throws(() => book.markSubmitted("N", 70_004), /replaced order is no longer released as absent: N/);
      }
      assert.equal(book.get("N")?.state, step);
    }

    // (b) The replacement was lost, held and released by the absence proofs in turn; with a consent for it,
    // "R2" replaces it and is signed. Before: the incident on "r" named "R", and "R2", the replacement of r's
    // replacement, was sent.
    const r = new OrderReconciler();
    unknownOrder(r);
    r.reconcileAbsence("r", proof, 50);
    r.register({ requestId: "R", lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now: 1_001, replaces: consentFor(r, "r", 1_000) });
    r.markSigned("R", "R-signature", 1_002);
    r.markSubmitted("R", 1_003);
    r.applyChainStatus("R", null, EXPIRY + 501n, 1_004);
    r.reconcileAbsence("R", { ...proof, signature: "R-signature", blockHeight: EXPIRY + 501n, slot: 30, historyFromSlot: 20 }, 1_005);
    assert.equal(r.get("R")?.state, "reconciled-absent");
    r.register({ requestId: "R2", lastValidBlockHeight: EXPIRY + 900n, recoveryTerms: next, now: 1_011, replaces: consentFor(r, "R", 1_010) });
    r.markSigned("R2", "R2-signature", 1_012);
    const incident = r.applyChainStatus("r", landed, EXPIRY + 502n, 1_013);
    assert.equal(incident.contradiction?.replacement, "R2");
    assert.throws(() => r.markSubmitted("R2", 1_014), /replaced order is no longer released as absent: R2/);
    assert.equal(r.get("R2")?.state, "signed");
    // A replacement that landed is the duplicate itself: the incident names it.
    const dup = new OrderReconciler();
    unknownOrder(dup);
    dup.reconcileAbsence("r", proof, 50);
    quote(dup, "R", 1_001, consentFor(dup, "r", 1_000));
    dup.markSigned("R", "R-signature", 1_002);
    dup.markSubmitted("R", 1_003);
    dup.applyChainStatus("R", { slot: 30, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n, 1_004);
    quote(dup, "N", 1_005);
    assert.equal(dup.applyChainStatus("r", landed, EXPIRY + 3n, 1_006).contradiction?.replacement, "R");
  });

  // Round-4 review of this item (two reviewers): an incident names one order when it is recorded, and only
  // that order was held. Another order made after the release was sent once the named one ended without a
  // trade after the incident, or when two orders followed a declined replacement and only the later was named:
  // the trade could run twice. Every order for the payer and destination made after the release and by the
  // incident's time is now held. One made after it is a new order.
  test("t253u rule 3: an incident holds every order made after the release and by its time", () => {
    const next = { ...terms, startSlot: 20 };
    const landed = { slot: 11, err: null, confirmationStatus: "finalized" } as const;
    const quote = (book: OrderReconciler, requestId: string, now: number, replaces?: ReturnType<typeof consentFor>) =>
      book.register({ requestId, lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now, ...(replaces && { replaces }) });
    /** Refused as a replacement of the contradicted order: the send if it is signed, else the sign and the hand-off. */
    const held = (book: OrderReconciler, id: string, now: number) => {
      const pattern = new RegExp("replaced order is no longer released as absent: " + id + "$");
      const state = book.get(id)?.state;
      const steps = state === "signed" ? [() => book.markSubmitted(id, now)]
        : [() => book.markSigned(id, id + "-signature", now), () => book.markHandedToWallet(id, now)];
      for (const step of steps) assert.throws(step, pattern);
      assert.equal(book.get(id)?.state, state);
    };

    // (a) The incident names "R", the replacement that used the consent, and "R" ends without a trade after
    // it: the wallet declines it, or a sender refuses it and the absence proofs release it. Also across a
    // restart. Before: "N", a new order signed after the release and before the incident, was sent.
    for (const close of ["declined", "released"] as const) {
      const path = join(mkdtempSync(join(tmpdir(), "t253u-window-")), "orders.synthetic.json");
      const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
      const r = open();
      unknownOrder(r);
      r.reconcileAbsence("r", proof, 50);
      quote(r, "R", 1_001, consentFor(r, "r", 1_000));
      if (close === "declined") r.markHandedToWallet("R", 1_002);
      else r.markSigned("R", "R-signature", 1_002);
      assert.equal(quote(r, "N", 1_003).state, "quoted");
      r.markSigned("N", "N-signature", 1_004);
      assert.equal(r.applyChainStatus("r", landed, EXPIRY + 2n, 1_005).contradiction?.replacement, "R");
      const book = open();
      if (close === "declined") book.markRejected("R", "synthetic wallet decline", 1_006);
      else {
        book.markRejected("R", "synthetic sender refusal", 1_006);
        book.reconcileAbsence("R", { ...proof, signature: "R-signature", blockHeight: EXPIRY + 501n, slot: 30, historyFromSlot: 20 }, 1_007);
      }
      assert.equal(book.get("R")?.state, close === "declined" ? "rejected" : "reconciled-absent");
      held(book, "N", 1_008);
      held(open(), "N", 1_008);
      if (close === "released") continue;
      // An order made after the incident is a new order: the user was told "Don't retry" before it was made.
      assert.equal(quote(book, "after", 1_009).state, "quoted");
      assert.equal(book.markSigned("after", "after-signature", 1_010).state, "signed");
      assert.equal(book.markSubmitted("after", 1_011).state, "submitted");
    }

    // (b) Two new orders follow a declined replacement. Both rank the same and the incident names the later.
    // Before: the earlier was signed, or sent, after the incident.
    for (const [first, second] of [["signed", "quoted"], ["signed", "signed"], ["quoted", "signed"]] as const) {
      const r = new OrderReconciler();
      unknownOrder(r);
      r.reconcileAbsence("r", proof, 50);
      quote(r, "R", 1_001, consentFor(r, "r", 1_000));
      r.markHandedToWallet("R", 1_002);
      r.markRejected("R", "synthetic wallet decline", 1_003);
      quote(r, "N1", 1_004);
      if (first === "signed") r.markSigned("N1", "N1-signature", 1_005);
      quote(r, "N2", 1_006);
      if (second === "signed") r.markSigned("N2", "N2-signature", 1_007);
      assert.equal(r.applyChainStatus("r", landed, EXPIRY + 2n, 1_008).contradiction?.replacement, "N2");
      held(r, "N1", 1_009);
      held(r, "N2", 1_009);
      assert.deepEqual(["N1", "N2"].map((id) => r.get(id)?.state), [first, second]);
    }

    // (c) Made after the release by a step taken after it: "early", handed to a wallet before the hold, was
    // signed by it after the release; "during-hold", quoted while "r" was held, was handed to a wallet after the
    // release and its wallet signs after the incident. The incident names "R", which the wallet then declines.
    // Before: each was sent.
    for (const id of ["early", "during-hold"] as const) {
      const r = new OrderReconciler();
      if (id === "early") {
        quote(r, "early", 1);
        r.markHandedToWallet("early", 2);
      }
      unknownOrder(r);
      if (id === "during-hold") quote(r, "during-hold", 40);
      r.reconcileAbsence("r", proof, 50);
      if (id === "early") r.markSigned("early", "early-signature", 52);
      quote(r, "R", 1_001, consentFor(r, "r", 1_000));
      r.markHandedToWallet("R", 1_002);
      if (id === "during-hold") r.markHandedToWallet("during-hold", 1_003);
      assert.equal(r.applyChainStatus("r", landed, EXPIRY + 2n, 1_005).contradiction?.replacement, "R");
      r.markRejected("R", "synthetic wallet decline", 1_006);
      if (id === "during-hold") assert.equal(r.markSigned("during-hold", "during-hold-signature", 1_007).state, "signed");
      held(r, id, 1_008);
    }

    // (d) Both ends of the window are inclusive: "at-release" was quoted at the release step's time, and
    // "same-time" was quoted and signed at the incident's time (a clock of seconds gives many steps one time).
    const r = new OrderReconciler();
    unknownOrder(r);
    quote(r, "at-release", 50);
    r.reconcileAbsence("r", proof, 50);
    quote(r, "R", 1_001, consentFor(r, "r", 1_000));
    r.markHandedToWallet("R", 1_002);
    quote(r, "same-time", 1_005);
    r.markSigned("same-time", "same-time-signature", 1_005);
    assert.equal(r.applyChainStatus("r", landed, EXPIRY + 2n, 1_005).contradiction?.replacement, "R");
    r.markRejected("R", "synthetic wallet decline", 1_006);
    held(r, "at-release", 1_007);
    held(r, "same-time", 1_007);
  });

  // ---------------------------------------------------------------------------------------------------
  // exec-06 (plan-02 rank 5, asked for by the reviews of #161 and #279). A wallet hand-off held with no
  // signature had no release, so it held its payer and its destination for good. The two absence proofs of
  // owner pick B2 now release it. They are bound to the message handed over, by its bytes, never by a guessed
  // signature.

  /** The serialized message handed to the wallet, the bytes it signs. Synthetic bytes, no real transaction. */
  const handedMessage = Uint8Array.from({ length: 160 }, (_, index) => (index * 37 + 11) % 256);
  /** The same message with its last byte changed, so another transaction. */
  const otherMessage = handedMessage.map((byte, index) => index === handedMessage.length - 1 ? byte ^ 1 : byte);

  /** Deterministic, synthetic Ed25519 pairs for offline wallet answers. */
  function syntheticWallet(fill: number) {
    const key = createPrivateKey({
      format: "der", type: "pkcs8",
      key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, fill)]),
    });
    const signer = encodeBase58(createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32));
    return { signer, signature: (message: Uint8Array) => encodeBase58(sign(null, message, key)) };
  }

  const wallet = syntheticWallet(1);
  const stranger = syntheticWallet(2);
  const walletTerms = { ...terms, payer: wallet.signer };
  const answer = { message: handedMessage, signer: wallet.signer };
  const signature = wallet.signature(handedMessage);
  const changedAnswer = { ...answer, message: otherMessage };
  const changedSignature = wallet.signature(otherMessage);
  const changedNote = "wallet signed a different message, awaiting chain reconciliation";

  function handOff(r: OrderReconciler, payer = wallet.signer) {
    r.register({ requestId: "bound", lastValidBlockHeight: EXPIRY, recoveryTerms: { ...terms, payer }, now: 1 });
    return r.markHandedToWallet("bound", 2, handedMessage);
  }

  test("invalid signature text never consumes the wallet answer", () => {
    let saved: OrderRecord | undefined;
    let writes = 0;
    const r = new OrderReconciler({ persister: {
      complete: true, all: () => saved ? [saved] : [],
      save(record) { saved = record; writes++; },
    } });
    const before = handOff(r);
    const raw = decodeBase58(signature);
    const invalid = ["not-a-signature", " ", "AQID", "undefined", "", null, undefined, [signature],
      signature + "\n", "1" + signature, "1".repeat(89), encodeBase58(raw.subarray(1)),
      encodeBase58(new Uint8Array(64)), encodeBase58(Uint8Array.from([...raw, 0]))];
    for (const bad of invalid) {
      assert.throws(() => r.markSigned("bound", bad as string, 3, answer), OrderStateError);
      assert.deepEqual(r.get("bound"), before);
      assert.equal(writes, 2);
    }
    const signed = r.markSigned("bound", signature, 4, answer);
    assert.equal(signed.state, "signed");
    assert.equal(signed.signature, signature);
    assert.equal(writes, 3);
    assert.equal(r.markSubmitted("bound", 5).state, "submitted");
  });

  test("only the recorded payer can authenticate the exact answer bytes", () => {
    const r = new OrderReconciler();
    const before = handOff(r);
    const wrong = stranger.signature(handedMessage);
    const altered = decodeBase58(signature);
    altered[40] ^= 1;
    const empty = new Uint8Array();
    assert.throws(() => r.markSigned("bound", signature, 3), OrderStateError);
    for (const [candidate, response] of [
      [wrong, { ...answer, signer: stranger.signer }],
      [wrong, answer],
      [signature, { ...answer, signer: stranger.signer }],
      [signature, { ...answer, message: otherMessage }],
      [encodeBase58(altered), answer],
      [wallet.signature(empty), { ...answer, message: empty }],
      [signature, { ...answer, message: [...handedMessage] }],
      [signature, { ...answer, signer: [wallet.signer] }],
      [signature, { message: handedMessage }],
      [signature, { signer: wallet.signer }],
      [signature, null],
    ] as const) {
      assert.throws(() => r.markSigned("bound", candidate, 3, response as typeof answer), OrderStateError);
      assert.deepEqual(r.get("bound"), before);
    }
    const padded = Buffer.concat([Buffer.of(0), handedMessage, Buffer.of(0)]);
    const signed = r.markSigned("bound", signature, 4, { ...answer, message: padded.subarray(1, -1) });
    assert.equal(signed.state, "signed");
    assert.equal(signed.signature, signature);
  });

  test("an answer cannot supply its own missing payer", () => {
    const r = new OrderReconciler();
    quoted(r);
    const before = r.markHandedToWallet("req-1", 1_001, handedMessage);
    assert.throws(() => r.markSigned("req-1", signature, 1_002, answer), OrderStateError);
    assert.deepEqual(r.get("req-1"), before);
  });

  test("invalid payer addresses and unreadable answers fail closed", () => {
    for (const signer of ["payer", "1".repeat(32), "1" + wallet.signer, wallet.signer + " "]) {
      const r = new OrderReconciler();
      const before = handOff(r, signer);
      assert.throws(() => r.markSigned("bound", signature, 3, { ...answer, signer }), OrderStateError);
      assert.deepEqual(r.get("bound"), before);
    }
    const r = new OrderReconciler();
    const before = handOff(r);
    assert.throws(() => r.markSigned("bound", signature, 3, {
      signer: wallet.signer,
      get message(): Uint8Array { throw new Error("unavailable"); },
    }), OrderStateError);
    assert.deepEqual(r.get("bound"), before);
    assert.equal(r.markSigned("bound", signature, 4, answer).state, "signed");
  });

  test("reading an answer cannot undo an intervening hold", () => {
    const r = new OrderReconciler();
    handOff(r);
    const changed = wallet.signature(otherMessage);
    assert.throws(() => r.markSigned("bound", signature, 4, {
      signer: wallet.signer,
      get message() {
        r.markSigned("bound", changed, 3, { ...answer, message: otherMessage });
        return handedMessage;
      },
    }), /Order changed during wallet verification/);
    assert.equal(r.get("bound")?.signature, changed);
    assert.equal(r.get("bound")?.state, "unknown-pending-reconciliation");
  });

  test("a changed wallet message stays held across restarts and empty lookups", () => {
    const path = join(mkdtempSync(join(tmpdir(), "wallet-answer-")), "orders.synthetic.json");
    const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
    const r = open();
    const before = handOff(r);
    const changed = wallet.signature(otherMessage);
    let reads = 0;
    const held = r.markSigned("bound", changed, 3, {
      signer: wallet.signer,
      get message() { return ++reads === 1 ? otherMessage : handedMessage; },
    });
    assert.equal(reads, 1);
    assert.equal(held.state, "unknown-pending-reconciliation");
    assert.equal(held.replaceable, false);
    assert.equal(held.signature, changed);
    assert.deepEqual(held.handoff, before.handoff);
    assert.equal(held.history.some(step => step.state === "signed"), false);
    const book = open();
    assert.deepEqual(book.inFlight(), [held]);
    assert.throws(() => book.markSubmitted("bound", 4), /Can only submit a signed order/);
    assert.throws(() => book.markSigned("bound", signature, 4, answer), /Can only sign a quoted order/);
    book.applyChainStatus("bound", null, EXPIRY + 1n, 5);
    // The original height cannot prove expiry of a different blockhash.
    const restarted = open();
    assert.throws(() => restarted.reconcileAbsence("bound", { ...proof, signature: changed, payer: wallet.signer }, 6),
      /inconclusive finalized reconciliation/);
    assert.equal(restarted.get("bound")?.state, "unknown-pending-reconciliation");
    assert.equal(restarted.applyChainStatus("bound", { slot: 11, err: null, confirmationStatus: "finalized" },
      EXPIRY + 2n, 7).state, "landed");
  });

  test("a late wallet answer needs verification and stays held", () => {
    const r = new OrderReconciler();
    handOff(r);
    r.expireStale(EXPIRY + 1n, 3);
    const before = r.get("bound");
    assert.throws(() => r.markSigned("bound", stranger.signature(handedMessage), 4, answer), OrderStateError);
    assert.deepEqual(r.get("bound"), before);
    const held = r.markSigned("bound", signature, 5, answer);
    assert.equal(held.state, "unknown-pending-reconciliation");
    assert.equal(held.signature, signature);
    assert.deepEqual(r.inFlight(), [held]);
    assert.equal(r.reconcileAbsence("bound", { ...proof, signature, payer: wallet.signer }, 6).state, "reconciled-absent");

    const late = new OrderReconciler();
    expireHandOff(late);
    const changed = late.markSigned("bound", changedSignature, 5, changedAnswer);
    assert.equal(changed.history.at(-1)?.note, changedNote);
    assert.throws(() => late.reconcileAbsence("bound", { ...proof, signature: changedSignature, payer: wallet.signer }, 6),
      /inconclusive finalized reconciliation/);
    assert.deepEqual(late.inFlight(), [changed]);
  });

  /** SHA-256 as lowercase hex, computed apart from the reconciler (WebCrypto). */
  async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  /** Quoted at 1, handed to a wallet at 2 with `message` (null for none), held at its height at 3. */
  function unansweredOrder(r: OrderReconciler, requestId = "silent", message: Uint8Array | null = handedMessage) {
    r.register({ requestId, lastValidBlockHeight: EXPIRY, recoveryTerms: terms, now: 1 });
    r.markHandedToWallet(requestId, 2, message ?? undefined);
    r.expireStale(EXPIRY + 1n, 3);
  }

  /** Both proofs of B2 for an unanswered hand-off, read at finalized and bound to its message. */
  const unanswered = (messageSha256: string) => ({ synthetic: true, profile: "test", messageSha256, commitment: "finalized",
    slot: 9, blockHeight: EXPIRY + 1n, historyFromSlot: 2, payer: "payer", matchingMessage: false });

  function expireHandOff(r: OrderReconciler) {
    const handed = handOff(r);
    r.expireStale(EXPIRY + 1n, 3);
    return { ...unanswered(handed.handoff!.messageSha256), payer: wallet.signer };
  }

  test("another order's answer is refused before and after release", () => {
    for (const released of [false, true]) {
      const r = new OrderReconciler();
      r.register({ requestId: "other", lastValidBlockHeight: EXPIRY + 100n, recoveryTerms: walletTerms, now: 1 });
      r.markHandedToWallet("other", 2, otherMessage);
      if (released) r.reconcileAbsence("bound", expireHandOff(r), 4);
      else handOff(r);
      const before = r.all();
      assert.throws(() => r.markSigned("bound", changedSignature, 5, changedAnswer), OrderStateError);
      assert.deepEqual(r.all(), before);
      assert.equal(r.markSigned("other", changedSignature, 6, changedAnswer).state, "signed");
      const own = r.markSigned("bound", signature, 7, answer);
      assert.equal(own.state, released ? "reconciled-absent" : "signed");
      assert.equal(own.signature, signature);
    }
  });

  test("reading absence evidence cannot erase a verified wallet answer", () => {
    const path = join(mkdtempSync(join(tmpdir(), "wallet-evidence-")), "orders.synthetic.json");
    const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
    const r = open();
    const evidence = expireHandOff(r);
    assert.throws(() => r.reconcileAbsence("bound", {
      ...evidence,
      get matchingMessage() {
        r.markSigned("bound", changedSignature, 4, changedAnswer);
        return false;
      },
    }, 5), /Order changed during absence reconciliation/);
    const held = r.get("bound")!;
    assert.equal(held.signature, changedSignature);
    assert.equal(held.state, "unknown-pending-reconciliation");
    assert.equal(held.absence, undefined);
    assert.deepEqual(open().inFlight(), [held]);
  });

  test("a changed answer after release blocks consent and replacement", () => {
    const r = new OrderReconciler();
    r.reconcileAbsence("bound", expireHandOff(r), 4);
    const replaces = consentFor(r, "bound", 5);
    r.markSigned("bound", changedSignature, 6, changedAnswer);
    needsConsent(() => r.register({ requestId: "retry", lastValidBlockHeight: EXPIRY + 100n,
      recoveryTerms: walletTerms, replaces, now: 7 }));
    assert.throws(() => r.requestFreshConsent("bound", 30n, 70_000, 60_006), /fresh priced review unavailable/);
  });

  test("a changed answer after release stays pollable and can contradict it", () => {
    const path = join(mkdtempSync(join(tmpdir(), "wallet-release-")), "orders.synthetic.json");
    const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
    const r = open();
    const released = r.reconcileAbsence("bound", expireHandOff(r), 4);
    r.register({ requestId: "retry", lastValidBlockHeight: EXPIRY + 100n, recoveryTerms: walletTerms,
      replaces: consentFor(r, "bound", 5), now: 6 });
    const retry = { ...answer, message: Uint8Array.of(1, 2, 3) };
    r.markHandedToWallet("retry", 7, retry.message);
    r.markSigned("retry", wallet.signature(retry.message), 7, retry);
    const held = r.markSigned("bound", changedSignature, 8, changedAnswer);
    assert.equal(held.state, "unknown-pending-reconciliation");
    assert.equal(held.signature, changedSignature);
    assert.equal(held.replaceable, false);
    assert.deepEqual(held.absence, released.absence);
    assert.deepEqual(held.history.at(-1), { state: held.state, at: 8, note: changedNote });
    const restarted = open();
    assert.deepEqual(restarted.inFlight(), [held]);
    assert.throws(() => restarted.markSubmitted("bound", 9), /Can only submit a signed order/);
    assert.throws(() => restarted.markSubmitted("retry", 9), /Outcome unknown/);
    assert.deepEqual(restarted.applyChainStatus("bound", null, EXPIRY + 2n, 10), held);
    const landed = restarted.applyChainStatus("bound", { slot: 11, err: null, confirmationStatus: "finalized" },
      EXPIRY + 2n, 11);
    assert.equal(landed.state, "landed");
    assert.deepEqual(landed.contradiction, { slot: 11, commitment: "finalized", at: 11, replacement: "retry" });
    assert.deepEqual(open().get("bound"), landed);
  });

  test("exec-06: both finalized proofs for the message that was handed over release an unanswered wallet hand-off", async () => {
    const digest = await sha256Hex(handedMessage);
    const r = new OrderReconciler();
    unansweredOrder(r);
    const held = r.get("silent")!;
    assert.deepEqual([held.state, held.signature, held.handoff], ["unknown-pending-reconciliation", null, { messageSha256: digest }]);
    // Before: refused like any evidence for an order with no signature, so the order stayed held.
    const released = r.reconcileAbsence("silent", unanswered(digest), 40);
    assert.equal(released.state, "reconciled-absent");
    assert.equal(released.signature, null);
    assert.equal(released.replaceable, false);
    assert.deepEqual(released.handoff, { messageSha256: digest });
    assert.deepEqual(released.history.map((step) => [step.state, step.at, step.note]), [
      ["quoted", 1, undefined],
      ["quoted", 2, "handed to a wallet; awaiting its answer"],
      ["unknown-pending-reconciliation", 3, "handed to a wallet before block 445072052 passed; awaiting reconciliation"],
      ["reconciled-absent", 40, "Finalized reconciliation found no execution."],
    ]);
    // The release records the receipt and the step that the signed path records, field for field.
    const signed = new OrderReconciler();
    unknownOrder(signed);
    const signedRelease = signed.reconcileAbsence("r", proof, 40);
    assert.deepEqual(released.absence, { slot: 9, blockHeight: "445072053", historyFromSlot: 2 });
    assert.deepEqual(released.absence, signedRelease.absence);
    assert.deepEqual(released.history.at(-1), signedRelease.history.at(-1));
    // Released once: the proofs never run again. With no signature, no chain status applies yet.
    assert.throws(() => r.reconcileAbsence("silent", unanswered(digest), 41), /inconclusive finalized reconciliation/);
    assert.throws(() => r.applyChainStatus("silent", { slot: 9, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n, 41),
      /Chain status needs a signed order/);
    assert.deepEqual(r.inFlight(), []);
    assert.deepEqual(r.get("silent"), released);
  });

  // Each refusal leaves the order held and unchanged; the complete proofs still release that same order.
  test("exec-06: neither expiry alone, nor a read short of finalized, part of the window or a matching message releases it", async () => {
    const digest = await sha256Hex(handedMessage);
    const evidence = unanswered(digest);
    const refused: Array<[string, Readonly<Record<string, unknown>> | null]> = [
      // Expiry alone: the height passed and nothing else was read.
      ["expiry alone", { synthetic: true, profile: "test", messageSha256: digest, commitment: "finalized", slot: 9, blockHeight: EXPIRY + 1n }],
      ["height not past", { ...evidence, blockHeight: EXPIRY }],
      ["height as a number", { ...evidence, blockHeight: Number(EXPIRY + 1n) }],
      ["confirmed read", { ...evidence, commitment: "confirmed" }],
      ["processed read", { ...evidence, commitment: "processed" }],
      ["no commitment", { ...evidence, commitment: undefined }],
      // Part of the window: the history starts after the quote's start slot, or the bank precedes it.
      ["window from a later slot", { ...evidence, historyFromSlot: 3 }],
      ["no window start", { ...evidence, historyFromSlot: undefined }],
      ["negative window start", { ...evidence, historyFromSlot: -1 }],
      ["bank before the start slot", { ...evidence, slot: 1 }],
      ["fractional bank slot", { ...evidence, slot: 9.5 }],
      ["matching message", { ...evidence, matchingMessage: true }],
      ["no match result", { ...evidence, matchingMessage: undefined }],
      ["match result as text", { ...evidence, matchingMessage: "false" }],
      ["another message", { ...evidence, messageSha256: await sha256Hex(otherMessage) }],
      ["digest in upper case", { ...evidence, messageSha256: digest.toUpperCase() }],
      ["no message", { ...evidence, messageSha256: undefined }],
      // A signature, a status or a match by transfers is a guess for an order that has no signature.
      ["guessed signature", { ...evidence, signature: "guessed" }],
      ["null signature", { ...evidence, signature: null }],
      ["status", { ...evidence, status: null }],
      ["debit match", { ...evidence, matchingDebit: false }],
      ["credit match", { ...evidence, matchingCredit: false }],
      ["signed-order proof", proof],
      ["another payer", { ...evidence, payer: "other" }],
      ["not synthetic", { ...evidence, synthetic: false }],
      ["devnet profile", { ...evidence, profile: "devnet" }],
      ["nothing", {}],
      ["null", null],
    ];
    for (const [name, patch] of refused) {
      const r = new OrderReconciler();
      unansweredOrder(r);
      const held = r.get("silent");
      assert.throws(() => r.reconcileAbsence("silent", patch!, 40), /inconclusive finalized reconciliation/, name);
      assert.deepEqual(r.get("silent"), held, name);
      // Not a refusal of every unsigned order: the complete proofs release this one.
      assert.equal(r.reconcileAbsence("silent", evidence, 41).state, "reconciled-absent", name);
    }
  });

  // Without a recorded message, a hold and recovery terms, the proofs have nothing to bind to.
  test("exec-06: the unsigned proofs need a held hand-off, its recovery terms and a recorded message digest", async () => {
    const digest = await sha256Hex(handedMessage);
    // Handed over without its bytes: held, with no message to bind a proof to.
    const noBytes = new OrderReconciler();
    unansweredOrder(noBytes, "silent", null);
    assert.equal(Object.hasOwn(noBytes.get("silent")!, "handoff"), false);
    assert.throws(() => noBytes.reconcileAbsence("silent", unanswered(digest), 40), /inconclusive finalized reconciliation/);
    assert.equal(noBytes.get("silent")?.state, "unknown-pending-reconciliation");
    // Handed over and still within its height: the wallet may yet sign, so it is released only once held.
    const open = new OrderReconciler();
    open.register({ requestId: "silent", lastValidBlockHeight: EXPIRY, recoveryTerms: terms, now: 1 });
    open.markHandedToWallet("silent", 2, handedMessage);
    assert.throws(() => open.reconcileAbsence("silent", unanswered(digest), 40), /inconclusive finalized reconciliation/);
    assert.equal(open.get("silent")?.state, "quoted");
    open.expireStale(EXPIRY + 1n, 41);
    assert.equal(open.reconcileAbsence("silent", unanswered(digest), 42).state, "reconciled-absent");
    // Declined by its wallet: it closed already, so there is nothing to release.
    const declined = new OrderReconciler();
    declined.register({ requestId: "silent", lastValidBlockHeight: EXPIRY, recoveryTerms: terms, now: 1 });
    declined.markHandedToWallet("silent", 2, handedMessage);
    declined.markRejected("silent", "synthetic wallet decline", 3);
    assert.throws(() => declined.reconcileAbsence("silent", unanswered(digest), 40), /inconclusive finalized reconciliation/);
    assert.equal(declined.get("silent")?.state, "rejected");
    // No recovery terms: no payer and no window to read.
    const noTerms = new OrderReconciler();
    noTerms.register({ requestId: "silent", lastValidBlockHeight: EXPIRY, now: 1 });
    noTerms.markHandedToWallet("silent", 2, handedMessage);
    noTerms.expireStale(EXPIRY + 1n, 3);
    assert.throws(() => noTerms.reconcileAbsence("silent", unanswered(digest), 40), /inconclusive finalized reconciliation/);
    assert.equal(noTerms.get("silent")?.state, "unknown-pending-reconciliation");
    assert.throws(() => noTerms.reconcileAbsence("missing", unanswered(digest), 40), /inconclusive finalized reconciliation/);
  });

  // Each field is read once, so evidence that changes between reads cannot pass the check and store another value.
  test("exec-06: the unsigned proofs read each evidence field once", async () => {
    const digest = await sha256Hex(handedMessage);
    const r = new OrderReconciler();
    unansweredOrder(r);
    const reads = new Map<string, number>();
    const counted = new Proxy(unanswered(digest), {
      get(target, key, receiver) {
        reads.set(String(key), (reads.get(String(key)) ?? 0) + 1);
        // A second read of the slot would see an invalid one.
        return key === "slot" && reads.get("slot")! > 1 ? -1 : Reflect.get(target, key, receiver);
      },
    });
    assert.deepEqual(r.reconcileAbsence("silent", counted, 40).absence, { slot: 9, blockHeight: "445072053", historyFromSlot: 2 });
    assert.deepEqual([...reads].filter(([, count]) => count !== 1), []);
    assert.ok(reads.has("matchingMessage") && reads.has("messageSha256"));
  });

  // A released hand-off and a released signed order hold, then free, later orders for the same payer and
  // destination in the same steps: the hold first, then fresh consent and one replacement (exec-aud006, t253u).
  test("exec-06: a released unanswered hand-off frees later orders in exactly the same steps as a released signed order does", async () => {
    const digest = await sha256Hex(handedMessage);
    const next = { ...terms, startSlot: 20 };
    const outcome = (act: () => unknown) => {
      try {
        act();
        return "done";
      } catch (error) {
        return (error as Error).name + "|" + (error as Error).message;
      }
    };
    const steps = (kind: "signed" | "unanswered") => {
      const path = join(mkdtempSync(join(tmpdir(), "exec-06-")), "orders.synthetic.json");
      const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
      const r = open();
      if (kind === "unanswered") unansweredOrder(r, "r");
      else {
        r.register({ requestId: "r", lastValidBlockHeight: EXPIRY, recoveryTerms: terms, now: 1 });
        r.markSigned("r", "original", 2);
        r.expireStale(EXPIRY + 1n, 3);
      }
      const quote = (book: OrderReconciler, requestId: string, now: number, patch: object = {}) =>
        book.register({ requestId, lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: next, now, ...patch });
      // While "r" is held, an order for its payer and destination is quoted but not signed or handed over.
      const seen = [
        outcome(() => quote(r, "during-hold", 40)),
        outcome(() => r.markSigned("during-hold", "during-hold-signature", 41)),
        outcome(() => r.markHandedToWallet("during-hold", 41, otherMessage)),
        outcome(() => r.reconcileAbsence("r", kind === "signed" ? proof : unanswered(digest), 50)),
      ];
      // After the release and a restart, only its replacement goes on, under a fresh priced consent, until one uses it.
      const book = open();
      seen.push(book.get("r")!.state, String(new FileOrderStore(path).complete),
        outcome(() => quote(book, "retry", 60)),
        outcome(() => book.markSigned("during-hold", "during-hold-signature", 61)),
        outcome(() => book.markHandedToWallet("during-hold", 61, otherMessage)),
        outcome(() => quote(book, "other-payer", 62, { recoveryTerms: { ...next, payer: "other-payer" } })));
      const replaces = consentFor(book, "r", 1_000);
      seen.push(outcome(() => quote(book, "replacement", 1_001, { replaces })),
        outcome(() => quote(book, "beside", 1_002)),
        outcome(() => book.markHandedToWallet("replacement", 1_003, otherMessage)),
        outcome(() => quote(book, "later", 1_004)),
        outcome(() => book.markSigned("during-hold", "during-hold-signature", 1_005)),
        outcome(() => book.markSubmitted("during-hold", 1_006)));
      return seen;
    };
    const held = "OrderStateError|Outcome unknown. Don't retry.";
    const fresh = "FreshConsentRequiredError|fresh consent required: " +
      "an order for this payer and destination was released as absent; register its replacement";
    const expected = ["done", held, held, "done", "reconciled-absent", "true", fresh, fresh, fresh, "done",
      "done", fresh, "done", "done", "done", "done"];
    // Before: the unanswered hand-off was never released, and later orders for its payer stayed held for good.
    assert.deepEqual(steps("unanswered"), expected);
    assert.deepEqual(steps("signed"), expected);
  });

  test("exec-06: a released hand-off loads again after a restart, and a row that breaks its rules refuses the store", async () => {
    const digest = await sha256Hex(handedMessage);
    const path = join(mkdtempSync(join(tmpdir(), "exec-06-load-")), "orders.synthetic.json");
    const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
    const first = open();
    unansweredOrder(first);
    const released = first.reconcileAbsence("silent", unanswered(digest), 40);
    assert.deepEqual(open().get("silent"), released);
    assert.equal(new FileOrderStore(path).complete, true);

    const stored = new FileOrderStore(path).all()[0]!;
    const save = () => assert.fail("loading must never write");
    const loads = (record: typeof stored) => new OrderReconciler({ persister: { complete: true, all: () => [record], save } });
    assert.deepEqual(loads(stored).get("silent"), released);
    const { handoff, ...unbound } = stored;
    const [quote, handedOver, hold, release] = stored.history;
    for (const [name, broken] of [
      // No message binds the proofs, or the digest is malformed.
      ["no message", unbound],
      ["null message", { ...stored, handoff: null }],
      ["short digest", { ...stored, handoff: { messageSha256: handoff!.messageSha256.slice(1) } }],
      ["upper-case digest", { ...stored, handoff: { messageSha256: handoff!.messageSha256.toUpperCase() } }],
      ["no hand-off step", { ...stored, history: [quote, { ...handedOver!, note: undefined }, hold, release] }],
      // A release with no hold before it, a step after it, no receipt or another note.
      ["release without a hold", { ...stored, history: [quote, handedOver, release] }],
      ["step after the release", { ...stored, history: [...stored.history, { state: "rejected", at: 41 }] }],
      ["no absence receipt", { ...stored, absence: undefined }],
      ["another release note", { ...stored, history: [quote, handedOver, hold, { ...release!, note: "closed" }] }],
      // No chain status can contradict an order with no signature.
      ["a contradiction", { ...stored, contradiction: { slot: 11, commitment: "finalized", at: 50, replacement: null } }],
    ] as const) {
      assert.throws(() => loads(broken as typeof stored), /incomplete/, name);
    }
  });

  test("exec-06: a hand-off records the SHA-256 of its message bytes, and one message names only one order", async () => {
    const digest = await sha256Hex(handedMessage);
    const r = new OrderReconciler();
    r.register({ requestId: "a", lastValidBlockHeight: EXPIRY, recoveryTerms: walletTerms, now: 1 });
    const handed = r.markHandedToWallet("a", 2, handedMessage);
    assert.deepEqual(handed.handoff, { messageSha256: digest });
    // The same hand-off again adds nothing. Another message, or none, is refused and writes nothing.
    assert.deepEqual(r.markHandedToWallet("a", 3, Uint8Array.from(handedMessage)), handed);
    for (const message of [otherMessage, undefined]) {
      assert.throws(() => r.markHandedToWallet("a", 4, message), /was handed to a wallet with another message/);
    }
    assert.deepEqual(r.get("a"), handed);
    // A message names one transaction, so no other order is handed over with the same one.
    r.register({ requestId: "b", lastValidBlockHeight: EXPIRY, now: 5 });
    assert.throws(() => r.markHandedToWallet("b", 6, handedMessage), /message already handed to a wallet for another order/);
    // Bytes only: empty bytes, a plain array, text, wider integers, a bare buffer or null are refused.
    for (const message of [new Uint8Array(0), [1, 2, 3], "message", Uint16Array.of(1, 2), new ArrayBuffer(4), null]) {
      assert.throws(() => r.markHandedToWallet("b", 7, message as unknown as Uint8Array), /must be non-empty bytes/);
    }
    assert.equal(r.get("b")?.history.length, 1);
    // A hand-off without bytes records no digest. Bytes later would name a message the first did not.
    assert.equal(Object.hasOwn(r.markHandedToWallet("b", 8), "handoff"), false);
    assert.equal(r.markHandedToWallet("b", 9).history.length, 2);
    assert.throws(() => r.markHandedToWallet("b", 10, otherMessage), /was handed to a wallet with another message/);
    // The wallet's answer or decline leaves the digest on the record.
    assert.deepEqual(r.markSigned("a", signature, 11, answer).handoff, { messageSha256: digest });
    r.register({ requestId: "c", lastValidBlockHeight: EXPIRY, now: 12 });
    r.markHandedToWallet("c", 13, otherMessage);
    assert.deepEqual(r.markRejected("c", "synthetic wallet decline", 14).handoff, { messageSha256: await sha256Hex(otherMessage) });
  });

  // The N1 fence stands as before; outside the synthetic test profile no evidence releases any hand-off.
  test("exec-06: outside the test profile the unsigned release is fenced by N1, like the signed one", async () => {
    const digest = await sha256Hex(handedMessage);
    const path = join(mkdtempSync(join(tmpdir(), "exec-06-fence-")), "orders.synthetic.json");
    unansweredOrder(new OrderReconciler({ persister: new FileOrderStore(path) }));
    const bytes = readFileSync(path);
    const { spawnSync } = await import("node:child_process");
    // The child runs with an empty environment, so no profile is set, as outside a test run.
    const script = [
      "const [state, store, path, messageSha256] = process.argv.slice(1);",
      "const { OrderReconciler } = await import(state);",
      "const { FileOrderStore } = await import(store);",
      "const r = new OrderReconciler({ persister: new FileOrderStore(path) });",
      "const evidence = { synthetic: true, profile: 'test', messageSha256, commitment: 'finalized', slot: 9,",
      "  blockHeight: 445072053n, historyFromSlot: 2, payer: 'payer', matchingMessage: false };",
      "let refusal = 'none';",
      "try { r.reconcileAbsence('silent', evidence, 40); } catch (error) { refusal = error.constructor.name + '|' + error.question; }",
      "console.log(JSON.stringify([refusal, r.get('silent').state]));",
    ].join("\n");
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script,
      new URL("../src/order-state.js", import.meta.url).href, new URL("../src/order-store.js", import.meta.url).href, path, digest],
    { encoding: "utf8", env: {}, timeout: 30_000 });
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(child.stdout), ["FrontierPendingError|N1", "unknown-pending-reconciliation"]);
    assert.deepEqual(readFileSync(path), bytes);
    // In the test profile the same evidence releases it.
    const book = new OrderReconciler({ persister: new FileOrderStore(path) });
    assert.equal(book.reconcileAbsence("silent", unanswered(digest), 40).state, "reconciled-absent");
  });

  // A wallet that answers after the unsigned release (order-contract SPEC §1.4, reviews of exec-06).
  // Before: its signature was refused. So was a status for it, and no incident was recorded.
  test("exec-06: a late signature after an unsigned release can contradict it", async () => {
    const digest = await sha256Hex(handedMessage);
    const path = join(mkdtempSync(join(tmpdir(), "exec-06-late-")), "orders.synthetic.json");
    const open = () => new OrderReconciler({ persister: new FileOrderStore(path) });
    const r = open();
    r.register({ requestId: "silent", lastValidBlockHeight: EXPIRY, recoveryTerms: walletTerms, now: 1 });
    r.markHandedToWallet("silent", 2, handedMessage);
    r.expireStale(EXPIRY + 1n, 3);
    const unsignedProof = { ...unanswered(digest), payer: wallet.signer };
    const released = r.reconcileAbsence("silent", unsignedProof, 40);
    // Its replacement is handed to a wallet under a fresh consent. Then a new order is quoted and signed.
    const quote = (requestId: string, now: number, patch: object = {}) =>
      r.register({ requestId, lastValidBlockHeight: EXPIRY + 500n, recoveryTerms: { ...walletTerms, startSlot: 20 }, now, ...patch });
    quote("replacement", 1_001, { replaces: consentFor(r, "silent", 1_000) });
    r.markHandedToWallet("replacement", 1_002, otherMessage);
    quote("later", 1_003);
    const laterAnswer = { ...answer, message: Uint8Array.of(1, 2, 3) };
    const laterSignature = wallet.signature(laterAnswer.message);
    r.markSigned("later", laterSignature, 1_004);
    // A signature that another order holds is refused, and writes nothing.
    const before = r.get("silent")!;
    assert.throws(() => r.markSigned("silent", laterSignature, 1_005, laterAnswer), /signature already recorded on another order/);
    assert.throws(() => r.markSigned("silent", signature, 1_005), OrderStateError);
    assert.throws(() => r.markSigned("silent", stranger.signature(handedMessage), 1_005, answer), OrderStateError);
    assert.deepEqual(r.get("silent"), before);
    assert.deepEqual(open().get("silent"), before);
    // The late signature is recorded with no new step. The order still reads as released, and loads again.
    const late = r.markSigned("silent", signature, 1_005, answer);
    assert.deepEqual(late, { ...before, signature, updatedAt: 1_005 });
    assert.deepEqual(open().get("silent"), late);
    assert.equal(new FileOrderStore(path).complete, true);
    // One signature only, and the proofs never run again.
    const replacementSignature = wallet.signature(otherMessage);
    const replacementAnswer = { ...answer, message: otherMessage };
    assert.throws(() => r.markSigned("silent", replacementSignature, 1_006, replacementAnswer), /Can only sign a quoted order/);
    for (const evidence of [unsignedProof, { ...proof, signature, payer: wallet.signer }]) {
      assert.throws(() => r.reconcileAbsence("silent", evidence, 1_006), /inconclusive finalized reconciliation/);
    }
    // An empty lookup is no evidence, so the release stands.
    assert.deepEqual(r.applyChainStatus("silent", null, EXPIRY + 2n, 1_007), late);
    // A finalized landing contradicts the release. The incident names the replacement and holds later orders.
    const after = r.applyChainStatus("silent", { slot: 11, err: null, confirmationStatus: "finalized" }, EXPIRY + 2n, 1_008);
    assert.equal(after.state, "landed");
    assert.equal(after.signature, signature);
    assert.deepEqual(after.contradiction, { slot: 11, commitment: "finalized", at: 1_008, replacement: "replacement" });
    assert.deepEqual(after.history.slice(-2).map((step) => [step.state, step.note]),
      [["reconciled-absent", "Finalized reconciliation found no execution."], ["landed", CONTRADICTED]]);
    assert.deepEqual([after.absence, after.handoff], [released.absence, released.handoff]);
    // The replacement's wallet answer is recorded. Neither it nor the later order is sent.
    assert.equal(r.markSigned("replacement", replacementSignature, 1_009, replacementAnswer).state, "signed");
    for (const id of ["replacement", "later"]) {
      assert.throws(() => r.markSubmitted(id, 1_010), /replaced order is no longer released as absent/);
      assert.equal(r.get(id)?.state, "signed");
    }
    assert.deepEqual(open().get("silent"), after);
  });
});
