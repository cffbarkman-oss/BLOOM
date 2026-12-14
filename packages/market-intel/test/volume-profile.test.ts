import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NATIVE_SOL_MINT, UNKNOWN_QUOTE_MINT } from "@bark/solana";
import type { MetricEvent } from "../src/metrics.js";
import {
  buildVolumeProfile,
  MAX_VOLUME_PROFILE_BINS,
  type VolumeProfile,
  type VolumeProfileHistogram,
  type VolumeProfileOptions,
  type VolumeProfilePrice,
} from "../src/volume-profile.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER_MINT = "So1aRandomOtherMint11111111111111111111111111";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const ALICE = "Alice1111111111111111111111111111111111111111";
const SOL = { mint: NATIVE_SOL_MINT, decimals: 9 };
const WINDOW = { start: 100, end: 200 };

function trade(id: string, blockTime: number, payload: Record<string, unknown>, extra: Partial<MetricEvent> = {}): MetricEvent {
  return { id, kind: "trade", mint: MINT, blockTime, payload: { quoteMint: NATIVE_SOL_MINT, ...payload }, ...extra };
}

function swap(id: string, blockTime: number, base: bigint, quote: bigint, side?: "buy" | "sell"): MetricEvent {
  return trade(id, blockTime, {
    price: Number(quote) / Number(base), baseSize: base, quoteSize: quote, trader: ALICE,
    ...(side === undefined ? {} : { side }),
  });
}

function price(numerator: bigint, denominator = 1n): VolumeProfilePrice {
  return { numerator, denominator };
}

function profile(events: MetricEvent[], options: Partial<VolumeProfileOptions> = {}): VolumeProfile {
  return buildVolumeProfile(events, MINT, { window: WINDOW, binCount: 3, dustThreshold: 0n, ...options });
}

function histogram(result: VolumeProfile): VolumeProfileHistogram {
  assert.notEqual(result.histogram, null, "expected a histogram, got " + result.status + " " + String(result.reason));
  return result.histogram!;
}

function compare(a: VolumeProfilePrice, b: VolumeProfilePrice): number {
  const left = a.numerator * b.denominator;
  const right = b.numerator * a.denominator;
  return left < right ? -1 : left > right ? 1 : 0;
}

function difference(a: VolumeProfilePrice, b: VolumeProfilePrice): VolumeProfilePrice {
  return { numerator: a.numerator * b.denominator - b.numerator * a.denominator, denominator: a.denominator * b.denominator };
}

/** Seeded linear congruential generator: synthetic data, identical on every run. */
function generator(seed: number): (limit: number) => number {
  let value = seed >>> 0;
  return limit => {
    value = (Math.imul(value, 1_664_525) + 1_013_904_223) >>> 0;
    return value % limit;
  };
}

describe("volume profile", () => {
  test("bins trades by exact price with buy, sell and unknown-side volume", () => {
    const result = profile([
      swap("a", 110, 100n, 100n, "buy"),
      swap("b", 120, 50n, 100n, "sell"),
      swap("c", 130, 30n, 90n, "buy"),
      swap("d", 140, 10n, 40n, "buy"),
      swap("e", 150, 20n, 30n),
    ]);
    assert.equal(result.status, "observed");
    assert.equal(result.reason, null);
    assert.deepEqual(result.quote, SOL);
    assert.deepEqual(result.coverage, {
      inWindow: 5, placed: 5, dust: 0, missingAmount: 0, unknownDenomination: 0,
      otherDenomination: 0, malformed: 0, untimed: 0, duplicates: 0,
    });
    const bins = histogram(result);
    assert.deepEqual(bins.low, price(1n));
    assert.deepEqual(bins.high, price(4n));
    assert.deepEqual(bins.bins.map(bin => [bin.low, bin.high]), [
      [price(1n), price(2n)], [price(2n), price(3n)], [price(3n), price(4n)],
    ]);
    assert.deepEqual(bins.bins.map(bin => bin.tradeIds), [["a", "e"], ["b"], ["c", "d"]]);
    assert.deepEqual(bins.bins[0]!.base, { buy: 100n, sell: 0n, unknownSide: 20n, total: 120n });
    assert.deepEqual(bins.bins[1]!.base, { buy: 0n, sell: 50n, unknownSide: 0n, total: 50n });
    assert.deepEqual(bins.bins[2]!.quote, { buy: 130n, sell: 0n, unknownSide: 0n, total: 130n });
    assert.deepEqual(bins.bins[2]!.trades, { buy: 2, sell: 0, unknownSide: 0, total: 2 });
    assert.deepEqual(bins.pointOfControl, { bin: 0, tiedBins: [0], base: 120n });
    assert.deepEqual(bins.base, { buy: 140n, sell: 50n, unknownSide: 20n, total: 210n });
    assert.deepEqual(bins.quote, { buy: 230n, sell: 100n, unknownSide: 30n, total: 360n });
    assert.deepEqual(bins.trades, { buy: 3, sell: 1, unknownSide: 1, total: 5 });
    assert.equal(bins.firstTradeAt, 110);
    assert.equal(bins.lastTradeAt, 150);
  });

  test("bounds are exact fractions; a price on a bound opens the upper bin", () => {
    const thirds = profile([
      swap("low", 110, 3n, 1n, "buy"),
      swap("bound", 120, 9n, 4n, "buy"),
      swap("high", 130, 3n, 2n, "sell"),
      swap("high-unreduced", 140, 6n, 4n, "sell"),
    ]);
    const bins = histogram(thirds);
    assert.deepEqual(bins.bins.map(bin => [bin.low, bin.high]), [
      [price(1n, 3n), price(4n, 9n)], [price(4n, 9n), price(5n, 9n)], [price(5n, 9n), price(2n, 3n)],
    ]);
    assert.deepEqual(bins.bins.map(bin => bin.tradeIds), [["low"], ["bound"], ["high", "high-unreduced"]]);

    // Floating point puts 2/3 below the middle bound of [1/3, 1]; the exact bound does not.
    const middle = histogram(profile([
      swap("third", 110, 3n, 1n), swap("two-thirds", 120, 3n, 2n), swap("one", 130, 1n, 1n),
    ], { binCount: 2 }));
    assert.equal(Math.floor(2 * (2 / 3 - 1 / 3) / (1 - 1 / 3)), 0);
    assert.deepEqual(middle.bins[1]!.low, price(2n, 3n));
    assert.deepEqual(middle.bins.map(bin => bin.tradeIds), [["third"], ["two-thirds", "one"]]);
  });

  test("seeded synthetic trades keep every bin invariant", () => {
    const next = generator(20_261_214);
    for (let round = 0; round < 25; round += 1) {
      const events: MetricEvent[] = [];
      const count = 1 + next(80);
      for (let i = 0; i < count; i += 1) {
        const base = 1n + BigInt(next(1_000_000)) * BigInt(1 + next(1_000));
        const quote = BigInt(next(1_000_000_000));
        const side = (["buy", "sell", undefined] as const)[next(3)];
        events.push(swap("t" + round + "-" + i, 100 + next(100), base, quote, side));
      }
      const binCount = 1 + next(60);
      const result = profile(events, { binCount });
      const bins = histogram(result);
      assert.equal(result.status, "observed");
      assert.equal(result.coverage.placed, count);
      const flat = compare(bins.low, bins.high) === 0;
      assert.equal(bins.bins.length, flat ? 1 : binCount);
      assert.deepEqual(bins.bins[0]!.low, bins.low);
      assert.deepEqual(bins.bins[bins.bins.length - 1]!.high, bins.high);
      const width = difference(bins.bins[0]!.high, bins.bins[0]!.low);
      bins.bins.forEach((bin, at) => {
        if (at > 0) assert.deepEqual(bin.low, bins.bins[at - 1]!.high);
        assert.equal(compare(difference(bin.high, bin.low), width), 0, "equal-width bins");
        assert.ok(bin.base.total <= bins.pointOfControl.base);
        assert.equal(bin.base.total === bins.pointOfControl.base, bins.pointOfControl.tiedBins.includes(at));
      });
      const placedIn: Record<string, number> = {};
      bins.bins.forEach((bin, at) => bin.tradeIds.forEach(id => { placedIn[id] = at; }));
      assert.equal(Object.keys(placedIn).length, count, "each trade placed exactly once");
      let base = 0n;
      let quote = 0n;
      for (const event of events) {
        const payload = event.payload as { baseSize: bigint; quoteSize: bigint };
        base += payload.baseSize;
        quote += payload.quoteSize;
        const own = price(payload.quoteSize, payload.baseSize);
        const at = placedIn[event.id]!;
        const bin = bins.bins[at]!;
        assert.ok(compare(bin.low, own) <= 0, "price at or above its bin's lower bound");
        assert.ok(at === bins.bins.length - 1 ? compare(own, bin.high) <= 0 : compare(own, bin.high) < 0,
          "price below its bin's upper bound (last bin inclusive)");
      }
      assert.equal(bins.base.total, base);
      assert.equal(bins.quote.total, quote);
      assert.equal(bins.bins.reduce((sum, bin) => sum + bin.quote.total, 0n), quote);
      assert.equal(bins.bins.reduce((sum, bin) => sum + bin.trades.total, 0), count);
      for (const split of [bins.base, bins.quote]) assert.equal(split.buy + split.sell + split.unknownSide, split.total);
    }
  });

  test("an empty window is unavailable, never a flat profile of zeros", () => {
    const empty = profile([]);
    assert.equal(empty.status, "unavailable");
    assert.equal(empty.reason, "no-trades");
    assert.equal(empty.histogram, null);
    assert.equal(empty.quote, null);

    const outside = profile([swap("before", 99, 10n, 10n, "buy"), swap("at-end", 200, 10n, 10n, "buy")]);
    assert.equal(outside.reason, "no-trades");
    assert.equal(outside.coverage.inWindow, 0);

    const edges = profile([swap("at-start", 100, 10n, 10n, "buy"), swap("at-end", 200, 10n, 20n, "buy")]);
    assert.deepEqual(histogram(edges).bins.flatMap(bin => bin.tradeIds), ["at-start"]);
  });

  test("dust is left out so an absurd one-unit trade cannot stretch the range", () => {
    const events = [
      swap("real-1", 110, 1_000n, 1_000n, "buy"),
      swap("real-2", 120, 1_000n, 2_000n, "sell"),
      swap("dust", 130, 1n, 1_000_000n, "buy"),
    ];
    const guarded = profile(events, { dustThreshold: 10n });
    assert.equal(guarded.status, "observed");
    assert.equal(guarded.coverage.dust, 1);
    assert.equal(guarded.coverage.placed, 2);
    assert.deepEqual(histogram(guarded).high, price(2n));
    assert.equal(histogram(guarded).base.total, 2_000n);

    const open = profile(events, { dustThreshold: 0n });
    assert.deepEqual(histogram(open).high, price(1_000_000n));
    assert.deepEqual(histogram(open).bins.map(bin => bin.tradeIds), [["real-1", "real-2"], [], ["dust"]]);

    const zero = profile([swap("zero-base", 110, 0n, 5n, "buy")], { dustThreshold: 0n });
    assert.equal(zero.reason, "no-placeable-trades");
    assert.equal(zero.coverage.dust, 1);
  });

  test("missing amounts and unknown quote assets make the profile partial", () => {
    const result = profile([
      swap("ok", 110, 10n, 20n, "buy"),
      trade("no-quote-amount", 120, { price: 2, baseSize: 10n, side: "buy" }),
      trade("no-base-amount", 125, { price: 2, quoteSize: 10n, side: "sell" }),
      trade("unpriced", 130, { price: null, baseSize: 10n, quoteSize: 20n, quoteMint: UNKNOWN_QUOTE_MINT }),
      trade("no-quote-mint", 140, { price: 2, baseSize: 10n, quoteSize: 20n, quoteMint: undefined }),
    ]);
    assert.equal(result.status, "partial");
    assert.equal(result.reason, null);
    assert.deepEqual(result.coverage, {
      inWindow: 5, placed: 1, dust: 0, missingAmount: 2, unknownDenomination: 2,
      otherDenomination: 0, malformed: 0, untimed: 0, duplicates: 0,
    });
    assert.deepEqual(histogram(result).bins.flatMap(bin => bin.tradeIds), ["ok"]);

    const none = profile([trade("no-quote-amount", 120, { price: 2, baseSize: 10n })]);
    assert.equal(none.status, "unavailable");
    assert.equal(none.reason, "no-placeable-trades");
    assert.equal(none.quote, null);
    assert.equal(none.histogram, null);
  });

  test("a row without a usable time may belong to any window", () => {
    const events = [swap("ok", 110, 10n, 20n, "buy"), swap("untimed", Number.NaN, 10n, 20n, "buy"), swap("zero-time", 0, 1n, 1n)];
    const result = profile(events);
    assert.equal(result.status, "partial");
    assert.equal(result.coverage.untimed, 2);
    assert.equal(result.coverage.inWindow, 1);

    const later = profile(events, { window: { start: 500, end: 600 } });
    assert.equal(later.reason, "no-placeable-trades");
  });

  test("malformed rows are counted, never placed; transfers and other mints are ignored", () => {
    const result = profile([
      swap("ok", 110, 10n, 20n, "buy"),
      trade("negative", 111, { baseSize: -1n, quoteSize: 5n }),
      trade("number-amount", 112, { baseSize: 10, quoteSize: 5n }),
      trade("null-amount", 113, { baseSize: 10n, quoteSize: null }),
      trade("bad-side", 114, { baseSize: 10n, quoteSize: 5n, side: "short" }),
      trade("object-side", 114, { baseSize: 10n, quoteSize: 5n, side: Object.create(null) }),
      { id: "no-payload", kind: "trade", mint: MINT, blockTime: 115, payload: null },
      trade("", 116, { baseSize: 10n, quoteSize: 5n }),
      { id: "self-transfer", kind: "transfer", mint: MINT, blockTime: 117, payload: { from: ALICE, to: ALICE, amount: 1_000_000n } },
      trade("other-mint", 118, { baseSize: 10n, quoteSize: 5_000n }, { mint: OTHER_MINT }),
    ]);
    assert.equal(result.status, "partial");
    assert.equal(result.coverage.malformed, 7);
    assert.equal(result.coverage.inWindow, 8);
    assert.equal(result.coverage.placed, 1);
    assert.deepEqual(histogram(result).base, { buy: 10n, sell: 0n, unknownSide: 0n, total: 10n });
  });

  test("a self-matched round trip is recorded volume on both sides, not judged", () => {
    const signature = { signature: "roundtrip", slot: 7 };
    const bins = histogram(profile([
      { ...swap("leg-buy", 110, 50n, 100n, "buy"), ...signature, index: 0 },
      { ...swap("leg-sell", 110, 50n, 100n, "sell"), ...signature, index: 1 },
    ]));
    assert.deepEqual(bins.base, { buy: 50n, sell: 50n, unknownSide: 0n, total: 100n });
    assert.deepEqual(bins.bins.map(bin => bin.tradeIds), [["leg-buy", "leg-sell"]]);
  });

  test("quote assets never share a price axis unless one is requested", () => {
    const events = [
      swap("sol", 110, 10n, 20n, "buy"),
      trade("usdc", 120, { price: 3, baseSize: 10n, quoteSize: 30n, quoteMint: USDC, quoteDecimals: 6, side: "buy" }),
    ];
    const mixed = profile(events);
    assert.equal(mixed.status, "unavailable");
    assert.equal(mixed.reason, "mixed-denomination");
    assert.equal(mixed.quote, null);
    assert.equal(mixed.histogram, null);

    const sol = profile(events, { quote: SOL });
    assert.equal(sol.status, "observed");
    assert.equal(sol.coverage.otherDenomination, 1);
    assert.deepEqual(sol.quote, SOL);
    assert.deepEqual(histogram(sol).bins.flatMap(bin => bin.tradeIds), ["sol"]);

    const usdcOnly = profile([events[0]!], { quote: { mint: USDC, decimals: 6 } });
    assert.equal(usdcOnly.reason, "no-placeable-trades");
    assert.deepEqual(usdcOnly.quote, { mint: USDC, decimals: 6 });
  });

  test("one shared price makes one bin whatever the bin count", () => {
    const bins = histogram(profile([swap("a", 110, 10n, 20n, "buy"), swap("b", 120, 5n, 10n, "sell")], { binCount: 50 }));
    assert.equal(bins.bins.length, 1);
    assert.deepEqual(bins.bins[0]!.low, price(2n));
    assert.deepEqual(bins.bins[0]!.high, price(2n));
    assert.deepEqual(bins.pointOfControl, { bin: 0, tiedBins: [0], base: 15n });
  });

  test("a shared maximum names the lowest bin and lists every tie", () => {
    const bins = histogram(profile([
      swap("low", 110, 100n, 100n, "buy"),
      swap("mid", 120, 10n, 20n, "sell"),
      swap("high", 130, 100n, 300n, "buy"),
    ]));
    assert.deepEqual(bins.pointOfControl, { bin: 0, tiedBins: [0, 2], base: 100n });
  });

  test("a replayed id counts once; a conflicting one makes the profile unavailable", () => {
    const original = swap("a", 110, 10n, 20n, "buy");
    const replayed = profile([original, swap("b", 120, 10n, 30n, "sell"), { ...original, payload: { ...(original.payload as object) } }]);
    assert.equal(replayed.status, "observed");
    assert.equal(replayed.coverage.duplicates, 1);
    assert.equal(histogram(replayed).base.total, 20n);

    const conflicting = profile([original, swap("a", 110, 10_000n, 20n, "buy")]);
    assert.equal(conflicting.status, "unavailable");
    assert.equal(conflicting.reason, "conflicting-occurrence");
    assert.equal(conflicting.histogram, null);
  });

  test("floating price field ignored; amounts above 2^53 stay exact", () => {
    const large = 1_000_000_000_000_000_001n;
    const bins = histogram(profile([
      trade("lying-price", 110, { price: 999, baseSize: 10n, quoteSize: 10n, side: "buy" }),
      trade("nan-price", 120, { price: Number.NaN, baseSize: 10n, quoteSize: 20n, side: "buy" }),
      trade("large", 130, { price: 3, baseSize: large, quoteSize: 3n * large, side: "sell" }),
    ]));
    assert.deepEqual(bins.low, price(1n));
    assert.deepEqual(bins.high, price(3n));
    assert.deepEqual(bins.bins.map(bin => bin.tradeIds), [["lying-price"], ["nan-price"], ["large"]]);
    assert.equal(bins.quote.sell, 3n * large);
  });

  test("the result ignores input order and leaves the input untouched", () => {
    const events = [
      swap("c", 130, 30n, 90n, "buy"), swap("a", 110, 100n, 100n, "buy"), swap("b", 110, 50n, 60n, "sell"),
      trade("gap", 120, { baseSize: 10n }),
    ];
    const before = structuredClone(events);
    const forward = profile(events);
    assert.deepEqual(events, before);
    assert.deepEqual(profile([...events].reverse()), forward);
    assert.deepEqual(histogram(forward).bins[0]!.tradeIds, ["a", "b"]);
  });

  test("invalid options are rejected", () => {
    const one = [swap("a", 110, 10n, 20n, "buy")];
    for (const binCount of [0, -1, 1.5, Number.NaN, MAX_VOLUME_PROFILE_BINS + 1]) {
      assert.throws(() => profile(one, { binCount }), RangeError);
    }
    assert.doesNotThrow(() => profile(one, { binCount: MAX_VOLUME_PROFILE_BINS }));
    assert.throws(() => profile(one, { dustThreshold: -1n }), RangeError);
    assert.throws(() => profile(one, { dustThreshold: 0 as unknown as bigint }), RangeError);
    for (const window of [{ start: 200, end: 200 }, { start: -1, end: 10 }, { start: 0.5, end: 10 }, { start: 0, end: Infinity }]) {
      assert.throws(() => profile(one, { window }), RangeError);
    }
    for (const quote of [{ mint: UNKNOWN_QUOTE_MINT, decimals: null }, { mint: NATIVE_SOL_MINT, decimals: 6 }, null]) {
      assert.throws(() => profile(one, { quote: quote as VolumeProfileOptions["quote"] }), RangeError);
    }
    assert.throws(() => buildVolumeProfile(one, "", { window: WINDOW, binCount: 3, dustThreshold: 0n }), TypeError);
  });
});
