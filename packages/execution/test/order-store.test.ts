import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { orderRecordDefect } from "../src/order-record.js";
import { FileOrderStore } from "../src/order-store.js";
import { OrderReconciler, OrderStateError, isTerminal, type ChainStatusInput, type OrderRecord } from "../src/order-state.js";

function path(): string {
  return join(mkdtempSync(join(tmpdir(), "bark-orders-")), "orders.synthetic.json");
}

/** A synthetic order taken to submitted (height 20) behind a file store; nothing here touches a cluster. */
function submittedOrder(r: OrderReconciler, requestId: string, at: number): OrderRecord {
  r.register({ requestId, lastValidBlockHeight: 20n, now: at });
  r.markSigned(requestId, "sig-" + requestId, at + 1);
  return r.markSubmitted(requestId, at + 2);
}

const FINALIZED: ChainStatusInput = { slot: 19, err: null, confirmationStatus: "finalized" };
const REVERTED: ChainStatusInput = { slot: 19, err: { InstructionError: [0, "synthetic"] }, confirmationStatus: "finalized" };
const PROCESSED: ChainStatusInput = { slot: 19, err: null, confirmationStatus: "processed" };

test("a record survives a reload with its bigint and history intact", async (t) => {
  const file = path();
  const reconciler = new OrderReconciler({ persister: new FileOrderStore(file) });
  reconciler.register({ requestId: "r-1", lastValidBlockHeight: 900719925474099n, now: 1_000 });
  reconciler.markSigned("r-1", "sig-abc", 1_100);

  const reloaded = new FileOrderStore(file);
  const record = reloaded.get("r-1");
  assert.ok(record !== null);
  assert.equal(record!.state, "signed");
  assert.equal(record!.lastValidBlockHeight, 900719925474099n, "block heights beyond 2^53 survive");
  assert.deepEqual(record!.history.map((h) => h.state), ["quoted", "signed"]);

  // characterization, not qualification: F11. Current behaviour: register does not refuse a zero
  // lastValidBlockHeight (only a negative one), so such a quote is stored and expires at the next height.
  await t.test("F11 characterization: a zero quote height is accepted, stored as \"0\" and expires at height 1", () => {
    const zeroFile = path();
    const r = new OrderReconciler({ persister: new FileOrderStore(zeroFile) });
    assert.equal(r.register({ requestId: "zero", lastValidBlockHeight: 0n, now: 1 }).lastValidBlockHeight, 0n);
    assert.match(readFileSync(zeroFile, "utf8"), /"lastValidBlockHeight": "0"/);
    assert.equal(new FileOrderStore(zeroFile).get("zero")?.lastValidBlockHeight, 0n);
    assert.deepEqual(r.expireStale(0n, 2), []);
    assert.deepEqual(r.expireStale(1n, 3).map((order) => [order.requestId, order.state]), [["zero", "expired"]]);
    assert.equal(new FileOrderStore(zeroFile).get("zero")?.state, "expired");
  });

  await t.test("CLAUDE-server-api-008: the creating key is recorded on register and kept by every transition and reload", () => {
    const boundFile = path();
    const open = () => new OrderReconciler({ persister: new FileOrderStore(boundFile) });
    const first = open();
    assert.equal(first.register({ requestId: "mine", principal: "key-a", lastValidBlockHeight: 20n, now: 1 }).principal, "key-a");
    assert.equal(first.register({ requestId: "theirs", principal: "key-b", lastValidBlockHeight: 20n, now: 2 }).principal, "key-b");
    // Registered without a key: bound to none. Nothing is filled in for it.
    assert.equal(first.register({ requestId: "nobody", lastValidBlockHeight: 20n, now: 3 }).principal, null);
    assert.match(readFileSync(boundFile, "utf8"), /"principal": "key-a"/);
    assert.match(readFileSync(boundFile, "utf8"), /"principal": null/);

    // Each step below runs after a restart; the binding is read back from the file every time.
    assert.equal(open().markSigned("mine", "sig-mine", 4).principal, "key-a");
    assert.equal(open().markSubmitted("mine", 5).principal, "key-a");
    assert.equal(open().applyChainStatus("mine", null, 21n, 6).principal, "key-a");
    assert.equal(open().applyChainStatus("mine", PROCESSED, 21n, 7).principal, "key-a");
    const landed = open().applyChainStatus("mine", FINALIZED, 21n, 8);
    assert.equal(landed.state, "landed");
    assert.equal(landed.principal, "key-a");
    assert.equal(open().markRejected("theirs", "synthetic refusal", 9).principal, "key-b");
    assert.deepEqual(open().expireStale(21n, 10).map((order) => [order.requestId, order.principal]), [["nobody", null]]);

    const reloaded = new FileOrderStore(boundFile);
    assert.deepEqual(reloaded.all().map((order) => [order.requestId, order.principal]).sort(),
      [["mine", "key-a"], ["nobody", null], ["theirs", "key-b"]]);
    assert.deepEqual(open().all().map((order) => [order.requestId, order.principal]).sort(),
      [["mine", "key-a"], ["nobody", null], ["theirs", "key-b"]]);
    // The report of orders no key can read.
    assert.deepEqual(reloaded.unbound(), ["nobody"]);
    // A second registration cannot rebind an order, whoever asks.
    const bytes = readFileSync(boundFile, "utf8");
    for (const principal of ["key-b", "key-a", undefined]) {
      assert.throws(() => open().register({ requestId: "mine", principal, lastValidBlockHeight: 30n, now: 11 }), /already registered/);
    }
    assert.equal(readFileSync(boundFile, "utf8"), bytes);
    assert.equal(new FileOrderStore(boundFile).get("mine")?.principal, "key-a");

    // The store itself keeps the binding: a save that names another key, or no key, or a key for an
    // order bound to none, is refused and writes nothing. A save with the same binding still works.
    const direct = new FileOrderStore(boundFile);
    for (const [requestId, principal] of [["mine", "key-b"], ["mine", null], ["nobody", "key-a"]] as const) {
      assert.throws(() => direct.save({ ...direct.get(requestId)!, principal }), /order principal cannot change/, requestId);
    }
    assert.equal(readFileSync(boundFile, "utf8"), bytes);
    direct.save({ ...direct.get("mine")!, updatedAt: 12 });
    assert.equal(new FileOrderStore(boundFile).get("mine")?.principal, "key-a");
    assert.equal(new FileOrderStore(boundFile).get("mine")?.updatedAt, 12);
    assert.deepEqual(new FileOrderStore(boundFile).unbound(), ["nobody"]);
  });
});

test("every transition is persisted, not just the first", async (t) => {
  const file = path();
  const reconciler = new OrderReconciler({ persister: new FileOrderStore(file) });
  reconciler.register({ requestId: "r-2", lastValidBlockHeight: 10n, now: 1 });
  reconciler.markSigned("r-2", "sig", 2);
  const reloaded = new FileOrderStore(file);
  assert.equal(reloaded.get("r-2")?.state, "signed");

  await t.test("F1/AUD-006: an unknown outcome resolves on later chain evidence, and the resolution persists", () => {
    for (const [status, state, error] of [
      [FINALIZED, "landed", null],
      [REVERTED, "failed", { InstructionError: [0, "synthetic"] }],
      // rev-fable-pm-52 F7: confirmed is one level below finality (before: landed).
      [{ ...FINALIZED, confirmationStatus: "confirmed" }, "pending", null],
      [{ ...REVERTED, confirmationStatus: "confirmed" }, "pending", { InstructionError: [0, "synthetic"] }],
      [PROCESSED, "pending", null],
    ] as const) {
      const unknownFile = path();
      const r = new OrderReconciler({ persister: new FileOrderStore(unknownFile) });
      submittedOrder(r, "u", 1);
      assert.equal(r.applyChainStatus("u", null, 21n, 4).state, "unknown-pending-reconciliation");

      // Evidence that is not a usable status keeps the hold and writes nothing.
      const held = readFileSync(unknownFile, "utf8");
      for (const unusable of [undefined, { ...FINALIZED, slot: -1 }, { ...FINALIZED, slot: 1.5 },
        { ...FINALIZED, confirmationStatus: null }, { ...FINALIZED, err: undefined }]) {
        assert.equal(r.applyChainStatus("u", unusable, 21n, 5).state, "unknown-pending-reconciliation");
      }
      assert.equal(readFileSync(unknownFile, "utf8"), held);

      const resolved = r.applyChainStatus("u", status, 21n, 6);
      assert.equal(resolved.state, state);
      assert.equal(resolved.slot, 19);
      assert.deepEqual(resolved.error, error);
      assert.equal(resolved.signature, "sig-u");
      // Leaving the hold does not make the order replaceable.
      assert.equal(resolved.replaceable, false);
      assert.deepEqual(resolved.history.map((h) => h.state),
        ["quoted", "signed", "submitted", "unknown-pending-reconciliation", state]);
      assert.equal(resolved.history.at(-1)?.at, 6);
      assert.deepEqual(new FileOrderStore(unknownFile).get("u"), resolved);
      assert.deepEqual(r.inFlight().map((order) => order.requestId), isTerminal(state) ? [] : ["u"]);
      if (isTerminal(state)) continue;

      // Pending is not the end: finality still decides, and only then does polling stop.
      const final = r.applyChainStatus("u", REVERTED, 21n, 7);
      assert.equal(final.state, "failed");
      assert.deepEqual(r.inFlight(), []);
      assert.equal(new FileOrderStore(unknownFile).get("u")?.state, "failed");
    }
  });

  await t.test("F2: chain status needs a signature, not a recorded submission; a refusal writes nothing", () => {
    const quotedFile = path();
    const r = new OrderReconciler({ persister: new FileOrderStore(quotedFile) });
    r.register({ requestId: "q", lastValidBlockHeight: 20n, now: 1 });
    const bytes = readFileSync(quotedFile, "utf8");
    for (const status of [null, FINALIZED, REVERTED, PROCESSED]) {
      assert.throws(() => r.applyChainStatus("q", status, 19n, 2), (error: unknown) =>
        error instanceof OrderStateError && error.message === "Chain status needs a signed order: q");
    }
    assert.equal(readFileSync(quotedFile, "utf8"), bytes);

    const restarted = new OrderReconciler({ persister: new FileOrderStore(quotedFile) });
    assert.equal(restarted.get("q")?.state, "quoted");
    assert.equal(restarted.get("q")?.signature, null);
    assert.deepEqual(restarted.inFlight(), []);

    // A signed order may already have been broadcast before markSubmitted was recorded, so its
    // signature takes chain status (see the order-state.ts header).
    restarted.markSigned("q", "sig-q", 3);
    const landed = restarted.applyChainStatus("q", FINALIZED, 19n, 4);
    assert.equal(landed.state, "landed");
    assert.equal(landed.signature, "sig-q");
    assert.deepEqual(landed.history.map((h) => h.state), ["quoted", "signed", "landed"]);
    assert.deepEqual(new FileOrderStore(quotedFile).get("q"), landed);
  });

  // F3, changed by prot-01c-unproven-closures (rev-fable-pm-52 H2 (a)): this was a characterization
  // of signed-to-rejected. A sender's refusal now closes only an order that was never signed.
  await t.test("F3/H2 (a): markRejected closes a quoted order and holds a signed one, and both persist", () => {
    const rejectedFile = path();
    const r = new OrderReconciler({ persister: new FileOrderStore(rejectedFile) });
    r.register({ requestId: "q", lastValidBlockHeight: 20n, now: 1 });
    r.register({ requestId: "s", lastValidBlockHeight: 20n, now: 2 });
    r.markSigned("s", "sig-s", 3);
    const reason = { code: "synthetic-refusal" };

    const q = r.markRejected("q", "synthetic refusal", 4);
    assert.equal(q.state, "rejected");
    assert.equal(q.error, "synthetic refusal");
    assert.equal(q.history.at(-1)?.note, "synthetic refusal");
    assert.equal(q.history.at(-1)?.at, 4);
    assert.equal(q.signature, null);
    assert.deepEqual(q.history.map((h) => h.state), ["quoted", "rejected"]);

    // Before: rejected, terminal, replaceable unset, a later landing ignored and the signature free to reuse.
    const s = r.markRejected("s", reason, 5);
    assert.equal(s.state, "unknown-pending-reconciliation");
    assert.deepEqual(s.error, reason);
    assert.equal(s.history.at(-1)?.note, "sender refused a signed transaction; awaiting reconciliation");
    assert.equal(s.signature, "sig-s");
    assert.equal(s.replaceable, false);
    assert.deepEqual(s.history.map((h) => h.state), ["quoted", "signed", "unknown-pending-reconciliation"]);

    assert.equal(isTerminal(q.state), true);
    assert.equal(isTerminal(s.state), false);
    assert.deepEqual(r.inFlight().map((order) => order.requestId), ["s"]);
    assert.deepEqual(r.expireStale(21n, 6), []);

    const restarted = new OrderReconciler({ persister: new FileOrderStore(rejectedFile) });
    assert.deepEqual(restarted.get("q"), q);
    assert.deepEqual(restarted.get("s"), s);
    assert.deepEqual(restarted.inFlight().map((order) => order.requestId), ["s"]);
    assert.throws(() => restarted.markRejected("q", "again", 7), OrderStateError);
    assert.throws(() => restarted.markRejected("s", "again", 7), OrderStateError);
    assert.throws(() => restarted.markSigned("q", "sig-q", 7), /Can only sign a quoted order/);
    assert.throws(() => restarted.markSubmitted("s", 7), /Can only submit a signed order/);
    restarted.register({ requestId: "other", lastValidBlockHeight: 30n, now: 8 });
    assert.throws(() => restarted.markSigned("other", "sig-s", 9), /signature already recorded on another order/);
    // A later landing of the refused signature is recorded, and persists.
    const landed = restarted.applyChainStatus("s", FINALIZED, 21n, 10);
    assert.equal(landed.state, "landed");
    assert.deepEqual(new FileOrderStore(rejectedFile).get("s"), landed);
    assert.deepEqual(restarted.inFlight(), []);
  });
});

test("an unknown request id is null, not a fabricated record", () => {
  assert.equal(new FileOrderStore(path()).get("nope"), null);
});

test("a corrupt file yields an empty store rather than a crash", () => {
  const file = path();
  const store = new FileOrderStore(file);
  store.save({
    requestId: "r-3",
    principal: null,
    state: "quoted",
    signature: null,
    slot: null,
    error: null,
    lastValidBlockHeight: 1n,
    createdAt: 1,
    updatedAt: 1,
    history: [{ state: "quoted", at: 1 }],
  });
  // truncate the file to simulate a torn write
  writeFileSync(file, '[{"requestId":');
  assert.equal(new FileOrderStore(file).size(), 0);
});

test("AUD-009: restart restores polling and duplicate protection", async (t) => {
  const file = path();
  const r = new OrderReconciler({ persister: new FileOrderStore(file) });
  r.register({ requestId: "r", lastValidBlockHeight: 20n });
  r.markSigned("r", "synthetic");
  r.markSubmitted("r");
  const restored = new OrderReconciler({ persister: new FileOrderStore(file) });
  assert.deepEqual(restored.inFlight(), r.inFlight());
  assert.throws(() => restored.register({ requestId: "r", lastValidBlockHeight: 30n }), /registered/);

  await t.test("F1/AUD-006: a held unknown outcome continues across restarts to a terminal state", () => {
    for (const [final, state] of [[FINALIZED, "landed"], [REVERTED, "failed"]] as const) {
      const heldFile = path();
      const open = () => new OrderReconciler({ persister: new FileOrderStore(heldFile) });
      const first = open();
      submittedOrder(first, "r", 1);
      first.applyChainStatus("r", null, 21n, 4);

      // Restart 1: still held, not replaceable, polled; height alone does not close it.
      const second = open();
      assert.deepEqual(second.inFlight().map((order) => [order.requestId, order.state, order.replaceable]),
        [["r", "unknown-pending-reconciliation", false]]);
      assert.deepEqual(second.expireStale(22n, 5), []);
      assert.throws(() => second.markRejected("r", "synthetic", 5), OrderStateError);
      assert.equal(second.applyChainStatus("r", PROCESSED, 22n, 6).state, "pending");

      // Restart 2: the pending observation survived and is still polled.
      const third = open();
      assert.equal(third.get("r")?.state, "pending");
      assert.equal(third.get("r")?.slot, 19);
      assert.deepEqual(third.inFlight().map((order) => order.requestId), ["r"]);
      const terminal = third.applyChainStatus("r", final, 23n, 7);
      assert.equal(terminal.state, state);
      assert.deepEqual(terminal.history.map((h) => h.state),
        ["quoted", "signed", "submitted", "unknown-pending-reconciliation", "pending", state]);

      // Restart 3: terminal, no longer polled, and a further lookup changes nothing on disk.
      const fourth = open();
      assert.deepEqual(fourth.get("r"), terminal);
      assert.deepEqual(fourth.inFlight(), []);
      const bytes = readFileSync(heldFile, "utf8");
      assert.deepEqual(fourth.applyChainStatus("r", null, 24n, 8), terminal);
      assert.equal(readFileSync(heldFile, "utf8"), bytes);
      assert.throws(() => fourth.register({ requestId: "r", lastValidBlockHeight: 30n }), /registered/);
    }
  });

  await t.test("rev-fable-pm-52 H2 (b): a wallet hand-off survives a restart; at its height it is held, never expired", () => {
    const handedFile = path();
    const open = () => new OrderReconciler({ persister: new FileOrderStore(handedFile) });
    const first = open();
    first.register({ requestId: "w", lastValidBlockHeight: 20n, now: 1 });
    first.markHandedToWallet("w", 2);

    // Restart 1: the hand-off is on disk, so the height holds the order instead of expiring it.
    const second = open();
    assert.deepEqual(second.get("w")?.history.map((h) => h.note ?? null), [null, "handed to a wallet; awaiting its answer"]);
    assert.deepEqual(second.expireStale(21n, 3), []);

    // Restart 2: held with no signature, not replaceable, not polled, and the file stays readable.
    const third = open();
    const held = third.get("w")!;
    assert.equal(held.state, "unknown-pending-reconciliation");
    assert.equal(held.signature, null);
    assert.equal(held.replaceable, false);
    assert.deepEqual(third.inFlight(), []);
    assert.equal(new FileOrderStore(handedFile).complete, true);
    third.markSigned("w", "sig-w", 4);

    // Restart 3: the late signature is polled, and finality decides.
    const fourth = open();
    assert.deepEqual(fourth.inFlight().map((order) => [order.requestId, order.signature]), [["w", "sig-w"]]);
    assert.equal(fourth.applyChainStatus("w", REVERTED, 21n, 5).state, "failed");
    assert.equal(new FileOrderStore(handedFile).get("w")?.state, "failed");
  });

  await t.test("F11/AUD-006: past its height, a submitted order is not expired, before or after a restart", () => {
    const sentFile = path();
    const r = new OrderReconciler({ persister: new FileOrderStore(sentFile) });
    const sent = submittedOrder(r, "submitted", 1);
    submittedOrder(r, "pending", 10);
    r.applyChainStatus("pending", PROCESSED, 19n, 13);
    submittedOrder(r, "unknown", 20);
    r.applyChainStatus("unknown", null, 19n, 23);
    const bytes = readFileSync(sentFile, "utf8");

    assert.deepEqual(r.expireStale(21n, 30), []);
    const restarted = new OrderReconciler({ persister: new FileOrderStore(sentFile) });
    assert.deepEqual(restarted.expireStale(1_000n, 31), []);
    // Expiry alone wrote nothing and moved nothing: each order keeps its state and its history.
    assert.equal(readFileSync(sentFile, "utf8"), bytes);
    assert.deepEqual(restarted.get("submitted"), sent);
    assert.deepEqual(Object.fromEntries(restarted.all().map((order) => [order.requestId, order.state])),
      { submitted: "submitted", pending: "pending", unknown: "unknown-pending-reconciliation" });
    assert.deepEqual(restarted.inFlight().map((order) => order.requestId).sort(), ["pending", "submitted", "unknown"]);
    // The submitted signature can still be recorded as landed after its height.
    assert.equal(restarted.applyChainStatus("submitted", FINALIZED, 1_000n, 32).state, "landed");
    assert.equal(new FileOrderStore(sentFile).get("submitted")?.state, "landed");
  });
});

test("AUD-152: returned histories are detached from reconciler and store", () => {
  const store = new FileOrderStore(path());
  const r = new OrderReconciler({ persister: store });
  const result = r.register({ requestId: "r", lastValidBlockHeight: 20n });
  for (const record of [result, ...r.all(), r.get("r")!, ...store.all(), store.get("r")!]) {
    record.history[0]!.state = "failed";
  }
  assert.equal(r.get("r")?.history[0]?.state, "quoted");
  assert.equal(store.get("r")?.history[0]?.state, "quoted");
});

test("AUD-158: invalid storage refuses reconciliation and preserves evidence", async (t) => {
  const good = { synthetic: true, profile: "test", requestId: "ok", state: "quoted", slot: null,
    error: null, signature: null, lastValidBlockHeight: "20", createdAt: 1, updatedAt: 1,
    history: [{ state: "quoted", at: 1 }] };
  for (const bytes of ["{}", "null", "[", "[{},null]", JSON.stringify([good, null]), JSON.stringify([good, good])]) {
    const file = path();
    writeFileSync(file, bytes);
    const store = new FileOrderStore(file);
    assert.equal(store.complete, false);
    assert.throws(() => store.get("ok"), /incomplete/);
    assert.throws(() => store.save(new OrderReconciler().register({ requestId: "new", lastValidBlockHeight: 20n })), /incomplete/);
    assert.throws(() => new OrderReconciler({ persister: store }), /incomplete/);
    assert.equal(readFileSync(file, "utf8"), bytes);
  }

  await t.test("CLAUDE-execution-005: a refused input never reaches the file, so the store stays readable", () => {
    const file = path();
    const r = new OrderReconciler({ persister: new FileOrderStore(file) });
    r.register({ requestId: "ok", lastValidBlockHeight: 20n, now: 1 });
    const bytes = readFileSync(file, "utf8");

    assert.throws(() => r.register({ requestId: "seconds", lastValidBlockHeight: 20n, now: 1.5 }), OrderStateError);
    assert.throws(() => r.register({ requestId: "", lastValidBlockHeight: 20n, now: 1 }), OrderStateError);
    assert.throws(() => r.register({ requestId: "negative", lastValidBlockHeight: -1n, now: 1 }), OrderStateError);
    assert.throws(() => r.markSigned("ok", "synthetic", 2.5), OrderStateError);
    // CLAUDE-server-api-008: a principal that is given but is not a usable key id is refused, never
    // stored as "no key" in its place.
    for (const principal of ["", 7, {}, false]) {
      assert.throws(() => r.register({ requestId: "unusable", principal: principal as unknown as string, lastValidBlockHeight: 20n, now: 1 }),
        (error: unknown) => error instanceof OrderStateError && error.message === "Invalid order record: principal");
    }
    assert.equal(r.get("unusable"), null);
    assert.equal(readFileSync(file, "utf8"), bytes);

    // The reconciler is not fenced by a refusal, and a restart still reads every order.
    assert.equal(r.markSigned("ok", "synthetic", 2).state, "signed");
    const restarted = new FileOrderStore(file);
    assert.equal(restarted.complete, true);
    assert.deepEqual(new OrderReconciler({ persister: restarted }).all(), r.all());
  });

  await t.test("CLAUDE-execution-005: the store refuses to write a row its own loader would refuse", () => {
    const file = path();
    const store = new FileOrderStore(file);
    const valid = new OrderReconciler().register({ requestId: "ok", lastValidBlockHeight: 20n, now: 1 });
    store.save(valid);
    const bytes = readFileSync(file, "utf8");
    const unknownState = "settled" as OrderRecord["state"];
    for (const bad of [
      { ...valid, requestId: "" },
      { ...valid, requestId: "a", lastValidBlockHeight: -1n },
      { ...valid, requestId: "b", createdAt: 1.5 },
      { ...valid, requestId: "c", updatedAt: Number.NaN },
      { ...valid, requestId: "d", signature: undefined as unknown as null },
      { ...valid, requestId: "e", slot: -1 },
      { ...valid, requestId: "f", replaceable: true as unknown as false },
      { ...valid, requestId: "g", history: [] },
      { ...valid, requestId: "h", state: "signed" as const },
      { ...valid, requestId: "i", state: unknownState, history: [{ state: unknownState, at: 1 }] },
      { ...valid, requestId: "j", history: [{ state: "quoted" as const, at: 1, note: 5 as unknown as string }] },
      // CLAUDE-server-api-008: a record has to say which key it is bound to, or null for none.
      { ...valid, requestId: "k", principal: "" },
      { ...valid, requestId: "l", principal: undefined as unknown as null },
      { ...valid, requestId: "m", principal: 7 as unknown as string },
      { ...valid, requestId: "n", principal: ["key-a"] as unknown as string },
      // rev-fable-pm-52 L3: an empty signature is not a signature.
      { ...valid, requestId: "o", signature: "" },
    ]) {
      assert.throws(() => store.save(bad), /invalid order record/, bad.requestId);
    }
    const { principal: _absent, ...unstated } = { ...valid, requestId: "p" };
    assert.throws(() => store.save(unstated as OrderRecord), /invalid order record/);
    assert.equal(store.size(), 1);
    assert.equal(readFileSync(file, "utf8"), bytes);
    assert.equal(new FileOrderStore(file).complete, true);
  });

  await t.test("rev-fable-pm-52 L3: a state reached only by signing needs a non-empty signature, on save, on load and from any persister", () => {
    const quotedOnly = new OrderReconciler().register({ requestId: "q", lastValidBlockHeight: 20n, now: 1 });
    const row = (requestId: string, states: OrderRecord["state"][], signature: string | null): OrderRecord => ({
      ...quotedOnly, requestId, signature, state: states.at(-1)!, updatedAt: states.length,
      history: states.map((state, i) => ({ state, at: i + 1 })),
    });
    const chainStates = ["signed", "submitted", "pending", "unknown-pending-reconciliation", "landed", "failed"] as const;

    const file = path();
    const store = new FileOrderStore(file);
    store.save(quotedOnly);
    const bytes = readFileSync(file, "utf8");
    for (const state of chainStates) {
      assert.throws(() => store.save(row("null-" + state, ["quoted", state], null)), /invalid order record/, state);
      assert.throws(() => store.save(row("empty-" + state, ["quoted", state], "")), /invalid order record/, state);
    }
    // The history decides, not only the last state: a closure after signing still names what was signed.
    assert.throws(() => store.save(row("closed", ["quoted", "signed", "rejected"], null)), /invalid order record/);
    assert.throws(() => store.save(row("held-then-closed", ["quoted", "pending", "expired"], null)), /invalid order record/);
    // A state the rule does not know is treated as one that needs a signature.
    const unknownName: OrderRecord["state"][] = ["quoted", "settled" as OrderRecord["state"]];
    assert.equal(orderRecordDefect(row("unknown-name", unknownName, null)), "signature");
    assert.equal(orderRecordDefect(row("unknown-name", unknownName, "sig-unknown-name")), null);
    assert.equal(readFileSync(file, "utf8"), bytes);

    // rev-fable-pm-52 H2 (b): the one held order without a signature is the hold directly after a
    // wallet hand-off, with nothing after it.
    const first = { state: "quoted" as const, at: 1 };
    const handoff = { state: "quoted" as const, at: 2, note: "handed to a wallet; awaiting its answer" };
    const hold = (at: number) => ({ state: "unknown-pending-reconciliation" as const, at });
    const unsigned = (requestId: string, history: OrderRecord["history"]): OrderRecord => ({
      ...quotedOnly, requestId, signature: null, state: history.at(-1)!.state, updatedAt: history.length, history,
    });
    const allowed: Array<[string, OrderRecord["history"]]> = [
      ["handed", [first, handoff]],
      ["handed-held", [first, handoff, hold(3)]],
      ["handed-held-twice", [first, handoff, hold(3), hold(4)]],
      ["handed-declined", [first, handoff, { state: "rejected", at: 3 }]],
    ];
    for (const [name, history] of allowed) assert.equal(orderRecordDefect(unsigned(name, history)), null, name);
    const refused: Array<[string, OrderRecord["history"]]> = [
      ["held-without-handoff", [first, hold(2)]],
      ["held-after-other-note", [first, { ...handoff, note: "awaiting its answer" }, hold(3)]],
      ["held-after-closing", [first, handoff, { state: "rejected", at: 3 }, hold(4)]],
      ["closed-after-hold", [first, handoff, hold(3), { state: "rejected", at: 4 }]],
      ["expired-after-hold", [first, handoff, hold(3), { state: "expired", at: 4 }]],
      ["landed-after-hold", [first, handoff, hold(3), { state: "landed", at: 4 }]],
      // exec-06: a hand-off is never expired, since the wallet may have signed it. Before: a terminal expiry.
      ["expired-after-handoff", [first, handoff, { state: "expired", at: 3 }]],
      ["expired-later-after-handoff", [first, handoff, { ...first, at: 3 }, { state: "expired", at: 4 }]],
    ];
    for (const [name, history] of refused) assert.equal(orderRecordDefect(unsigned(name, history)), "signature", name);

    // exec-06: the absence release of an unanswered hand-off is the one last step after its hold. It needs an
    // absence receipt. A recorded message digest is lowercase SHA-256 hex, on a record whose history shows the hand-off.
    const release = { state: "rejected" as const, at: 4, note: "Finalized reconciliation found no execution." };
    const messageSha256 = "0123456789abcdef".repeat(4);
    const released = { ...unsigned("released", [first, handoff, hold(3), release]),
      absence: { slot: 9, blockHeight: "21", historyFromSlot: 2 }, handoff: { messageSha256 } };
    // Before: "signature", since nothing could follow the hold of a record with no signature.
    assert.equal(orderRecordDefect(released), null);
    for (const [name, record, defect] of [
      ["release-without-receipt", { ...released, absence: undefined }, "signature"],
      ["step-after-release", { ...released, history: [...released.history, { ...release, at: 5 }] }, "signature"],
      ["digest-not-hex", { ...released, handoff: { messageSha256: "z".repeat(64) } }, "handoff"],
      ["digest-upper-case", { ...released, handoff: { messageSha256: messageSha256.toUpperCase() } }, "handoff"],
      ["digest-short", { ...released, handoff: { messageSha256: messageSha256.slice(2) } }, "handoff"],
      ["digest-null", { ...released, handoff: null }, "handoff"],
      ["digest-in-an-array", { ...released, handoff: { messageSha256: [messageSha256] } }, "handoff"],
      ["digest-without-handoff", { ...unsigned("quoted-only", [first]), handoff: { messageSha256 } }, "handoff"],
      ["digest-on-hold", { ...unsigned("held", [first, handoff, hold(3)]), handoff: { messageSha256 } }, null],
    ] as const) {
      assert.equal(orderRecordDefect(record as unknown as OrderRecord), defect, name);
    }

    // The same rows are storable once they carry a signature, and a quote closed before signing needs none.
    const signedStore = new FileOrderStore(path());
    for (const state of chainStates) signedStore.save(row("signed-" + state, ["quoted", state], "sig-" + state));
    signedStore.save(row("closed", ["quoted", "signed", "rejected"], "sig-closed"));
    signedStore.save(row("expired-quote", ["quoted", "expired"], null));
    signedStore.save(row("rejected-quote", ["quoted", "rejected"], null));
    assert.equal(signedStore.size(), chainStates.length + 3);

    // On load: the row earlier code wrote for a chain status on a never-signed order (CLAUDE-execution-010),
    // and a stored empty signature. Neither is migrated: the store is incomplete and the file is untouched.
    const stored = (record: OrderRecord) => ({ ...record, lastValidBlockHeight: record.lastValidBlockHeight.toString() });
    for (const legacy of [
      { ...stored(row("parked", ["quoted", "unknown-pending-reconciliation"], null)), replaceable: false },
      stored(row("landed", ["quoted", "landed"], null)),
      stored(row("pending", ["quoted", "pending"], null)),
      stored(row("empty", ["quoted"], "")),
    ]) {
      const legacyFile = path();
      const legacyBytes = JSON.stringify([stored(quotedOnly), legacy]);
      writeFileSync(legacyFile, legacyBytes);
      const loaded = new FileOrderStore(legacyFile);
      assert.equal(loaded.complete, false, legacy.requestId);
      assert.throws(() => loaded.get("q"), /incomplete/);
      assert.throws(() => loaded.unbound(), /incomplete/);
      assert.throws(() => new OrderReconciler({ persister: loaded }), /incomplete/);
      assert.equal(readFileSync(legacyFile, "utf8"), legacyBytes);
    }

    // From any persister: before, the reconciler took such a row, listed it for polling and could never move it.
    const { principal: _absent, ...unstated } = row("unstated", ["quoted"], null);
    for (const handed of [row("parked", ["quoted", "unknown-pending-reconciliation"], null), row("empty", ["quoted"], ""),
      unstated as OrderRecord, { ...quotedOnly, requestId: "empty-principal", principal: "" }]) {
      const save = () => assert.fail("construction must never write");
      assert.throws(() => new OrderReconciler({ persister: { complete: true, all: () => [quotedOnly, handed], save } }),
        (error: unknown) => error instanceof OrderStateError && error.message === "incomplete order snapshot");
    }
    assert.equal(new OrderReconciler({ persister: { complete: true, all: () => [quotedOnly], save: () => undefined } }).all().length, 1);
  });

  // exec-06 (#161 review): no version wrote such a row, since the hand-off and its hold came in one change, but
  // a row edited by hand or damaged could say so. Before: it loaded complete, as a terminal expiry.
  await t.test("exec-06: a hand-off stored as expired never loads as terminal: the store refuses it and leaves the file untouched", () => {
    const quote = new OrderReconciler().register({ requestId: "w", lastValidBlockHeight: 20n, now: 1 });
    const stored = (requestId: string, history: OrderRecord["history"]) => ({ ...quote, requestId, lastValidBlockHeight: "20",
      state: history.at(-1)!.state, updatedAt: history.at(-1)!.at, history });
    const first = { state: "quoted" as const, at: 1 };
    const handoff = { state: "quoted" as const, at: 2, note: "handed to a wallet; awaiting its answer" };
    const expiry = { state: "expired" as const, at: 3, note: "quote expired at block 20" };
    for (const history of [[first, handoff, expiry], [first, handoff, { ...first, at: 3 }, { ...expiry, at: 4 }]]) {
      const file = path();
      const bytes = JSON.stringify([stored("ok", [first]), stored("w", history)]);
      writeFileSync(file, bytes);
      const loaded = new FileOrderStore(file);
      assert.equal(loaded.complete, false);
      assert.throws(() => loaded.get("w"), /incomplete/);
      assert.throws(() => loaded.get("ok"), /incomplete/);
      assert.throws(() => new OrderReconciler({ persister: loaded }), /incomplete/);
      assert.equal(readFileSync(file, "utf8"), bytes);
    }
    // A quote that expired without a hand-off is a terminal expiry, and a held hand-off loads held, as before.
    const file = path();
    writeFileSync(file, JSON.stringify([stored("expired", [first, expiry]),
      { ...stored("held", [first, handoff, { state: "unknown-pending-reconciliation", at: 3 }]), replaceable: false }]));
    const book = new OrderReconciler({ persister: new FileOrderStore(file) });
    assert.deepEqual(book.all().map((order) => [order.requestId, order.state]).sort(),
      [["expired", "expired"], ["held", "unknown-pending-reconciliation"]]);
  });
});

test("AUD-007: failed rename leaves no staged file-store record in memory", async (t) => {
  const file = path();
  const store = new FileOrderStore(file);
  const r = new OrderReconciler({ persister: store });
  r.register({ requestId: "r", lastValidBlockHeight: 20n });
  mkdirSync(file + ".tmp");
  assert.throws(() => r.markSigned("r", "synthetic"));
  assert.equal(store.get("r")?.state, "quoted");
  assert.deepEqual(store.all(), new FileOrderStore(file).all());

  await t.test("F1/AUD-007: after a lost acknowledgement, a restart continues the order to a terminal state", () => {
    const ackFile = path();
    const durable = new FileOrderStore(ackFile);
    let loseAck = false;
    const persister = {
      get complete() { return durable.complete; },
      all: () => durable.all(),
      save(record: OrderRecord) {
        durable.save(record);
        if (loseAck) throw new Error("lost acknowledgement");
      },
    };
    const r = new OrderReconciler({ persister });
    r.register({ requestId: "r", lastValidBlockHeight: 20n, now: 1 });
    r.markSigned("r", "sig-r", 2);
    loseAck = true;
    assert.throws(() => r.markSubmitted("r", 3), /lost acknowledgement/);
    loseAck = false;
    // The write committed, so this process is fenced and cannot apply the next observation.
    assert.throws(() => r.applyChainStatus("r", null, 21n, 4), /requires recovery/);

    const restarted = new OrderReconciler({ persister: new FileOrderStore(ackFile) });
    assert.equal(restarted.get("r")?.state, "submitted");
    assert.deepEqual(restarted.inFlight().map((order) => order.requestId), ["r"]);
    assert.equal(restarted.applyChainStatus("r", null, 21n, 5).state, "unknown-pending-reconciliation");
    const landed = restarted.applyChainStatus("r", FINALIZED, 22n, 6);
    assert.deepEqual(landed.history.map((h) => h.state),
      ["quoted", "signed", "submitted", "unknown-pending-reconciliation", "landed"]);
    assert.deepEqual(new FileOrderStore(ackFile).get("r"), landed);
    assert.deepEqual(restarted.inFlight(), []);
  });
});

test("AUD-009: legacy expiry of a submitted signature resumes reconciliation", async (t) => {
  const file = path();
  const r = new OrderReconciler();
  r.register({ requestId: "r", lastValidBlockHeight: 20n });
  r.markSigned("r", "synthetic");
  const record = r.markSubmitted("r");
  writeFileSync(file, JSON.stringify([{ ...record, synthetic: true, profile: "test", lastValidBlockHeight: "20", state: "expired",
    history: [...record.history, { state: "expired", at: record.updatedAt }] }]));
  const restored = new OrderReconciler({ persister: new FileOrderStore(file) });
  assert.equal(restored.inFlight()[0]?.replaceable, false);
  assert.equal(restored.inFlight()[0]?.state, "unknown-pending-reconciliation");

  await t.test("CLAUDE-execution-001: a stored expiry of a signed order resumes reconciliation", () => {
    const legacy = path();
    const source = new OrderReconciler();
    source.register({ requestId: "unsigned", lastValidBlockHeight: 20n, now: 1 });
    source.register({ requestId: "signed", lastValidBlockHeight: 20n, now: 2 });
    const signed = source.markSigned("signed", "synthetic", 3);
    const unsigned = source.get("unsigned")!;
    // What the earlier expireStale wrote for both: terminal "expired" on height alone.
    const expire = (record: OrderRecord) => ({ ...record, synthetic: true, profile: "test", lastValidBlockHeight: "20",
      state: "expired", updatedAt: 4, history: [...record.history, { state: "expired", at: 4 }] });
    writeFileSync(legacy, JSON.stringify([expire(unsigned), expire(signed)]));

    const repaired = new OrderReconciler({ persister: new FileOrderStore(legacy) });
    // Nothing was ever signed for the first order, so its expiry stands.
    assert.equal(repaired.get("unsigned")?.state, "expired");
    assert.equal(repaired.get("signed")?.state, "unknown-pending-reconciliation");
    assert.equal(repaired.get("signed")?.replaceable, false);
    assert.deepEqual(repaired.inFlight().map((order) => order.requestId), ["signed"]);
    const landed = repaired.applyChainStatus("signed", { slot: 19, err: null, confirmationStatus: "finalized" }, 21n, 5);
    assert.equal(landed.state, "landed");
    assert.equal(new FileOrderStore(legacy).get("signed")?.state, "landed");
  });

  await t.test("CLAUDE-execution-001: a send that was never recorded survives a restart and the height", () => {
    const crashed = path();
    const before = new OrderReconciler({ persister: new FileOrderStore(crashed) });
    before.register({ requestId: "r", lastValidBlockHeight: 20n, now: 1 });
    before.markSigned("r", "synthetic", 2);
    // The transaction is handed to a sender here; the process stops before markSubmitted().

    const after = new OrderReconciler({ persister: new FileOrderStore(crashed) });
    assert.deepEqual(after.expireStale(21n, 3), []);
    assert.equal(new FileOrderStore(crashed).get("r")?.state, "unknown-pending-reconciliation");
    assert.deepEqual(after.inFlight().map((order) => order.requestId), ["r"]);
    const record = after.applyChainStatus("r", { slot: 19, err: null, confirmationStatus: "finalized" }, 21n, 4);
    assert.equal(record.state, "landed");
    assert.equal(new FileOrderStore(crashed).get("r")?.state, "landed");
  });

  await t.test("rev-fable-pm-52 H2 (a): a stored rejection of a signed order resumes reconciliation", () => {
    const legacy = path();
    const source = new OrderReconciler();
    source.register({ requestId: "unsigned", lastValidBlockHeight: 20n, now: 1 });
    source.register({ requestId: "signed", lastValidBlockHeight: 20n, now: 2 });
    const signed = source.markSigned("signed", "sig-signed", 3);
    const unsigned = source.get("unsigned")!;
    // What the earlier markRejected wrote for both: terminal "rejected" on a sender's refusal alone.
    const reject = (record: OrderRecord) => ({ ...record, lastValidBlockHeight: "20", state: "rejected",
      error: "synthetic refusal", updatedAt: 4, history: [...record.history, { state: "rejected", at: 4, note: "synthetic refusal" }] });
    const bytes = JSON.stringify([reject(unsigned), reject(signed)]);
    writeFileSync(legacy, bytes);

    const repaired = new OrderReconciler({ persister: new FileOrderStore(legacy) });
    // Nothing was ever signed for the first order, so its rejection stands.
    assert.equal(repaired.get("unsigned")?.state, "rejected");
    const held = repaired.get("signed")!;
    assert.equal(held.state, "unknown-pending-reconciliation");
    assert.equal(held.replaceable, false);
    assert.equal(held.error, "synthetic refusal");
    assert.deepEqual(held.history.map((h) => h.state), ["quoted", "signed", "rejected", "unknown-pending-reconciliation"]);
    assert.equal(held.history.at(-1)?.note, "legacy rejection of a signed order requires reconciliation");
    assert.deepEqual(repaired.inFlight().map((order) => order.requestId), ["signed"]);
    // Loading changed nothing on disk; the next save writes the held row.
    assert.equal(readFileSync(legacy, "utf8"), bytes);
    assert.equal(repaired.applyChainStatus("signed", FINALIZED, 21n, 5).state, "landed");
    assert.equal(new FileOrderStore(legacy).get("signed")?.state, "landed");
  });

  await t.test("CLAUDE-server-api-008: a row stored before the binding is kept and reconciled, bound to no key, and reported", () => {
    const legacy = path();
    const source = new OrderReconciler();
    source.register({ requestId: "old-quoted", lastValidBlockHeight: 20n, now: 1 });
    source.register({ requestId: "old-sent", lastValidBlockHeight: 20n, now: 2 });
    source.markSigned("old-sent", "sig-old-sent", 3);
    source.markSubmitted("old-sent", 4);
    // What earlier versions wrote: a row with no principal field at all.
    const stored = (record: OrderRecord, principal?: unknown) => {
      const { principal: _absent, ...row } = record;
      return { ...row, lastValidBlockHeight: record.lastValidBlockHeight.toString(), ...(principal === undefined ? {} : { principal }) };
    };
    const bytes = JSON.stringify([stored(source.get("old-quoted")!), stored(source.get("old-sent")!)]);
    assert.equal(bytes.includes("principal"), false);
    writeFileSync(legacy, bytes);

    const store = new FileOrderStore(legacy);
    assert.equal(store.complete, true);
    assert.deepEqual(store.all().map((order) => [order.requestId, order.principal]).sort(), [["old-quoted", null], ["old-sent", null]]);
    assert.deepEqual(store.unbound(), ["old-quoted", "old-sent"]);
    // Reading and reporting write nothing.
    assert.equal(readFileSync(legacy, "utf8"), bytes);

    // The rows are still reconciled, and a new order beside them is bound to its key.
    const r = new OrderReconciler({ persister: store });
    assert.deepEqual(r.inFlight().map((order) => order.requestId), ["old-sent"]);
    r.register({ requestId: "new", principal: "key-a", lastValidBlockHeight: 30n, now: 5 });
    const landed = r.applyChainStatus("old-sent", FINALIZED, 21n, 6);
    assert.equal(landed.state, "landed");
    assert.equal(landed.principal, null);
    assert.equal(r.expireStale(21n, 7)[0]?.principal, null);

    // No transition and no restart binds them: they stay bound to no key, and stay on the report.
    const restarted = new FileOrderStore(legacy);
    assert.equal(restarted.complete, true);
    assert.deepEqual(restarted.all().map((order) => [order.requestId, order.principal]).sort(),
      [["new", "key-a"], ["old-quoted", null], ["old-sent", null]]);
    assert.deepEqual(restarted.unbound(), ["old-quoted", "old-sent"]);
    assert.deepEqual(new OrderReconciler({ persister: restarted }).all().map((order) => order.principal).sort(), ["key-a", null, null]);

    // A principal that is present but unusable is not the earlier format: the row is refused.
    for (const principal of ["", 7, ["key-a"], { id: "key-a" }, false]) {
      const broken = path();
      const brokenBytes = JSON.stringify([stored(source.get("old-quoted")!), stored(source.get("old-sent")!, principal)]);
      writeFileSync(broken, brokenBytes);
      const refused = new FileOrderStore(broken);
      assert.equal(refused.complete, false, JSON.stringify(principal));
      assert.throws(() => refused.get("old-quoted"), /incomplete/);
      assert.throws(() => refused.unbound(), /incomplete/);
      assert.equal(readFileSync(broken, "utf8"), brokenBytes);
    }
  });
});

// N2 (fold-12b): the trunk's name for a held order stays the only one. The owner's text for an
// unknown outcome (6 Dec #7) is the note of a missing chain status, never a second state name.
test("N2: every held order keeps one state name, whatever its note", () => {
  const file = path();
  const source = new OrderReconciler();
  source.register({ requestId: "stored", lastValidBlockHeight: 20n, now: 1 });
  source.markSigned("stored", "sig-stored", 2);
  const submitted = source.markSubmitted("stored", 3);
  // What applyChainStatus wrote for a missing chain status before the fold.
  writeFileSync(file, JSON.stringify([{ ...submitted, synthetic: true, profile: "test", lastValidBlockHeight: "20",
    state: "unknown-pending-reconciliation", replaceable: false, updatedAt: 4,
    history: [...submitted.history, { state: "unknown-pending-reconciliation", at: 4, note: "awaiting reconciliation" }] }]));
  const r = new OrderReconciler({ persister: new FileOrderStore(file) });
  r.register({ requestId: "lookup", lastValidBlockHeight: 20n, now: 5 });
  r.markSigned("lookup", "sig-lookup", 6);
  r.markSubmitted("lookup", 7);
  r.applyChainStatus("lookup", null, 19n, 8);
  r.register({ requestId: "expiry", lastValidBlockHeight: 20n, now: 9 });
  r.markSigned("expiry", "sig-expiry", 10);
  r.expireStale(21n, 11);
  assert.deepEqual(Object.fromEntries(r.inFlight().map(order => [order.requestId, order.history.at(-1)?.note])), {
    stored: "awaiting reconciliation",
    lookup: "Outcome unknown. Don't retry.",
    expiry: "signed before block 20 passed; awaiting reconciliation",
  });
  for (const order of [...r.inFlight(), ...r.all(), ...new FileOrderStore(file).all()]) {
    assert.equal(order.state, "unknown-pending-reconciliation");
    assert.equal(order.replaceable, false);
    assert.ok(order.history.every(step => (step.state as string) !== "outcome-unknown"));
  }
});
