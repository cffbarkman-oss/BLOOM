import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { evidence } from "@bark/evidence";
import type { CanonicalTokenId } from "@bark/project";
import { discover, FixtureReplaySource, projectEvents, type DiscoveryRow, type FixtureEvent } from "@bark/projection";
import { barkOnlyAdmission, referenceCopy } from "../src/admission.js";
import { capturedAlertSourceId, type MarketAlertRead } from "../src/alert-observations.js";
import { candleAssetKey, candleRows, projectionSeries } from "../src/candle-projection.js";
import { DISPLAY_ONLY, MARKET_INTERVAL_SECONDS, MarketDataSeries, type MarketInterval, type ObservedCandle } from "../src/candles.js";
import { discoveryRows } from "../src/discovery.js";
import {
  MARKET_PROJECTION_FINDING_KINDS, summarizeMarketProjection,
  type MarketProjectionInput, type MarketProjectionReport,
} from "../src/projection-audit.js";
import { context, event, originReference, registry, seconds } from "./fixtures/service.synthetic.js";

// Synthetic, offline fixtures only: no network, no keys, no funds. A trade in slot n has block time seconds + n.
const QUOTE = "synthetic-quote";
const BEYOND_DOUBLE = 9_007_199_254_740_993n; // 2^53 + 1
const alpha: CanonicalTokenId = { chain: "solana-localnet", address: "mint-alpha" };
type Commitment = MarketProjectionInput["commitment"];

function trade(project: string, slot: number, baseSize: bigint, quoteSize: bigint, quoteMint: string | undefined = QUOTE,
  commitment: Commitment = "confirmed"): FixtureEvent {
  return event(project, slot, { type: "trade", baseSize, quoteSize, quoteMint }, commitment);
}
const stage = (project: string, slot: number) => event(project, slot, { type: "stage", stage: "published" });
function rowsOf(events: readonly FixtureEvent[], commitment: Commitment = "confirmed"): readonly DiscoveryRow[] {
  return discoveryRows(projectEvents(new FixtureReplaySource(events), registry), discover, commitment);
}
/** Ten 1s buckets, closed at `now`, unless a test says otherwise. */
function audit(rows: readonly DiscoveryRow[], change: Partial<MarketProjectionInput> = {}): MarketProjectionReport {
  return summarizeMarketProjection({ rows, commitment: "confirmed", interval: "1s", from: seconds, to: seconds + 10,
    now: seconds + 60, references: [], alertReads: [], ...change });
}
const found = (report: MarketProjectionReport) => report.findings.map(f => `${f.source} ${f.position} ${f.code}`);
/** Deliberately malformed values need a cast. */
const loose = <T>(value: unknown) => value as T;
const withFacts = (row: DiscoveryRow, facts: object) => loose<DiscoveryRow>({ ...row, facts: { ...row.facts, ...facts } });
const withIdentity = (row: DiscoveryRow, value: unknown) => withFacts(row, { tokenId: { ...row.facts.tokenId, value } });
const withHistory = (row: DiscoveryRow, change: object) => withFacts(row, { tradeHistory: { ...row.facts.tradeHistory, ...change } });
function tradesOf(row: DiscoveryRow) {
  assert.ok(row.facts.tradeHistory.status === "observed");
  return row.facts.tradeHistory.value;
}
const absent = (status: "unknown" | "unavailable") => ({ status, coverage: "unknown", commitment: "confirmed", source: null,
  observedAt: null, programId: null, evidence: null, slot: null, reason: "synthetic outage" });
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
const priceRead: MarketAlertRead = { synthetic: true, asset: alpha, metric: "price", sourceId: "market-candles-confirmed",
  unit: `quote:${QUOTE}-per-base-unit`, intervalSeconds: 1, closedAt: seconds + 3 };
const volumeRead: MarketAlertRead = { ...priceRead, metric: "volume", unit: "base-units" };

const [alphaRow, betaRow] = rowsOf([
  trade("alpha", 2, BEYOND_DOUBLE, 42n), trade("alpha", 5, 2n, 10n), stage("beta", 6),
]) as [DiscoveryRow, DiscoveryRow];

describe("market projection audit: coverage", () => {
  test("no rows is empty, whatever else is supplied, and never a clean pass", () => {
    const report = audit([]);
    assert.deepEqual(report, { synthetic: true, disclosure: DISPLAY_ONLY, status: "empty", commitment: "confirmed",
      interval: "1s", from: seconds, to: seconds + 10, indexable: true, rows: 0, assets: [],
      buckets: { observed: 0, empty: 0, unpriced: 0, orderingUncertain: 0 }, references: [], alerts: [], findings: [] });
    assert.equal(audit([], { references: [originReference] }).status, "empty", "references alone cover no candle");
    const asked = audit([], { alertReads: [priceRead] });
    assert.equal(asked.status, "incomplete");
    assert.deepEqual(found(asked), ["alert 0 alert-not-projected"]);
  });

  test("window figures are exact beyond double precision, with empty runs located", () => {
    const report = audit([alphaRow, betaRow]);
    assert.equal(report.status, "incomplete");
    assert.equal(report.indexable, true);
    assert.deepEqual(report.assets[0], {
      position: 0, projectId: "alpha", key: "[\"solana-localnet\",\"mint-alpha\"]", asset: alpha,
      history: "observed", historyTrades: 2,
      window: { buckets: 10, observed: 2, empty: 8, longestEmptyRun: 4, unpriced: 0, orderingUncertain: 0, trades: 2,
        volumeBase: BEYOND_DOUBLE + 2n, firstObserved: seconds + 2, lastObserved: seconds + 5, finality: "provisional" },
    });
    assert.deepEqual(report.buckets, { observed: 2, empty: 18, unpriced: 0, orderingUncertain: 0 });
    assert.deepEqual(found(report), ["row 0 empty-buckets", "row 1 history-unknown"]);
  });

  test("a single-candle window is half-open and tells an observed bucket from a gap", () => {
    const at = (slot: number) => audit([alphaRow], { from: seconds + slot, to: seconds + slot + 1 });
    const hit = at(2);
    assert.equal(hit.status, "observed");
    assert.deepEqual(hit.findings, []);
    assert.deepEqual(hit.assets[0]?.window, { buckets: 1, observed: 1, empty: 0, longestEmptyRun: 0, unpriced: 0,
      orderingUncertain: 0, trades: 1, volumeBase: BEYOND_DOUBLE, firstObserved: seconds + 2, lastObserved: seconds + 2,
      finality: "provisional" });
    // The neighbours on both sides of the trade are gaps. A gap has no volume, not zero volume.
    for (const slot of [1, 3]) {
      const miss = at(slot);
      assert.equal(miss.status, "incomplete");
      assert.deepEqual(found(miss), ["row 0 empty-buckets"]);
      assert.deepEqual(miss.assets[0]?.window, { buckets: 1, observed: 0, empty: 1, longestEmptyRun: 1, unpriced: 0,
        orderingUncertain: 0, trades: 0, volumeBase: null, firstObserved: null, lastObserved: null, finality: "unknown" });
      assert.equal(miss.assets[0]?.historyTrades, 2, "trades outside the window stay visible");
    }
    // One wider candle holds both trades.
    const minute = audit([alphaRow], { interval: "1m", from: seconds - 10, to: seconds + 50 }).assets[0]?.window;
    assert.deepEqual([minute?.buckets, minute?.observed, minute?.trades, minute?.firstObserved], [1, 1, 2, seconds - 10]);
  });

  test("empty series keep observed-empty, unknown and unavailable histories apart", () => {
    const cases = [
      { row: withHistory(alphaRow, { value: [] }), history: "observed", historyTrades: 0, code: "empty-buckets" },
      { row: betaRow, history: "unknown", historyTrades: null, code: "history-unknown" },
      { row: withFacts(alphaRow, { tradeHistory: absent("unavailable") }), history: "unavailable", historyTrades: null,
        code: "history-unavailable" },
    ];
    for (const { row, history, historyTrades, code } of cases) {
      const report = audit([row]);
      const [asset] = report.assets;
      assert.equal(report.status, "incomplete", code);
      assert.deepEqual(found(report), [`row 0 ${code}`], "one cause is reported once");
      assert.deepEqual([asset?.history, asset?.historyTrades], [history, historyTrades]);
      assert.deepEqual([asset?.window?.empty, asset?.window?.longestEmptyRun, asset?.window?.volumeBase], [10, 10, null]);
    }
  });

  test("unpriced and unordered buckets are observed but never complete", () => {
    const window = { from: seconds + 2, to: seconds + 3 };
    const second = { id: "synthetic-second:0", signature: "synthetic-second" };
    const [mixed] = rowsOf([{ ...trade("alpha", 2, 4n, 10n), transactionIndex: 0 },
      { ...trade("alpha", 2, 4n, 9n, "other-quote"), ...second, transactionIndex: 1 }]);
    const [zero] = rowsOf([trade("alpha", 2, 0n, 10n)]);
    // Two transactions share a slot and neither has a position in it, so no open or close is established.
    const [unordered] = rowsOf([trade("alpha", 2, 4n, 10n), { ...trade("alpha", 2, 4n, 12n), ...second }]);
    const mixedReport = audit([mixed!], window);
    assert.deepEqual(found(mixedReport), ["row 0 unpriced-buckets"]);
    assert.equal(mixedReport.assets[0]?.window?.volumeBase, 8n, "base volume does not depend on the quote");
    const zeroReport = audit([zero!], window);
    assert.deepEqual(found(zeroReport), ["row 0 unpriced-buckets"]);
    assert.equal(zeroReport.assets[0]?.window?.volumeBase, 0n, "an observed zero stays zero");
    const unorderedReport = audit([unordered!], window);
    assert.deepEqual(found(unorderedReport), ["row 0 ordering-uncertain"]);
    assert.deepEqual(unorderedReport.buckets, { observed: 1, empty: 0, unpriced: 0, orderingUncertain: 1 });
    for (const report of [mixedReport, zeroReport, unorderedReport]) assert.equal(report.status, "incomplete");
  });

  test("each commitment is its own track, and the finalized one reads as finalized", () => {
    const events = [trade("alpha", 2, 4n, 10n), trade("alpha", 2, 4n, 10n, QUOTE, "finalized")];
    const window = { from: seconds + 2, to: seconds + 3 };
    const finalized = rowsOf(events, "finalized");
    assert.equal(audit(rowsOf(events), window).assets[0]?.window?.finality, "provisional");
    assert.equal(audit(finalized, { ...window, commitment: "finalized" }).assets[0]?.window?.finality, "finalized");
    const crossed = audit(finalized, window);
    assert.equal(crossed.status, "flagged");
    assert.deepEqual(crossed.findings, [{ source: "row", position: 0, code: "row-refused",
      detail: "Unexpected candle projection commitment" }]);
  });

  test("random snapshots match an independent count of their trades", () => {
    let state = 20_261_221;
    const below = (limit: number) => { // Lehmer generator: deterministic, and exact in doubles.
      state = state * 48_271 % 2_147_483_647;
      return state % limit;
    };
    const [template] = tradesOf(alphaRow);
    const intervals: readonly MarketInterval[] = ["1s", "1m", "5m"];
    let observedBuckets = 0, unpricedBuckets = 0;
    for (let run = 0; run < 150; run++) {
      const interval = intervals[below(intervals.length)]!, step = MARKET_INTERVAL_SECONDS[interval];
      const size = 1 + below(12), from = Math.floor(seconds / step) * step, to = from + size * step;
      // Slots follow block time, so chronology is certain. Some trades fall outside the window.
      const times = Array.from({ length: below(16) }, () => from - step + below((size + 2) * step)).sort((a, b) => a - b);
      const facts = times.map((blockTime, i) => ({ id: `trade-${i}`, blockTime, slot: i,
        baseSize: BigInt(below(5)) * BEYOND_DOUBLE, quoteSize: BigInt(1 + below(9)), quoteMint: below(6) === 0 ? "other-quote" : QUOTE }));
      const supplied = facts.map(({ slot, ...fact }) => ({ ...template, slot, value: { ...template!.value, ...fact, signature: fact.id } }));
      if (supplied.length > 0) supplied.push(supplied[below(supplied.length)]!); // a repeated delivery
      supplied.push(...supplied.splice(0, below(supplied.length + 1))); // delivered out of order

      const expected = { buckets: size, observed: 0, empty: 0, longestEmptyRun: 0, unpriced: 0, orderingUncertain: 0, trades: 0,
        volumeBase: null as bigint | null, firstObserved: null as number | null, lastObserved: null as number | null, finality: "unknown" };
      let gap = 0;
      for (let time = from; time < to; time += step) {
        const inside = facts.filter(f => f.blockTime >= time && f.blockTime < time + step);
        gap = inside.length === 0 ? gap + 1 : 0;
        expected.longestEmptyRun = Math.max(expected.longestEmptyRun, gap);
        if (inside.length === 0) { expected.empty++; continue; }
        expected.observed++;
        expected.trades += inside.length;
        expected.volumeBase = inside.reduce((sum, f) => sum + f.baseSize, expected.volumeBase ?? 0n);
        expected.firstObserved ??= time;
        expected.lastObserved = time;
        expected.finality = "provisional";
        if (inside.some(f => f.baseSize === 0n || f.quoteMint !== inside[0]!.quoteMint)) expected.unpriced++;
      }
      const report = audit([withHistory(alphaRow, { value: supplied })], { interval, from, to, now: to });
      assert.deepEqual(report.assets[0]?.window, expected, `run ${run}`);
      assert.equal(report.assets[0]?.historyTrades, supplied.length);
      assert.equal(report.status, expected.empty + expected.unpriced > 0 ? "incomplete" : "observed", `run ${run}`);
      observedBuckets += expected.observed;
      unpricedBuckets += expected.unpriced;
    }
    assert.ok(observedBuckets > 200 && unpricedBuckets > 50, "the generator reaches the interesting cases");
  });
});

describe("market projection audit: identity", () => {
  test("the asset key is canonical: stable across views of one identity, distinct across chains", () => {
    const key = candleAssetKey(alpha);
    const relabelled = withIdentity(alphaRow, { address: alpha.address, symbol: "ALPHA", chain: alpha.chain });
    const later = rowsOf([trade("alpha", 9, 1n, 1n)])[0]!;
    for (const row of [alphaRow, relabelled, later]) {
      const [asset] = audit([row]).assets;
      assert.equal(asset?.key, key);
      assert.deepEqual(asset?.asset, alpha, "only the two identity parts are reported");
      assert.equal(candleAssetKey(asset!.asset), key, "the reported asset gives the reported key");
    }
    const elsewhere = withIdentity(alphaRow, { ...alpha, chain: "solana-devnet" });
    const both = audit([alphaRow, elsewhere]);
    assert.deepEqual(both.assets.map(a => a.key), [key, "[\"solana-devnet\",\"mint-alpha\"]"]);
    assert.ok(both.assets.every(a => a.window !== null), "one address on two chains is two assets");
  });

  test("an identity that changes between readings is flagged and not charted", () => {
    for (const [second, detail] of [["mint-beta", null], ["", "Candle asset address must be non-blank and trimmed"]] as const) {
      let reads = 0;
      const shifting = withFacts(alphaRow, { tokenId: { ...alphaRow.facts.tokenId,
        value: { chain: alpha.chain, get address() { return reads++ === 0 ? alpha.address : second; } } } });
      const report = audit([shifting]);
      assert.equal(report.status, "flagged");
      assert.deepEqual(report.findings, [{ source: "row", position: 0, code: "asset-key-unstable", detail }]);
      assert.deepEqual(report.assets, []);
    }
  });

  test("rows that share an asset are all withheld, and other assets are still measured", () => {
    const twin = { ...alphaRow, id: "alpha-twin" };
    const report = audit([alphaRow, betaRow, twin], { alertReads: [priceRead] });
    assert.equal(report.status, "flagged");
    assert.equal(report.indexable, false);
    assert.throws(() => candleRows([alphaRow, betaRow, twin], "confirmed"), /Conflicting candle asset identity/);
    assert.deepEqual(found(report), ["row 0 duplicate-asset", "row 1 history-unknown", "row 2 duplicate-asset",
      "alert 0 alert-not-projected"]);
    assert.deepEqual(report.assets.map(a => [a.position, a.projectId, a.history, a.window === null]),
      [[0, "alpha", null, true], [1, "beta", "unknown", false], [2, "alpha-twin", null, true]]);
    assert.deepEqual(report.buckets, { observed: 0, empty: 10, unpriced: 0, orderingUncertain: 0 });
  });

  test("rows without an identity are gaps, and unknown is not unavailable", () => {
    const report = audit([withFacts(alphaRow, { tokenId: absent("unknown") }), withFacts(betaRow, { tokenId: absent("unavailable") })]);
    assert.equal(report.status, "incomplete");
    assert.equal(report.indexable, true);
    assert.equal(report.rows, 2);
    assert.deepEqual(report.assets, []);
    assert.deepEqual(found(report), ["row 0 identity-unknown", "row 1 identity-unavailable"]);
  });

  test("a refused row is named by position with the adapter's reason", () => {
    const cases: readonly (readonly [DiscoveryRow, string])[] = [
      [loose(null), "Candle projection row must be an object"],
      [loose({ ...alphaRow, facts: null }), "Candle projection row has no facts"],
      [loose({ ...alphaRow, commitment: "processed" }), "Unexpected candle projection commitment"],
      [withFacts(alphaRow, { tokenId: { ...absent("unknown"), status: "stale" } }), "Unknown candle projection token identity status"],
      [withFacts(alphaRow, { tokenId: { ...alphaRow.facts.tokenId, commitment: "finalized" } }), "Unexpected candle identity commitment"],
      [withIdentity(alphaRow, { ...alpha, address: "mint-alpha " }), "Candle asset address must be non-blank and trimmed"],
    ];
    for (const [row, detail] of cases) {
      const report = audit([betaRow, row]);
      assert.equal(report.status, "flagged", detail);
      assert.equal(report.indexable, false, detail);
      assert.deepEqual(report.findings[1], { source: "row", position: 1, code: "row-refused", detail });
      assert.deepEqual(report.assets.map(a => a.projectId), ["beta"], "the good row is still measured");
    }
    // A hole is refused in place, so later positions do not move.
    const sparse = audit(loose([alphaRow, , betaRow]));
    assert.deepEqual(found(sparse), ["row 0 empty-buckets", "row 1 row-refused", "row 2 history-unknown"]);
    assert.equal(sparse.indexable, false);
    const unlabelled = audit([loose({ ...alphaRow, synthetic: false })]);
    assert.deepEqual(unlabelled.findings, [{ source: "row", position: 0, code: "row-refused",
      detail: "Candle projection row is not labelled synthetic" }]);
    assert.deepEqual(unlabelled.assets, []);
  });
});

describe("market projection audit: candle times", () => {
  test("candles come out in strictly increasing bucket order, whatever the order of the trades", () => {
    const [row] = rowsOf([trade("alpha", 1, 3n, 2n), trade("alpha", 4, 5n, 2n), trade("alpha", 8, 7n, 2n)]);
    const [a, b, c] = tradesOf(row!);
    const expected = audit([row!]);
    assert.equal(expected.assets[0]?.window?.volumeBase, 15n);
    for (const order of [[a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) {
      const shuffled = withHistory(row!, { value: order });
      assert.deepEqual(audit([shuffled]), expected);
      const index = candleRows([shuffled], "confirmed");
      const times = projectionSeries(alpha, index.get(candleAssetKey(alpha))!).candles("1s", seconds, seconds + 10).map(x => x.time);
      assert.deepEqual(times, Array.from({ length: 10 }, (_, i) => seconds + i));
    }
  });

  test("a series that breaks the bucket order is flagged and none of its figures are used", t => {
    const real = MarketDataSeries.prototype.candles;
    let change = (candles: readonly ObservedCandle[]) => candles;
    let broken: MarketInterval = "1s";
    t.mock.method(MarketDataSeries.prototype, "candles",
      function (this: MarketDataSeries, interval: MarketInterval, from: number, to: number) {
        const candles = real.call(this, interval, from, to);
        return interval === broken ? change(candles) : candles;
      });
    const intact = audit([alphaRow], { alertReads: [priceRead] });
    assert.deepEqual(found(intact), ["row 0 empty-buckets"], "the untouched series passes");
    const changes: readonly (typeof change)[] = [
      candles => [...candles].reverse(),
      candles => candles.map((candle, i) => i === 3 ? candles[2]! : candle),
      candles => candles.map(candle => ({ ...candle, time: candle.time + 1 })),
      candles => candles.slice(1),
      candles => candles.slice(0, -1),
      candles => [...candles, { ...candles.at(-1)!, time: candles.at(-1)!.time + 1 }],
    ];
    const minuteRead = { ...volumeRead, intervalSeconds: 60, closedAt: seconds + 50 };
    for (const [i, next] of changes.entries()) {
      change = next;
      const report = audit([alphaRow], { alertReads: [minuteRead] });
      assert.equal(report.status, "flagged", `change ${i}`);
      assert.deepEqual(found(report), ["row 0 candle-times-invalid", "alert 0 alert-not-projected"],
        `change ${i}: a series that failed once answers no read, not even over an intact interval`);
      assert.equal(report.assets[0]?.window, null);
      assert.deepEqual(report.buckets, { observed: 0, empty: 0, unpriced: 0, orderingUncertain: 0 });
    }
    // The alert bucket has its own interval, and its candle is held to the same rule.
    broken = "1m";
    change = candles => candles.map(candle => ({ ...candle, time: candle.time + 60 }));
    const alert = audit([alphaRow], { alertReads: [minuteRead] });
    assert.deepEqual(found(alert), ["row 0 empty-buckets", "alert 0 candle-times-invalid"]);
    assert.deepEqual(alert.alerts, [{ position: 0, state: "refused", value: null }]);
  });

  test("a refused trade history withholds the asset without refusing the snapshot", () => {
    const [first] = tradesOf(alphaRow);
    const cases: readonly (readonly [object, string])[] = [
      [{ status: "partial" }, "Unknown candle projection trade history status"],
      [{ value: undefined }, "Observed candle trade history must be an array"],
      [{ value: [first, , first] }, "Observed candle trade history must not have holes"],
      [{ commitment: "finalized" }, "Unexpected candle history commitment"],
      [{ value: [first, { ...first, value: { ...first!.value, baseSize: 5n } }] }, "conflicting market observation identity"],
      [{ value: [{ ...first, value: { ...first!.value, baseSize: -1n } }] }, "invalid market trade observation"],
    ];
    for (const [history, detail] of cases) {
      const report = audit([withHistory(alphaRow, history)], { alertReads: [priceRead] });
      assert.equal(report.status, "flagged", detail);
      assert.equal(report.indexable, true, "the identity index does not read histories");
      assert.deepEqual(report.findings[0], { source: "row", position: 0, code: "series-refused", detail });
      assert.deepEqual([report.assets[0]?.key, report.assets[0]?.history, report.assets[0]?.window], [candleAssetKey(alpha), null, null]);
      assert.deepEqual(report.alerts, [{ position: 0, state: "not-projected", value: null }]);
    }
  });
});

describe("market projection audit: references", () => {
  test("accepted references are detached, frozen copies of the three known fields", () => {
    const source = { ...originReference, note: "not carried over" };
    const admitted = barkOnlyAdmission.evaluate({ projectId: "alpha",
      origin: { status: "observed", value: "bark-launched", evidence: originReference } }).evidenceReferences;
    const { references, status } = audit([alphaRow], { from: seconds + 2, to: seconds + 3, references: [source, ...admitted] });
    assert.equal(status, "observed");
    assert.deepEqual(references, [referenceCopy(originReference), referenceCopy(originReference)]);
    assert.notEqual(references[0], source);
    Object.assign(source, { id: "rewritten", observedAt: "2027-01-01T00:00:00.000Z" });
    assert.deepEqual(references[0], { ...originReference }, "a later change of the source does not reach the report");
    assert.throws(() => Object.assign(references[0]!, { id: "rewritten" }), TypeError);
    assert.equal(references[0]?.id, originReference.id);
  });

  test("invalid references are flagged in place and never copied", () => {
    const invalid: readonly unknown[] = [null, "synthetic-origin", { ...originReference, id: " " }, { ...originReference, id: 7 },
      { ...originReference, source: "" }, { ...originReference, observedAt: "2026-01-01" },
      { ...originReference, observedAt: "yesterday" }, { ...originReference, observedAt: seconds }];
    const report = audit([], { references: loose([originReference, ...invalid, , originReference]) });
    assert.equal(report.status, "flagged");
    assert.equal(report.references.length, 2);
    assert.deepEqual(report.findings, Array.from({ length: invalid.length + 1 }, (_, i) =>
      ({ source: "reference", position: i + 1, code: "reference-refused", detail: "Invalid evidence reference" })));
  });
});

describe("market projection audit: alert reads", () => {
  test("alert values are the exact ratios of the bucket they name", () => {
    const minute = { intervalSeconds: 60, closedAt: seconds + 50 };
    const report = audit([alphaRow], { from: seconds + 2, to: seconds + 3,
      alertReads: [priceRead, volumeRead, { ...priceRead, ...minute }, { ...volumeRead, ...minute }] });
    assert.equal(report.status, "observed");
    assert.deepEqual(report.findings, []);
    assert.deepEqual(report.alerts, [
      { position: 0, state: "observed", value: { numerator: "42", denominator: "9007199254740993" } },
      { position: 1, state: "observed", value: { numerator: "9007199254740993", denominator: "1" } },
      { position: 2, state: "observed", value: { numerator: "10", denominator: "2" } },
      { position: 3, state: "observed", value: { numerator: "9007199254740995", denominator: "1" } },
    ]);
  });

  test("a read without a value says why and borrows from no neighbour bucket", () => {
    const [zero] = rowsOf([trade("gamma", 2, 0n, 10n)]);
    const gamma = { chain: "solana-localnet", address: "mint-gamma" };
    const holders = evidence("fact", "synthetic.holder-count", { state: "observed", value: 4 }, context);
    const reads: readonly (readonly [MarketAlertRead, string, string | null])[] = [
      [{ ...priceRead, closedAt: seconds + 4 }, "unknown", "alert-no-observations"],
      [{ ...volumeRead, closedAt: seconds + 2 }, "unknown", "alert-no-observations"],
      [{ ...priceRead, unit: "quote:other-quote-per-base-unit" }, "unavailable", "alert-value-unavailable"],
      [{ ...priceRead, asset: gamma }, "unavailable", "alert-value-unavailable"],
      [{ ...volumeRead, asset: gamma }, "observed", null],
      [{ ...priceRead, asset: { ...alpha, chain: "solana-devnet" } }, "not-projected", "alert-not-projected"],
      [{ ...priceRead, sourceId: "market-candles-finalized" }, "not-projected", "alert-not-projected"],
      [{ ...priceRead, metric: "holders", unit: "holders", sourceId: capturedAlertSourceId("holders", holders)! },
        "not-projected", "alert-not-projected"],
    ];
    const report = audit([alphaRow, zero!], { from: seconds + 2, to: seconds + 3, alertReads: reads.map(([read]) => read) });
    assert.equal(report.status, "incomplete");
    assert.deepEqual(report.alerts.map(a => a.state), reads.map(([, state]) => state));
    assert.deepEqual(report.alerts.flatMap(a => a.value === null ? [] : [a.value]), [{ numerator: "0", denominator: "1" }],
      "an observed zero volume is a value");
    assert.deepEqual(found(report), ["row 1 unpriced-buckets",
      ...reads.flatMap(([, , code], i) => code === null ? [] : [`alert ${i} ${code}`])]);
  });

  test("invalid alert reads are refused with the validator's reason and hide no valid one", () => {
    const now = seconds + 60, bucket = "Invalid closed alert bucket";
    const invalid: readonly (readonly [unknown, string])[] = [
      [null, bucket], [undefined, bucket], [{ ...priceRead, synthetic: false }, bucket],
      [{ ...priceRead, closedAt: now + 1 }, bucket], [{ ...priceRead, closedAt: seconds + 0.5 }, bucket],
      [{ ...priceRead, intervalSeconds: 60 }, bucket], [{ ...priceRead, intervalSeconds: 0 }, bucket],
      [{ ...priceRead, asset: { ...alpha, address: "" } }, bucket], [{ ...priceRead, sourceId: "two words" }, bucket],
      [{ ...priceRead, intervalSeconds: 2, closedAt: seconds + 2 }, "Unsupported alert interval"],
      [{ ...priceRead, metric: "funding" }, "Unknown alert metric"],
    ];
    const report = audit([alphaRow], { now, from: seconds + 2, to: seconds + 3,
      alertReads: loose([...invalid.map(([read]) => read), priceRead, { ...volumeRead, closedAt: now }]) });
    assert.equal(report.status, "flagged");
    assert.deepEqual(report.findings.slice(0, invalid.length), invalid.map(([, detail], position) =>
      ({ source: "alert", position, code: "alert-refused", detail })));
    assert.deepEqual(report.alerts.slice(0, invalid.length), invalid.map((_, position) =>
      ({ position, state: "refused", value: null })));
    // A bucket that closes exactly at `now` is closed.
    assert.deepEqual(report.alerts.slice(invalid.length).map(a => a.state), ["observed", "unknown"]);
  });
});

describe("market projection audit: contract", () => {
  test("a contradiction outranks a gap in the status", () => {
    const gap = audit([betaRow]);
    const contradiction = audit([betaRow], { references: [loose(null)] });
    assert.deepEqual([gap.status, contradiction.status], ["incomplete", "flagged"]);
    assert.deepEqual(contradiction.findings.map(f => MARKET_PROJECTION_FINDING_KINDS[f.code]), ["gap", "contradiction"]);
    assert.ok(Object.isFrozen(MARKET_PROJECTION_FINDING_KINDS));
  });

  test("caller errors throw, even for a snapshot without rows", () => {
    const window = "invalid market candle range", open = "market projection window is not closed";
    const cases: readonly (readonly [object, string, string])[] = [
      [{ rows: null }, "TypeError", "Market projection rows must be an array"],
      [{ rows: new Set() }, "TypeError", "Market projection rows must be an array"],
      [{ references: undefined }, "TypeError", "Market projection references must be an array"],
      [{ alertReads: {} }, "TypeError", "Market projection alert reads must be an array"],
      [{ commitment: "processed" }, "RangeError", "Unknown candle commitment"],
      [{ commitment: undefined }, "TypeError", "Candle commitment must be a string"],
      [{ interval: "2s" }, "MarketDataInputError", "unsupported market candle interval"],
      [{ interval: "1m" }, "MarketDataInputError", window],
      [{ to: seconds }, "MarketDataInputError", window],
      [{ from: Number.NaN }, "MarketDataInputError", window],
      [{ from: seconds - 991 }, "MarketDataInputError", window],
      [{ now: seconds + 9 }, "MarketDataInputError", open],
      [{ now: Number.NaN }, "MarketDataInputError", open],
      [{ now: seconds + 10.5 }, "MarketDataInputError", open],
    ];
    for (const [change, name, message] of cases) assert.throws(() => audit([], change), { name, message });
    for (const input of [null, undefined, "rows"])
      assert.throws(() => summarizeMarketProjection(loose(input)), { name: "TypeError", message: "Market projection input must be an object" });
    // The limits themselves are accepted: a window that closes now, and the longest one.
    assert.equal(audit([], { now: seconds + 10 }).status, "empty");
    assert.equal(audit([alphaRow], { from: seconds - 990 }).assets[0]?.window?.buckets, 1_000);
  });

  test("the audit leaves frozen input alone and repeats its answer", () => {
    const input = deepFreeze(structuredClone({ rows: [alphaRow, betaRow, alphaRow], commitment: "confirmed", interval: "1s",
      from: seconds, to: seconds + 10, now: seconds + 60, references: [originReference, { ...originReference, id: "" }],
      alertReads: [priceRead, { ...priceRead, intervalSeconds: 0 }] } satisfies MarketProjectionInput));
    const before = structuredClone(input);
    const report = summarizeMarketProjection(input);
    assert.deepEqual(summarizeMarketProjection(input), report);
    assert.deepEqual(input, before);
    // The reported identity is a copy, so changing it cannot reach the snapshot.
    const token = input.rows[1]!.facts.tokenId;
    assert.ok(token.status === "observed");
    assert.deepEqual(report.assets[1]?.asset, token.value);
    assert.notEqual(report.assets[1]?.asset, token.value);
  });
});
