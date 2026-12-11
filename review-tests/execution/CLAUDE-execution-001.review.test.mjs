// CLAUDE-execution-001: a signed order whose send was not recorded is closed as "expired"
// on block height alone, and a later finalized status can no longer correct it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileOrderStore, OrderReconciler } from "../../packages/execution/dist/src/index.js";

test("CLAUDE-execution-001: height alone must not terminally expire a signed order", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "orders.synthetic.json");

  const before = new OrderReconciler({ persister: new FileOrderStore(file) });
  before.register({ requestId: "r", lastValidBlockHeight: 20n, now: 1 });
  before.markSigned("r", "SYNTHETIC-signature", 2);
  // The transaction is handed to a sender here; the process dies before markSubmitted().

  const after = new OrderReconciler({ persister: new FileOrderStore(file) });
  after.expireStale(21n, 3);
  const record = after.applyChainStatus("r", { slot: 19, err: null, confirmationStatus: "finalized" }, 21n, 4);

  assert.equal(record.state, "landed", "a finalized transaction is reported as " + record.state);
});
