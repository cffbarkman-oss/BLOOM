/** The running fold must give exactly what deriveTokenMetrics gives over the same rows.
 *
 * deriveTokenMetrics sorts all rows once and reduces them once; it does not use the fold, so it is
 * the oracle here. All rows are synthetic. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NATIVE_SOL_MINT, UNKNOWN_QUOTE_MINT } from "@bark/solana";
import { deriveTokenMetrics, TokenMetricsFold, type MetricEvent, type TokenMetrics } from "../src/metrics.js";

const MINT = "synthetic-fold-mint";

/** Bytes as served: key order included, bigints as decimal strings; a refusal is its message. */
function outcome(run: () => TokenMetrics): string {
  try {
    return JSON.stringify(run(), (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value);
  } catch (error) {
    return "refused: " + (error as Error).message;
  }
}

function random(seed: number): (below: number) => number {
  let state = seed;
  return below => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

type Shape = { odd: number; spread: number; traders: number; legacy: boolean };

/** `odd` in 1000 fields is missing, malformed or contradictory; `spread` seconds of lateness. */
function syntheticTrade(pick: (below: number) => number, i: number, shape: Shape): MetricEvent {
  const odd = () => pick(1000) < shape.odd;
  const time = 1_000 + Math.floor(i / 3) - pick(shape.spread + 1);
  const signature = "synthetic-" + (odd() ? pick(i + 1) : i);
  const index = odd() ? pick(3) : 0;
  const payload: Record<string, unknown> = {
    price: odd() ? [null, -1, NaN, "1", 0][pick(5)] : (1 + pick(50)) / 7,
    baseSize: odd() ? [undefined, -1n, 5][pick(3)] : BigInt(1 + pick(4)) * (pick(9) === 0 ? 10n ** 21n : 1n),
    quoteSize: odd() ? [undefined, -1n][pick(2)] : BigInt(1 + pick(1000)),
    quoteMint: odd() ? [undefined, UNKNOWN_QUOTE_MINT, "synthetic-quote", " "][pick(4)] : NATIVE_SOL_MINT,
    quoteDecimals: odd() ? [undefined, null, 6, 300][pick(4)] : 9,
    trader: odd() ? [undefined, "", " "][pick(3)] : "synthetic-trader-" + pick(shape.traders),
    side: odd() ? [undefined, "hold"][pick(2)] : pick(5) < 3 ? "buy" : "sell",
  };
  return {
    id: shape.legacy ? "synthetic-row-" + i : signature + ":pumpfun:trade:" + index,
    kind: odd() ? "launch" : "trade", mint: odd() ? "synthetic-other" : MINT,
    source: "pumpfun", signature: odd() ? undefined : signature, index,
    slot: odd() ? [undefined, pick(2_000)][pick(2)] : time * 2,
    transactionIndex: odd() ? undefined : i,
    blockTime: odd() ? [0, NaN, time][pick(3)]! : time,
    payload: odd() ? [null, undefined, "x"][pick(3)] : payload,
  };
}

const shapes: Record<string, Shape> = {
  "clean, in order": { odd: 0, spread: 0, traders: 12, legacy: false },
  "clean, late rows": { odd: 0, spread: 40, traders: 12, legacy: false },
  "a few odd fields": { odd: 4, spread: 6, traders: 200, legacy: false },
  "many odd fields": { odd: 80, spread: 20, traders: 5, legacy: true },
};

for (const [name, shape] of Object.entries(shapes)) {
  test("synthetic fold: every read after an add equals the reference - " + name, () => {
    let certain = 0;
    let uncertain = 0;
    for (let seed = 1; seed <= 12; seed += 1) {
      const pick = random(seed);
      const fold = new TokenMetricsFold(MINT);
      const rows: MetricEvent[] = [];
      assert.equal(outcome(() => fold.result()), outcome(() => deriveTokenMetrics([], MINT)));
      while (rows.length < 120) {
        const batch = Array.from({ length: pick(7) }, (_, i) => syntheticTrade(pick, rows.length + i, shape));
        rows.push(...batch);
        fold.add(batch);
        const expected = outcome(() => deriveTokenMetrics(rows, MINT));
        assert.equal(outcome(() => fold.result()), expected, "seed " + seed + ", rows " + rows.length);
        assert.equal(outcome(() => fold.result()), expected, "a repeated read is the same");
        if (expected.includes('"orderUnknown":true')) uncertain += 1;
        else certain += 1;
      }
    }
    assert.ok(certain > 0, "the shape must exercise a certain order");
    assert.ok(name === "clean, in order" || uncertain > 0 || shape.odd === 0, "and an uncertain one");
  });
}

test("synthetic fold: chronology of small row sets, added one at a time in any order", () => {
  const pick = random(11);
  const seen = { true: 0, false: 0 };
  for (let round = 0; round < 1_500; round += 1) {
    const fold = new TokenMetricsFold(MINT);
    const rows: MetricEvent[] = [];
    for (let i = 0; i < 4; i += 1) {
      const signature = "synthetic-" + pick(2);
      const index = pick(3);
      rows.push({
        id: signature + ":pumpfun:trade:" + index, signature, source: "pumpfun", index, kind: "trade", mint: MINT,
        slot: [undefined, 1, 2, 3, 4, 5][pick(6)], transactionIndex: [undefined, 0, 1, 2][pick(4)], blockTime: 1 + pick(4),
        payload: { price: 1 + i, baseSize: 5n, quoteSize: 5n, quoteMint: NATIVE_SOL_MINT, trader: "synthetic-" + i, side: "buy" },
      });
      fold.add(rows.slice(-1));
      assert.equal(outcome(() => fold.result()), outcome(() => deriveTokenMetrics(rows, MINT)), "round " + round);
    }
    seen[String(fold.result().orderUnknown) as "true" | "false"] += 1;
  }
  assert.ok(seen.true > 50 && seen.false > 50, JSON.stringify(seen));
});

test("synthetic fold: a large late backfill equals the reference, before and after later rows", () => {
  // One ambiguous pair decides orderUnknown.
  for (const ambiguous of [false, true]) {
    const pick = random(7);
    const all = Array.from({ length: 1_200 }, (_, i) => syntheticTrade(pick, i, shapes["clean, in order"]!));
    if (ambiguous) all[300] = { ...all[300]!, transactionIndex: undefined };
    const parts = [all.slice(700, 900), all.slice(0, 700).reverse(), all.slice(900)];
    const fold = new TokenMetricsFold(MINT);
    const rows: MetricEvent[] = [];
    for (const part of parts) {
      rows.push(...part);
      fold.add(part);
      assert.equal(outcome(() => fold.result()), outcome(() => deriveTokenMetrics(rows, MINT)));
    }
    assert.equal(fold.result().orderUnknown, ambiguous);
  }
});

test("synthetic fold: equal balances are listed by first trade time, not by arrival", () => {
  const row = (trader: string, blockTime: number): MetricEvent => ({
    id: trader + ":pumpfun:trade:0", signature: trader, source: "pumpfun", index: 0, kind: "trade", mint: MINT,
    slot: blockTime, transactionIndex: 0, blockTime,
    payload: { price: 1, baseSize: 5n, quoteSize: 5n, quoteMint: NATIVE_SOL_MINT, trader, side: "buy" },
  });
  const rows = [row("synthetic-late", 30), row("synthetic-middle", 20), row("synthetic-early", 10)];
  const fold = new TokenMetricsFold(MINT);
  for (const one of rows) { fold.add([one]); fold.result(); }
  assert.deepEqual(fold.result().concentration?.top.map(holder => holder.owner),
    ["synthetic-early", "synthetic-middle", "synthetic-late"]);
  assert.equal(outcome(() => fold.result()), outcome(() => deriveTokenMetrics(rows, MINT)));
});

test("synthetic fold: rows that tie on every ordering key keep their arrival order in a later result", () => {
  const row = (trader: string, baseSize: bigint, blockTime = 10): MetricEvent => ({
    id: "synthetic-tie:pumpfun:trade:0", signature: "synthetic-tie", source: "pumpfun", index: 0, kind: "trade", mint: MINT,
    slot: 1, transactionIndex: 0, blockTime,
    payload: { price: 1, baseSize, quoteSize: 5n, quoteMint: NATIVE_SOL_MINT, trader, side: "buy" },
  });
  const ties = [
    [row("synthetic-a", 1n), row("synthetic-b", 2n), row("synthetic-a", 1n)],
    [row("synthetic-a", 1n, 20), row("synthetic-b", 2n), row("synthetic-a", 1n)],
  ];
  for (const rows of ties) {
    const fold = new TokenMetricsFold(MINT);
    rows.forEach((one, i) => {
      fold.add([one]);
      assert.equal(outcome(() => fold.result()), outcome(() => deriveTokenMetrics(rows.slice(0, i + 1), MINT)));
    });
  }
});
