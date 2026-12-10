import assert from "node:assert/strict";
import { test } from "node:test";
import { OrderReconciler, OrderStateError, isTerminal } from "../src/order-state.js";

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
  assert.equal(pending.state, "unknown-pending-reconciliation");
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
      [{ slot: 99, err: "reverted", confirmationStatus: "confirmed" }, "failed"],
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
  reconciler.applyChainStatus("req-1", { slot: 1, err: "boom", confirmationStatus: "confirmed" }, EXPIRY, 1_300);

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
  assert.equal(r.applyChainStatus("req-1", { confirmationStatus: "confirmed", err: null, slot: 2 }, EXPIRY).state, "landed");
});

test("AUD-157: repeated observations preserve the last transition and write count", () => {
  let saves = 0;
  const r = new OrderReconciler({ persister: { save: () => { saves++; } } });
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
    all: () => durable.all(),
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
    all: () => structuredClone(snapshot),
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
