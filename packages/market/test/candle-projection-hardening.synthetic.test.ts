import assert from "node:assert/strict";
import test from "node:test";
import type { CanonicalTokenId } from "@bark/project";
import { discover, FixtureReplaySource, projectEvents, type DiscoveryRow, type FixtureEvent } from "@bark/projection";
import { candleAssetKey, candleRows, projectionSeries } from "../src/candle-projection.js";
import { discoveryRows } from "../src/discovery.js";
import { event, registry, seconds } from "./fixtures/service.synthetic.js";

// Offline synthetic replay: alpha has one trade, beta has none.
const alpha: CanonicalTokenId = { chain: "solana-localnet", address: "mint-alpha" };
const beta: CanonicalTokenId = { chain: "solana-localnet", address: "mint-beta" };
const trade: FixtureEvent = { ...event("alpha", 2, { type: "trade", baseSize: 4n, quoteSize: 10n,
  quoteMint: "synthetic-quote" }), transactionIndex: 2 };
const projection = projectEvents(new FixtureReplaySource([trade,
  event("beta", 3, { type: "stage", stage: "published" })]), registry);
const confirmed = discoveryRows(projection, discover, "confirmed");
const alphaRow = confirmed.find(row => row.id === "alpha")!;
const betaRow = confirmed.find(row => row.id === "beta")!;
const unknownObservation = { status: "unknown", coverage: "unknown", commitment: "confirmed", source: null,
  observedAt: null, programId: null, evidence: null, slot: null } as const;

/** A structurally malformed copy; the cast is deliberate. */
function withFacts(row: DiscoveryRow, facts: Record<string, unknown>): DiscoveryRow {
  return { ...row, facts: { ...row.facts, ...facts } } as unknown as DiscoveryRow;
}
function malformed<T>(value: unknown): T {
  return value as T;
}
const history = alphaRow.facts.tradeHistory;
const trades = history.status === "observed" ? history.value : [];
const withHistory = (value: unknown) => withFacts(alphaRow, { tradeHistory: value });
const withTrades = (value: unknown) => withHistory({ ...history, value });
const withIdentity = (value: unknown) => withFacts(alphaRow, { tokenId: { ...alphaRow.facts.tokenId, value } });

test("asset keys accept only identity objects with non-blank trimmed string parts", () => {
  assert.equal(candleAssetKey(alpha), JSON.stringify(["solana-localnet", "mint-alpha"]));
  assert.equal(candleAssetKey(malformed({ ...alpha, alias: "ignored" })), candleAssetKey(alpha));
  assert.notEqual(candleAssetKey({ ...alpha, chain: "solana-devnet" }), candleAssetKey(alpha));
  // Quotes and separators inside one part cannot forge a different pair.
  assert.notEqual(candleAssetKey({ chain: "a\",\"b", address: "c" }), candleAssetKey({ chain: "a", address: "b\",\"c" }));
  for (const asset of [null, undefined, "solana-localnet:mint-alpha", 7, ["solana-localnet", "mint-alpha"], () => alpha])
    assert.throws(() => candleAssetKey(malformed(asset)), { name: "TypeError", message: /identity object/ });
  for (const part of [undefined, null, 1, 1n, true, {}, ["mint-alpha"], new String("mint-alpha")]) {
    assert.throws(() => candleAssetKey(malformed({ ...alpha, chain: part })),
      { name: "TypeError", message: /chain must be a string/ });
    assert.throws(() => candleAssetKey(malformed({ ...alpha, address: part })),
      { name: "TypeError", message: /address must be a string/ });
  }
  for (const part of ["", " ", "\t\n", "\u00a0", "\ufeff", " mint-alpha", "mint-alpha ", "mint-alpha\n"]) {
    assert.throws(() => candleAssetKey({ ...alpha, chain: part }), { name: "RangeError", message: /chain must be non-blank/ });
    assert.throws(() => candleAssetKey({ ...alpha, address: part }), { name: "RangeError", message: /address must be non-blank/ });
  }
  // origin/main returned ["",""], one shared key for every blank identity.
  assert.throws(() => candleAssetKey({ chain: "", address: "" }), { name: "RangeError" });
});

test("asset keys read each identity part exactly once", () => {
  let reads = 0;
  const shifting = { chain: "solana-localnet", get address() { reads += 1; return reads === 1 ? "mint-alpha" : ""; } };
  assert.equal(candleAssetKey(shifting), candleAssetKey(alpha));
  assert.equal(reads, 1);
});

test("candle rows index observed identities and skip unknown ones", () => {
  const index = candleRows(confirmed, "confirmed");
  assert.deepEqual([...index.keys()], [candleAssetKey(alpha), candleAssetKey(beta)]);
  assert.equal(index.get(candleAssetKey(alpha)), alphaRow);
  assert.equal(index.get(candleAssetKey(beta)), betaRow);
  assert.equal(candleRows([], "finalized").size, 0);
  assert.equal(candleRows([withFacts(betaRow, { tokenId: unknownObservation })], "confirmed").size, 0);
});

test("candle rows fail on holes, non-arrays, malformed rows and unknown commitments", () => {
  const trailing = [...confirmed];
  trailing.length = confirmed.length + 1;
  for (const sparse of [[, alphaRow], [alphaRow, , betaRow], new Array(2), trailing])
    assert.throws(() => candleRows(malformed(sparse), "confirmed"), { name: "RangeError", message: /must not have holes/ });
  // A Set iterates like rows but is not an indexed snapshot; origin/main indexed it.
  for (const rows of [null, undefined, "rows", { 0: alphaRow, length: 1 }, new Set(confirmed)])
    assert.throws(() => candleRows(malformed(rows), "confirmed"), { name: "TypeError", message: /must be an array/ });
  for (const commitment of ["", "processed", "Confirmed", " confirmed"])
    assert.throws(() => candleRows([], malformed(commitment)), { name: "RangeError", message: /Unknown candle commitment/ });
  for (const commitment of [undefined, null, 1])
    assert.throws(() => candleRows([], malformed(commitment)), { name: "TypeError", message: /commitment must be a string/ });
  for (const row of [null, 7, "alpha"])
    assert.throws(() => candleRows(malformed([row]), "confirmed"), { name: "TypeError", message: /row must be an object/ });
  assert.throws(() => candleRows([malformed({ ...alphaRow, facts: null })], "confirmed"),
    { name: "TypeError", message: /has no facts/ });
  assert.throws(() => candleRows([withFacts(alphaRow, { tokenId: undefined })], "confirmed"),
    { name: "TypeError", message: /token identity must be an observation/ });
  assert.throws(() => candleRows([withFacts(alphaRow, { tokenId: { ...unknownObservation, status: "stale" } })], "confirmed"),
    { name: "TypeError", message: /Unknown candle projection token identity status/ });
});

test("candle rows reject blank or padded identities instead of keying them", () => {
  assert.throws(() => candleRows([withIdentity({ chain: "", address: "" })], "confirmed"), { name: "RangeError" });
  assert.throws(() => candleRows([withIdentity({ ...alpha, address: "   " })], "confirmed"), { name: "RangeError" });
  assert.throws(() => candleRows([withIdentity(null)], "confirmed"), { name: "TypeError", message: /identity object/ });
  // A padded twin would be a second key for one asset and evade the conflict check.
  assert.throws(() => candleRows([alphaRow, withIdentity({ ...alpha, address: "mint-alpha " })], "confirmed"),
    { name: "RangeError", message: /non-blank and trimmed/ });
  // Earlier failures keep their exact meaning.
  assert.throws(() => candleRows([alphaRow, alphaRow], "confirmed"), { message: "Conflicting candle asset identity" });
  assert.throws(() => candleRows([alphaRow], "finalized"), { message: "Unexpected candle projection commitment" });
  assert.throws(() => candleRows([withFacts(alphaRow, { tokenId: { ...alphaRow.facts.tokenId, commitment: "finalized" } })],
    "confirmed"), { message: "Unexpected candle identity commitment" });
});

test("projection series charts only observed trades of the row's own asset", () => {
  const series = projectionSeries(alpha, alphaRow);
  const [candle] = series.candles("1s", seconds + 2, seconds + 3);
  assert.equal(candle?.status, "observed");
  assert.equal(candle?.open, "2.5");
  const stats = series.stats24h(seconds + 3);
  assert.equal(stats.volumeBase, 4n);
  assert.equal(stats.trades, 1);
  assert.deepEqual(stats.asset, alpha);
  // A row with no trade observations yields an empty series, not invented volume.
  assert.equal(betaRow.facts.tradeHistory.status, "unknown");
  const quiet = projectionSeries(beta, betaRow).stats24h(seconds + 3);
  assert.equal(quiet.trades, 0);
  assert.equal(quiet.volumeBase, null);
  assert.equal(quiet.coverage, "unknown");
});

test("projection series rejects invalid assets, rows and mismatched identities", () => {
  assert.throws(() => projectionSeries({ chain: "", address: "" }, alphaRow), { name: "RangeError" });
  assert.throws(() => projectionSeries({ chain: "", address: "" }, malformed(null)), { name: "RangeError" });
  assert.throws(() => projectionSeries(malformed(null), alphaRow), { name: "TypeError", message: /identity object/ });
  for (const row of [null, undefined, 7, "alpha"])
    assert.throws(() => projectionSeries(alpha, malformed(row)), { name: "TypeError", message: /row must be an object/ });
  assert.throws(() => projectionSeries(alpha, malformed({ ...alphaRow, facts: undefined })),
    { name: "TypeError", message: /has no facts/ });
  assert.throws(() => projectionSeries(alpha, malformed({ ...alphaRow, commitment: "processed" })),
    { name: "RangeError", message: /Unknown candle commitment/ });
  // origin/main charted one asset's trades under any asset it was handed.
  const mismatch = { message: "Candle asset does not match its projection row" };
  assert.throws(() => projectionSeries(beta, alphaRow), mismatch);
  assert.throws(() => projectionSeries({ ...alpha, chain: "solana-devnet" }, alphaRow), mismatch);
  assert.throws(() => projectionSeries(alpha, withFacts(alphaRow, { tokenId: unknownObservation })), mismatch);
  assert.throws(() => projectionSeries(alpha, withFacts(alphaRow, { tokenId: { ...alphaRow.facts.tokenId,
    commitment: "finalized" } })), { message: "Unexpected candle identity commitment" });
});

test("projection series rejects missing, unknown, sparse or malformed trade histories", () => {
  assert.equal(history.status, "observed");
  assert.equal(trades.length, 1);
  const [first] = trades;
  for (const value of [undefined, null, "observed"])
    assert.throws(() => projectionSeries(alpha, withHistory(value)),
      { name: "TypeError", message: /trade history must be an observation/ });
  // origin/main read an unrecognised status as an empty, quiet history.
  assert.throws(() => projectionSeries(alpha, withHistory({ ...history, status: "partial" })),
    { name: "TypeError", message: /Unknown candle projection trade history status/ });
  for (const value of [undefined, { 0: first, length: 1 }, new Set(trades)])
    assert.throws(() => projectionSeries(alpha, withTrades(value)), { name: "TypeError", message: /must be an array/ });
  const trailing = [...trades];
  trailing.length = trades.length + 1;
  for (const sparse of [[, first], [first, , first], new Array(1), trailing])
    assert.throws(() => projectionSeries(alpha, withTrades(sparse)), { name: "RangeError", message: /must not have holes/ });
  for (const element of [null, undefined, 7])
    assert.throws(() => projectionSeries(alpha, withTrades([element])), { name: "TypeError", message: /must be an observation/ });
  assert.throws(() => projectionSeries(alpha, withTrades([{ ...first, value: null }])),
    { name: "TypeError", message: /fact must be an object/ });
  // Earlier commitment failures keep their exact meaning.
  assert.throws(() => projectionSeries(alpha, withHistory({ ...history, commitment: "finalized" })),
    { message: "Unexpected candle history commitment" });
  for (const changed of [{ commitment: "finalized" }, { status: "unknown" }])
    assert.throws(() => projectionSeries(alpha, withTrades([{ ...first, ...changed }])),
      { message: "Unexpected candle trade commitment" });
  // Unavailable history is an explicit absence and stays an empty series.
  const unavailable = { ...history, status: "unavailable", coverage: "unknown", reason: "synthetic gap" };
  assert.equal(projectionSeries(alpha, withHistory(unavailable)).stats24h(seconds + 3).trades, 0);
});
