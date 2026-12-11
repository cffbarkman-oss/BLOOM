import assert from "node:assert/strict";
import test from "node:test";
import * as pnl from "@bark/pnl";
import type { DemoAccount, LiveAccount } from "@bark/project";
import { PaperRecords, type PaperOrderIntent, type PaperOrderRecord } from "../src/records.js";
import {
  exportPaperRecords, paperRecordsPerformance, UnavailablePaperCompetitions,
  type PaperRecordsPerformanceInput,
} from "../src/record-reporting.js";
import type { PaperAccount, PaperAccountId } from "../src/types.js";
import { seen } from "./fixtures/performance.synthetic.js";

const fixture = {
  synthetic: true,
  seed: 42,
  openedAtMs: 1000,
  creatorId: '=synthetic,"creator"\nline',
  baseAssetId: '=synthetic,"asset"',
  largeBaseUnits: 9_007_199_254_740_993_123_456_789n,
  largeLimitQuoteUnits: 8_007_199_254_740_993_123_456_789n,
  yearMs: 365 * 24 * 60 * 60 * 1000,
} as const;

function setup() {
  const records = new PaperRecords(fixture.seed);
  const account = records.createAccount(fixture.creatorId, fixture.openedAtMs);
  return { records, account };
}

function intent(account: PaperAccount, patch: Partial<PaperOrderIntent> = {}): PaperOrderIntent {
  return {
    mode: "paper", simulator: "reference-naive", accountId: account.id, kind: "market",
    side: "buy", baseAssetId: fixture.baseAssetId, baseUnits: fixture.largeBaseUnits,
    quoteRequestId: "synthetic-quote", createdAtMs: account.openedAtMs, limitQuoteUnits: null,
    ...patch,
  };
}

function fill(records: PaperRecords, order: PaperOrderRecord, allInQuoteUnits: bigint) {
  return records.simulate(order.accountId, order.id, seen({
    mode: "paper", accountId: order.accountId, orderId: order.id, requestId: order.quoteRequestId,
    baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits,
    allInQuoteUnits, quotedAtMs: order.createdAtMs,
  }));
}

/** Independent line parser for this documented CSV shape. All strings are JSON
 * escaped before CSV quoting, so each record is a single physical line. */
function csvRows(content: string): Map<string, { type: string; value: string }> {
  const rows = content.split("\r\n");
  assert.equal(rows.shift(), "path,type,value");
  assert.equal(rows.pop(), "");
  const decoded = new Map<string, { type: string; value: string }>();
  for (const line of rows) {
    const cells = /^"((?:[^"]|"")*)","((?:[^"]|"")*)","((?:[^"]|"")*)"$/.exec(line);
    assert.ok(cells, "invalid RFC 4180 CSV row");
    const [path, type, value] = cells.slice(1).map(cell => cell.replaceAll('""', '"'));
    assert.equal(decoded.has(path!), false, "duplicate JSON pointer");
    decoded.set(path!, { type: type!, value: value! });
  }
  return decoded;
}

test("paper JSON export preserves record units, details, transitions and retired snapshot", () => {
  const { records, account } = setup();
  const market = records.createOrder(intent(account));
  const filled = fill(records, market, 7n);
  assert.equal(filled.status, "filled");
  const limit = records.createOrder(intent(account, {
    kind: "limit", createdAtMs: filled.updatedAtMs, limitQuoteUnits: fixture.largeLimitQuoteUnits,
  }));
  const active = exportPaperRecords(records, account.id, "json");
  assert.equal(active.mode, "paper");
  assert.equal(active.simulator, "reference-naive");
  assert.equal(active.disclosure.model, "reference-naive");
  assert.equal(active.accountId, account.id);
  const document = JSON.parse(active.content);
  assert.match(document.notice, /simulated; no real funds, no cash value/);
  assert.equal(document.archive, null);
  assert.equal(document.snapshot.status, "active");
  assert.equal(Object.hasOwn(document.snapshot.account, "creatorId"), false);
  assert.equal(Object.hasOwn(document.snapshot.receipts[0].account, "creatorId"), false);
  assert.equal(document.snapshot.balance.baseBalances[0].baseUnits, fixture.largeBaseUnits.toString());
  assert.equal(document.snapshot.balance.quoteUnits, "999993");
  assert.equal(document.snapshot.fills[0].quoteUnits, "7");
  assert.equal(document.records[0].limitQuoteUnits, fixture.largeLimitQuoteUnits.toString());
  assert.equal(document.records[0].fill, null);
  assert.equal(document.records[1].baseUnits, fixture.largeBaseUnits.toString());
  assert.equal(document.records[1].fill.quoteUnits, "7");
  assert.deepEqual(document.records[1].transitions.map((row: { status: string }) => row.status), ["open", "filled"]);

  const resetAtMs = limit.updatedAtMs + 1;
  const reset = records.reset(account.id, resetAtMs);
  const archived = exportPaperRecords(records, account.id, "json");
  const retired = JSON.parse(archived.content);
  assert.equal(retired.snapshot.status, "retired");
  assert.equal(reset.archive.snapshot.account.creatorId, fixture.creatorId, "raw archive retains its private host binding");
  assert.equal(Object.hasOwn(retired.snapshot.account, "creatorId"), false);
  assert.equal(Object.hasOwn(retired.snapshot.receipts[0].account, "creatorId"), false);
  assert.deepEqual(retired.archive, { retiredAtMs: resetAtMs, nextAccountId: reset.account.id });
  assert.equal(retired.snapshot.receipts.at(-1).kind, "reset");
  assert.equal(retired.records[0].reason, "account-reset");
  assert.deepEqual(retired.records[0].transitions.map((row: { status: string }) => row.status), ["open", "cancelled"]);
  assert.deepEqual(retired.snapshot.balance, document.snapshot.balance);
  const fresh = JSON.parse(exportPaperRecords(records, reset.account.id, "json").content);
  assert.deepEqual(fresh.records, []);
  assert.deepEqual(fresh.snapshot.fills, []);
  assert.equal(fresh.snapshot.account.resetFrom, account.id);
  assert.equal(fresh.snapshot.balance.quoteUnits, "1000000");
  assert.equal(exportPaperRecords(records, account.id, "json").content, archived.content);
});

test("paper CSV export round-trips every JSON field and preserves exact decimal text", () => {
  const { records, account } = setup();
  const market = records.createOrder(intent(account));
  const filled = fill(records, market, 7n);
  records.createOrder(intent(account, { kind: "limit", createdAtMs: filled.updatedAtMs,
    limitQuoteUnits: fixture.largeLimitQuoteUnits }));
  records.reset(account.id, filled.updatedAtMs + 1);
  const json = JSON.parse(exportPaperRecords(records, account.id, "json").content);
  const csv = exportPaperRecords(records, account.id, "csv");
  assert.equal(csv.format, "csv");
  const rows = csvRows(csv.content);
  let matched = 0;
  function compare(path: string, value: unknown): void {
    const row = rows.get(path);
    assert.ok(row, path);
    matched++;
    if (value === null) {
      assert.deepEqual(row, { type: "null", value: "" });
    } else if (typeof value === "object") {
      assert.equal(row.type, Array.isArray(value) ? "array" : "object");
      assert.equal(row.value, "");
      for (const [key, item] of Object.entries(value)) {
        compare(path + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1"), item);
      }
    } else if (typeof value === "string") {
      if (row.type === "bigint") {
        assert.match(row.value, /^(0|[1-9][0-9]*)$/);
        assert.equal(row.value, value);
      } else {
        assert.equal(row.type, "string");
        // A string cell always begins with a literal quote, not a formula
        // introducer, tab, carriage return or whitespace.
        assert.equal(row.value[0], '"');
        assert.equal(JSON.parse(row.value), value);
      }
    } else {
      assert.equal(row.type, typeof value);
      assert.equal(row.value, String(value));
    }
  }
  compare("", json);
  assert.equal(matched, rows.size);
  assert.equal(rows.has("/snapshot/account/creatorId"), false);
  assert.equal(rows.has("/snapshot/receipts/0/account/creatorId"), false);
  assert.deepEqual(rows.get("/records/1/baseAssetId"), { type: "string", value: JSON.stringify(fixture.baseAssetId) });
  assert.deepEqual(rows.get("/records/1/baseUnits"), { type: "bigint", value: fixture.largeBaseUnits.toString() });
  assert.deepEqual(rows.get("/records/0/limitQuoteUnits"), { type: "bigint", value: fixture.largeLimitQuoteUnits.toString() });
  assert.deepEqual(rows.get("/records/1/fill/quoteUnits"), { type: "bigint", value: "7" });
});

function reportingInput(account: PaperAccount, patch: Partial<PaperRecordsPerformanceInput> = {}): PaperRecordsPerformanceInput {
  return {
    startsAtMs: account.openedAtMs, endsAtMs: account.openedAtMs + fixture.yearMs,
    marks: { status: "unknown" }, startingEquity: seen(1_000_000n), endingEquity: seen(1_100_000n),
    externalFlows: seen([]), ...patch,
  };
}

test("paper record reports reuse prompt 37 reporting through the requested historical cut", () => {
  const { records, account } = setup();
  let createdAtMs = account.openedAtMs;
  for (const [baseUnits, quoteUnits, side] of [[2n, 1n, "buy"], [2n, 2n, "buy"], [3n, 6n, "sell"]] as const) {
    const record = records.createOrder(intent(account, { baseUnits, side, createdAtMs }));
    const filled = fill(records, record, quoteUnits);
    assert.equal(filled.status, "filled");
    createdAtMs = filled.updatedAtMs;
  }
  const startsAtMs = createdAtMs + 1;
  const endsAtMs = startsAtMs + fixture.yearMs;
  const later = records.createOrder(intent(account, { createdAtMs: endsAtMs + 1 }));
  fill(records, later, 5n);
  const result = paperRecordsPerformance(records, account.id, reportingInput(account, { startsAtMs, endsAtMs }), pnl);
  assert.equal(result.mode, "paper");
  assert.equal(result.simulator, "reference-naive");
  assert.deepEqual(result.disclosure, account.disclosure);
  assert.equal(result.purpose, "reporting-only");
  assert.equal(result.primaryReturn, "time-weighted");
  assert.deepEqual(result.period, { startsAtMs, endsAtMs });
  assert.deepEqual(result.weightedAverageCost, {
    purpose: "reporting-only", scope: "account-lifetime-through-end", status: "observed", value: [{
      purpose: "reporting-only", baseAssetId: fixture.baseAssetId, quoteAsset: "paper-usd-cent",
      baseHeld: 1n, costBasis: { numerator: 3n, denominator: 4n },
      averageCost: { numerator: 3n, denominator: 4n }, releasedCost: { numerator: 9n, denominator: 4n },
      realizedPnl: { numerator: 15n, denominator: 4n },
    }],
  });
  assert.deepEqual(result.roundTrips, { purpose: "reporting-only", scope: "account-lifetime-through-end", status: "observed", value: 2 });
  assert.equal(result.moneyWeightedReturn.purpose, "reporting-only");
  assert.equal(result.moneyWeightedReturn.status, "observed");
  assert.ok(Math.abs(result.moneyWeightedReturn.value - 0.1) < 1e-8);
  assert.equal(result.fifo.unrealizedPnl.status, "unavailable", "no inferred mark");
});

test("paper record reports preserve missing equity/flow observations and do not cross a reset", () => {
  const { records, account } = setup();
  const filled = fill(records, records.createOrder(intent(account)), 7n);
  const retiredAt = filled.updatedAtMs + 10;
  const reportInput = reportingInput(account, {
    endsAtMs: retiredAt, startingEquity: { status: "unknown" }, externalFlows: { status: "unknown" },
  });
  const before = paperRecordsPerformance(records, account.id, reportInput, pnl);
  assert.equal(before.flowNeutralPnl.status, "unknown");
  assert.equal(before.moneyWeightedReturn.status, "unknown");
  assert.equal(before.weightedAverageCost.status, "observed");
  const reset = records.reset(account.id, retiredAt);
  assert.deepEqual(paperRecordsPerformance(records, account.id, reportInput, pnl), before);
  assert.throws(() => paperRecordsPerformance(records, account.id, { ...reportInput, endsAtMs: retiredAt + 1 }, pnl), TypeError);
  const fresh = paperRecordsPerformance(records, reset.account.id, reportingInput(reset.account), pnl);
  assert.deepEqual(fresh.weightedAverageCost, { purpose: "reporting-only", scope: "account-lifetime-through-end", status: "observed", value: [] });
  assert.deepEqual(fresh.roundTrips, { purpose: "reporting-only", scope: "account-lifetime-through-end", status: "observed", value: 0 });
});

test("paper export and reports refuse live/demo identity and caller-supplied report contexts", () => {
  const { records, account } = setup();
  const input = reportingInput(account);
  for (const foreignId of ["live:account:synthetic", "demo:account:synthetic", "paper:account:missing"]) {
    assert.throws(() => exportPaperRecords(records, foreignId as PaperAccountId, "json"));
    assert.throws(() => paperRecordsPerformance(records, foreignId as PaperAccountId, input, pnl));
  }
  for (const foreign of [{ mode: "live" }, { mode: "demo" }, { simulator: "other" }, { fillHistory: seen([]) },
    { accountId: "paper:account:other" }, { quoteAsset: "SOL" }]) {
    assert.throws(() => paperRecordsPerformance(records, account.id, { ...input, ...foreign }, pnl), TypeError);
  }
  assert.throws(() => exportPaperRecords(records, account.id, "xlsx" as "csv"), TypeError);
  assert.equal(records.snapshot(account.id).receipts.length, 1);
});

test("paper competition and leaderboard interface is always unavailable, not an observed empty ranking", () => {
  const { records, account } = setup();
  const port = new UnavailablePaperCompetitions();
  const expected = {
    mode: "paper", simulator: "reference-naive", disclosure: account.disclosure, accountId: account.id,
    status: "unavailable", reason: "owner-decision",
  };
  assert.deepEqual(port.describe(account), expected);
  fill(records, records.createOrder(intent(account)), 7n);
  assert.deepEqual(port.describe(account), expected);
  for (const mode of ["live", "demo"]) {
    assert.throws(() => port.describe({ ...account, mode } as unknown as PaperAccount), TypeError);
  }
});

test("public paper competition and leaderboard policy", { todo: "TODO(frontier: F14) F14-18 public competition rules and independent review" });

function compileTimeModeSeparation(records: PaperRecords, live: LiveAccount, demo: DemoAccount, input: PaperRecordsPerformanceInput) {
  // @ts-expect-error live account id is not paper
  exportPaperRecords(records, live.id, "csv");
  // @ts-expect-error demo account id is not paper
  paperRecordsPerformance(records, demo.id, input, pnl);
  // @ts-expect-error live account is not paper
  new UnavailablePaperCompetitions().describe(live);
  // @ts-expect-error demo account is not paper
  new UnavailablePaperCompetitions().describe(demo);
}
