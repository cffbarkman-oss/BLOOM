import assert from "node:assert/strict";
import test from "node:test";
import type { DemoAccount, LiveAccount } from "@bark/project";
import { PaperRecords, PaperRecordsError, type PaperOrderIntent, type PaperOrderRecord } from "../src/records.js";
import { PAPER_QUOTE_ASSET, type PaperAccount } from "../src/types.js";
import { ReferenceSimulator, type PaperQuoteInput } from "../src/simulator.js";
import { PaperLedgerError } from "../src/ledger.js";

const fixture = {
  synthetic: true,
  creatorId: "synthetic-record-owner",
  seed: 42,
  startMs: 1_000,
  amount: 9_007_199_254_740_993n,
} as const;

function setup() {
  const records = new PaperRecords(fixture.seed);
  const account = records.createAccount(fixture.creatorId, fixture.startMs);
  return { records, account };
}

function intent(account: PaperAccount, overrides: Partial<PaperOrderIntent> = {}): PaperOrderIntent {
  return {
    mode: "paper", simulator: "reference-naive", accountId: account.id, kind: "market",
    side: "buy", baseAssetId: "synthetic-base", baseUnits: fixture.amount,
    quoteRequestId: "synthetic-all-in-quote", createdAtMs: 1_100, limitQuoteUnits: null,
    ...overrides,
  };
}

function quote(order: PaperOrderRecord, amount = 255n, quotedAtMs = order.createdAtMs): PaperQuoteInput {
  return {
    status: "observed",
    value: {
      mode: "paper", accountId: order.accountId, orderId: order.id, requestId: order.quoteRequestId,
      baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits,
      allInQuoteUnits: amount, quotedAtMs,
    },
  };
}

function err(code: PaperRecordsError["code"] | PaperLedgerError["code"]) {
  return (value: unknown) => (value instanceof PaperRecordsError || value instanceof PaperLedgerError) &&
    value.code === code && value.mode === "paper";
}

test("market records open without reserving funds and fill only with the reference simulator output", () => {
  const { records, account } = setup();
  const before = records.snapshot(account.id);
  const order = records.createOrder(intent(account));
  assert.equal(order.mode, "paper");
  assert.equal(order.simulator, "reference-naive");
  assert.equal(order.status, "open");
  assert.equal(order.fill, null);
  assert.equal(order.reason, null);
  assert.equal(order.transitions.length, 1);
  assert.deepEqual(records.snapshot(account.id).balance, before.balance);
  const supplied = quote(order, 255n, 1_123);
  const expected = new ReferenceSimulator(fixture.seed).simulate(order, supplied);
  assert.equal(expected.status, "filled");
  if (expected.status !== "filled") throw new Error("expected fill");
  const filled = records.simulate(account.id, order.id, supplied);
  assert.deepEqual(filled.fill, { ...expected.fill, simulator: "reference-naive" });
  assert.deepEqual(records.snapshot(account.id).fills, [expected.fill]);
  assert.equal(filled.status, "filled");
  assert.equal(filled.updatedAtMs, expected.fill.filledAtMs);
  assert.equal(filled.fill?.baseUnits, fixture.amount);
  assert.deepEqual(filled.transitions.map(event => [event.status, event.atMs, event.reason]), [
    ["open", 1_100, null], ["filled", expected.fill.filledAtMs, null],
  ]);
  for (const result of [...filled.transitions, filled.fill]) {
    assert.equal(result?.mode, "paper");
    assert.equal(result?.simulator, "reference-naive");
    assert.deepEqual(result?.disclosure, account.disclosure);
  }
  const end = records.snapshot(account.id);
  assert.equal(end.balance.quoteUnits, 999_745n);
  assert.throws(() => records.simulate(account.id, order.id, supplied), err("terminal-order"));
  assert.throws(() => records.cancel(account.id, order.id, 1_300), err("terminal-order"));
  assert.deepEqual(records.snapshot(account.id), end);
});

test("sell amounts are identical to the simulator's exact quote, not a new fee or slippage model", () => {
  const { records, account } = setup();
  const buy = records.createOrder(intent(account));
  records.simulate(account.id, buy.id, quote(buy, 123n));
  const sell = records.createOrder(intent(account, {
    side: "sell", baseUnits: 2n, quoteRequestId: "synthetic-sell", createdAtMs: 1_300,
  }));
  const supplied = quote(sell, 473n);
  const expected = new ReferenceSimulator(fixture.seed).simulate(sell, supplied);
  assert.equal(expected.status, "filled");
  if (expected.status !== "filled") throw new Error("expected fill");
  const result = records.simulate(account.id, sell.id, supplied);
  assert.deepEqual(result.fill, { ...expected.fill, simulator: "reference-naive" });
  assert.deepEqual(records.snapshot(account.id).fills.at(-1), expected.fill);
  assert.equal(records.snapshot(account.id).balance.quoteUnits, 1_000_350n);
});

test("limit intentions retain exact recording fields and never invoke a trigger or price model", () => {
  const { records, account } = setup();
  const limit = records.createOrder(intent(account, { kind: "limit", limitQuoteUnits: fixture.amount }));
  const before = records.snapshot(account.id);
  assert.equal(limit.kind, "limit");
  assert.equal(limit.limitQuoteUnits, fixture.amount);
  assert.throws(() => records.simulate(account.id, limit.id, quote(limit)), err("limit-unavailable"));
  assert.deepEqual(records.getOrder(account.id, limit.id), limit);
  assert.deepEqual(records.snapshot(account.id), before);
  const cancelled = records.cancel(account.id, limit.id, 1_105);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.reason, "user-cancelled");
  assert.equal(cancelled.fill, null);
  assert.deepEqual(records.snapshot(account.id), before);
});
test.todo("TODO(frontier: F15) qualified limit eligibility, expiry and calibrated fill model remain unavailable");

test("reference quote rejection and insufficient fictional balance create terminal records but no fill", () => {
  const { records, account } = setup();
  const first = records.createOrder(intent(account));
  const before = records.snapshot(account.id).balance;
  const unknown = records.simulate(account.id, first.id, { status: "unknown" }, 1_200);
  assert.equal(unknown.status, "rejected");
  assert.equal(unknown.reason, "unknown-quote");
  assert.equal(unknown.updatedAtMs, 1_200);
  assert.equal(unknown.fill, null);
  assert.throws(() => records.cancel(account.id, first.id, 1_300), err("terminal-order"));
  assert.throws(() => records.createOrder(intent(account)), err("invalid-input"));
  const next = records.createOrder(intent(account, { createdAtMs: 1_201 }));
  const insufficient = records.simulate(account.id, next.id, quote(next, 1_000_001n));
  assert.equal(insufficient.status, "rejected");
  assert.equal(insufficient.reason, "insufficient-paper-balance");
  assert.equal(insufficient.fill, null);
  assert.deepEqual(records.snapshot(account.id).balance, before);
  assert.deepEqual(records.snapshot(account.id).fills, []);
  assert.deepEqual(insufficient.transitions.map(event => event.status), ["open", "rejected"]);
});

test("cancelled records cannot later fill and cancellation times preserve journal order", () => {
  const { records, account } = setup();
  const order = records.createOrder(intent(account));
  const other = records.createOrder(intent(account, { createdAtMs: 1_300 }));
  assert.throws(() => records.cancel(account.id, order.id, 1_299), err("invalid-input"));
  assert.throws(() => records.simulate(account.id, order.id, quote(order)), err("invalid-input"));
  assert.deepEqual(records.getOrder(account.id, order.id), order);
  const result = records.cancel(account.id, order.id, 1_400);
  assert.deepEqual(result.transitions.map(event => [event.status, event.atMs]), [["open", 1_100], ["cancelled", 1_400]]);
  assert.throws(() => records.simulate(account.id, order.id, quote(order, 10n, 1_500)), err("terminal-order"));
  assert.throws(() => records.cancel(account.id, order.id, 1_401), err("terminal-order"));
  assert.throws(() => records.reset(account.id, 1_399), err("invalid-input"));
  assert.deepEqual(records.getOrder(account.id, other.id), other);
  assert.equal(records.snapshot(account.id).fills.length, 0);
});

test("history cursors are account-scoped stable creation positions and fail closed if malformed", () => {
  const { records, account } = setup();
  const oldest = records.createOrder(intent(account));
  const tiedLater = records.createOrder(intent(account));
  const newest = records.createOrder(intent(account, { createdAtMs: 1_200 }));
  const page = records.history(account.id, { limit: 1 });
  assert.equal(page.mode, "paper");
  assert.equal(page.simulator, "reference-naive");
  assert.deepEqual(page.records, [newest]);
  assert.ok(page.nextCursor);
  // Neither a new order nor an update changes the first page's cursor position.
  const appended = records.createOrder(intent(account, { createdAtMs: 1_201 }));
  const terminal = records.cancel(account.id, tiedLater.id, 1_202);
  const next = records.history(account.id, { limit: 1, cursor: page.nextCursor });
  assert.deepEqual(next.records, [terminal]);
  assert.ok(next.nextCursor);
  const last = records.history(account.id, { limit: 1, cursor: next.nextCursor });
  assert.deepEqual(last.records, [oldest]);
  assert.equal(last.nextCursor, null);
  assert.deepEqual(records.allRecords(account.id).map(record => record.id), [appended.id, newest.id, tiedLater.id, oldest.id]);
  const other = records.createAccount("synthetic-other-creator", 1_000);
  assert.throws(() => records.history(other.id, { cursor: page.nextCursor! }), err("invalid-cursor"));
  for (const cursor of ["", "is-invalid", page.nextCursor + "=", "a".repeat(1025),
    Buffer.from(JSON.stringify([1, "paper-orders", account.id, "paper:order:does-not-exist"])).toString("base64url")]) {
    assert.throws(() => records.history(account.id, { cursor }), err("invalid-cursor"));
  }
  for (const limit of [0, -1, 201, 1.5, NaN]) {
    assert.throws(() => records.history(account.id, { limit }), err("invalid-input"));
  }
  assert.deepEqual(records.history(other.id).records, []);
  assert.equal(records.history(other.id).nextCursor, null);
});

test("paper record reset archives the retired history and closes open orders without carrying balances", () => {
  const { records, account } = setup();
  const traded = records.createOrder(intent(account));
  const filled = records.simulate(account.id, traded.id, quote(traded));
  const pending = records.createOrder(intent(account, { kind: "limit", limitQuoteUnits: 29n, createdAtMs: 1_300 }));
  const before = records.snapshot(account.id);
  assert.equal(records.archive(account.id), undefined);
  const reset = records.reset(account.id, 1_500);
  assert.notEqual(reset.account.id, account.id);
  assert.equal(reset.account.resetFrom, account.id);
  assert.equal(reset.mode, "paper");
  assert.equal(reset.simulator, "reference-naive");
  assert.equal(reset.archive.snapshot.status, "retired");
  assert.deepEqual(reset.archive.snapshot.balance, before.balance);
  assert.deepEqual(reset.archive.snapshot.fills, before.fills);
  assert.deepEqual(reset.archive.snapshot.receipts.slice(0, -1), before.receipts);
  assert.equal(reset.archive.snapshot.receipts.at(-1)?.kind, "reset");
  assert.equal(reset.archive.records.length, 2);
  assert.deepEqual(reset.archive.records[1], filled);
  assert.equal(reset.archive.records[0]?.id, pending.id);
  assert.equal(reset.archive.records[0]?.status, "cancelled");
  assert.equal(reset.archive.records[0]?.reason, "account-reset");
  assert.deepEqual(records.archive(account.id), reset.archive);
  assert.deepEqual(records.history(account.id).records, reset.archive.records);
  assert.deepEqual(records.history(reset.account.id).records, []);
  assert.equal(records.snapshot(reset.account.id).balance.quoteUnits, 1_000_000n);
  assert.deepEqual(records.snapshot(reset.account.id).balance.baseBalances, []);
  assert.throws(() => records.reset(account.id, 1_600), err("retired-account"));
  assert.throws(() => records.createOrder(intent(account, { createdAtMs: 1_600 })), err("retired-account"));
  assert.throws(() => records.cancel(account.id, pending.id, 1_600), err("retired-account"));
});

test("order record results, transition history, receipts and archived snapshots are detached", () => {
  const { records, account } = setup();
  const supplied = intent(account);
  const created = records.createOrder(supplied);
  const initial = records.getOrder(account.id, created.id);
  Object.assign(supplied, { baseUnits: 1n });
  Object.assign(created, { status: "filled", baseUnits: 1n });
  Object.assign(created.transitions[0]!, { status: "filled" });
  assert.deepEqual(records.getOrder(account.id, initial.id), initial);
  const cancelled = records.cancel(account.id, initial.id, 1_200);
  const page = records.history(account.id);
  Object.assign(page.records[0]!, { kind: "limit" });
  const history = records.history(account.id);
  assert.deepEqual(history.records, [cancelled]);
  const reset = records.reset(account.id, 1_300);
  const expected = structuredClone(reset.archive);
  Object.assign(reset.archive.snapshot.balance, { quoteUnits: 1n });
  Object.assign(reset.archive.records[0]!, { status: "filled" });
  assert.deepEqual(records.archive(account.id), expected);
});

test("invalid input, cross-account access and live/demo records cannot register or fill paper orders", () => {
  const { records, account } = setup();
  const before = records.snapshot(account.id);
  for (const invalid of [
    { ...intent(account), mode: "live" },
    { ...intent(account), mode: "demo" },
    { ...intent(account), simulator: "calibrated" },
    { ...intent(account), kind: "limit" },
    { ...intent(account), limitQuoteUnits: 1n },
    { ...intent(account), kind: "limit", limitQuoteUnits: 0n },
    { ...intent(account), baseAssetId: PAPER_QUOTE_ASSET },
    { ...intent(account), quoteRequestId: "synthetic/malformed" },
    { ...intent(account), baseUnits: 1 },
    { ...intent(account), baseUnits: 0n },
    { ...intent(account), accountId: "demo:account:inert" },
  ]) {
    assert.throws(() => records.createOrder(invalid as PaperOrderIntent), err("invalid-input"));
  }
  assert.deepEqual(records.snapshot(account.id), before);
  const other = records.createAccount("synthetic-second-owner", 1_000);
  for (const mode of ["live", "demo"]) {
    const order = records.createOrder(intent(account));
    assert.throws(() => records.getOrder(other.id, order.id), err("unknown-order"));
    assert.throws(() => records.cancel(other.id, order.id, 1_200), err("unknown-order"));
    const q = quote(order);
    assert.equal(q.status, "observed");
    if (q.status !== "observed") throw new Error("expected supplied quote");
    assert.throws(() => records.simulate(other.id, order.id, q), err("unknown-order"));
    const result = records.simulate(account.id, order.id, { status: "observed", value: { ...q.value, mode } } as PaperQuoteInput);
    assert.equal(result.status, "rejected");
    assert.equal(result.reason, "quote-mismatch");
    assert.equal(result.fill, null);
  }
  assert.deepEqual(records.snapshot(account.id).balance, before.balance);
  assert.deepEqual(records.snapshot(account.id).fills, []);
});

function compileTimeModeSeparation(records: PaperRecords, order: PaperOrderRecord, live: LiveAccount, demo: DemoAccount): void {
  // @ts-expect-error a live account id cannot read paper history
  records.history(live.id);
  // @ts-expect-error a demo account id cannot cancel paper orders
  records.cancel(demo.id, order.id, 1_000);
  // @ts-expect-error live mode is not a paper order intent
  const liveIntent: PaperOrderIntent = { ...order, mode: "live" };
  // @ts-expect-error demo mode is not a paper order intent
  const demoIntent: PaperOrderIntent = { ...order, mode: "demo" };
  records.createOrder(liveIntent);
  records.createOrder(demoIntent);
}

test("record simulation applies the supplied event time to future quotes", () => {
  const rejectedSetup = setup();
  const rejectedOrder = rejectedSetup.records.createOrder(intent(rejectedSetup.account));
  const before = rejectedSetup.records.snapshot(rejectedSetup.account.id);
  const eventMs = 2_000;
  const rejected = rejectedSetup.records.simulate(rejectedSetup.account.id, rejectedOrder.id,
    quote(rejectedOrder, 255n, eventMs + 60_001), eventMs);
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.reason, "invalid-quote");
  assert.equal(rejected.fill, null);
  assert.equal(rejected.updatedAtMs, eventMs);
  assert.deepEqual(rejectedSetup.records.snapshot(rejectedSetup.account.id).balance, before.balance);
  assert.deepEqual(rejectedSetup.records.snapshot(rejectedSetup.account.id).fills, []);

  const boundary = setup();
  const boundaryOrder = boundary.records.createOrder(intent(boundary.account));
  assert.equal(boundary.records.simulate(boundary.account.id, boundaryOrder.id,
    quote(boundaryOrder, 255n, eventMs + 60_000), eventMs).status, "filled");

  const fallback = setup();
  const fallbackOrder = fallback.records.createOrder(intent(fallback.account));
  assert.equal(fallback.records.simulate(fallback.account.id, fallbackOrder.id,
    quote(fallbackOrder, 255n, fallbackOrder.createdAtMs + 86_400_000)).status, "filled");

  const late = setup();
  const lateOrder = late.records.createOrder(intent(late.account));
  const lateMs = lateOrder.createdAtMs + 2 * 86_400_000;
  assert.equal(late.records.simulate(late.account.id, lateOrder.id,
    quote(lateOrder, 255n, lateMs), lateMs).status, "filled");
});
