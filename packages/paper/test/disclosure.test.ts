import assert from "node:assert/strict";
import test from "node:test";
import * as pnl from "@bark/pnl";
import {
  PaperLedger, PaperLedgerError, paperPerformance, paperRank, ReferenceSimulator,
  referenceDisclosure, UnassignedLeaderboard, type PaperResult,
} from "../src/index.js";
import { ledgerFixture, orderFixture } from "./fixtures/ledger.synthetic.js";
import { simulationQuote } from "./fixtures/simulator.synthetic.js";
import { performanceInput, seen } from "./fixtures/performance.synthetic.js";

test("every simulated result, including rejected/empty outputs, carries consistent model, impact, latency and seed", () => {
  const seed = ledgerFixture.seed;
  const ledger = new PaperLedger(seed);
  const account = ledger.createAccount(ledgerFixture.creatorId, ledgerFixture.openedAtMs);
  const order = orderFixture(account);
  const registered = ledger.registerOrder(order);
  const sim = new ReferenceSimulator(seed);
  const rejected = sim.simulate(order, { status: "unknown" });
  assert.equal(rejected.status, "rejected");
  const unavailable = sim.simulate(order, { status: "unavailable", reason: "synthetic unavailable quote" });
  assert.equal(unavailable.status, "rejected");
  assert.equal(ledger.snapshot(account.id).fills.length, 0);
  const quote = simulationQuote(order, 100n);
  const simulated = sim.simulate(order, seen(quote));
  assert.equal(simulated.status, "filled");
  assert.throws(() => ledger.recordFill({ ...simulated.fill, filledAtMs: order.createdAtMs }),
    (error) => error instanceof PaperLedgerError && error.code === "fill-order-mismatch" &&
      assert.deepEqual(error.disclosure, account.disclosure) === undefined);
  const recorded = ledger.recordFill(simulated.fill);
  assert.equal(recorded.kind, "fill-recorded");
  const snapshot = ledger.snapshot(account.id);
  assert.equal(snapshot.balance.quoteUnits, ledgerFixture.foundingAllocationUnits - quote.allInQuoteUnits);
  assert.deepEqual(snapshot.fills, [simulated.fill]);

  const report = paperPerformance(account, performanceInput(account, {
    fillHistory: seen(snapshot.fills),
    marks: seen([{ baseAssetId: order.baseAssetId, price: seen({ numerator: 15n, denominator: 1n }) }]),
    endingEquity: seen(1_000_050n),
  }), pnl);
  assert.deepEqual(report.flowNeutralPnl, seen(50n));
  assert.deepEqual(report.fifo.unrealizedPnl, seen(50n));
  assert.equal(report.purpose, "reporting-only");
  assert.equal(report.weightedAverageCost.status, "observed");
  assert.equal(report.weightedAverageCost.purpose, "reporting-only");
  assert.equal(report.roundTrips.status, "observed");
  assert.equal(report.roundTrips.purpose, "reporting-only");
  assert.equal(report.moneyWeightedReturn.purpose, "reporting-only");
  const missingReport = paperPerformance(account, performanceInput(account, {
    endingEquity: { status: "unknown" }, fillHistory: { status: "unknown" },
  }), pnl);
  assert.equal(missingReport.timeWeightedReturn.status, "unknown");
  assert.equal(missingReport.moneyWeightedReturn.status, "unknown");
  assert.equal(missingReport.weightedAverageCost.status, "unknown");
  assert.equal(missingReport.roundTrips.status, "unknown");

  const rank = paperRank(account, seen(quote.allInQuoteUnits));
  const leaderboard = new UnassignedLeaderboard().list(account);
  const denial = ledger.refill(account.id);
  const fresh = ledger.resetAccount(account.id, 1600);
  const retired = ledger.snapshot(account.id);
  const freshSnapshot = ledger.snapshot(fresh.id);

  const outputs: readonly PaperResult[] = [
    account, order, registered, rejected, unavailable, simulated, simulated.fill, recorded,
    snapshot, snapshot.account, snapshot.balance, ...snapshot.orders, ...snapshot.fills, ...snapshot.receipts,
    report, missingReport, rank, leaderboard, denial, fresh, retired, ...retired.receipts,
    freshSnapshot, freshSnapshot.balance, ...freshSnapshot.receipts,
  ];
  for (const output of outputs) {
    assert.equal(output.mode, "paper");
    assert.deepEqual(output.disclosure, referenceDisclosure(seed));
    assert.equal(output.disclosure.simulated, true);
    assert.equal(output.disclosure.verification, "not-verified");
    assert.equal(output.disclosure.model, "reference-naive");
    assert.equal(output.disclosure.latencyModel.kind, "seeded-fixed");
    assert.equal(output.disclosure.impactModel, "quote-only-no-additional-impact");
    assert.equal(output.disclosure.seed, seed);
  }
});
