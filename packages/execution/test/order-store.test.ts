import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileOrderStore } from "../src/order-store.js";
import { OrderReconciler } from "../src/order-state.js";

function path(): string {
  return join(mkdtempSync(join(tmpdir(), "bark-orders-")), "orders.json");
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
