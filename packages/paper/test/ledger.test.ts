import assert from "node:assert/strict";
import test from "node:test";
import {
  loadPaperConfig, parsePaperConfig, PaperConfigError, PaperLedger, PaperLedgerError,
  PAPER_QUOTE_ASSET, referenceDisclosure, type PaperFill, type PaperOrder, type PaperReceipt,
} from "../src/index.js";
import { ledgerFixture, orderFixture, fillFixture } from "./fixtures/ledger.synthetic.js";

function setup() {
  const ledger = new PaperLedger(ledgerFixture.seed);
  const account = ledger.createAccount(ledgerFixture.creatorId, ledgerFixture.openedAtMs);
  return { ledger, account };
}

function expectCode(code: PaperLedgerError["code"]) {
  return (error: unknown) => error instanceof PaperLedgerError && error.code === code &&
    assert.deepEqual(error.disclosure, referenceDisclosure(ledgerFixture.seed)) === undefined;
}

test("paper funding loads preferred $10,000 in fictional integer USD cents only", () => {
  assert.equal(loadPaperConfig().foundingAllocationUnits, ledgerFixture.foundingAllocationUnits);
  const { ledger, account } = setup();
  const initial = ledger.snapshot(account.id);
  assert.equal(account.quoteAsset, PAPER_QUOTE_ASSET);
  assert.equal(initial.balance.quoteUnits, 1_000_000n);
  assert.deepEqual(initial.balance.baseBalances, []);
  assert.equal(initial.status, "active");
  assert.equal(initial.receipts.length, 1);
  assert.equal(initial.receipts[0]?.kind, "founding-allocation");
  assert.match(account.id, /^paper:account:/);
  assert.match(initial.receipts[0]!.id, /^paper:receipt:/);
  const cfg = loadPaperConfig();
  assert.throws(() => parsePaperConfig({ ...cfg, foundingAllocationUnits: 1_000_000 }), PaperConfigError);
  assert.throws(() => parsePaperConfig({ ...cfg, foundingAllocationUnits: "0" }), PaperConfigError);
  assert.throws(() => parsePaperConfig({ ...cfg, foundingAllocationUnits: "1.01" }), PaperConfigError);
  assert.throws(() => parsePaperConfig({ ...cfg, foundingAllocationUnits: "1000000", quoteAsset: "USD" }), PaperConfigError);
});

test("paper accounts deny all refills and a second opening requires reset", () => {
  const { ledger, account } = setup();
  const before = ledger.snapshot(account.id);
  assert.deepEqual(ledger.refill(account.id), {
    mode: "paper", accountId: account.id, disclosure: account.disclosure,
    status: "denied", reason: "paper-refill-disabled",
  });
  assert.deepEqual(ledger.snapshot(account.id), before);
  assert.throws(() => ledger.createAccount(account.creatorId, 1200), expectCode("existing-account"));
  assert.deepEqual(ledger.snapshot(account.id), before);
});

test("reset appends history, retires old account and allocates fresh id", () => {
  const { ledger, account } = setup();
  const order = orderFixture(account);
  ledger.registerOrder(order);
  const fill = fillFixture(order);
  ledger.recordFill(fill);
  const previous = ledger.snapshot(account.id);
  const next = ledger.resetAccount(account.id, 1500);
  assert.notEqual(next.id, account.id);
  assert.equal(next.resetFrom, account.id);
  const retired = ledger.snapshot(account.id);
  assert.equal(retired.status, "retired");
  assert.deepEqual(retired.balance, previous.balance);
  assert.deepEqual(retired.fills, previous.fills);
  assert.deepEqual(retired.orders, previous.orders);
  assert.deepEqual(retired.receipts.slice(0, -1), previous.receipts);
  assert.equal(retired.receipts.at(-1)?.kind, "reset");
  const fresh = ledger.snapshot(next.id);
  assert.equal(fresh.status, "active");
  assert.equal(fresh.balance.quoteUnits, ledgerFixture.foundingAllocationUnits);
  assert.deepEqual(fresh.balance.baseBalances, []);
  assert.deepEqual(fresh.orders, []);
  assert.deepEqual(fresh.fills, []);
  assert.throws(() => ledger.registerOrder(orderFixture(account, "after-reset", { createdAtMs: 1600 })), expectCode("retired-account"));
  assert.throws(() => ledger.resetAccount(account.id, 1600), expectCode("retired-account"));
  assert.deepEqual(ledger.snapshot(account.id), retired);
});

test("paper order and supplied fill receipts append exact bigint cash and inventory deltas", () => {
  const { ledger, account } = setup();
  const buy = orderFixture(account);
  const buyReceipt = ledger.registerOrder(buy);
  assert.equal(buyReceipt.kind, "order-recorded");
  assert.equal(ledger.snapshot(account.id).balance.quoteUnits, 1_000_000n);
  const buyFill = fillFixture(buy, { quoteUnits: 201n });
  const fillReceipt = ledger.recordFill(buyFill);
  assert.equal(fillReceipt.kind, "fill-recorded");
  assert.equal(ledger.snapshot(account.id).balance.quoteUnits, 999_799n);
  assert.deepEqual(ledger.snapshot(account.id).balance.baseBalances, [{ baseAssetId: buy.baseAssetId, baseUnits: 10n }]);
  const sell = orderFixture(account, "sell", { side: "sell", baseUnits: 3n, createdAtMs: 1400 });
  ledger.registerOrder(sell);
  const sellFill = fillFixture(sell, { quoteUnits: 83n });
  ledger.recordFill(sellFill);
  const end = ledger.snapshot(account.id);
  assert.deepEqual(end.fills, [buyFill, sellFill]);
  assert.equal(end.balance.quoteUnits, 999_882n);
  assert.deepEqual(end.balance.baseBalances, [{ baseAssetId: buy.baseAssetId, baseUnits: 7n }]);
  assert.equal(new Set(end.receipts.map((receipt) => receipt.id)).size, 5);
});

test("ledger rejects unbound, duplicate, mismatched or insufficient fictional fills without mutation", () => {
  const { ledger, account } = setup();
  const buy = orderFixture(account);
  assert.throws(() => ledger.recordFill(fillFixture(buy)), expectCode("unknown-order"));
  ledger.registerOrder(buy);
  const before = ledger.snapshot(account.id);
  const canonical = fillFixture(buy);
  for (const invalid of [
    { ...canonical, baseUnits: 1n },
    { ...canonical, quoteRequestId: "wrong-quote" },
    { ...canonical, side: "sell" as const },
    { ...canonical, baseAssetId: "wrong-base" },
  ]) {
    assert.throws(() => ledger.recordFill(invalid), expectCode("fill-order-mismatch"));
    assert.deepEqual(ledger.snapshot(account.id), before);
  }
  assert.throws(() => ledger.recordFill({ ...canonical, quoteUnits: 1_000_001n }), expectCode("insufficient-paper-balance"));
  assert.deepEqual(ledger.snapshot(account.id), before);
  ledger.recordFill(canonical);
  const after = ledger.snapshot(account.id);
  assert.throws(() => ledger.recordFill(canonical), expectCode("duplicate-id"));
  assert.throws(() => ledger.recordFill({ ...canonical, id: "paper:fill:duplicate" }), expectCode("fill-already-recorded"));
  assert.throws(() => ledger.registerOrder({ ...buy, createdAtMs: 1400 }), expectCode("duplicate-id"));
  assert.deepEqual(ledger.snapshot(account.id), after);
  const sell = orderFixture(account, "oversell", { side: "sell", baseUnits: 11n, createdAtMs: 1400 });
  ledger.registerOrder(sell);
  const pending = ledger.snapshot(account.id);
  assert.throws(() => ledger.recordFill(fillFixture(sell)), expectCode("insufficient-paper-balance"));
  assert.deepEqual(ledger.snapshot(account.id), pending);
});

test("paper boundary validates runtime ids, modes, disclosure, bigint units and history times", () => {
  const { ledger, account } = setup();
  const order = orderFixture(account);
  assert.throws(() => ledger.snapshot("paper:account:missing"), expectCode("unknown-account"));
  for (const invalid of [
    { ...order, mode: "live" },
    { ...order, mode: "event" },
    { ...order, id: "live-order" },
    { ...order, accountId: "demo:account:synthetic" },
    { ...order, disclosure: referenceDisclosure(99) },
    { ...order, baseUnits: 1 },
    { ...order, baseUnits: 0n },
    { ...order, createdAtMs: 999 },
    { ...order, baseAssetId: PAPER_QUOTE_ASSET },
  ]) {
    assert.throws(() => ledger.registerOrder(invalid as PaperOrder), expectCode("invalid-input"));
  }
  assert.equal(ledger.snapshot(account.id).receipts.length, 1);
  ledger.registerOrder(order);
  const fill = fillFixture(order);
  assert.throws(() => ledger.recordFill({ ...fill, mode: "live" } as unknown as PaperFill), expectCode("invalid-input"));
  assert.throws(() => ledger.recordFill({ ...fill, filledAtMs: 1001 }), expectCode("invalid-input"));
  assert.throws(() => ledger.recordFill({ ...fill, disclosure: { ...fill.disclosure, latencyModel: { ...fill.disclosure.latencyModel, delayMs: 1 } } }), expectCode("invalid-input"));
  assert.throws(() => ledger.recordFill({ ...fill, quoteUnits: 0n }), expectCode("invalid-input"));
  assert.equal(ledger.snapshot(account.id).receipts.length, 2);
});

test("every account, balance, receipt, order and fill carries disclosure; outputs are detached", () => {
  const { ledger, account } = setup();
  const canonical = referenceDisclosure(ledgerFixture.seed);
  const order = orderFixture(account);
  const registered = ledger.registerOrder(order);
  const fill = fillFixture(order);
  const recorded = ledger.recordFill(fill);
  const snapshot = ledger.snapshot(account.id);
  for (const output of [
    account, ledger.getAccount(account.id), registered, recorded, snapshot, snapshot.account,
    snapshot.balance, ...snapshot.orders, ...snapshot.fills, ...snapshot.receipts, ledger.refill(account.id),
  ]) {
    assert.equal(output.mode, "paper");
    assert.deepEqual(output.disclosure, canonical);
  }
  const first = snapshot.receipts[0]!;
  assert.equal(first.kind, "founding-allocation");
  if (first.kind === "founding-allocation") assert.deepEqual(first.account.disclosure, canonical);
  assert.equal(registered.kind, "order-recorded");
  assert.equal(recorded.kind, "fill-recorded");
  if (registered.kind === "order-recorded") assert.deepEqual(registered.order.disclosure, canonical);
  if (recorded.kind === "fill-recorded") assert.deepEqual(recorded.fill.disclosure, canonical);
  const detached = ledger.snapshot(account.id);
  (detached.receipts as PaperReceipt[]).pop();
  Object.assign(detached.balance, { quoteUnits: 1n });
  Object.assign(detached.orders[0]!, { baseUnits: 99n });
  Object.assign(order, { baseUnits: 77n });
  Object.assign(fill, { quoteUnits: 1n });
  Object.assign(account, { creatorId: "other" });
  assert.deepEqual(ledger.snapshot(snapshot.account.id), snapshot);
});

test("memory-only paper journal does not remember a rejected opening or alias acknowledged facts", () => {
  const ledger = new PaperLedger(ledgerFixture.seed);
  const creator = "synthetic-memory-creator";
  assert.throws(() => ledger.createAccount(creator, -1), expectCode("invalid-input"));
  const account = ledger.createAccount(creator, ledgerFixture.openedAtMs);
  const before = ledger.snapshot(account.id);
  assert.throws(() => ledger.createAccount(creator, ledgerFixture.openedAtMs), expectCode("existing-account"));
  Reflect.set(account, "creatorId", "synthetic-mutated");
  Reflect.set(ledger.snapshot(account.id).account, "creatorId", "synthetic-mutated-read");
  assert.deepEqual(ledger.snapshot(before.account.id), before);
  const another = ledger.createAccount("synthetic-second-creator", ledgerFixture.openedAtMs);
  assert.notEqual(another.id, before.account.id);
  assert.deepEqual(ledger.snapshot(before.account.id), before);
});
