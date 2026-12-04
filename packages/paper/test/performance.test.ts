import assert from "node:assert/strict";
import test from "node:test";
import * as pnl from "@bark/pnl";
import type { DemoAccount, EventAccount, LiveAccount, Fill } from "@bark/project";
import {
  paperPerformance, referenceDisclosure, type PaperAccount, type PaperExternalFlow, type PaperPerformanceInput,
} from "../src/index.js";
import {
  depositWithGrowth, performanceAccount, performanceFills, performanceInput, seen,
} from "./fixtures/performance.synthetic.js";

function modeSeparation(paper: PaperAccount, live: LiveAccount, demo: DemoAccount, event: EventAccount,
  input: PaperPerformanceInput, liveFill: Fill): void {
  paperPerformance(paper, input, pnl);
  // @ts-expect-error only paper accounts are accepted
  paperPerformance(live, input, pnl);
  // @ts-expect-error only paper accounts are accepted
  paperPerformance(demo, input, pnl);
  // @ts-expect-error only paper accounts are accepted
  paperPerformance(event, input, pnl);
  // @ts-expect-error generic project fill is not paper
  paperPerformance(paper, { ...input, fillHistory: { status: "observed", value: [liveFill] } }, pnl);
}

test("paper period PnL and primary time-weighted return exclude a mid-period deposit", () => {
  const account = performanceAccount();
  const result = paperPerformance(account, performanceInput(account, {
    externalFlows: seen([depositWithGrowth()]), endingEquity: seen(1_760_000n),
  }), pnl);
  assert.equal(result.mode, "paper");
  assert.deepEqual(result.disclosure, account.disclosure);
  assert.equal(result.accountId, account.id);
  assert.equal(result.primaryReturn, "time-weighted");
  assert.deepEqual(result.flowNeutralPnl, seen(260_000n));
  // Each segment grew 10%, not 76% or 26%; compounded return is 21%.
  assert.deepEqual(result.timeWeightedReturn, seen({ numerator: 21n, denominator: 100n }));
  assert.equal(result.moneyWeightedReturn.status, "unavailable");
  assert.equal(result.weightedAverageCost.status, "unavailable");
  assert.equal(result.roundTrips.status, "unavailable");
});

test("paper deposits, withdrawals and signed allocation changes alone do not create PnL", () => {
  const account = performanceAccount();
  const flows: readonly PaperExternalFlow[] = [
    { id: "paper:flow:deposit", kind: "deposit", atMs: 1500, quoteUnits: 10_000n,
      equityBefore: seen(1_000_000n), equityAfter: seen(1_010_000n) },
    { id: "paper:flow:withdraw", kind: "withdrawal", atMs: 1600, quoteUnits: -20_000n,
      equityBefore: seen(1_010_000n), equityAfter: seen(990_000n) },
    { id: "paper:flow:allocation-plus", kind: "allocation-change", atMs: 1700, quoteUnits: 30_000n,
      equityBefore: seen(990_000n), equityAfter: seen(1_020_000n) },
    { id: "paper:flow:allocation-minus", kind: "allocation-change", atMs: 1800, quoteUnits: -100_000n,
      equityBefore: seen(1_020_000n), equityAfter: seen(920_000n) },
  ];
  const result = paperPerformance(account, performanceInput(account, {
    externalFlows: seen(flows), endingEquity: seen(920_000n),
  }), pnl);
  assert.deepEqual(result.flowNeutralPnl, seen(0n));
  assert.deepEqual(result.timeWeightedReturn, seen({ numerator: 0n, denominator: 1n }));
  assert.deepEqual(result.fifo.realizedPnl, seen(0n));
});

test("paper missing period valuations or cashflows are explicit, not inferred", () => {
  const account = performanceAccount();
  const result = paperPerformance(account, performanceInput(account, {
    externalFlows: seen([{ ...depositWithGrowth(), equityAfter: { status: "unknown" } }]),
    endingEquity: seen(1_760_000n),
  }), pnl);
  // Complete endpoints and flow amounts suffice for PnL, not TWR.
  assert.deepEqual(result.flowNeutralPnl, seen(260_000n));
  assert.equal(result.timeWeightedReturn.status, "unknown");
  assert.deepEqual(result.disclosure, account.disclosure);
  const noFlows = paperPerformance(account, performanceInput(account, { externalFlows: { status: "unknown" } }), pnl);
  assert.equal(noFlows.flowNeutralPnl.status, "unknown");
  assert.equal(noFlows.timeWeightedReturn.status, "unknown");
  const missingEnd = paperPerformance(account, performanceInput(account, {
    endingEquity: { status: "unavailable", reason: "missing-synthetic-observation" },
  }), pnl);
  assert.equal(missingEnd.flowNeutralPnl.status, "unavailable");
  assert.equal(missingEnd.timeWeightedReturn.status, "unavailable");
});

test("paper TWR rejects zero denominators and conflicting supplied equity boundaries", () => {
  const account = performanceAccount();
  const noCapital = paperPerformance(account, performanceInput(account, {
    startingEquity: seen(0n), endingEquity: seen(0n),
  }), pnl);
  assert.deepEqual(noCapital.flowNeutralPnl, seen(0n));
  assert.deepEqual(noCapital.timeWeightedReturn, { status: "unavailable", reason: "nonpositive-return-denominator" });
  const badBoundary = paperPerformance(account, performanceInput(account, {
    externalFlows: seen([{ ...depositWithGrowth(), equityAfter: seen(1_700_000n) }]),
  }), pnl);
  assert.equal(badBoundary.flowNeutralPnl.status, "unavailable");
  assert.deepEqual(badBoundary.timeWeightedReturn, { status: "unavailable", reason: "inconsistent-flow-equity-boundary" });
  const loss = paperPerformance(account, performanceInput(account, { endingEquity: seen(0n) }), pnl);
  assert.deepEqual(loss.timeWeightedReturn, seen({ numerator: -1n, denominator: 1n }));
});

test("paper reference wraps FIFO with millisecond chronology and no wallet or mint fields", () => {
  const account = performanceAccount();
  const fills = performanceFills(account);
  let called = false;
  const result = paperPerformance(account, performanceInput(account, {
    fillHistory: seen(fills),
    marks: seen([{ baseAssetId: fills[0]!.baseAssetId, price: seen({ numerator: 15n, denominator: 1n }) }]),
  }), {
    portfolio(fills, wallet, marks) {
      called = true;
      assert.deepEqual(fills.map(fill => fill.at), [1.501, 1.501]);
      return pnl.portfolio(fills, wallet, marks);
    },
  });
  assert.equal(called, true);
  assert.equal(result.fifo.scope, "account-lifetime-through-end");
  assert.deepEqual(result.fifo.realizedPnl, seen(20n));
  assert.deepEqual(result.fifo.unrealizedPnl, seen(30n));
  assert.deepEqual(result.fifo.unvalued, seen([]));
  assert.equal(result.fifo.positions.status, "observed");
  assert.deepEqual(result.fifo.positions.value, [{
    baseAssetId: fills[0]!.baseAssetId, baseHeld: 6n, costBasis: 60n, averageCost: 10n,
    // AUD-053: equal-time paper fills have no chain position; preserve the reader's uncertainty.
    realizedPnl: 20n, oversold: false, orderUnknown: true,
  }]);
});

test("paper FIFO distinguishes observed zero from unknown fill histories, oversold histories and missing marks", () => {
  const account = performanceAccount();
  const empty = paperPerformance(account, performanceInput(account, { marks: { status: "unknown" } }), pnl);
  assert.deepEqual(empty.fifo.realizedPnl, seen(0n));
  assert.deepEqual(empty.fifo.unrealizedPnl, seen(0n));
  assert.deepEqual(empty.fifo.positions, seen([]));
  const unknown = paperPerformance(account, performanceInput(account, { fillHistory: { status: "unknown" } }), pnl);
  for (const obs of [unknown.fifo.realizedPnl, unknown.fifo.unrealizedPnl, unknown.fifo.positions, unknown.fifo.unvalued]) {
    assert.equal(obs.status, "unknown");
  }
  const partial = paperPerformance(account, performanceInput(account, {
    fillHistory: { status: "unavailable", reason: "partial-synthetic-history" },
  }), pnl);
  assert.equal(partial.fifo.realizedPnl.status, "unavailable");
  const fills = performanceFills(account);
  const oversold = paperPerformance(account, performanceInput(account, { fillHistory: seen([fills[1]!]) }), pnl);
  assert.equal(oversold.fifo.positions.status, "unavailable");
  assert.equal(oversold.fifo.realizedPnl.status, "unavailable");
  assert.equal(oversold.fifo.unrealizedPnl.status, "unavailable");
  const missingMark = paperPerformance(account, performanceInput(account, { fillHistory: seen(fills) }), pnl);
  assert.deepEqual(missingMark.fifo.realizedPnl, seen(20n));
  assert.deepEqual(missingMark.fifo.unvalued, seen([fills[0]!.baseAssetId]));
  assert.equal(missingMark.fifo.unrealizedPnl.status, "unavailable");
  const zeroMark = paperPerformance(account, performanceInput(account, {
    fillHistory: seen(fills),
    marks: seen([{ baseAssetId: fills[0]!.baseAssetId, price: seen({ numerator: 0n, denominator: 1n }) }]),
  }), pnl);
  assert.deepEqual(zeroMark.fifo.unrealizedPnl, seen(-60n));
});

test("paper performance refuses mixed accounts, seeds, asset units, invalid history and duplicate flow ids", () => {
  const account = performanceAccount();
  const fills = performanceFills(account);
  const flow = depositWithGrowth();
  for (const patch of [
    { accountId: "paper:account:other" },
    { disclosure: referenceDisclosure(8) },
    { quoteAsset: "SOL" },
    { mode: "live" },
    { startsAtMs: account.openedAtMs - 1 },
    { fillHistory: seen([{ ...fills[0]!, accountId: "paper:account:other" }]) },
    { fillHistory: seen([{ ...fills[0]!, disclosure: referenceDisclosure(8) }]) },
    { fillHistory: seen([{ ...fills[0]!, filledAtMs: 4000 }]) },
    { fillHistory: seen([fills[0]!, fills[0]!]) },
    { externalFlows: seen([flow, flow]) },
    { externalFlows: seen([{ ...flow, quoteUnits: -1n }]) },
    { marks: seen([{ baseAssetId: account.quoteAsset, price: seen({ numerator: 1n, denominator: 1n }) }]) },
  ]) {
    assert.throws(() => paperPerformance(account, performanceInput(account, patch as Partial<PaperPerformanceInput>), pnl), TypeError);
  }
  assert.throws(() => paperPerformance({ ...account, mode: "live" } as unknown as PaperAccount,
    performanceInput(account), pnl), TypeError);
});

test("paper WAC, round-trip and XIRR reference adapters", { todo: "TODO(frontier: F15): upstream @bark/pnl APIs absent" });
