// Synthetic, offline fixtures only: no keys, no network, no mainnet. Mints are placeholders.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RpcTransaction } from "@bark/indexer";
import type { EventEnvelope } from "@bark/stream";
import type { ObservabilityMetrics } from "@bark/telemetry";
import {
  RUNNER_EVIDENCE_GAP_CODES,
  summarizeRunnerEvidenceGaps,
  type RunnerEvidenceGapInput,
} from "../src/evidence-gap-diagnostics.js";
import { marketFromStore, type MarketSnapshot } from "../src/market.js";
import { fetchEvidence, prepareRun, unknownFetchGap, type HistoryBatch, type RunOptions } from "../src/runner.js";
import { FileEventStore, type HistoryGap } from "../src/store.js";

const MINT = "SYNTHETIC-mint-evidence-gap";
const SOL = "SYNTHETIC-quote-mint";
const NOW = 1_700_000_000;

// Silent observers, so cross-checks against prepareRun stay quiet and touch no shared registry.
const QUIET = {
  logger: { log() {} },
  metrics: { pipeline() {} } as unknown as ObservabilityMetrics,
} as RunOptions;

function batchOf(historyGaps?: unknown): HistoryBatch {
  const batch = [] as RpcTransaction[] as HistoryBatch;
  if (historyGaps !== undefined) (batch as { historyGaps?: unknown }).historyGaps = historyGaps;
  return batch;
}

/** A recording stand-in for the three store calls prepareRun's write closure makes. */
function recordingStore() {
  const recorded: HistoryGap[] = [];
  const store = {
    recordHistoryGaps(gaps: readonly HistoryGap[]) { recorded.push(...gaps); },
    recordDecodeFailures() {},
    append(events: EventEnvelope[]) { return { added: events.length, duplicates: 0 }; },
  } as unknown as FileEventStore;
  return { store, recorded };
}

function prepareThrows(batch: unknown, options?: RunOptions): boolean {
  try {
    prepareRun(recordingStore().store, batch as HistoryBatch, "pumpfun", () => [], { ...QUIET, ...options });
    return false;
  } catch {
    return true;
  }
}

function emptyStore(): FileEventStore {
  return new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-evidence-gap-")), "events.jsonl"));
}

function trade(overrides: Partial<EventEnvelope> = {}): EventEnvelope {
  return {
    id: "sig-a:0", kind: "trade", source: "pumpswap", pool: "SYNTHETIC-pool-A", slot: 100, index: 0,
    blockTime: NOW - 30, signature: "sig-a", mint: MINT,
    payload: { price: 2.5, baseSize: 4n, quoteSize: 10n, quoteMint: SOL },
    ...overrides,
  };
}

const OBSERVED: MarketSnapshot = {
  mint: MINT, now: NOW, migrationSupport: "unsupported",
  price: 2.5, priceObservedAt: NOW - 30, priceSlot: 100, quoteMint: SOL, venue: "pumpswap", pool: "SYNTHETIC-pool-A",
};

test("zero gaps: a clean batch and an attributed price", () => {
  assert.deepEqual(summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpfun", market: OBSERVED }), {
    source: "pumpfun",
    preparation: "ready",
    transactions: 0,
    attemptLimit: { status: "accepted", limit: 2, defaulted: true, atCeiling: false },
    fetchGaps: {
      container: "absent", total: 0, unknown: 0, identified: 0,
      counts: { rejected: 0, unidentified: 0, unavailable: 0, expired: 0 }, classes: [], gaps: [],
    },
    market: { status: "checked", mint: MINT, price: "observed", missingLabels: [], priceAge: 30, lastEvent: null },
    gaps: [],
    gapFree: true,
  });
  // an empty historyGaps list is a list, still with no gap
  const listed = summarizeRunnerEvidenceGaps({ batch: batchOf([]), source: "pumpfun", market: OBSERVED });
  assert.equal(listed.fetchGaps.container, "list");
  assert.equal(listed.gapFree, true);
});

test("saturated attempt limit is flagged at the runner's own ceiling", () => {
  const at = (maxDecodeAttempts: number) =>
    summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "bags", options: { maxDecodeAttempts }, market: OBSERVED }).attemptLimit;
  assert.deepEqual(at(10), { status: "accepted", limit: 10, defaulted: false, atCeiling: true });
  assert.deepEqual(at(9), { status: "accepted", limit: 9, defaulted: false, atCeiling: false });
  assert.deepEqual(at(1), { status: "accepted", limit: 1, defaulted: false, atCeiling: false });
  // an explicit 2 equals the default value but is not defaulted
  assert.deepEqual(at(2), { status: "accepted", limit: 2, defaulted: false, atCeiling: false });
  // the runner prepares at the ceiling and refuses one past it
  assert.equal(prepareThrows(batchOf(), { maxDecodeAttempts: 10 }), false);
  assert.equal(prepareThrows(batchOf(), { maxDecodeAttempts: 11 }), true);
});

test("out-of-range attempt limits refuse preparation exactly like prepareRun", () => {
  const limits: unknown[] = [0, -1, 11, 2.5, Number.NaN, Number.POSITIVE_INFINITY, "2", 2n];
  for (const maxDecodeAttempts of limits) {
    const options = { maxDecodeAttempts } as RunOptions;
    const summary = summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpfun", options, market: OBSERVED });
    assert.deepEqual(summary.attemptLimit, { status: "refused" }, String(maxDecodeAttempts));
    assert.equal(summary.preparation, "refused");
    assert.deepEqual(summary.gaps, ["attempt-limit-refused"]);
    assert.equal(prepareThrows(batchOf(), options), true, String(maxDecodeAttempts));
  }
  // the runner reads the limit with ?? 2, so null takes the default and is accepted
  const nulled = { maxDecodeAttempts: null } as unknown as RunOptions;
  assert.deepEqual(summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpfun", options: nulled }).attemptLimit,
    { status: "accepted", limit: 2, defaulted: true, atCeiling: false });
  assert.equal(prepareThrows(batchOf(), nulled), false);
  // a non-object option bag fails closed instead of throwing out of the helper
  const bag = summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpfun", options: null as unknown as RunOptions });
  assert.deepEqual(bag.attemptLimit, { status: "refused" });
  assert.throws(() => prepareRun(recordingStore().store, batchOf(), "pumpfun", () => [], null as unknown as RunOptions), TypeError);
});

test("an empty store snapshot reports an absent price, never a safe one either", () => {
  const snapshot = marketFromStore(emptyStore(), MINT, NOW);
  const summary = summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpswap", market: snapshot });
  assert.deepEqual(summary.market, {
    status: "checked", mint: MINT, price: "absent", missingLabels: [], priceAge: null, lastEvent: null,
  });
  assert.deepEqual(summary.gaps, ["market-price-absent"]);
  assert.equal(summary.gapFree, false);
  assert.equal(summary.preparation, "ready");
  // an empty mint also yields a snapshot the keeper refuses for every order
  const blank = summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpswap", market: marketFromStore(emptyStore(), "", NOW) });
  assert.deepEqual(blank.gaps, ["market-mint-missing", "market-price-absent"]);
});

test("stored trades without a pool give an unattributed price", () => {
  const store = emptyStore();
  store.append([
    trade(),
    trade({ id: "sig-b:0", signature: "sig-b", slot: 200, blockTime: NOW - 5, pool: undefined }),
    { ...trade({ id: "sig-g:0", signature: "sig-g", slot: 150, blockTime: NOW - 20 }), kind: "graduation", payload: {} },
  ]);
  const summary = summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpswap", market: marketFromStore(store, MINT, NOW) });
  assert.deepEqual(summary.market, {
    status: "checked", mint: MINT, price: "unattributed", missingLabels: ["pool"], priceAge: 5,
    lastEvent: { kind: "graduation", at: NOW - 20 },
  });
  assert.deepEqual(summary.gaps, ["market-price-unattributed"]);
  // the order's own pool prices as observed through the quote binding
  const bound = marketFromStore(store, MINT, NOW, { quoteMint: SOL, venue: "pumpswap", pool: "SYNTHETIC-pool-A" });
  const ok = summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpswap", market: bound });
  assert.equal(ok.market.status === "checked" && ok.market.price, "observed");
  assert.equal(ok.market.status === "checked" && ok.market.priceAge, 30);
});

test("fetch gap rows are classified one by one in batch order", () => {
  const rows: unknown[] = [
    { signature: "sig-u", slot: 7, reason: "fetch-unavailable", attempts: 3 },
    { slot: 9, reason: "fetch-expired" },
    { slot: null, reason: "fetch-unavailable" },
    { slot: 4, reason: "decode-error" },
    null,
    { slot: 5, reason: "fetch-unavailable", attempts: -1 },
    { slot: null, reason: "fetch-unavailable", attempts: 0 },
    { signature: "", slot: null, reason: "fetch-expired" },
    { slot: null, reason: "fetch-unavailable", message: "provider said something private" },
  ];
  const batch = batchOf(rows);
  const summary = summarizeRunnerEvidenceGaps({ batch, source: "raydium", market: OBSERVED });
  assert.deepEqual(summary.fetchGaps.classes, [
    "unavailable", "expired", "unidentified", "rejected", "rejected", "rejected", "unavailable", "rejected", "unidentified",
  ]);
  assert.deepEqual(summary.fetchGaps.counts, { rejected: 4, unidentified: 2, unavailable: 2, expired: 1 });
  assert.equal(summary.fetchGaps.total, 9);
  assert.equal(summary.fetchGaps.unknown, 6);
  assert.equal(summary.fetchGaps.identified, 2);
  assert.equal(summary.fetchGaps.container, "list");
  // the recorded rows are exactly the runner's own, provider text dropped
  assert.deepEqual(summary.fetchGaps.gaps, fetchEvidence(batch, "raydium"));
  assert.deepEqual(summary.fetchGaps.gaps[2], unknownFetchGap("raydium"));
  assert.deepEqual(summary.gaps, ["fetch-gap-rejected", "fetch-gap-unidentified", "fetch-gap-unavailable", "fetch-gap-expired"]);
  assert.equal(summary.preparation, "ready");
});

test("a historyGaps value that is not a list is one rejected gap row", () => {
  for (const evidence of [{ slot: 1, reason: "fetch-expired" }, "fetch-expired", 0, null]) {
    const summary = summarizeRunnerEvidenceGaps({ batch: batchOf(evidence), source: "meteora", market: OBSERVED });
    assert.equal(summary.fetchGaps.container, "not-a-list", String(evidence));
    assert.deepEqual(summary.fetchGaps.classes, ["rejected"]);
    assert.deepEqual(summary.fetchGaps.gaps, [unknownFetchGap("meteora")]);
    assert.deepEqual(summary.gaps, ["fetch-gap-rejected"]);
  }
});

test("summary gaps equal what prepareRun's write closure records", () => {
  const rows = [
    { signature: "sig-u", slot: 7, reason: "fetch-unavailable", attempts: 3 },
    { reason: "nonsense" },
    { slot: 12, reason: "fetch-expired" },
  ];
  const batch = batchOf(rows);
  const summary = summarizeRunnerEvidenceGaps({ batch, source: "pumpfun", market: OBSERVED });
  const { store, recorded } = recordingStore();
  prepareRun(store, batch, "pumpfun", () => [], QUIET)();
  assert.deepEqual(recorded, summary.fetchGaps.gaps);
  assert.equal(recorded.length, 3);
});

test("unreadable evidence and non-list batches refuse preparation", () => {
  const trap = batchOf();
  Object.defineProperty(trap, "historyGaps", { get() { throw new Error("synthetic getter"); } });
  const unreadable = summarizeRunnerEvidenceGaps({ batch: trap, source: "pumpfun", market: OBSERVED });
  assert.equal(unreadable.preparation, "refused");
  assert.deepEqual(unreadable.fetchGaps, {
    container: "unreadable", total: 0, unknown: 0, identified: 0,
    counts: { rejected: 0, unidentified: 0, unavailable: 0, expired: 0 }, classes: [], gaps: [],
  });
  assert.deepEqual(unreadable.gaps, ["fetch-evidence-unreadable"]);
  assert.equal(prepareThrows(trap), true);

  // a row whose field read throws midway is unreadable too, with no partial counts
  const row = { slot: 1 };
  Object.defineProperty(row, "reason", { get() { throw new Error("synthetic row getter"); } });
  const partial = summarizeRunnerEvidenceGaps({ batch: batchOf([{ slot: 2, reason: "fetch-expired" }, row]), source: "pumpfun" });
  assert.equal(partial.fetchGaps.container, "unreadable");
  assert.equal(partial.fetchGaps.counts.expired, 0);

  for (const batch of [{ historyGaps: [] }, {}, null, 5]) {
    const summary = summarizeRunnerEvidenceGaps({ batch, source: "pumpfun", market: OBSERVED });
    assert.equal(summary.preparation, "refused", String(batch));
    assert.equal(summary.transactions, null);
    assert.equal(summary.gaps[0], "batch-not-a-list");
    assert.equal(prepareThrows(batch), true, String(batch));
  }
  // prepareRun would iterate a string, so the helper refuses it on its own authority
  assert.equal(summarizeRunnerEvidenceGaps({ batch: "sig", source: "pumpfun" }).preparation, "refused");
});

test("a missing snapshot is not-supplied, distinct from an absent price", () => {
  const summary = summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "bark" });
  assert.deepEqual(summary.market, { status: "not-supplied" });
  assert.deepEqual(summary.gaps, ["market-not-supplied"]);
  assert.equal(summary.gapFree, false);
  assert.equal(summary.preparation, "ready");
});

test("snapshots marketFromStore cannot produce fail closed as malformed", () => {
  const cases: [unknown, string[]][] = [
    [null, ["not-an-object"]],
    ["snapshot", ["not-an-object"]],
    [{ ...OBSERVED, mint: 7 }, ["mint-not-a-string"]],
    [{ ...OBSERVED, now: Number.NaN }, ["now-not-finite"]],
    [{ ...OBSERVED, migrationSupport: "supported" }, ["migration-support-invalid"]],
    [{ ...OBSERVED, price: 0 }, ["price-invalid"]],
    [{ ...OBSERVED, price: Number.POSITIVE_INFINITY }, ["price-invalid"]],
    [{ ...OBSERVED, price: "2.5" }, ["price-invalid"]],
    [{ ...OBSERVED, priceObservedAt: undefined }, ["price-time-invalid"]],
    [{ ...OBSERVED, priceObservedAt: NOW + 1 }, ["price-from-future"]],
    [{ ...OBSERVED, priceSlot: -1 }, ["price-slot-invalid"]],
    [{ ...OBSERVED, priceSlot: 1.5 }, ["price-slot-invalid"]],
    [{ ...OBSERVED, pool: "unknown" }, ["label-invalid"]],
    [{ ...OBSERVED, venue: "" }, ["label-invalid"]],
    [{ mint: MINT, now: NOW, migrationSupport: "unsupported", venue: "pumpswap", pool: "p" }, ["label-without-price"]],
    [{ mint: MINT, now: NOW, migrationSupport: "unsupported", priceSlot: 3 }, ["label-without-price"]],
    [{ ...OBSERVED, lastEvent: { kind: "listing", at: NOW } }, ["last-event-invalid"]],
    [{ ...OBSERVED, lastEvent: { kind: "graduation", at: NOW + 1 } }, ["last-event-invalid"]],
    [{ ...OBSERVED, lastEvent: null }, ["last-event-invalid"]],
    [{ mint: 1, now: "x", price: -1 }, ["mint-not-a-string", "now-not-finite", "migration-support-invalid", "price-invalid", "price-time-invalid", "price-slot-invalid"]],
  ];
  for (const [market, problems] of cases) {
    const summary = summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpswap", market: market as MarketSnapshot });
    assert.deepEqual(summary.market, { status: "malformed", problems }, JSON.stringify(market));
    assert.deepEqual(summary.gaps, ["market-snapshot-malformed"]);
  }
  // the boundaries just inside stay checked: a price observed exactly now, slot 0, event exactly now
  const edge = summarizeRunnerEvidenceGaps({
    batch: batchOf(), source: "pumpswap",
    market: { ...OBSERVED, priceObservedAt: NOW, priceSlot: 0, lastEvent: { kind: "migration", at: NOW } },
  });
  assert.deepEqual(edge.market, {
    status: "checked", mint: MINT, price: "observed", missingLabels: [], priceAge: 0, lastEvent: { kind: "migration", at: NOW },
  });
});

test("gap codes keep the published order and every code is reachable", () => {
  const summary = summarizeRunnerEvidenceGaps({
    batch: { historyGaps: [null, { slot: null, reason: "fetch-unavailable" }, { slot: 1, reason: "fetch-unavailable" }, { slot: 2, reason: "fetch-expired" }] },
    source: "pumpfun",
    options: { maxDecodeAttempts: 0 },
  });
  assert.deepEqual(summary.gaps, [
    "attempt-limit-refused", "batch-not-a-list", "fetch-gap-rejected", "fetch-gap-unidentified",
    "fetch-gap-unavailable", "fetch-gap-expired", "market-not-supplied",
  ]);
  const seen = new Set<string>(summary.gaps);
  for (const extra of [
    summarizeRunnerEvidenceGaps({ batch: (() => { const b = batchOf(); Object.defineProperty(b, "historyGaps", { get() { throw new Error("x"); } }); return b; })(), source: "pumpfun" }),
    summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpfun", market: null as unknown as MarketSnapshot }),
    summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpfun", market: { ...OBSERVED, mint: "", pool: undefined } }),
    summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpfun", market: { mint: "", now: NOW, migrationSupport: "unsupported" } }),
  ]) {
    for (const code of extra.gaps) seen.add(code);
    assert.deepEqual(extra.gaps, RUNNER_EVIDENCE_GAP_CODES.filter((code) => extra.gaps.includes(code)));
  }
  assert.deepEqual([...seen].sort(), [...RUNNER_EVIDENCE_GAP_CODES].sort());
});

test("the helper is pure: frozen inputs, repeatable output, nothing mutated", () => {
  const rows = [Object.freeze({ signature: "sig-u", slot: 7, reason: "fetch-unavailable" as const }), Object.freeze({ reason: "bad" })];
  const batch = batchOf(Object.freeze(rows));
  Object.freeze(batch);
  const market = Object.freeze({ ...OBSERVED, lastEvent: Object.freeze({ kind: "graduation" as const, at: NOW - 1 }) });
  const options = Object.freeze({ maxDecodeAttempts: 10 });
  const input: RunnerEvidenceGapInput = Object.freeze({ batch, source: "pumpfun" as const, options, market });
  const first = summarizeRunnerEvidenceGaps(input);
  const second = summarizeRunnerEvidenceGaps(input);
  assert.deepEqual(first, second);
  assert.notEqual(first.fetchGaps.gaps, second.fetchGaps.gaps);
  // the summary owns its lastEvent copy, so editing it cannot reach the caller's snapshot
  assert.notEqual(first.market.status === "checked" && first.market.lastEvent, market.lastEvent);
  assert.deepEqual(rows[0], { signature: "sig-u", slot: 7, reason: "fetch-unavailable" });
  assert.equal(first.attemptLimit.status === "accepted" && first.attemptLimit.atCeiling, true);
});
