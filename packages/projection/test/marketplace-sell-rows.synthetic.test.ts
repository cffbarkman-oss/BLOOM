import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ageLiveTapeFreshness, createMarketplaceFillTape, eventId, type EventEnvelope, type LiveTapeGaps, type LiveTapePolicy,
  type MarketplaceFill, type MarketplaceFills, type MarketplaceFillTape, type StreamCommitment,
} from "@bark/stream";
import { marketplaceSellRows, type MarketplaceSellMarket, type MarketplaceSellRow } from "../src/marketplace-sell-rows.js";

/*
 * Synthetic and offline. Hand-built trades go through the real fill tape of @bark/stream. Only the test moves its
 * clock. A reading that no tape gives is a real one with a changed field.
 */
const T0 = 1_790_000_000;
const MAX_AGE_MS = 60_000;
/** Above 2^53, where a JavaScript number loses the last unit. */
const HUGE = 9_007_199_254_740_993n;
const MARKET: MarketplaceSellMarket = { network: "devnet", mint: "mint-a" };
const POOL_MARKET: MarketplaceSellMarket = { ...MARKET, pool: "pool-a" };

interface Spec {
  readonly slot?: number;
  readonly index?: number;
  readonly mint?: string | undefined;
  readonly pool?: string | undefined;
  readonly payload?: Record<string, unknown>;
}
/** A sell of mint-a in pool-a, in the envelope that the indexer emits. */
function trade(signature: string, spec: Spec = {}): EventEnvelope {
  const { slot = 100, index = 0, payload } = spec;
  return {
    id: eventId(signature, index, "pumpfun", "trade"), kind: "trade", source: "pumpfun", slot, index, blockTime: T0 + slot, signature,
    mint: "mint" in spec ? spec.mint : "mint-a", pool: "pool" in spec ? spec.pool : "pool-a",
    payload: { price: 2, baseSize: 10n, quoteSize: 20n, quoteMint: "sol", quoteDecimals: 9, side: "sell", trader: "wallet-a", ...payload },
  } as EventEnvelope;
}

interface Opened {
  readonly tape: MarketplaceFillTape;
  /** Puts trades on the tape. Each of them must be news. */
  add(commitment: StreamCommitment, ...events: readonly EventEnvelope[]): void;
  level(signature: string, level: StreamCommitment, slot?: number): string;
  pass(ms: number): void;
}
function open(policy: Partial<LiveTapePolicy> = {}): Opened {
  let elapsed = 0;
  const tape = createMarketplaceFillTape({
    network: "devnet", maxTrades: 100, maxUnfinalizedSlots: 150, maxSubscribers: 1, maxQueuedUpdates: 10,
    now: () => elapsed, wallNow: () => (T0 + 110) * 1_000 + elapsed, ...policy,
  });
  tape.notice({ kind: "clock", observedSlot: 110 });
  return {
    tape,
    add(commitment, ...events) { for (const event of events) assert.equal(tape.observe({ event, commitment }).status, "applied"); },
    level: (signature, level, slot = 100) => tape.notice({ kind: "status", signature, level, slot, observedSlot: 110 }).status,
    pass(ms) { elapsed += ms; },
  };
}
const read = (tape: MarketplaceFillTape, gaps: LiveTapeGaps = []): MarketplaceFills => tape.fills(MAX_AGE_MS, gaps);
const rowsOf = (tape: MarketplaceFillTape, market = MARKET): readonly MarketplaceSellRow[] => marketplaceSellRows(read(tape), market).rows;
/** "signature side filled finality" for each row, in the order of the list. */
const shown = (tape: MarketplaceFillTape, market = MARKET): readonly string[] =>
  rowsOf(tape, market).map(row => [row.signature, row.side, row.filled, row.finality].join(" "));

/** A real reading of one confirmed sell that completed its order. */
function confirmedReading(): MarketplaceFills {
  const { tape, add } = open();
  add("confirmed", trade("sig-a", { payload: { remainingBaseSize: 0n } }));
  return read(tape);
}
/** The same reading with other values in its only fill. */
function withFill(change: { readonly [field in keyof MarketplaceFill]?: unknown }): MarketplaceFills {
  const reading = confirmedReading();
  return { ...reading, fills: [{ ...reading.fills[0]!, ...change } as MarketplaceFill] };
}
const NOTHING_KNOWN = {
  side: "unknown", baseSize: null, quoteSize: null, quoteMint: null, quoteDecimals: null, remainingBaseSize: null, remainingQuoteSize: null,
};

// ---- Sells, amounts and finality ----

test("a finalized sell becomes a sell row with its exact amounts", () => {
  const { tape, add } = open();
  add("finalized", trade("sig-a", { index: 2, payload: { baseSize: HUGE, quoteSize: HUGE + 2n, remainingBaseSize: 0n } }));
  assert.deepEqual(marketplaceSellRows(read(tape), POOL_MARKET), {
    market: { network: "devnet", mint: "mint-a", pool: "pool-a" }, revision: 1, unknownMarketFills: 0,
    tape: { label: "live", ageMs: 10_000, gapEnd: null },
    rows: [{
      id: "sig-a:pumpfun:trade:2", signature: "sig-a", slot: 100, index: 2, blockTime: T0 + 100, source: "pumpfun",
      mint: "mint-a", pool: "pool-a", side: "sell", filled: "full", finality: "finalized",
      baseSize: HUGE, quoteSize: HUGE + 2n, quoteMint: "sol", quoteDecimals: 9, remainingBaseSize: 0n, remainingQuoteSize: null,
      disputed: false, layout: null, simulated: false,
    }],
  });
});

test("finality follows the fill upwards, and an old status never lowers it again", () => {
  const { tape, add, level } = open();
  add("processed", trade("sig-a"), trade("sig-b"));
  assert.deepEqual(shown(tape), ["sig-b sell unknown processed", "sig-a sell unknown processed"]);
  level("sig-a", "confirmed");
  assert.deepEqual(shown(tape), ["sig-b sell unknown processed", "sig-a sell unknown confirmed"]);
  level("sig-a", "finalized");
  level("sig-a", "processed");
  tape.observe({ event: trade("sig-a"), commitment: "processed" });
  assert.deepEqual(shown(tape), ["sig-b sell unknown processed", "sig-a sell unknown finalized"]);
});

test("rows are newest first and the same after a restart that gets the trades in another order", () => {
  const events = [trade("sig-c", { slot: 102 }), trade("sig-a"), trade("sig-b", { slot: 101, index: 1 }), trade("sig-b", { slot: 101 })];
  const [first, second] = [events, [...events].reverse()].map(order => {
    const { tape, add } = open();
    add("confirmed", ...order);
    return rowsOf(tape);
  });
  assert.deepEqual(first!.map(({ signature, index }) => signature + " " + index), ["sig-c 0", "sig-b 1", "sig-b 0", "sig-a 0"]);
  assert.deepEqual(second, first);
});

test("a rolled-back sell says so until its block is proven again", () => {
  const { tape, add } = open();
  add("confirmed", trade("sig-a", { payload: { remainingBaseSize: 0n } }), trade("sig-b", { slot: 105, payload: { remainingBaseSize: 0n } }));
  tape.rollback({ slot: 104 });
  assert.deepEqual(shown(tape), ["sig-b sell unknown rolled-back", "sig-a sell full confirmed"]);
  assert.equal(rowsOf(tape)[0]!.baseSize, 10n, "the amount says what was undone");
  add("finalized", trade("sig-b", { slot: 106, payload: { remainingBaseSize: 0n } }));
  assert.deepEqual(shown(tape), ["sig-b sell full finalized", "sig-a sell full confirmed"]);
});

test("an evicted sell leaves the rows, and no late copy brings it back", () => {
  const { tape, add } = open({ maxTrades: 2 });
  add("finalized", trade("sig-a"), trade("sig-b", { slot: 101 }), trade("sig-c", { slot: 102 }));
  const kept = ["sig-c sell unknown finalized", "sig-b sell unknown finalized"];
  assert.deepEqual(shown(tape), kept);
  assert.equal(tape.observe({ event: trade("sig-a"), commitment: "finalized" }).status, "ignored");
  assert.deepEqual(shown(tape), kept);
});

// ---- Partial and unknown ----

test("a partial fill stays partial at every level, on a stale tape and after the order completes", () => {
  const { tape, add, level, pass } = open();
  add("processed", trade("sig-a", { payload: { baseSize: 40n, remainingBaseSize: 60n } }));
  const partial = (finality: string): void => {
    const { side, filled, finality: now, baseSize, remainingBaseSize } = rowsOf(tape).at(-1)!;
    assert.deepEqual([side, filled, now, baseSize, remainingBaseSize], ["sell", "partial", finality, 40n, 60n]);
  };
  partial("processed");
  level("sig-a", "confirmed");
  partial("confirmed");
  add("confirmed", trade("sig-b", { slot: 101, payload: { baseSize: 60n, remainingBaseSize: 0n } }));
  assert.deepEqual(shown(tape), ["sig-b sell full confirmed", "sig-a sell partial confirmed"]);
  pass(MAX_AGE_MS);
  partial("stale");
  level("sig-a", "finalized");
  partial("finalized");
});

test("a sell sized in the quote token is partial while it still wants some", () => {
  const { tape, add } = open();
  add("finalized", trade("sig-a", { payload: { remainingQuoteSize: 1n } }), trade("sig-b", { slot: 101, payload: { remainingQuoteSize: 0n } }));
  assert.deepEqual(shown(tape), ["sig-b sell full finalized", "sig-a sell partial finalized"]);
});

test("an unknown rest of the order stays unknown, also when the sell is final", () => {
  const { tape, add } = open();
  add("finalized", trade("sig-a"));
  const [row] = rowsOf(tape);
  assert.deepEqual([row!.filled, row!.finality, row!.remainingBaseSize, row!.remainingQuoteSize], ["unknown", "finalized", null, null]);
});

test("unknown amounts are null, never zero", () => {
  const { tape, add } = open();
  add("finalized", trade("sig-a", { payload: { price: null, quoteSize: undefined, quoteMint: "unknown", quoteDecimals: undefined } }),
    trade("sig-b", { slot: 101, payload: { quoteSize: 0n, layout: "extended-unknown" } }));
  const amounts = rowsOf(tape).map(({ baseSize, quoteSize, quoteMint, quoteDecimals, layout }) => [baseSize, quoteSize, quoteMint, quoteDecimals, layout]);
  assert.deepEqual(amounts, [[10n, 0n, "sol", 9, "extended-unknown"], [10n, null, null, null, null]]);
});

// ---- Buys and unknown sides ----

test("a buy is not labelled sell, at any level or after a rollback", () => {
  const { tape, add } = open();
  const buy = { side: "buy", remainingBaseSize: 0n };
  add("processed", trade("sig-a", { payload: buy }));
  add("confirmed", trade("sig-b", { slot: 101, payload: buy }));
  add("finalized", trade("sig-c", { slot: 102, payload: buy }));
  add("confirmed", trade("sig-d", { slot: 103 }), trade("sig-e", { slot: 105, payload: buy }));
  tape.rollback({ slot: 104 });
  assert.equal(read(tape).fills.length, 5, "the tape holds the buys");
  const view = marketplaceSellRows(read(tape), MARKET);
  assert.deepEqual(view.rows.map(({ signature, side }) => [signature, side]), [["sig-d", "sell"]]);
  assert.equal(view.unknownMarketFills, 0);
});

test("a fill of unknown side is listed as unknown, not as a sell", () => {
  const { tape, add } = open();
  add("finalized", trade("sig-a", { payload: { side: undefined, remainingBaseSize: 5n } }));
  assert.deepEqual(shown(tape), ["sig-a unknown partial finalized"]);
  assert.equal(rowsOf(tape)[0]!.baseSize, 10n, "its amount is known all the same");
});

test("a disputed transaction states no side and no amount, whichever side came in first", () => {
  for (const [side, other] of [["sell", "buy"], ["buy", "sell"]]) {
    const { tape, add } = open();
    add("confirmed", trade("sig-a", { payload: { side, baseSize: 10n, remainingBaseSize: 0n } }));
    assert.equal(rowsOf(tape).length, side === "sell" ? 1 : 0, "before the dispute");
    add("confirmed", trade("sig-a", { payload: { side: other, baseSize: 11n, remainingBaseSize: 0n } }));
    const [row, ...rest] = rowsOf(tape);
    assert.deepEqual(rest, []);
    assert.deepEqual(row, { ...row, ...NOTHING_KNOWN, disputed: true, filled: "unknown", finality: "confirmed", mint: "mint-a" });
  }
});

test("a disputed partial sell stays partial without an amount", () => {
  const { tape, add } = open();
  add("confirmed", trade("sig-a", { payload: { remainingBaseSize: 7n } }), trade("sig-a", { payload: { baseSize: 11n, remainingBaseSize: 7n } }));
  const [row] = rowsOf(tape);
  assert.deepEqual(row, { ...row, ...NOTHING_KNOWN, disputed: true, filled: "partial" });
});

// ---- Other markets ----

test("a sell of another token or another pool is left out", () => {
  const { tape, add } = open();
  add("finalized", trade("sig-a"), trade("sig-b", { slot: 101, mint: "mint-b" }), trade("sig-c", { slot: 102, pool: "pool-b" }),
    trade("sig-d", { slot: 103, mint: "mint-b", pool: undefined }), trade("sig-e", { slot: 104, mint: undefined, pool: "pool-b" }));
  const inPool = marketplaceSellRows(read(tape), POOL_MARKET);
  assert.deepEqual(inPool.rows.map(({ signature }) => signature), ["sig-a"]);
  assert.equal(inPool.unknownMarketFills, 0, "each of the others names another market");
  // Without a pool, every market of the token counts. The fill in pool-b that names no token may be one of them.
  const ofToken = marketplaceSellRows(read(tape), MARKET);
  assert.deepEqual(ofToken.rows.map(({ signature, pool }) => [signature, pool]), [["sig-c", "pool-b"], ["sig-a", "pool-a"]]);
  assert.equal(ofToken.unknownMarketFills, 1);
  assert.equal(ofToken.market.pool, null);
});

test("a fill that does not name its market is counted, not listed, unless it is a buy", () => {
  const { tape, add } = open();
  add("finalized",
    // The pool alone does not say which of its two tokens was sold.
    trade("sig-a", { mint: undefined }), trade("sig-b", { slot: 101, pool: undefined }),
    trade("sig-c", { slot: 102, mint: undefined, pool: undefined, payload: { side: undefined } }),
    trade("sig-d", { slot: 103, mint: undefined, payload: { side: "buy" } }));
  const { rows, unknownMarketFills } = marketplaceSellRows(read(tape), POOL_MARKET);
  assert.deepEqual([rows, unknownMarketFills], [[], 3]);
  assert.deepEqual(shown(tape), ["sig-b sell unknown finalized"], "the token alone is enough when no pool was asked for");
});

test("a reading of another network gives no rows at all, and mainnet is refused", () => {
  const reading = confirmedReading();
  assert.throws(() => marketplaceSellRows(reading, { ...MARKET, network: "localnet" }), /another network/);
  assert.throws(() => marketplaceSellRows({ ...reading, network: "localnet" }, MARKET), /another network/);
  for (const network of ["mainnet-beta", "mainnet", "", undefined]) {
    const unsafe = network as "devnet";
    assert.throws(() => marketplaceSellRows({ ...reading, network: unsafe }, { ...MARKET, network: unsafe }), /only/);
  }
});

test("made-up sells are marked as simulated", () => {
  const { tape, add } = open({ network: "synthetic" });
  add("finalized", trade("sig-a"));
  const reading = read(tape);
  assert.equal(marketplaceSellRows(reading, { ...MARKET, network: "synthetic" }).rows[0]!.simulated, true);
  const unmarked = { ...reading, fills: reading.fills.map(fill => ({ ...fill, simulated: false })) };
  assert.equal(marketplaceSellRows(unmarked, { ...MARKET, network: "synthetic" }).rows[0]!.simulated, true);
  assert.equal(marketplaceSellRows(withFill({ simulated: true }), MARKET).rows[0]!.simulated, true);
});

// ---- Old readings ----

test("a kept reading goes stale with its new age, and only a final sell stays final", () => {
  const { tape, add } = open();
  add("finalized", trade("sig-a", { payload: { remainingBaseSize: 0n } }));
  add("confirmed", trade("sig-b", { slot: 101, payload: { remainingBaseSize: 0n } }), trade("sig-c", { slot: 102, payload: { remainingBaseSize: 3n } }));
  add("processed", trade("sig-d", { slot: 103, payload: { remainingBaseSize: 0n } }));
  const reading = read(tape);
  const after = (ms: number) => marketplaceSellRows({ ...reading, freshness: ageLiveTapeFreshness(reading.freshness, ms) }, MARKET);
  const labels = (ms: number) => after(ms).rows.map(({ signature, filled, finality }) => [signature, filled, finality].join(" "));
  const limit = MAX_AGE_MS - reading.freshness.ageMs!;
  assert.deepEqual(labels(limit), ["sig-d full processed", "sig-c partial confirmed", "sig-b full confirmed", "sig-a full finalized"]);
  assert.deepEqual(labels(limit + 1), ["sig-d unknown stale", "sig-c partial stale", "sig-b unknown stale", "sig-a full finalized"]);
  assert.deepEqual(after(limit + 1).tape, { label: "stale", ageMs: MAX_AGE_MS + 1, gapEnd: null });
});

test("a gap in the feed puts the sells up to its end in doubt, in a new reading and in a kept one", () => {
  const { tape, add } = open();
  const done = { payload: { remainingBaseSize: 0n } };
  add("finalized", trade("sig-a", done));
  add("confirmed", trade("sig-b", { slot: 101, ...done }), trade("sig-c", { slot: 103, payload: { remainingBaseSize: 3n } }));
  add("processed", trade("sig-d", { slot: 104, ...done }));
  const kept = read(tape);
  const before = ["sig-d full processed", "sig-c partial confirmed", "sig-b full confirmed", "sig-a full finalized"];
  const upTo103 = ["sig-d full processed", "sig-c partial stale", "sig-b unknown stale", "sig-a full finalized"];
  const all = ["sig-d unknown stale", "sig-c partial stale", "sig-b unknown stale", "sig-a full finalized"];
  const cases: readonly (readonly [LiveTapeGaps, string, number | "open" | null, readonly string[]])[] = [
    [[], "live", null, before], [[{ from: 90, to: 99 }], "live", null, before], [[{ from: 102, to: 103 }], "partial", 103, upTo103],
    [[{ from: 105, to: null }], "partial", "open", all], ["unknown", "partial", "open", all],
  ];
  for (const [gaps, label, gapEnd, expected] of cases) {
    for (const reading of [read(tape, gaps), { ...kept, freshness: tape.freshness(MAX_AGE_MS, gaps) }]) {
      const view = marketplaceSellRows(reading, MARKET);
      assert.deepEqual([view.tape.label, view.tape.gapEnd], [label, gapEnd]);
      assert.deepEqual(view.rows.map(({ signature, filled, finality }) => [signature, filled, finality].join(" ")), expected);
    }
  }
});

test("the freshness of another revision cannot keep a row live", () => {
  const { tape, add } = open();
  add("confirmed", trade("sig-a"));
  const old = read(tape);
  add("confirmed", trade("sig-b", { slot: 101 }));
  const view = marketplaceSellRows({ ...old, freshness: tape.freshness(MAX_AGE_MS, []) }, MARKET);
  assert.equal(tape.freshness(MAX_AGE_MS, []).label, "live");
  assert.deepEqual(view.tape, { label: "stale", ageMs: null, gapEnd: "open" });
  assert.deepEqual(view.rows.map(({ finality }) => finality), ["stale"]);
});

test("an empty list carries the label of its tape", () => {
  const { tape, add, pass } = open();
  const empty = marketplaceSellRows(read(tape), MARKET);
  assert.deepEqual([empty.rows, empty.tape.label, empty.unknownMarketFills], [[], "empty", 0]);
  // The feed may have missed the only sell.
  const doubtful = marketplaceSellRows(read(tape, "unknown"), MARKET);
  assert.deepEqual([doubtful.rows, doubtful.tape.label], [[], "unknown"]);
  add("confirmed", trade("sig-a", { mint: "mint-b" }));
  assert.deepEqual(marketplaceSellRows(read(tape), MARKET).tape.label, "live");
  pass(MAX_AGE_MS);
  const quiet = marketplaceSellRows(read(tape), MARKET);
  assert.deepEqual([quiet.rows, quiet.tape.label], [[], "stale"]);
});

// ---- Every combination of labels ----

test("no combination of labels makes a row stronger than its fill", () => {
  const sides = ["buy", "sell", "unknown"] as const, parts = ["partial", "full", "unknown"] as const;
  const statuses = ["processed", "confirmed", "finalized", "stale", "rolled-back"] as const;
  const tapes = ["live", "partial", "stale", "empty", "unknown", "awaiting", "rolled-back"] as const;
  const rests = [null, 0n, 1n] as const;
  const base = confirmedReading();
  let listed = 0, full = 0;
  for (const side of sides) for (const filled of parts) for (const status of statuses) for (const label of tapes) {
    for (const disputed of [false, true]) for (const remainingBaseSize of rests) for (const remainingQuoteSize of rests) {
      const fill = { ...base.fills[0]!, side, filled, status, disputed, remainingBaseSize, remainingQuoteSize };
      const { rows } = marketplaceSellRows({ ...base, freshness: { ...base.freshness, label }, fills: [fill] }, MARKET);
      const about = JSON.stringify([side, filled, status, label, disputed, String(remainingBaseSize), String(remainingQuoteSize)]);
      assert.equal(rows.length, side === "buy" && !disputed ? 0 : 1, about);
      const row = rows[0];
      if (row === undefined) continue;
      listed += 1;
      const isOld = label === "stale" || label === "empty" || label === "unknown";
      const wantsMore = remainingBaseSize === 1n || remainingQuoteSize === 1n;
      assert.equal(row.side, side === "sell" && !disputed ? "sell" : "unknown", about);
      assert.equal(row.finality, isOld && (status === "processed" || status === "confirmed") ? "stale" : status, about);
      if (filled === "partial" || wantsMore) assert.equal(row.filled, "partial", about);
      else if (filled === "unknown" || disputed || row.finality === "stale" || row.finality === "rolled-back" ||
        (remainingBaseSize === null && remainingQuoteSize === null)) assert.equal(row.filled, "unknown", about);
      else {
        assert.equal(row.filled, "full", about);
        full += 1;
      }
    }
  }
  // Of 5,670 combinations, 945 are undisputed buys. Full needs an undisputed side that is no buy (2), a landed trade
  // (finalized on 7 tapes, processed or confirmed on 4 each) and a rest that is known to be zero (3).
  assert.deepEqual([listed, full], [5_670 - 945, 2 * (7 + 2 * 4) * 3]);
});

// ---- Hostile and malformed input ----

test("a malformed fill refuses the whole reading", () => {
  const broken: readonly { readonly [field in keyof MarketplaceFill]?: unknown }[] = [
    { id: "sig-b:pumpfun:trade:0" }, { id: "sig-a:0" }, { signature: "" }, { source: "pumpswap" }, { source: 1 }, { index: 1 }, { index: -1 },
    { slot: 1.5 }, { slot: "100" }, { slot: 2 ** 53 }, { blockTime: null }, { blockTime: Infinity }, { mint: undefined }, { mint: "" }, { mint: 1 },
    { pool: undefined }, { pool: "" }, { side: undefined }, { side: "SELL" }, { side: null }, { filled: undefined }, { filled: "filled" },
    { status: undefined }, { status: "final" }, { baseSize: null }, { baseSize: 0n }, { baseSize: -1n }, { baseSize: 10 }, { baseSize: "10" },
    { quoteSize: undefined }, { quoteSize: -1n }, { quoteSize: 20 }, { quoteMint: undefined }, { quoteMint: "" }, { quoteDecimals: undefined },
    { quoteDecimals: -1 }, { quoteDecimals: 256 }, { quoteDecimals: 1.5 }, { remainingBaseSize: undefined }, { remainingBaseSize: -1n },
    { remainingQuoteSize: undefined }, { remainingQuoteSize: 0 }, { disputed: undefined }, { disputed: 1 }, { layout: undefined },
    { layout: "extended" }, { simulated: undefined }, { simulated: "false" },
  ];
  assert.equal(marketplaceSellRows(withFill({}), MARKET).rows.length, 1);
  for (const change of broken) {
    assert.throws(() => marketplaceSellRows(withFill(change), MARKET), /missing or malformed field/, Object.keys(change).join());
  }
  // A broken fill of another market counts too, because the whole reading is then in doubt.
  const good = confirmedReading(), other = withFill({ mint: "mint-b", baseSize: 0n });
  assert.throws(() => marketplaceSellRows({ ...good, fills: [...good.fills, ...other.fills] }, MARKET), /malformed/);
});

test("a malformed reading, freshness or market is refused", () => {
  const reading = confirmedReading();
  const readings: readonly unknown[] = [
    null, undefined, [], { ...reading, fills: undefined }, { ...reading, fills: { length: 0 } }, { ...reading, revision: -1 },
    { ...reading, revision: undefined }, { ...reading, freshness: undefined },
    ...[{ label: "fresh" }, { label: undefined }, { ageMs: -1 }, { ageMs: NaN }, { ageMs: undefined }, { ageMs: "1" }, { revision: undefined },
      { gapEnd: undefined }, { gapEnd: -1 }, { gapEnd: "closed" }]
      .map(change => ({ ...reading, freshness: { ...reading.freshness, ...change } })),
  ];
  for (const each of readings) assert.throws(() => marketplaceSellRows(each as MarketplaceFills, MARKET), /^TypeError: .*(malformed|freshness)/);
  // A hole is a fill that got lost. Skipping it would hide a sell.
  const sparse: unknown[] = [...reading.fills];
  sparse.length = 2;
  for (const fills of [sparse, [null], ["sig-a"]]) {
    assert.throws(() => marketplaceSellRows({ ...reading, fills: fills as MarketplaceFill[] }, MARKET), /must be an object/);
  }
  for (const change of [{ mint: "" }, { mint: undefined }, { mint: null }, { pool: "" }, { pool: 1 }]) {
    assert.throws(() => marketplaceSellRows(reading, { ...MARKET, ...change } as MarketplaceSellMarket), /needs its mint/);
  }
});

test("a fill that is listed twice is refused, so no sell counts twice", () => {
  const reading = confirmedReading();
  assert.throws(() => marketplaceSellRows({ ...reading, fills: [...reading.fills, ...reading.fills] }, MARKET), /twice/);
});

test("every field is read once, and the caller's list cannot answer for its items", () => {
  const reading = confirmedReading();
  let reads = 0;
  const changing = { ...reading.fills[0]! };
  // A second read would turn the sell into a buy.
  Object.defineProperty(changing, "side", { enumerable: true, get: () => (reads++ === 0 ? "sell" : "buy") });
  const { rows } = marketplaceSellRows({ ...reading, fills: [changing] }, MARKET);
  assert.deepEqual([rows.map(({ side }) => side), reads], [["sell"], 1]);

  const lying = [...reading.fills];
  Object.defineProperty(lying, Symbol.iterator, { value: function* () { yield { ...reading.fills[0]!, baseSize: 1n }; } });
  Object.setPrototypeOf(lying, { __proto__: Array.prototype, filter: () => [], map: () => [] });
  assert.deepEqual(marketplaceSellRows({ ...reading, fills: lying }, MARKET).rows.map(({ baseSize }) => baseSize), [10n]);

  let asked = 0;
  const market = { network: "devnet" as const, get mint() { return asked++ === 0 ? "mint-a" : "mint-b"; } };
  const view = marketplaceSellRows(reading, market);
  assert.deepEqual([view.market.mint, view.rows.length, asked], ["mint-a", 1, 1]);
});

test("rows are frozen, detached and without a wallet", () => {
  const { tape, add } = open();
  add("finalized", trade("sig-a", { payload: { trader: "wallet-secret" } }), trade("sig-b", { slot: 101, mint: undefined }));
  const fills = read(tape).fills.map(fill => ({ ...fill, trader: "wallet-secret" }));
  const reading = { ...read(tape), fills };
  const view = marketplaceSellRows(reading, MARKET);
  for (const part of [view, view.market, view.tape, view.rows, ...view.rows]) assert.ok(Object.isFrozen(part));
  Object.assign(fills[0]!, { side: "buy", baseSize: 1n });
  assert.deepEqual(view.rows.map(({ side, baseSize }) => [side, baseSize]), [["sell", 10n]]);
  assert.deepEqual(reading.fills.map(({ signature }) => signature), ["sig-a", "sig-b"], "the order of the input stays");
  const text = JSON.stringify(view, (_, value: unknown) => (typeof value === "bigint" ? String(value) : value));
  assert.ok(text.includes("sig-a") && !text.includes("wallet-secret"));
});
