import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileOrderStore } from "../src/order-store.js";
import { OrderReconciler, OrderStateError, type OrderRecord } from "../src/order-state.js";

function path(): string {
  return join(mkdtempSync(join(tmpdir(), "bark-orders-")), "orders.synthetic.json");
}

test("a record survives a reload with its bigint and history intact", () => {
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
});

test("every transition is persisted, not just the first", () => {
  const file = path();
  const reconciler = new OrderReconciler({ persister: new FileOrderStore(file) });
  reconciler.register({ requestId: "r-2", lastValidBlockHeight: 10n, now: 1 });
  reconciler.markSigned("r-2", "sig", 2);
  const reloaded = new FileOrderStore(file);
  assert.equal(reloaded.get("r-2")?.state, "signed");
});

test("an unknown request id is null, not a fabricated record", () => {
  assert.equal(new FileOrderStore(path()).get("nope"), null);
});

test("a corrupt file yields an empty store rather than a crash", () => {
  const file = path();
  const store = new FileOrderStore(file);
  store.save({
    requestId: "r-3",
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

test("AUD-009: restart restores polling and duplicate protection", () => {
  const file = path();
  const r = new OrderReconciler({ persister: new FileOrderStore(file) });
  r.register({ requestId: "r", lastValidBlockHeight: 20n });
  r.markSigned("r", "synthetic");
  r.markSubmitted("r");
  const restored = new OrderReconciler({ persister: new FileOrderStore(file) });
  assert.deepEqual(restored.inFlight(), r.inFlight());
  assert.throws(() => restored.register({ requestId: "r", lastValidBlockHeight: 30n }), /registered/);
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
    ]) {
      assert.throws(() => store.save(bad), /invalid order record/, bad.requestId);
    }
    assert.equal(store.size(), 1);
    assert.equal(readFileSync(file, "utf8"), bytes);
    assert.equal(new FileOrderStore(file).complete, true);
  });
});

test("AUD-007: failed rename leaves no staged file-store record in memory", () => {
  const file = path();
  const store = new FileOrderStore(file);
  const r = new OrderReconciler({ persister: store });
  r.register({ requestId: "r", lastValidBlockHeight: 20n });
  mkdirSync(file + ".tmp");
  assert.throws(() => r.markSigned("r", "synthetic"));
  assert.equal(store.get("r")?.state, "quoted");
  assert.deepEqual(store.all(), new FileOrderStore(file).all());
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
