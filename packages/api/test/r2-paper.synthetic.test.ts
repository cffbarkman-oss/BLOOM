import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPaperAccount, buildPaperTrade, paperSchemas, selectPaperReceipt, selectPaperSnapshot,
  type PaperViewDisclosure, type PaperViewPerformanceSource, type PaperViewSnapshotSource } from "../src/views/r2/paper.js";

const binding = { accountId: "paper:account:synthetic", creatorId: "private-synthetic-creator" };
const disclosure: PaperViewDisclosure = { simulated: true, verification: "not-verified", model: "reference-naive",
  latencyModel: { kind: "seeded-fixed", delayMs: 107 }, impactModel: "quote-only-no-additional-impact",
  seed: 7, statement: "Simulated results only; not live or verified performance." };
const result = { mode: "paper" as const, disclosure };
const asset = "synthetic-asset";
const observed = <T>(value: T) => ({ status: "observed" as const, value });
const unknown = { status: "unknown" as const };
const reportOnly = { purpose: "reporting-only" as const };
const lifetime = { ...reportOnly, scope: "account-lifetime-through-end" as const };
const quoteAsset = "paper-usd-cent" as const;
const baseUnits = 900719925474099312345n;
const source = () => {
  const account = { ...result, id: binding.accountId, creatorId: binding.creatorId, openedAtMs: 1, resetFrom: null, quoteAsset };
  const order = { ...result, id: "paper:order:synthetic", accountId: binding.accountId, baseAssetId: asset, side: "buy" as const,
    baseUnits, quoteRequestId: "synthetic-request", createdAtMs: 2 };
  const fill = { ...result, id: "paper:fill:synthetic", accountId: binding.accountId, orderId: order.id, baseAssetId: asset,
    side: "buy" as const, baseUnits, quoteRequestId: order.quoteRequestId, quoteUnits: 5n, filledAtMs: 109 };
  return { ...result, account, status: "active" as const,
    balance: { ...result, accountId: binding.accountId, quoteAsset, quoteUnits: 95n, baseBalances: [{ baseAssetId: asset, baseUnits }] },
    orders: [order], fills: [fill], receipts: [
      { ...result, id: "paper:receipt:allocation", accountId: binding.accountId, atMs: 1, kind: "founding-allocation" as const, account, quoteUnits: 100n },
      { ...result, id: "paper:receipt:order", accountId: binding.accountId, atMs: 2, kind: "order-recorded" as const, order },
      { ...result, id: "paper:receipt:fill", accountId: binding.accountId, atMs: 109, kind: "fill-recorded" as const, fill },
    ] } satisfies PaperViewSnapshotSource;
};
const report = (): PaperViewPerformanceSource => ({ ...result, ...reportOnly, accountId: binding.accountId,
  quoteAsset, period: { startsAtMs: 1, endsAtMs: 999 }, primaryReturn: "time-weighted",
  timeWeightedReturn: observed({ numerator: -1n, denominator: 3n }), moneyWeightedReturn: { ...reportOnly, ...unknown },
  flowNeutralPnl: observed(-2n), fifo: { scope: "account-lifetime-through-end",
    positions: observed([{ baseAssetId: asset, baseHeld: baseUnits, costBasis: 5n, realizedPnl: 0n, averageCost: 0n,
      oversold: false, orderUnknown: false }]), realizedPnl: observed(0n), unrealizedPnl: observed(999n), unvalued: observed([asset]) },
  weightedAverageCost: { ...lifetime, ...unknown }, roundTrips: { ...lifetime, ...observed(0) } });

test("paper view schemas require paper mode and a disclosure shell", () => {
  for (const schema of Object.values(paperSchemas)) {
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.properties?.mode, { const: "paper" });
    const body = schema.properties?.data;
    assert.equal(body?.additionalProperties, false);
    assert.deepEqual(body.properties?.simulator, { const: "ReferenceSimulator" });
  }
});
test("paper missing and not-created states differ", () => {
  const missing = buildPaperAccount();
  const empty = buildPaperAccount(undefined, undefined, true);
  assert.equal(missing.state, "partial");
  assert.equal(empty.state, "empty");
  assert.equal(missing.data?.accountStatus, "unknown");
  assert.equal(empty.data?.accountStatus, "not-created");
  for (const view of [missing, empty, buildPaperTrade()]) {
    assert.equal(view.mode, "paper");
    assert.equal(view.data?.simulator, "ReferenceSimulator");
    assert.deepEqual(view.data?.disclosure, unknown);
    assert.deepEqual(view.data?.balance, unknown);
    assert.equal(view.action, "blocked");
  }
});
test("paper ledger selection preserves supplied exact units and omits creator bindings", () => {
  const input = source();
  const selected = selectPaperSnapshot(input, binding);
  assert.equal(selected.balance.baseBalances[0]?.baseUnits, baseUnits.toString());
  assert.equal(selected.balance.quoteUnits, "95");
  assert.deepEqual(selected.balance.baseBalances[0]?.baseDecimals, unknown);
  assert.equal(selected.status, "active");
  assert.deepEqual(selected.disclosure, disclosure);
  assert.notEqual(selected.disclosure, disclosure);
  assert.ok(!JSON.stringify(selected).includes(binding.creatorId));
  assert.ok(!JSON.stringify(selected).includes("creatorId"));
  assert.equal(selected.receipts.rows.length, 3);
  assert.deepEqual(selected.receipts.rows[0], { id: "paper:receipt:allocation", accountId: binding.accountId, atMs: 1,
    kind: "founding-allocation", account: selected.account, quoteUnits: "100" });
});
test("paper snapshot rejects mismatched creator and nested result scope", () => {
  assert.throws(() => selectPaperSnapshot(source(), { ...binding, creatorId: "synthetic-other" }));
  const input = source();
  assert.throws(() => selectPaperSnapshot({ ...input, balance: { ...input.balance, accountId: "paper:account:other" } }, binding));
  assert.throws(() => selectPaperSnapshot({ ...input, receipts: [{ ...input.receipts[0]!, accountId: "paper:account:other" }] }, binding));
  assert.throws(() => selectPaperSnapshot({ ...input, fills: [{ ...input.fills[0]!, disclosure: { ...disclosure, seed: 8 } }] }, binding));
});
test("bounded paper history retains scoped totals and exact receipt selection", () => {
  const input = source();
  const original = input.receipts[1]!;
  const receipts = [input.receipts[0]!, original, ...Array.from({ length: 51 }, (_, i) => ({ ...input.receipts[1]!, id: "paper:receipt:extra-" + i }))];
  const selected = selectPaperSnapshot({ ...input, receipts }, binding);
  assert.equal(selected.receipts.displayed, 50);
  assert.equal(selected.receipts.totalInSnapshot, 53);
  assert.equal(selected.receipts.coverage, "truncated");
  const specific = selectPaperReceipt({ ...input, receipts }, binding, original.id);
  assert.equal(specific?.id, original.id);
  assert.equal(selectPaperReceipt({ ...input, receipts }, binding, "paper:receipt:other"), undefined);
  assert.throws(() => selectPaperSnapshot({ ...input, receipts: [{ ...original, accountId: "paper:account:other" }, ...receipts] }, binding));
  assert.throws(() => selectPaperSnapshot({ ...input, receipts: [...receipts, original] }, binding));
});
test("paper reporting copies separate returns and suppresses incomplete aggregates", () => {
  const selected = selectPaperSnapshot(source(), binding);
  const value = buildPaperAccount(selected, report()).data?.performance;
  assert.ok(value?.status === "observed");
  const performance = value.value;
  assert.deepEqual(performance.timeWeightedReturn, observed({ numerator: "-1", denominator: "3" }));
  assert.deepEqual(performance.moneyWeightedReturn, { ...reportOnly, ...unknown });
  assert.deepEqual(performance.flowNeutralPnl, observed("-2"));
  assert.deepEqual(performance.fifo.realizedPnl, observed("0"));
  assert.equal(performance.fifo.unrealizedPnl.status, "unavailable");
  assert.deepEqual(performance.fifo.unvalued, observed([asset]));
  assert.deepEqual(performance.weightedAverageCost, { ...lifetime, ...unknown });
  assert.deepEqual(performance.roundTrips, { ...lifetime, ...observed(0) });
  const invalid = buildPaperAccount(selected, { ...report(), timeWeightedReturn: observed({ numerator: 1n, denominator: 0n }) }).data?.performance;
  assert.ok(invalid?.status === "observed");
  assert.equal(invalid.value.timeWeightedReturn.status, "unavailable");
});
test("paper report failures preserve the ledger and sanitize missing reasons", () => {
  const selected = selectPaperSnapshot(source(), binding);
  for (const invalid of [null, { ...report(), accountId: "paper:account:other" }, { ...report(), period: { startsAtMs: 0, endsAtMs: 999 } }]) {
    const data = buildPaperAccount(selected, invalid).data;
    assert.equal(data?.balance.status, "observed");
    assert.equal(data?.performance.status, "unavailable");
  }
  const supplied = report();
  const value = buildPaperAccount(selected, { ...supplied, flowNeutralPnl: { status: "unavailable", reason: "private synthetic reason" } }).data;
  assert.ok(!JSON.stringify(value).includes("private synthetic reason"));
});
test("paper trade shows an existing record without enabling review", () => {
  const input = source();
  const selected = selectPaperSnapshot(input, binding);
  const receipt = selectPaperReceipt(input, binding, "paper:receipt:fill");
  const data = buildPaperTrade(selected, receipt).data;
  assert.equal(data?.receipt.status, "observed");
  assert.equal(data?.recordState, "recorded");
  assert.deepEqual(data?.quote, { status: "frontier-pending", item: "F15" });
  assert.deepEqual(data?.review, data?.quote);
  assert.deepEqual(data?.simulate, data?.quote);
  assert.equal(data?.settlement.status, "unavailable");
});
test.todo("TODO(frontier: F15) Calibrated paper model and immutable review receipt");
