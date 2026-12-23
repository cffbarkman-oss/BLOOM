/**
 * Invariants of the three integration scenarios, observed where the packages meet.
 *
 * `runScenario`, `runFailureScenario` and `runMigrationScenario` take no inputs. Their reports alone
 * cannot show where a value came from. These tests watch the real `FileEventStore` and
 * `FileLabelStore` that each run opens, and inject faults there: a lost write, a write that throws,
 * an altered read. All data is synthetic. This file itself does no file, network or environment
 * access.
 *
 * Some assertions record current behaviour that is weaker than it really should be. Each one says
 * so beside the assertion.
 */

import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { buildCandles } from "@bark/chart";
import { FileLabelStore, type AddResult, type LabelRecord } from "@bark/labels";
import { FileEventStore } from "@bark/runner";
import { PublicKey } from "@bark/solana";
import type { EventEnvelope } from "@bark/stream";
import { keypairFromSeed } from "@bark/txbuilder";

import { runFailureScenario, runMigrationScenario, runScenario } from "../src/scenario.js";

interface AppendCall {
  store: FileEventStore;
  /** Events the journal already held when this write arrived. */
  sizeBefore: number;
  incoming: EventEnvelope[];
  added: number;
  duplicates: number;
}

interface LabelCall {
  store: FileLabelStore;
  sizeBefore: number;
  incoming: LabelRecord[];
  result: AddResult;
}

type ReadMethod = "all" | "tradesFor" | "pageTradeSeries";

interface StoredTrade {
  price: number;
  baseSize: bigint;
  quoteSize: bigint;
  trader?: string;
  side?: string;
  quoteMint?: string;
}

const realAppend = FileEventStore.prototype.append;
const realAll = FileEventStore.prototype.all;
const realTradesFor = FileEventStore.prototype.tradesFor;
const realPageTradeSeries = FileEventStore.prototype.pageTradeSeries;
const realLabelAdd = FileLabelStore.prototype.add;

/** Records every write to the stores a scenario opens. Their behaviour is unchanged. */
function watchWrites(t: TestContext): { appends: AppendCall[]; labels: LabelCall[] } {
  const appends: AppendCall[] = [];
  const labels: LabelCall[] = [];
  t.mock.method(FileEventStore.prototype, "append", function (this: FileEventStore, incoming: EventEnvelope[]) {
    const sizeBefore = this.size();
    const copy = structuredClone(incoming);
    const result = realAppend.call(this, incoming);
    appends.push({ store: this, sizeBefore, incoming: copy, ...result });
    return result;
  });
  t.mock.method(FileLabelStore.prototype, "add", function (this: FileLabelStore, incoming: LabelRecord[], now?: number) {
    const sizeBefore = this.size();
    const copy = structuredClone(incoming);
    const result = realLabelAdd.call(this, incoming, now);
    labels.push({ store: this, sizeBefore, incoming: copy, result });
    return result;
  });
  return { appends, labels };
}

/** Silently discards every batch from `source`, or every batch when no source is named. */
function loseWrites(t: TestContext, source?: EventEnvelope["source"]): void {
  t.mock.method(FileEventStore.prototype, "append", function (this: FileEventStore, incoming: EventEnvelope[]) {
    if (source === undefined || incoming.every((event) => event.source === source)) {
      return { added: 0, duplicates: 0 };
    }
    return realAppend.call(this, incoming);
  });
}

function tradeOf(event: EventEnvelope | undefined): StoredTrade {
  assert.ok(event, "the event exists");
  const trade = event.payload as StoredTrade;
  assert.equal(typeof trade.baseSize, "bigint", `${event.id} base units are a bigint`);
  assert.equal(typeof trade.quoteSize, "bigint", `${event.id} quote units are a bigint`);
  return trade;
}

function total(amounts: readonly bigint[]): bigint {
  return amounts.reduce((sum, amount) => sum + amount, 0n);
}

test("each run opens a fresh, empty journal and label file of its own", (t) => {
  const { appends, labels } = watchWrites(t);
  runScenario();
  runFailureScenario();
  runMigrationScenario();
  runScenario();
  runMigrationScenario();
  runFailureScenario();

  // All three scenarios use one mint, so a journal shared between runs would mix their trades. The
  // reports might not show it, because the store drops a repeated event id.
  const held = new Map<FileEventStore, number>();
  for (const call of appends) {
    assert.equal(call.sizeBefore, held.get(call.store) ?? 0, "a journal holds only this run's events");
    assert.equal(call.duplicates, 0, "nothing was already there");
    assert.equal(call.added, call.incoming.length, "every event of the batch was written");
    held.set(call.store, call.sizeBefore + call.added);
  }
  assert.equal(held.size, 6, "one journal per run");
  assert.equal(appends.length, 8, "one batch per run, two per migration");

  assert.equal(labels.length, 4, "the normal and failure runs each write labels once");
  assert.equal(new Set(labels.map((call) => call.store)).size, 4, "one label store per run");
  for (const call of labels) {
    assert.equal(call.sizeBefore, 0, "the label file starts empty");
    assert.equal(call.result.duplicates, 0);
  }
});

test("every order of the three scenarios yields the same three reports", () => {
  const scenarios = { normal: runScenario, failure: runFailureScenario, migration: runMigrationScenario };
  const baseline = { normal: runScenario(), failure: runFailureScenario(), migration: runMigrationScenario() };
  const orders = [
    ["normal", "failure", "migration"],
    ["normal", "migration", "failure"],
    ["failure", "normal", "migration"],
    ["failure", "migration", "normal"],
    ["migration", "normal", "failure"],
    ["migration", "failure", "normal"],
  ] as const;
  for (const order of orders) {
    for (const name of order) {
      assert.deepEqual(scenarios[name](), baseline[name], `${name} in order ${order.join(", ")}`);
    }
  }
});

test("one wallet's flat round trip reaches both the label and the result intact", (t) => {
  const { appends, labels } = watchWrites(t);
  const report = runScenario();
  // derived here from the fixed seed, independently of the scenario
  const wallet = new PublicKey(keypairFromSeed(new Uint8Array(32).fill(11)).publicKey).toBase58();

  const events = appends.flatMap((call) => call.incoming);
  assert.deepEqual(events.map((event) => event.signature), ["sig-buy", "sig-sell"]);
  const [buyEvent, sellEvent] = events;
  const buy = tradeOf(buyEvent);
  const sell = tradeOf(sellEvent);
  assert.deepEqual([buy.side, sell.side], ["buy", "sell"]);
  assert.deepEqual([buy.trader, sell.trader], [wallet, wallet]);
  assert.equal(sellEvent!.mint, buyEvent!.mint, "both legs trade one mint");

  // everything bought was sold, so the realised result is the difference in quote units
  assert.equal(sell.baseSize, buy.baseSize, "the position is flat");
  assert.equal(report.realizedPnl, sell.quoteSize - buy.quoteSize);
  assert.equal(report.realizedPnl, 500n);

  assert.equal(labels.length, 1);
  const [label] = labels[0]!.incoming;
  assert.equal(label!.address, wallet, "the label names the trading wallet");
  assert.equal(label!.evidence, `mint:${buyEvent!.mint}`, "the label cites the traded mint");
  assert.equal(label!.label, report.label, "the report shows the label that was stored");
  assert.deepEqual(labels[0]!.result, { added: 1, duplicates: 0, rejected: [] });
});

test("the normal scenario reads every stage from the journal it wrote", (t) => {
  const { appends } = watchWrites(t);
  const reads: Array<{ store: FileEventStore; method: ReadMethod }> = [];
  t.mock.method(FileEventStore.prototype, "all", function (this: FileEventStore) {
    reads.push({ store: this, method: "all" });
    return realAll.call(this);
  });
  t.mock.method(FileEventStore.prototype, "tradesFor", function (this: FileEventStore, mint: string) {
    reads.push({ store: this, method: "tradesFor" });
    return realTradesFor.call(this, mint);
  });
  t.mock.method(FileEventStore.prototype, "pageTradeSeries", function (this: FileEventStore, mint: string) {
    reads.push({ store: this, method: "pageTradeSeries" });
    return realPageTradeSeries.call(this, mint);
  });
  runScenario();

  assert.equal(appends.length, 1);
  const written = appends[0]!.store;
  const methods: ReadMethod[] = ["all", "tradesFor", "pageTradeSeries"];
  for (const method of methods) {
    const calls = reads.filter((read) => read.method === method);
    assert.ok(calls.length > 0, `${method} was read`);
    assert.ok(calls.every((read) => read.store === written), `${method} read the written journal`);
  }
});

test("the normal report follows an altered journal read, not fixture literals", (t) => {
  // the sell reads back at 25 for 2,500 units, above the order's trigger of "below 20"
  t.mock.method(FileEventStore.prototype, "all", function (this: FileEventStore) {
    return realAll.call(this).map((event) => {
      const trade = tradeOf(event);
      return trade.side === "sell" ? { ...event, payload: { ...trade, price: 25, quoteSize: 2_500n } } : event;
    });
  });
  // the chart reads one extra trade, stamped a minute after the last one
  t.mock.method(FileEventStore.prototype, "tradesFor", function (this: FileEventStore, mint: string) {
    const trades = realTradesFor.call(this, mint);
    const last = trades[trades.length - 1]!;
    return [...trades, { ...last, timestamp: last.timestamp + 60 }];
  });
  const report = runScenario();

  assert.equal(report.realizedPnl, 1_500n, "the result is computed from the rows read back");
  assert.deepEqual(report.keeperFired, [], "the keeper prices the order from the journal");
  assert.equal(report.candles, 2, "the chart is built from the journal");
});

test("a journal that loses the write reports nothing stored", (t) => {
  loseWrites(t);
  const normal = runScenario();
  assert.equal(normal.events, 0, "the count is what the journal holds, not what was indexed");
  assert.equal(normal.fills, 0);
  assert.equal(normal.candles, 0);
  assert.deepEqual(normal.keeperFired, [], "no stored price, so no order fires");
  // Current behaviour: an empty history reads as zero. The report has no unknown state.
  assert.equal(normal.realizedPnl, 0n);

  const failure = runFailureScenario();
  assert.equal(failure.eventsStored, 0);
  assert.equal(failure.failedTransactionsSkipped, 1, "the revert is counted before storage");
  assert.equal(failure.malformedTrades, 1, "the bad row is still counted");
});

test("a journal write that throws stops every scenario before any report", (t) => {
  const scenarios = [runScenario, runFailureScenario, runMigrationScenario];
  const baseline = scenarios.map((run) => run());
  const broken = t.mock.method(FileEventStore.prototype, "append", () => {
    throw new Error("synthetic journal failure");
  });
  for (const run of scenarios) {
    assert.throws(run, /synthetic journal failure/, `${run.name} returns no report`);
  }
  assert.equal(broken.mock.callCount(), scenarios.length, "each scenario stopped at its first write");

  broken.mock.restore();
  assert.deepEqual(scenarios.map((run) => run()), baseline);
});

test("a label write that throws stops the scenarios that store labels", (t) => {
  const migration = runMigrationScenario();
  t.mock.method(FileLabelStore.prototype, "add", () => {
    throw new Error("synthetic label failure");
  });
  assert.throws(() => runScenario(), /synthetic label failure/);
  assert.throws(() => runFailureScenario(), /synthetic label failure/);
  assert.deepEqual(runMigrationScenario(), migration, "the migration stores no label");
});

test("a failed AMM write throws rather than returning half a migration", (t) => {
  const baseline = runMigrationScenario();
  const written: FileEventStore[] = [];
  const broken = t.mock.method(FileEventStore.prototype, "append", function (this: FileEventStore, incoming: EventEnvelope[]) {
    if (incoming.some((event) => event.source === "pumpswap")) throw new Error("synthetic AMM failure");
    written.push(this);
    return realAppend.call(this, incoming);
  });
  assert.throws(() => runMigrationScenario(), /synthetic AMM failure/);
  assert.equal(written.length, 1);
  assert.equal(written[0]!.size(), 1, "the curve half had already been written");

  broken.mock.restore();
  const { appends } = watchWrites(t);
  assert.deepEqual(runMigrationScenario(), baseline);
  assert.equal(appends[0]!.sizeBefore, 0, "the next run does not inherit the half-written journal");
});

test("the failure scenario stores the good transaction, not the reverted one", (t) => {
  const { appends } = watchWrites(t);
  const report = runFailureScenario();

  assert.equal(appends.length, 1);
  const stored = appends[0]!.store.all();
  assert.equal(stored.length, 1);
  assert.equal(stored[0]!.id, "sig-good:pumpfun:trade:0");
  assert.equal(stored[0]!.slot, 1);
  assert.equal(tradeOf(stored[0]).side, "buy", "the reverted sell left no row");
  assert.deepEqual(appends[0]!.incoming.map((event) => event.signature), ["sig-good"]);
  // two transactions went in, and each is accounted for exactly once
  assert.equal(report.eventsStored + report.failedTransactionsSkipped, 2);
});

test("the malformed count follows the rows that are read back", (t) => {
  const none = t.mock.method(FileEventStore.prototype, "all", () => []);
  assert.equal(runFailureScenario().malformedTrades, 1, "the injected bad row alone");
  none.mock.restore();

  t.mock.method(FileEventStore.prototype, "all", function (this: FileEventStore) {
    return realAll.call(this).map((event) => ({ ...event, payload: { ...tradeOf(event), price: 0 } }));
  });
  const report = runFailureScenario();
  assert.equal(report.malformedTrades, 2, "a second unusable row is counted, not skipped");
  assert.equal(report.eventsStored, 1, "counting a bad row does not add it to the journal");
});

test("the failure scenario's label is refused for its blank source alone", (t) => {
  const { labels } = watchWrites(t);
  const report = runFailureScenario();

  assert.equal(labels.length, 1);
  const call = labels[0]!;
  assert.equal(call.incoming.length, 1);
  assert.equal(call.incoming[0]!.source.trim(), "");
  // a second reason, such as a bad address, would hide whether the source rule still works
  assert.deepEqual(call.result.rejected.map((error) => error.code), ["empty-source"]);
  assert.equal(call.result.added, 0);
  assert.equal(call.store.size(), 0);
  assert.equal(report.rejectedLabels, 1);
});

test("migration writes curve history before AMM history, forward in time", (t) => {
  const { appends } = watchWrites(t);
  const report = runMigrationScenario();

  assert.equal(appends.length, 2);
  assert.equal(appends[1]!.store, appends[0]!.store, "both venues share one journal");
  assert.deepEqual(
    appends.map((call) => call.incoming.map((event) => event.id)),
    [["curve-buy:pumpfun:trade:0"], ["amm-buy:pumpswap:trade:0"]],
  );
  const curve = appends[0]!.incoming[0]!;
  const amm = appends[1]!.incoming[0]!;
  assert.equal(amm.mint, curve.mint, "one token across the venue change");
  assert.ok(curve.slot < amm.slot, "the curve trade has the earlier slot");
  assert.ok(curve.blockTime < amm.blockTime, "the curve trade has the earlier time");
  assert.deepEqual(report.markers.map((marker) => marker.time), [amm.blockTime]);
});

test("migration conserves base and quote units from indexer to candles", (t) => {
  const { appends } = watchWrites(t);
  const report = runMigrationScenario();

  const sent = appends.flatMap((call) => call.incoming);
  const sentTrades = sent.map(tradeOf);
  for (const trade of sentTrades) {
    assert.equal(trade.quoteSize, BigInt(trade.price) * trade.baseSize, "quote equals price times base");
    // Current behaviour: the hand-written decoders name no quote mint (CLAUDE-decoders-005, open).
    assert.equal(trade.quoteMint, undefined);
  }

  const store = appends[0]!.store;
  assert.equal(store.size(), sent.length);
  assert.equal(report.events, sent.length);
  assert.deepEqual(report.sources, [...new Set(sent.map((event) => event.source))].sort());

  const candles = buildCandles(store.tradesFor(sent[0]!.mint!), "1m");
  assert.equal(report.candles, candles.length);
  assert.equal(total(candles.map((candle) => candle.volumeBase)), total(sentTrades.map((trade) => trade.baseSize)));
  assert.equal(total(candles.map((candle) => candle.volumeQuote)), total(sentTrades.map((trade) => trade.quoteSize)));
  assert.equal(total(candles.map((candle) => candle.volumeBase)), 200n);
  assert.equal(total(candles.map((candle) => candle.volumeQuote)), 500n);
  assert.equal(candles.reduce((count, candle) => count + candle.trades, 0), sent.length);
});

test("migration prices follow the series read from the journal", (t) => {
  t.mock.method(FileEventStore.prototype, "tradesFor", function (this: FileEventStore, mint: string) {
    return realTradesFor.call(this, mint).map((trade) => ({ ...trade, price: trade.price * 7 }));
  });
  const report = runMigrationScenario();
  assert.equal(report.firstPrice, 14);
  assert.equal(report.lastPrice, 21);
});

test("a lost AMM write breaks the series, yet the marker remains", (t) => {
  loseWrites(t, "pumpswap");
  const report = runMigrationScenario();
  assert.equal(report.events, 1);
  assert.deepEqual(report.sources, ["pumpfun"]);
  assert.equal(report.candles, 1);
  assert.equal(report.continuous, false, "half a history is not continuous");
  assert.deepEqual([report.firstPrice, report.lastPrice], [2, 2]);
  // Current behaviour: the marker is a literal. It claims graduation although no AMM trade was
  // stored (CLAUDE-community-intel-010, open).
  assert.deepEqual(report.markers.map((marker) => marker.kind), ["graduation"]);
});

test("a migration with nothing stored is not continuous", (t) => {
  loseWrites(t);
  const report = runMigrationScenario();
  assert.equal(report.events, 0);
  assert.deepEqual(report.sources, []);
  assert.equal(report.candles, 0);
  assert.equal(report.continuous, false);
  // Current behaviour: a missing price reads as 0, not as unknown.
  assert.deepEqual([report.firstPrice, report.lastPrice], [0, 0]);
});
