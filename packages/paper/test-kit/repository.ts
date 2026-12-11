/** Driver-free simulated record contract. No pricing, balance calculation,
 * settlement or financial-effect test machinery. IDs are store-assigned. */
import assert from "node:assert/strict";
import type { PaperLedger } from "../src/index.js";
import { ledgerFixture, orderFixture, fillFixture } from "../test/fixtures/ledger.synthetic.js";

export type LedgerRecords = Pick<PaperLedger, "createAccount" | "getAccount" | "snapshot" | "registerOrder" | "recordFill" | "resetAccount" | "refill">;

export function paperRepositoryContract(
  initial: LedgerRecords,
  reopen: () => LedgerRecords = () => initial,
): void {
  let ledger = initial;
  const account = ledger.createAccount(ledgerFixture.creatorId, ledgerFixture.openedAtMs);
  const original = ledger.snapshot(account.id);
  assert.equal(original.mode, "paper");
  assert.equal(original.status, "active");
  assert.deepEqual(original.receipts.map(row => row.kind), ["founding-allocation"]);
  assert.equal(original.receipts[0]?.kind, "founding-allocation");
  const first = original.receipts[0];
  if (first?.kind !== "founding-allocation") throw new Error("Expected initial receipt");
  assert.deepEqual(first.account, account);
  assert.throws(() => ledger.createAccount(ledgerFixture.creatorId, ledgerFixture.openedAtMs));
  assert.equal(ledger.refill(account.id).status, "denied");
  assert.deepEqual(ledger.snapshot(account.id), original);

  const exact = 9_007_199_254_740_993n;
  const order = orderFixture(account, "synthetic-exact", { baseUnits: exact });
  const recordedOrder = ledger.registerOrder(order);
  assert.equal(recordedOrder.kind, "order-recorded");
  const orderSnapshot = structuredClone(ledger.snapshot(account.id));
  assert.deepEqual(orderSnapshot.orders, [order]);
  ledger = reopen();
  assert.deepEqual(ledger.snapshot(account.id), orderSnapshot, "recorded order survives reopen");
  assert.throws(() => ledger.registerOrder(order), { code: "duplicate-id" });
  Object.assign(order, { baseUnits: 1n });
  Object.assign(ledger.snapshot(account.id).orders[0], { baseUnits: 2n });
  assert.deepEqual(ledger.snapshot(account.id), orderSnapshot);
  const fill = fillFixture(orderSnapshot.orders[0]!);
  const recordedFill = ledger.recordFill(fill);
  assert.equal(recordedFill.kind, "fill-recorded");
  const filled = ledger.snapshot(account.id);
  assert.deepEqual(filled.orders, orderSnapshot.orders);
  assert.deepEqual(filled.fills, [fill]);
  assert.deepEqual(filled.receipts.map(row => row.kind), ["founding-allocation", "order-recorded", "fill-recorded"]);
  assert.equal(filled.orders[0]?.baseUnits, exact);
  assert.equal(filled.fills[0]?.baseUnits, exact);
  ledger = reopen();
  assert.deepEqual(ledger.snapshot(account.id), filled, "recorded fill survives reopen");
  assert.throws(() => ledger.recordFill(fill), { code: "duplicate-id" });
  assert.throws(() => ledger.recordFill({ ...fill, id: "paper:fill:synthetic-second" }), { code: "fill-already-recorded" });
  assert.deepEqual(ledger.snapshot(account.id), filled);

  const next = ledger.resetAccount(account.id, fill.filledAtMs + 1);
  const retired = ledger.snapshot(account.id);
  assert.equal(retired.status, "retired");
  assert.deepEqual(retired.receipts.slice(0, -1), filled.receipts);
  const reset = retired.receipts.at(-1);
  assert.equal(reset?.kind, "reset");
  if (reset?.kind !== "reset") throw new Error("Expected reset receipt");
  assert.equal(reset.nextAccountId, next.id);
  assert.equal(next.resetFrom, account.id);
  const successor = ledger.snapshot(next.id);
  assert.equal(successor.status, "active");
  assert.deepEqual(successor.orders, []);
  assert.deepEqual(successor.fills, []);
  assert.deepEqual(successor.receipts.map(row => row.kind), ["founding-allocation"]);
  assert.equal(new Set([...retired.receipts, ...successor.receipts].map(row => row.id)).size, retired.receipts.length + successor.receipts.length);
  ledger = reopen();
  assert.deepEqual(ledger.snapshot(account.id), retired, "reset receipt survives reopen");
  assert.deepEqual(ledger.snapshot(next.id), successor, "successor allocation survives reopen");
  assert.throws(() => ledger.resetAccount(account.id, fill.filledAtMs + 2), { code: "retired-account" });
  assert.deepEqual(ledger.snapshot(account.id), retired);
  assert.deepEqual(ledger.getAccount(next.id), next);
}
