// Synthetic, offline fixtures only: no keys, no network, no mainnet. Mints are placeholders.
import assert from "node:assert/strict";
import { test } from "node:test";
import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCandles, INTERVAL_SECONDS, type Interval, type Trade } from "@bark/chart";
import type { RpcTransaction } from "@bark/indexer";
import type { EventEnvelope } from "@bark/stream";
import type { ObservabilityMetrics } from "@bark/telemetry";
import {
  RUNNER_EVIDENCE_GAP_CODES,
  summarizeRunnerEvidenceGaps,
  type RunnerEvidenceGapInput,
} from "../src/evidence-gap-diagnostics.js";
import { HistoryReadIndex, MAX_HISTORY_ITEMS } from "../src/history-read.js";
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

const paths = new WeakMap<FileEventStore, string>();

function emptyStore(): FileEventStore {
  const path = join(mkdtempSync(join(tmpdir(), "bark-evidence-gap-")), "events.jsonl");
  const store = new FileEventStore(path);
  paths.set(store, path);
  return store;
}

function pathOf(store: FileEventStore): string {
  const path = paths.get(store);
  assert.ok(path !== undefined);
  return path;
}

/** The same journal replayed from disk by a second reader. */
function reopen(store: FileEventStore): FileEventStore {
  return new FileEventStore(pathOf(store));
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
    missingTransactions: 0,
    attemptLimit: { status: "accepted", limit: 2, defaulted: true, atCeiling: false },
    fetchGaps: {
      container: "absent", total: 0, unknown: 0, identified: 0,
      counts: { rejected: 0, unidentified: 0, missing: 0, unavailable: 0, expired: 0 }, classes: [], gaps: [],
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

test("an unpriced latest trade leaves the price absent, not borrowed from an older trade", () => {
  const store = emptyStore();
  store.append([trade(), trade({ id: "sig-n:0", signature: "sig-n", slot: 300, blockTime: NOW - 1, payload: { price: null, baseSize: 4n, quoteMint: "unknown" } })]);
  const summary = summarizeRunnerEvidenceGaps({ batch: batchOf(), source: "pumpswap", market: marketFromStore(store, MINT, NOW) });
  assert.equal(summary.market.status === "checked" && summary.market.price, "absent");
  assert.deepEqual(summary.gaps, ["market-price-absent"]);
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
  assert.deepEqual(summary.fetchGaps.counts, { rejected: 4, unidentified: 2, missing: 0, unavailable: 2, expired: 1 });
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

test("holes in a sparse gap list are missing evidence, never a gap-free batch", () => {
  const empty = summarizeRunnerEvidenceGaps({ batch: batchOf(new Array(3)), source: "bark", market: OBSERVED });
  assert.deepEqual(empty.fetchGaps.counts, { rejected: 0, unidentified: 0, missing: 3, unavailable: 0, expired: 0 });
  assert.deepEqual(empty.fetchGaps.classes, ["missing", "missing", "missing"]);
  assert.equal(empty.fetchGaps.total, 3);
  assert.deepEqual(empty.gaps, ["fetch-gap-missing"]);
  assert.equal(empty.gapFree, false);

  // an explicit undefined is a malformed row the runner records, so it stays apart from a hole
  const rows: unknown[] = new Array(4);
  rows[1] = { slot: 6, reason: "fetch-expired" };
  rows[3] = undefined;
  const batch = batchOf(rows);
  const mixed = summarizeRunnerEvidenceGaps({ batch, source: "bark", market: OBSERVED });
  assert.deepEqual(mixed.fetchGaps.classes, ["missing", "expired", "missing", "rejected"]);
  assert.deepEqual(mixed.fetchGaps.counts, { rejected: 1, unidentified: 0, missing: 2, unavailable: 0, expired: 1 });
  assert.equal(mixed.fetchGaps.unknown, 1);
  assert.equal(mixed.fetchGaps.identified, 1);
  assert.deepEqual(mixed.fetchGaps.gaps, fetchEvidence(batch, "bark"));
  assert.deepEqual(mixed.gaps, ["fetch-gap-rejected", "fetch-gap-missing", "fetch-gap-expired"]);
});

test("an absent transaction refuses preparation exactly like prepareRun", () => {
  const present = { signature: "sig-t", slot: 1, blockTime: NOW, meta: null };
  for (const [batch, missing] of [[[null], 1], [[undefined], 1], [new Array(2), 2], [[present, null, present], 1]] as [unknown[], number][]) {
    const summary = summarizeRunnerEvidenceGaps({ batch, source: "pumpfun", market: OBSERVED });
    assert.equal(summary.missingTransactions, missing);
    assert.equal(summary.transactions, batch.length);
    assert.equal(summary.preparation, "refused");
    assert.deepEqual(summary.gaps, ["batch-transaction-missing"]);
    assert.equal(summary.gapFree, false);
    assert.equal(prepareThrows(batch), true);
  }
  const ready = summarizeRunnerEvidenceGaps({ batch: [present], source: "pumpfun", market: OBSERVED });
  assert.equal(ready.missingTransactions, 0);
  assert.equal(ready.preparation, "ready");
  assert.equal(prepareThrows([present]), false);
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
    counts: { rejected: 0, unidentified: 0, missing: 0, unavailable: 0, expired: 0 }, classes: [], gaps: [],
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
    batch: { historyGaps: [null, , { slot: null, reason: "fetch-unavailable" }, { slot: 1, reason: "fetch-unavailable" }, { slot: 2, reason: "fetch-expired" }] },
    source: "pumpfun",
    options: { maxDecodeAttempts: 0 },
  });
  assert.deepEqual(summary.gaps, [
    "attempt-limit-refused", "batch-not-a-list", "fetch-gap-rejected", "fetch-gap-unidentified",
    "fetch-gap-missing", "fetch-gap-unavailable", "fetch-gap-expired", "market-not-supplied",
  ]);
  const seen = new Set<string>(summary.gaps);
  for (const extra of [
    summarizeRunnerEvidenceGaps({ batch: (() => { const b = batchOf(); Object.defineProperty(b, "historyGaps", { get() { throw new Error("x"); } }); return b; })(), source: "pumpfun" }),
    summarizeRunnerEvidenceGaps({ batch: [null], source: "pumpfun" }),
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

// Read-only history pages. Candle buckets start at a midnight, so every interval is aligned there.
const DAY = 19_676 * 86_400;
const INTERVALS = Object.keys(INTERVAL_SECONDS) as Interval[];

/** Row `i` of a history: one per minute and slot, with a known transaction position unless told otherwise. */
function historyRow(i: number, overrides: Partial<EventEnvelope> = {}): EventEnvelope {
  const kind = overrides.kind ?? "trade";
  return {
    id: "h" + i + ":pumpswap:" + kind + ":0", signature: "h" + i, kind, source: "pumpswap", pool: "SYNTHETIC-pool-A",
    slot: 1_000 + i, index: 0, transactionIndex: 0, blockTime: DAY + 60 * i, mint: MINT,
    payload: { price: 1 + (i % 7), baseSize: BigInt(i + 1), quoteSize: BigInt(3 * i + 1), quoteMint: SOL },
    ...overrides,
  };
}

const unpricedPayload = { price: null, baseSize: 5n, quoteMint: "unknown" };

type PageRead = (limit: number, position?: string) => { size: number; total: number; keys: string[]; next: string | undefined };

/** The three store routes as one shape. `keys` are the positions of the page's rows. */
function pageReads(store: FileEventStore): Record<"trades" | "markers" | "candles", PageRead> {
  const events = (page: ReturnType<FileEventStore["tradeHistoryPage"]>) =>
    ({ size: page.items.length, total: page.total, keys: page.items.map((event) => event.id), next: page.nextPosition });
  return {
    trades: (limit, position) => events(store.tradeHistoryPage(MINT, limit, position)),
    markers: (limit, position) => events(store.markerHistoryPage(MINT, limit, position)),
    candles: (limit, position) => {
      const page = store.candleHistoryPage(MINT, "1m", limit, position);
      return { size: page.items.length, total: page.total, keys: page.items.map((candle) => String(candle.time)), next: page.nextPosition };
    },
  };
}

test("history pages: the 500 cap holds and nextPosition ends exactly with the rows", () => {
  assert.equal(MAX_HISTORY_ITEMS, 500);
  for (const count of [1, MAX_HISTORY_ITEMS - 1, MAX_HISTORY_ITEMS, MAX_HISTORY_ITEMS + 1, 2 * MAX_HISTORY_ITEMS]) {
    const store = emptyStore();
    store.append(Array.from({ length: count }, (_, i) => [historyRow(i), historyRow(i, { kind: "liquidity" })]).flat());
    for (const [name, read] of Object.entries(pageReads(store))) {
      const label = name + " of " + count;
      const sizes: number[] = [];
      const seen = new Set<string>();
      let position: string | undefined;
      do {
        // One past the cap must not leak through.
        const page = read(MAX_HISTORY_ITEMS + 1, position);
        assert.equal(page.total, count, label);
        assert.ok(page.size > 0, label + " never offers a position with nothing behind it");
        sizes.push(page.size);
        for (const key of page.keys) seen.add(key);
        position = page.next;
      } while (position !== undefined && sizes.length < 4);
      const full = Math.floor(count / MAX_HISTORY_ITEMS), rest = count % MAX_HISTORY_ITEMS;
      assert.deepEqual(sizes, [...new Array<number>(full).fill(MAX_HISTORY_ITEMS), ...(rest === 0 ? [] : [rest])], label);
      assert.equal(seen.size, count, label + " returns each row once");
    }
  }
});

test("history pages: malformed and foreign positions restart, the last row is exhausted", () => {
  const store = emptyStore();
  const other = "SYNTHETIC-other-mint";
  store.append([0, 1, 2, 3].flatMap((i) => [historyRow(i), historyRow(i, { kind: "liquidity" })]));
  store.append([historyRow(9, { mint: other })]);
  const reads = pageReads(store);
  const foreign = historyRow(9).id;
  const hostile = ["", " ", "NaN", "Infinity", "-1", "-0", "null", "__proto__", "constructor", "h1", "h1:pumpswap:trade:00",
    String(Number.MAX_SAFE_INTEGER), "9".repeat(400), foreign, String(DAY + 1), "0" + DAY, DAY + ".0", " " + DAY];
  for (const [name, read] of Object.entries(reads)) {
    const first = read(2);
    assert.equal(first.size, 2);
    assert.ok(first.next !== undefined);
    for (const position of hostile) assert.deepEqual(read(2, position), first, name + " " + JSON.stringify(position).slice(0, 40));
    const second = read(2, first.next);
    assert.equal(second.size, 2);
    assert.equal(second.next, undefined, name + " is exhausted by its last row");
    // The final row is a valid position with nothing beyond it.
    const end = name === "candles" ? second.keys[0]! : second.keys.at(-1)!;
    assert.deepEqual(read(2, end), { size: 0, total: 4, keys: [], next: undefined }, name);
  }
  // A position from one route never moves another route.
  assert.deepEqual(reads.trades(2, historyRow(2, { kind: "liquidity" }).id), reads.trades(2));
  assert.deepEqual(reads.markers(2, historyRow(2).id), reads.markers(2));
});

test("unpriced trades are counted apart and leave every candle exactly as priced trades alone", () => {
  // Unpriced rows open, close, share and wholly own buckets.
  const rows = Array.from({ length: 240 }, (_, i) => historyRow(i,
    { blockTime: DAY + 25 * i, ...(i % 3 === 0 || (i > 50 && i < 90) ? { payload: unpricedPayload } : {}) }));
  const priced = rows.filter((event) => event.payload !== unpricedPayload);
  const unpriced = rows.length - priced.length;
  assert.ok(unpriced > 80 && priced.length > 80);
  const store = emptyStore();
  store.append(rows);
  for (const reader of [store, reopen(store)]) {
    for (const interval of INTERVALS) {
      const expected = buildCandles(priced.map((event): Trade => ({ timestamp: event.blockTime, ...(event.payload as Omit<Trade, "timestamp">) })), interval);
      const page = reader.candleHistoryPage(MINT, interval, MAX_HISTORY_ITEMS);
      assert.deepEqual(page, { items: expected, total: expected.length, orderingUncertain: false, unpricedTrades: unpriced }, interval);
      assert.equal(page.items.reduce((sum, candle) => sum + candle.trades, 0), priced.length, interval);
      for (const { open, high, low, close } of page.items) {
        for (const price of [open, high, low, close]) assert.ok(Number.isFinite(price) && price > 0);
      }
      // The count is for the whole mint, whichever window is read.
      assert.equal(reader.candleHistoryPage(MINT, interval, 1).unpricedTrades, unpriced);
    }
    assert.equal(reader.tradeHistoryPage(MINT, 1).total, rows.length, "activity keeps every trade");
  }
});

test("only an explicit null price is unpriced: other unusable prices refuse the chart", () => {
  for (const price of [undefined, 0, -0, -1, Number.NaN, Number.POSITIVE_INFINITY, "2", 2n]) {
    const bad = historyRow(1, { payload: { price, baseSize: 1n, quoteSize: 1n, quoteMint: SOL } });
    const index = new HistoryReadIndex([historyRow(0), bad, historyRow(2, { payload: unpricedPayload })]);
    for (const interval of INTERVALS) {
      assert.throws(() => index.candlePage(MINT, interval, 9), { code: "chart-history-unavailable", reason: "invalid-history" }, String(price));
    }
    index.remove(bad);
    index.prepare([MINT]);
    const page = index.candlePage(MINT, "1m", 9);
    assert.equal(page.total, 1);
    assert.equal(page.unpricedTrades, 1);
  }
});

test("orderingUncertain covers the mint on every page, even from one unpriced row", () => {
  const uncertain = historyRow(0, { payload: unpricedPayload });
  delete uncertain.transactionIndex;
  const store = emptyStore();
  store.append([uncertain, ...[1, 2, 3, 4].map((i) => historyRow(i))]);
  store.append([historyRow(5, { mint: "SYNTHETIC-other-mint" })]);
  for (const reader of [store, reopen(store)]) {
    const newest = reader.candleHistoryPage(MINT, "1m", 2);
    const older = reader.candleHistoryPage(MINT, "1m", 2, newest.nextPosition);
    assert.deepEqual(older.items.map((candle) => candle.time), [DAY + 60, DAY + 120]);
    for (const page of [newest, older, reader.candleHistoryPage(MINT, "1m", 2, "bad")]) assert.equal(page.orderingUncertain, true);
    assert.equal(reader.candleHistoryPage("SYNTHETIC-other-mint", "1m", 2).orderingUncertain, false);
  }
  // Supplying the missing position is the only thing that clears it.
  store.append([{ ...uncertain, transactionIndex: 3 }]);
  const cleared = store.candleHistoryPage(MINT, "1m", 2);
  assert.equal(cleared.orderingUncertain, false);
  assert.equal(cleared.unpricedTrades, 1, "the enriched row is still counted once");
});

test("a torn external append marks every history page stale and keeps its rows", () => {
  const store = emptyStore();
  store.append([historyRow(0), historyRow(1), historyRow(0, { kind: "liquidity" })]);
  const reads = () => [
    store.tradeHistoryPage(MINT, 1), store.tradeHistoryPage(undefined, 1), store.markerHistoryPage(MINT, 1),
    store.candleHistoryPage(MINT, "1m", 1), store.candleHistoryPage(MINT, "1m", 1, "bad"),
    store.tradeHistoryPage("SYNTHETIC-unseen", 1), store.candleHistoryPage("SYNTHETIC-unseen", "1m", 1),
  ];
  const fresh = reads();
  for (const page of fresh) assert.equal("stale" in page, false);
  appendFileSync(pathOf(store), "{\"torn\":");
  assert.deepEqual(reads(), fresh.map((page) => ({ ...page, stale: true })));
  // A completed line is observable again, so the mark goes even though that row is malformed.
  appendFileSync(pathOf(store), "1}\n");
  assert.deepEqual(reads(), fresh);
});

test("candles awaiting a rebuild are stale, never a current or an empty chart", () => {
  const index = new HistoryReadIndex();
  index.add(historyRow(0));
  for (const interval of INTERVALS) {
    // On an unprepared index the accepted trade would otherwise read as no trades at all.
    assert.deepEqual(index.candlePage(MINT, interval, 9),
      { items: [], total: 0, orderingUncertain: false, unpricedTrades: 0, stale: true }, interval);
  }
  index.prepare([MINT]);
  const clean = index.candlePage(MINT, "1m", 9);
  assert.equal(clean.total, 1);
  assert.equal("stale" in clean, false);

  // The same minute gets a new close: the retained candle is shown, and marked.
  const late = historyRow(0, { id: "z:pumpswap:trade:0", signature: "z", payload: { price: 9, baseSize: 1n, quoteSize: 9n, quoteMint: SOL } });
  index.add(late);
  assert.deepEqual(index.candlePage(MINT, "1m", 9), { ...clean, stale: true });
  index.prepare(["SYNTHETIC-other-mint"]);
  assert.equal(index.candlePage(MINT, "1m", 9).stale, true, "another mint's rebuild clears nothing here");
  index.prepare([MINT]);
  assert.equal(index.candlePage(MINT, "1m", 9).items[0]!.close, 9);
  assert.equal("stale" in index.candlePage(MINT, "1m", 9), false);
  index.remove(late);
  assert.equal(index.candlePage(MINT, "1m", 9).stale, true, "a removal needs a rebuild too");
  index.prepare([MINT]);
  assert.deepEqual(index.candlePage(MINT, "1m", 9), clean);

  // Rows that change no candle, and rows of another mint, need no rebuild.
  index.add(historyRow(1, { payload: unpricedPayload }));
  index.add(historyRow(2, { mint: "SYNTHETIC-other-mint" }));
  assert.deepEqual(index.candlePage(MINT, "1m", 9), { ...clean, unpricedTrades: 1 });
});
