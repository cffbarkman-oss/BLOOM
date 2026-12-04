import assert from "node:assert/strict";
import test from "node:test";
import * as pnl from "@bark/pnl";
import type { DemoAccount, EventAccount, LiveAccount, Fill } from "@bark/project";
import {
  PAPER_QUOTE_ASSET, paperPerformance, referenceDisclosure, type PaperAccount, type PaperExternalFlow,
  type PaperLifetimeObservation, type PaperPerformanceInput, type PaperReportingObservation,
} from "../src/index.js";
import {
  depositWithGrowth, performanceAccount, performanceFills, performanceInput, seen, weightedAverageFills,
} from "./fixtures/performance.synthetic.js";

const yearMs = 365 * 24 * 60 * 60 * 1000;

function lifetimeSeen<T>(value: T): PaperLifetimeObservation<T> {
  return { ...seen(value), purpose: "reporting-only", scope: "account-lifetime-through-end" };
}

function assertAnnualized(observation: PaperReportingObservation<number>, expected: number): void {
  assert.equal(observation.purpose, "reporting-only");
  assert.equal(observation.status, "observed");
  assert.ok(Number.isFinite(observation.value));
  assert.ok(Math.abs(observation.value - expected) < 1e-8, `expected annualized ${expected}, got ${observation.value}`);
}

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
  assert.equal(result.purpose, "reporting-only");
  assert.equal(result.accountId, account.id);
  assert.equal(result.primaryReturn, "time-weighted");
  assert.deepEqual(result.flowNeutralPnl, seen(260_000n));
  // Each segment grew 10%, not 76% or 26%; compounded return is 21%.
  assert.deepEqual(result.timeWeightedReturn, seen({ numerator: 21n, denominator: 100n }));
  // This two-second fixture has a positive return that is too large to annualize as a finite number.
  assert.equal(result.moneyWeightedReturn.status, "unavailable");
  assert.deepEqual(result.weightedAverageCost, lifetimeSeen([]));
  assert.deepEqual(result.roundTrips, lifetimeSeen(0));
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
  assertAnnualized(result.moneyWeightedReturn, 0);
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
  assert.deepEqual(noFlows.moneyWeightedReturn, { purpose: "reporting-only", status: "unknown" });
  const missingEnd = paperPerformance(account, performanceInput(account, {
    endingEquity: { status: "unavailable", reason: "missing-synthetic-observation" },
  }), pnl);
  assert.equal(missingEnd.flowNeutralPnl.status, "unavailable");
  assert.equal(missingEnd.timeWeightedReturn.status, "unavailable");
  assert.deepEqual(missingEnd.moneyWeightedReturn, {
    purpose: "reporting-only", status: "unavailable", reason: "missing-synthetic-observation",
  });
});

test("paper TWR rejects zero denominators and conflicting supplied equity boundaries", () => {
  const account = performanceAccount();
  const noCapital = paperPerformance(account, performanceInput(account, {
    startingEquity: seen(0n), endingEquity: seen(0n),
  }), pnl);
  assert.deepEqual(noCapital.flowNeutralPnl, seen(0n));
  assert.deepEqual(noCapital.timeWeightedReturn, { status: "unavailable", reason: "nonpositive-return-denominator" });
  assert.deepEqual(noCapital.moneyWeightedReturn, {
    purpose: "reporting-only", status: "unavailable", reason: "no-sign-change",
  });
  const badBoundary = paperPerformance(account, performanceInput(account, {
    externalFlows: seen([{ ...depositWithGrowth(), equityAfter: seen(1_700_000n) }]),
  }), pnl);
  assert.equal(badBoundary.flowNeutralPnl.status, "unavailable");
  assert.deepEqual(badBoundary.timeWeightedReturn, { status: "unavailable", reason: "inconsistent-flow-equity-boundary" });
  assert.deepEqual(badBoundary.moneyWeightedReturn, {
    purpose: "reporting-only", status: "unavailable", reason: "inconsistent-flow-equity-boundary",
  });
  const loss = paperPerformance(account, performanceInput(account, { endingEquity: seen(0n) }), pnl);
  assert.deepEqual(loss.timeWeightedReturn, seen({ numerator: -1n, denominator: 1n }));
  assert.equal(loss.moneyWeightedReturn.status, "unavailable");
});

test("paper reference wraps FIFO with millisecond chronology and no wallet or mint fields", () => {
  const account = performanceAccount();
  const fills = performanceFills(account);
  let called = false;
  const result = paperPerformance(account, performanceInput(account, {
    fillHistory: seen(fills),
    marks: seen([{ baseAssetId: fills[0]!.baseAssetId, price: seen({ numerator: 15n, denominator: 1n }) }]),
  }), {
    ...pnl,
    portfolio(fills, wallet, marks) {
      called = true;
      assert.deepEqual(fills.map(fill => fill.at), [1.501, 1.501]);
      return pnl.portfolio(fills, wallet, marks);
    },
    weightedAverageCost(fills) {
      assert.deepEqual(fills.map(fill => ({
        at: fill.at, sequence: fill.sequence, quoteMint: fill.quoteMint, quoteDecimals: fill.quoteDecimals,
      })), [
        { at: 1.501, sequence: 0, quoteMint: PAPER_QUOTE_ASSET, quoteDecimals: 0 },
        { at: 1.501, sequence: 1, quoteMint: PAPER_QUOTE_ASSET, quoteDecimals: 0 },
      ]);
      return pnl.weightedAverageCost(fills);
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
  assert.deepEqual(empty.weightedAverageCost, lifetimeSeen([]));
  assert.deepEqual(empty.roundTrips, lifetimeSeen(0));
  const unknown = paperPerformance(account, performanceInput(account, { fillHistory: { status: "unknown" } }), pnl);
  for (const obs of [unknown.fifo.realizedPnl, unknown.fifo.unrealizedPnl, unknown.fifo.positions, unknown.fifo.unvalued]) {
    assert.equal(obs.status, "unknown");
  }
  for (const obs of [unknown.weightedAverageCost, unknown.roundTrips]) {
    assert.deepEqual(obs, { purpose: "reporting-only", scope: "account-lifetime-through-end", status: "unknown" });
  }
  const partial = paperPerformance(account, performanceInput(account, {
    fillHistory: { status: "unavailable", reason: "partial-synthetic-history" },
  }), pnl);
  assert.equal(partial.fifo.realizedPnl.status, "unavailable");
  for (const obs of [partial.weightedAverageCost, partial.roundTrips]) {
    assert.deepEqual(obs, {
      purpose: "reporting-only", scope: "account-lifetime-through-end",
      status: "unavailable", reason: "partial-synthetic-history",
    });
  }
  const fills = performanceFills(account);
  const oversold = paperPerformance(account, performanceInput(account, { fillHistory: seen([fills[1]!]) }), pnl);
  assert.equal(oversold.fifo.positions.status, "unavailable");
  assert.equal(oversold.fifo.realizedPnl.status, "unavailable");
  assert.equal(oversold.fifo.unrealizedPnl.status, "unavailable");
  assert.equal(oversold.weightedAverageCost.status, "unavailable");
  assert.equal(oversold.roundTrips.status, "unavailable");
  const missingMark = paperPerformance(account, performanceInput(account, { fillHistory: seen(fills) }), pnl);
  assert.deepEqual(missingMark.fifo.realizedPnl, seen(20n));
  assert.deepEqual(missingMark.fifo.unvalued, seen([fills[0]!.baseAssetId]));
  assert.equal(missingMark.fifo.unrealizedPnl.status, "unavailable");
  assert.equal(missingMark.weightedAverageCost.status, "observed");
  assert.deepEqual(missingMark.roundTrips, lifetimeSeen(1));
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

test("paper WAC, round-trip and XIRR reference adapters", () => {
  const account = performanceAccount();
  const fills = weightedAverageFills(account);
  const result = paperPerformance(account, performanceInput(account, {
    startsAtMs: account.openedAtMs + 1000, // Fills precede the window but belong to lifetime basis.
    endsAtMs: account.openedAtMs + 1000 + yearMs,
    fillHistory: seen(fills),
    endingEquity: seen(1_100_000n),
  }), pnl);
  assert.deepEqual(result.weightedAverageCost, lifetimeSeen([{
    purpose: "reporting-only", baseAssetId: fills[0]!.baseAssetId, quoteAsset: PAPER_QUOTE_ASSET,
    baseHeld: 1n, costBasis: { numerator: 3n, denominator: 4n },
    averageCost: { numerator: 3n, denominator: 4n }, releasedCost: { numerator: 9n, denominator: 4n },
    realizedPnl: { numerator: 15n, denominator: 4n },
  }]));
  // A single sell matches two distinct buy lots and leaves a one-unit open remainder.
  assert.deepEqual(result.roundTrips, lifetimeSeen(2));
  assertAnnualized(result.moneyWeightedReturn, 0.1);
  assert.deepEqual(result.timeWeightedReturn, seen({ numerator: 1n, denominator: 10n }));
  assert.deepEqual(result.disclosure, account.disclosure);
});

test("paper annualized money-weighted return and primary period return separately report deposits and withdrawals", () => {
  const account = performanceAccount();
  const flows: readonly PaperExternalFlow[] = [
    { ...depositWithGrowth(), atMs: account.openedAtMs + yearMs },
    { id: "paper:flow:withdrawal", kind: "withdrawal", atMs: account.openedAtMs + 2 * yearMs,
      quoteUnits: -160_000n, equityBefore: seen(1_760_000n), equityAfter: seen(1_600_000n) },
  ];
  const input = performanceInput(account, {
    externalFlows: seen(flows), endsAtMs: account.openedAtMs + 3 * yearMs, endingEquity: seen(1_760_000n),
  });
  const result = paperPerformance(account, input, pnl);
  assert.equal(result.primaryReturn, "time-weighted");
  assert.deepEqual(result.timeWeightedReturn, seen({ numerator: 331n, denominator: 1000n }));
  assertAnnualized(result.moneyWeightedReturn, 0.1);
  // XIRR needs amounts, dates and terminal values, not the intra-period valuations required for TWR.
  const missingValuation = paperPerformance(account, {
    ...input, externalFlows: seen([{ ...flows[0]!, equityBefore: { status: "unknown" } }, flows[1]!]),
  }, pnl);
  assert.equal(missingValuation.timeWeightedReturn.status, "unknown");
  assertAnnualized(missingValuation.moneyWeightedReturn, 0.1);
  assert.deepEqual(missingValuation.disclosure, account.disclosure);
});

test("paper XIRR: signed allocation changes at period boundaries are counted exactly once", () => {
  const account = performanceAccount();
  const end = account.openedAtMs + yearMs;
  const flows: readonly PaperExternalFlow[] = [
    { id: "paper:flow:start-allocation", kind: "allocation-change", atMs: account.openedAtMs,
      quoteUnits: 100n, equityBefore: seen(100n), equityAfter: seen(200n) },
    { id: "paper:flow:end-allocation", kind: "allocation-change", atMs: end,
      quoteUnits: -200n, equityBefore: seen(300n), equityAfter: seen(100n) },
  ];
  const result = paperPerformance(account, performanceInput(account, {
    endsAtMs: end, startingEquity: seen(100n), externalFlows: seen(flows), endingEquity: seen(100n),
  }), pnl);
  assert.deepEqual(result.flowNeutralPnl, seen(100n));
  assert.deepEqual(result.timeWeightedReturn, seen({ numerator: 1n, denominator: 2n }));
  assertAnnualized(result.moneyWeightedReturn, 0.5);
});
