import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileOrderStore } from "../src/order-store.js";
import { OrderReconciler } from "../src/order-state.js";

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

test("AUD-158: invalid storage refuses reconciliation and preserves evidence", () => {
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

test("AUD-009: legacy expiry of a submitted signature resumes reconciliation", () => {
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
});
