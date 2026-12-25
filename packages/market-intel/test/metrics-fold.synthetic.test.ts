/** The running fold must give exactly what one derivation over the same rows gives.
 *
 * `referenceMetrics` below is the derivation that shipped before the fold existed (trunk 2b46d035),
 * copied unchanged but for a frontier marker comment, as an independent oracle: filter, sort once,
 * reduce once. All rows are synthetic. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { compareEvents, type EventOrderKey } from "@bark/stream";
import { denominationKey, NATIVE_SOL_MINT, quoteDenomination, UNKNOWN_QUOTE_MINT, type Denomination } from "@bark/solana";
import { analyseConcentration } from "../src/holders.js";
import { deriveTokenMetrics, TokenMetricsFold, type MetricEvent, type QuoteMetrics, type TokenMetrics } from "../src/metrics.js";

const MINT = "synthetic-fold-mint";

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Unknown or invalid optional ordinals are deterministic fallback keys only. */
function replayKey(event: MetricEvent): EventOrderKey {
  return {
    ...event, kind: "trade", slot: isOrdinal(event.slot) ? event.slot : Infinity,
    transactionIndex: isOrdinal(event.transactionIndex) ? event.transactionIndex : undefined,
    index: isOrdinal(event.index) ? event.index : undefined,
    signature: typeof event.signature === "string" && event.signature.length > 0 ? event.signature : undefined,
  };
}

function compareReplay(a: MetricEvent, b: MetricEvent): number {
  return compareEvents(replayKey(a), replayKey(b))
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** True only when the supplied chain metadata establishes a strictly earlier occurrence. */
function knownBefore(a: MetricEvent, b: MetricEvent): boolean {
  if (!isOrdinal(a.slot) || !isOrdinal(b.slot)) return false;
  if (a.slot !== b.slot) return a.slot < b.slot;
  if (isOrdinal(a.transactionIndex) && isOrdinal(b.transactionIndex)) {
    if (a.transactionIndex !== b.transactionIndex) return a.transactionIndex < b.transactionIndex;
  } else if (isOrdinal(a.transactionIndex) || isOrdinal(b.transactionIndex)) return false;
  return typeof a.signature === "string" && a.signature.length > 0 && a.signature === b.signature
    && typeof a.source === "string" && a.source.length > 0 && a.source === b.source
    && isOrdinal(a.index) && isOrdinal(b.index) && a.index < b.index;
}

/** Validate the known subsequence as well as equal-time ties: a legacy row may sit between
 * contradictory chain observations in timestamp order. */
function uncertainOrder(ordered: readonly MetricEvent[]): boolean {
  let lastKnown: MetricEvent | undefined;
  return ordered.some((event, index) => {
    if (isOrdinal(event.slot)) {
      if (lastKnown !== undefined && !knownBefore(lastKnown, event)) return true;
      lastKnown = event;
    }
    const previous = ordered[index - 1];
    return previous !== undefined && previous.blockTime === event.blockTime
      && !knownBefore(previous, event);
  });
}

interface UsablePayload {
  // Explicitly unpriced, unknown-quote observations still establish activity.
  price: number | null;
  baseSize?: bigint;
  quoteSize?: bigint;
  quoteMint?: unknown;
  quoteDecimals?: unknown;
  trader?: string;
  side?: "buy" | "sell";
}

function usablePayload(trade: MetricEvent): UsablePayload | null {
  const payload = trade.payload as Partial<UsablePayload> | undefined | null;
  if (!Number.isFinite(trade.blockTime) || trade.blockTime <= 0
    || typeof payload !== "object" || payload === null
    || (!(payload.price === null && payload.quoteMint === UNKNOWN_QUOTE_MINT)
      && (typeof payload.price !== "number" || !Number.isFinite(payload.price) || payload.price < 0))
    || (payload.baseSize !== undefined && (typeof payload.baseSize !== "bigint" || payload.baseSize < 0n))
    || (payload.quoteSize !== undefined && (typeof payload.quoteSize !== "bigint" || payload.quoteSize < 0n))
    || (payload.trader !== undefined && (typeof payload.trader !== "string" || payload.trader.length === 0))
    || (payload.side !== undefined && payload.side !== "buy" && payload.side !== "sell")) return null;
  return payload as UsablePayload;
}

type PriceRange = { open: number; last: number; high: number; low: number };

function referenceMetrics(events: readonly MetricEvent[], mint: string): TokenMetrics {
  const trades = events.filter((event) => event.kind === "trade" && event.mint === mint);
  const usable = trades.flatMap(trade => {
    const payload = usablePayload(trade);
    return payload === null ? [] : [{ trade, payload }];
  });
  // The read-side range describes event time, as do the observed time extrema.
  // Chain metadata breaks same-time ties; inconsistent chain/time evidence or
  // unestablished same-time order makes the displayed endpoints provisional.
  usable.sort((a, b) => a.trade.blockTime - b.trade.blockTime || compareReplay(a.trade, b.trade));
  const orderUnknown = uncertainOrder(usable.map(({ trade }) => trade));
  const netByTrader = new Map<string, bigint>();
  const traders = new Set<string>();
  let buys = 0;
  let sells = 0;
  const quotes = new Map<string, {
    denomination: Denomination; trades: number; volume: bigint | null;
    price: PriceRange;
  }>();
  let unknownQuoteTrades = 0;
  let unattributed = 0;
  let amountIncomplete = 0;
  const malformed = trades.length - usable.length;
  let incompleteBalance = false;
  let firstTradeAt: number | null = null;
  let lastTradeAt: number | null = null;

  for (const { trade, payload } of usable) {
    const missingAmount = payload.baseSize === undefined || payload.quoteSize === undefined;
    if (missingAmount) amountIncomplete += 1;
    if (missingAmount || payload.trader === undefined || payload.side === undefined) unattributed += 1;
    const denomination = quoteDenomination(payload.quoteMint, payload.quoteDecimals);
    const key = denominationKey(denomination);
    if (key === null || payload.price === null) {
      // Keep the activity count but do not invent monetary evidence.
      unknownQuoteTrades += 1;
    } else {
      const quote = payload.quoteSize ?? null;
      const group = quotes.get(key);
      if (group === undefined) {
        quotes.set(key, { denomination, trades: 1, volume: quote,
          price: { open: payload.price, last: payload.price, high: payload.price, low: payload.price } });
      } else {
        group.trades += 1;
        group.volume = group.volume === null || quote === null ? null : group.volume + quote;
        group.price.last = payload.price;
        group.price.high = Math.max(group.price.high, payload.price);
        group.price.low = Math.min(group.price.low, payload.price);
      }
    }
    firstTradeAt = firstTradeAt === null ? trade.blockTime : Math.min(firstTradeAt, trade.blockTime);
    lastTradeAt = lastTradeAt === null ? trade.blockTime : Math.max(lastTradeAt, trade.blockTime);

    if (payload.side === "buy") buys += 1;
    if (payload.side === "sell") sells += 1;
    if (payload.trader !== undefined && payload.side !== undefined) {
      traders.add(payload.trader);
      if (payload.baseSize === undefined) {
        // Net base holdings of an attributed trader cannot be reconstructed from a
        // price-only leg. Mark the concentration unavailable rather than imputing zero.
        incompleteBalance = true;
      } else {
        const size = payload.side === "buy" ? payload.baseSize : -payload.baseSize;
        netByTrader.set(payload.trader, (netByTrader.get(payload.trader) ?? 0n) + size);
      }
    }
  }

  const attributed = trades.length - unattributed - malformed;
  const holders = [...netByTrader.entries()]
    .filter(([, amount]) => amount > 0n)
    .map(([owner, amount]) => ({ owner, amount }));

  const observed = holders.reduce((sum, holder) => sum + holder.amount, 0n);
  const concentration = holders.length === 0 || incompleteBalance
    ? null
    : analyseConcentration(holders, observed, { topCuts: [1, 5, 10] });

  const byQuote: QuoteMetrics[] = [...quotes.entries()]
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([, group]) => ({
      ...group.denomination, trades: group.trades,
      volume: group.volume === null ? null : { ...group.denomination, amount: group.volume },
      price: group.price,
    }));
  const single = byQuote.length === 1 && unknownQuoteTrades === 0 ? byQuote[0] : undefined;
  const quoteUnavailable = unknownQuoteTrades > 0 ? "unknown-denomination"
    : byQuote.length > 1 ? "mixed-denomination"
      : single === undefined ? "no-trades"
        : single.volume === null ? "missing-amount" : null;

  return {
    mint,
    trades: trades.length,
    buys,
    sells,
    volumeQuote: single?.volume?.amount ?? null,
    quoteDenomination: single === undefined ? null : { mint: single.mint, decimals: single.decimals },
    quoteUnavailable,
    unknownQuoteTrades,
    byQuote,
    attributed,
    unattributed,
    amountIncomplete,
    malformed,
    uniqueTraders: traders.size,
    firstTradeAt,
    lastTradeAt,
    orderUnknown,
    price: single?.price ?? null,
    concentration,
  };
}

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
      assert.equal(outcome(() => fold.result()), outcome(() => referenceMetrics([], MINT)));
      while (rows.length < 120) {
        const batch = Array.from({ length: pick(7) }, (_, i) => syntheticTrade(pick, rows.length + i, shape));
        rows.push(...batch);
        fold.add(batch);
        const expected = outcome(() => referenceMetrics(rows, MINT));
        assert.equal(outcome(() => fold.result()), expected, "seed " + seed + ", rows " + rows.length);
        assert.equal(outcome(() => fold.result()), expected, "a repeated read is the same");
        if (expected.includes('"orderUnknown":true')) uncertain += 1;
        else certain += 1;
      }
      assert.equal(outcome(() => deriveTokenMetrics(rows, MINT)), outcome(() => referenceMetrics(rows, MINT)));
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
      assert.equal(outcome(() => fold.result()), outcome(() => referenceMetrics(rows, MINT)), "round " + round);
    }
    seen[String(fold.result().orderUnknown) as "true" | "false"] += 1;
  }
  assert.ok(seen.true > 50 && seen.false > 50, JSON.stringify(seen));
});

test("synthetic fold: a large late backfill equals the reference, before and after later rows", () => {
  // More late rows than are inserted one at a time; one ambiguous pair decides orderUnknown.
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
      assert.equal(outcome(() => fold.result()), outcome(() => referenceMetrics(rows, MINT)));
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
  assert.equal(outcome(() => fold.result()), outcome(() => referenceMetrics(rows, MINT)));
});
