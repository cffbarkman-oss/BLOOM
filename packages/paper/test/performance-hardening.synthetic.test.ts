import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import * as pnl from "@bark/pnl";
import {
  PAPER_QUOTE_ASSET, paperPerformance, referenceDisclosure,
  type PaperAccount, type PaperExternalFlow, type PaperMark,
  type PaperPerformanceInput, type PaperPnlReader,
} from "../src/index.js";
import { fillFixture, orderFixture } from "./fixtures/ledger.synthetic.js";
import { depositWithGrowth, performanceAccount, performanceInput, seen } from "./fixtures/performance.synthetic.js";

const settings = (seed: number) => ({ seed, numRuns: 200 });
const synthetic = { synthetic: true, reason: "missing-synthetic-observation" } as const;
const absent = fc.oneof(
  fc.constant({ status: "unknown" } as const),
  fc.string({ minLength: 1, maxLength: 80 }).map(suffix => ({ status: "unavailable", reason: `${synthetic.reason}-${suffix}` } as const)),
);
const noAnalytics: PaperPnlReader = {
  portfolio() { assert.fail("Absent fill history must not invoke portfolio"); },
  weightedAverageCost() { assert.fail("Absent fill history must not invoke weighted average"); },
  roundTrips() { assert.fail("Absent fill history must not invoke round trips"); },
  xirr() { assert.fail("Absent valuations or cashflows must not invoke XIRR"); },
};

test("paper reporting preserves absent observations and their separate report scopes", () => {
  fc.assert(fc.property(absent, absent, fc.integer({ min: 0, max: 0xffff_ffff }), (history, flow, seed) => {
    const account = { ...performanceAccount(), disclosure: referenceDisclosure(seed) };
    const result = paperPerformance(account, performanceInput(account, { fillHistory: history, externalFlows: flow }), noAnalytics);
    assert.equal(result.mode, "paper");
    assert.equal(result.purpose, "reporting-only");
    assert.deepEqual(result.disclosure, account.disclosure);
    assert.equal(result.disclosure.model, "reference-naive");
    assert.equal(result.primaryReturn, "time-weighted");
    assert.equal(result.fifo.scope, "account-lifetime-through-end");
    for (const actual of [result.fifo.positions, result.fifo.realizedPnl, result.fifo.unrealizedPnl, result.fifo.unvalued]) {
      assert.deepEqual(actual, history);
    }
    for (const actual of [result.weightedAverageCost, result.roundTrips]) {
      assert.deepEqual(actual, { ...history, purpose: "reporting-only", scope: "account-lifetime-through-end" });
    }
    assert.deepEqual(result.flowNeutralPnl, flow);
    assert.deepEqual(result.timeWeightedReturn, flow);
    assert.deepEqual(result.moneyWeightedReturn, { ...flow, purpose: "reporting-only" });
  }), settings(52151));
});

test("paper report windows preserve safe millisecond bounds", () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 1_000_000_000 }), fc.integer({ min: 1, max: 10_000 }), absent,
    (openedAtMs, duration, missing) => {
      const account = { ...performanceAccount(), openedAtMs };
      const startsAtMs = openedAtMs + 1;
      const endsAtMs = startsAtMs + duration;
      const input = performanceInput(account, {
        startsAtMs, endsAtMs, fillHistory: missing, startingEquity: missing, externalFlows: missing,
      });
      const result = paperPerformance(account, input, noAnalytics);
      assert.deepEqual(result.period, { startsAtMs, endsAtMs });
      assert.equal(result.accountId, account.id);
      assert.equal(result.quoteAsset, PAPER_QUOTE_ASSET);
      for (const patch of [
        { startsAtMs: openedAtMs - 1 }, { endsAtMs: startsAtMs }, { endsAtMs: startsAtMs - 1 },
        { startsAtMs: startsAtMs + 0.25 }, { endsAtMs: Infinity }, { endsAtMs: Number.MAX_SAFE_INTEGER + 1 },
      ]) assert.throws(() => paperPerformance(account, { ...input, ...patch }, noAnalytics), TypeError);
    }), settings(52152));
});

test("paper report rejects unrelated accounts, modes and units before reading analytics", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 0xffff_fffe }), absent, (seed, missing) => {
    const account = { ...performanceAccount(), disclosure: referenceDisclosure(seed) };
    const input = performanceInput(account, { fillHistory: missing, externalFlows: missing });
    for (const patch of [
      { accountId: "paper:account:another-synthetic-account" }, { quoteAsset: "fictional-other-unit" },
      { mode: "live" }, { mode: "demo" }, { mode: "event" },
      { disclosure: referenceDisclosure(seed + 1) },
    ]) assert.throws(() => paperPerformance(account, { ...input, ...patch } as PaperPerformanceInput, noAnalytics), TypeError);
    for (const mode of ["live", "demo", "event"]) {
      assert.throws(() => paperPerformance({ ...account, mode } as PaperAccount, input, noAnalytics), TypeError);
    }
  }), settings(52153));
});

test("paper mark adapters preserve distinct IDs and snapshots", () => {
  fc.assert(fc.property(fc.bigInt({ min: 0n, max: 1_000_000n }), fc.bigInt({ min: 1n, max: 1_000n }), absent,
    (numerator, denominator, missing) => {
      const account = performanceAccount();
      const price = { numerator, denominator };
      const marks: PaperMark[] = [
        { baseAssetId: "synthetic-cafe\u0301", price: seen(price) },
        { baseAssetId: "synthetic-caf\u00e9", price: missing },
      ];
      const snapshot = structuredClone(marks);
      let received = false;
      const result = paperPerformance(account, performanceInput(account, { marks: seen(marks), externalFlows: missing }), {
        ...pnl,
        portfolio(fills, wallet, prices = {}) {
          assert.deepEqual(Object.keys(prices), [marks[0]!.baseAssetId]);
          assert.deepEqual(prices[marks[0]!.baseAssetId], price);
          assert.notEqual(prices[marks[0]!.baseAssetId], price);
          received = true;
          return pnl.portfolio(fills, wallet, prices);
        },
      });
      assert.equal(received, true);
      assert.deepEqual(marks, snapshot);
      assert.equal(result.mode, "paper");
    }), settings(52154));
});

test("paper mark and equity validators require explicit bigint domains and unique mark records", () => {
  fc.assert(fc.property(fc.bigInt({ min: 1n, max: 1_000_000n }), absent, (quantity, missing) => {
    const account = performanceAccount();
    const mark: PaperMark = { baseAssetId: "synthetic-mark", price: seen({ numerator: quantity, denominator: 1n }) };
    const input = performanceInput(account, { fillHistory: missing, externalFlows: missing });
    for (const marks of [
      [mark, mark], [{ ...mark, baseAssetId: " " }], [{ ...mark, baseAssetId: PAPER_QUOTE_ASSET }],
      [{ ...mark, price: seen({ numerator: -quantity, denominator: 1n }) }],
      [{ ...mark, price: seen({ numerator: quantity, denominator: 0n }) }],
      [{ ...mark, price: seen({ numerator: quantity, denominator: -quantity }) }],
      [{ ...mark, price: seen({ numerator: 1, denominator: 1n }) }],
      [{ ...mark, price: seen(null) }],
      [{ ...mark, price: { status: "unavailable", reason: " " } }],
      null,
    ]) assert.throws(() => paperPerformance(account, { ...input, marks: seen(marks) } as PaperPerformanceInput, noAnalytics), TypeError);
    for (const equity of [seen(-quantity), seen(1), seen(null), { status: "unavailable", reason: " " }, { status: "pending" }]) {
      assert.throws(() => paperPerformance(account, { ...input, startingEquity: equity } as PaperPerformanceInput, noAnalytics), TypeError);
      assert.throws(() => paperPerformance(account, { ...input, endingEquity: equity } as PaperPerformanceInput, noAnalytics), TypeError);
    }
  }), settings(52155));
});

test("paper append chronology is preserved in fictional report-reader inputs including ties", () => {
  fc.assert(fc.property(fc.array(fc.integer({ min: 1500, max: 2500 }), { minLength: 1, maxLength: 16 }), absent,
    (times, missing) => {
      const account = performanceAccount();
      times.sort((a, b) => a - b);
      const fills = times.map((time, index) => fillFixture(orderFixture(account, `synthetic-${times.length - index}`), { filledAtMs: time }));
      const snapshot = structuredClone(fills);
      const readerInputs: number[][] = [];
      const result = paperPerformance(account, performanceInput(account, { fillHistory: seen(fills), externalFlows: missing }), {
        ...pnl,
        portfolio(records, wallet, prices) {
          assert.equal(wallet, account.id);
          assert.deepEqual(records.map(record => record.at), times.map(time => time / 1_000));
          assert.equal(new Set(records.map(record => record.id)).size, records.length);
          assert.deepEqual(records.map(record => record.id), [...records.map(record => record.id)].sort());
          assert.deepEqual(records.map(record => record.reportSequence), times.map((_, index) => index));
          return pnl.portfolio(records, wallet, prices);
        },
        weightedAverageCost(records) {
          assert.ok(records.every(record => record.quoteMint === PAPER_QUOTE_ASSET && record.quoteDecimals === 0));
          readerInputs.push(records.map(record => record.sequence));
          return pnl.weightedAverageCost(records);
        },
        roundTrips(records) {
          assert.ok(records.every(record => record.quoteMint === PAPER_QUOTE_ASSET && record.quoteDecimals === 0));
          readerInputs.push(records.map(record => record.sequence));
          return pnl.roundTrips(records);
        },
      });
      assert.deepEqual(readerInputs, [times.map((_, index) => index), times.map((_, index) => index)]);
      assert.deepEqual(fills, snapshot);
      assert.equal(result.disclosure.model, "reference-naive");
    }), settings(52156));
});

test("paper complete fill history requires unique identities, valid units and ordered times", () => {
  fc.assert(fc.property(fc.integer({ min: 1500, max: 2500 }), absent, (time, missing) => {
    const account = performanceAccount();
    const first = fillFixture(orderFixture(account, "first"), { filledAtMs: time });
    const second = fillFixture(orderFixture(account, "second"), { filledAtMs: time + 1 });
    const input = performanceInput(account, { externalFlows: missing });
    for (const fills of [
      [first, { ...second, id: first.id }], [first, { ...second, orderId: first.orderId }], [second, first],
      [{ ...first, filledAtMs: account.openedAtMs - 1 }], [{ ...first, filledAtMs: input.endsAtMs + 1 }],
      [{ ...first, id: "non-paper-fill" }], [{ ...first, orderId: "non-paper-order" }],
      [{ ...first, accountId: "paper:account:another-synthetic-account" }],
      [{ ...first, quoteRequestId: " " }], [{ ...first, baseAssetId: " " }], [{ ...first, baseAssetId: PAPER_QUOTE_ASSET }],
      [{ ...first, side: "other" }], [{ ...first, baseUnits: 0n }], [{ ...first, baseUnits: 1 }],
      [{ ...first, quoteUnits: 0n }], [{ ...first, quoteUnits: 1 }], [{ ...first, filledAtMs: time + 0.5 }],
      null,
    ]) assert.throws(() => paperPerformance(account, { ...input, fillHistory: seen(fills) } as PaperPerformanceInput, noAnalytics), TypeError);
  }), settings(52157));
});

test("paper external-flow observations validate timestamps, identity, kind and signed inputs", () => {
  fc.assert(fc.property(fc.integer({ min: 1500, max: 2500 }), fc.bigInt({ min: 1n, max: 10_000n }), absent,
    (atMs, quoteUnits, missing) => {
      const account = performanceAccount();
      const flow: PaperExternalFlow = {
        ...depositWithGrowth(), atMs, quoteUnits, equityBefore: missing, equityAfter: missing,
      };
      const second = { ...flow, id: "paper:flow:synthetic-second", atMs: atMs + 1 };
      const input = performanceInput(account, { fillHistory: missing, startingEquity: missing });
      for (const externalFlows of [
        [flow, flow], [second, flow],
        [{ ...flow, atMs: account.openedAtMs - 1 }], [{ ...flow, atMs: input.endsAtMs + 1 }],
        [{ ...flow, atMs: atMs + 0.25 }], [{ ...flow, id: "invalid-flow-id" }],
        [{ ...flow, equityBefore: seen(-1n) }], [{ ...flow, equityAfter: seen(-1n) }],
        [{ ...flow, quoteUnits: 0n }], [{ ...flow, quoteUnits: 1 }], [{ ...flow, quoteUnits: -quoteUnits }],
        [{ ...flow, kind: "withdrawal" }], [{ ...flow, kind: "other" }], [null], null,
      ]) assert.throws(() => paperPerformance(account, { ...input, externalFlows: seen(externalFlows) } as PaperPerformanceInput, noAnalytics), TypeError);
    }), settings(52158));
});

test("paper report declines inconsistent supplied ending boundary even with complete history", () => {
  fc.assert(fc.property(fc.integer({ min: 2001, max: 3000 }), absent, (endsAtMs, missing) => {
    const account = performanceAccount();
    const input = performanceInput(account, {
      endsAtMs, fillHistory: missing,
      externalFlows: seen([{ ...depositWithGrowth(), atMs: endsAtMs }]), endingEquity: seen(1_760_000n),
    });
    const result = paperPerformance(account, input, noAnalytics);
    assert.deepEqual(result.flowNeutralPnl, { status: "unavailable", reason: "inconsistent-ending-equity" });
    assert.deepEqual(result.timeWeightedReturn, result.flowNeutralPnl);
    assert.deepEqual(result.moneyWeightedReturn, { ...result.flowNeutralPnl, purpose: "reporting-only" });
  }), settings(52159));
});

test("paper output preserves first missing period input and is repeatable on unchanged observations", () => {
  fc.assert(fc.property(absent, absent, absent, (start, end, flows) => {
    const account = performanceAccount();
    const input = performanceInput(account, { fillHistory: start, startingEquity: start, endingEquity: end, externalFlows: flows });
    const snapshot = structuredClone(input);
    const first = paperPerformance(account, input, noAnalytics);
    const second = paperPerformance(account, input, noAnalytics);
    assert.deepEqual(second, first);
    assert.deepEqual(input, snapshot);
    assert.deepEqual(first.flowNeutralPnl, start);
    const endMissing = paperPerformance(account, { ...input, startingEquity: seen(1n) }, noAnalytics);
    assert.deepEqual(endMissing.flowNeutralPnl, end);
    const flowsMissing = paperPerformance(account, { ...input, startingEquity: seen(1n), endingEquity: seen(1n) }, noAnalytics);
    assert.deepEqual(flowsMissing.flowNeutralPnl, flows);
  }), settings(52160));
});
