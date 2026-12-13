import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertBarSeries,
  BAR_IDENTITY_FIELDS,
  barIdentityDifferences,
  barIdentityKey,
  barSlots,
  combineBarSeries,
  MAX_BAR_SLOTS,
  resolveBarIdentity,
  sameBarIdentity,
  type BarIdentity,
  type BarSeries,
} from "../src/bar-identity.js";
import { buildCandles, type Candle, type Trade } from "../src/candles.js";

// Synthetic fixtures: a made-up asset mint and the wrapped-SOL quote mint. No network.
const ASSET = "BarkAsset1111111111111111111111111111111111";
const OTHER_ASSET = "BarkToken1111111111111111111111111111111111";
const WSOL = "So11111111111111111111111111111111111111112";

const IDENTITY: BarIdentity = {
  asset: ASSET,
  venue: "pumpswap",
  quoteMint: WSOL,
  quoteDecimals: 9,
  interval: "1m",
  dataVersion: "trades@3",
};

function trade(timestamp: number, price: number, base = 10n, quote = 100n): Trade {
  return { timestamp, price, baseSize: base, quoteSize: quote, quoteMint: WSOL, quoteDecimals: 9 };
}

function series(trades: Trade[], identity: BarIdentity = IDENTITY): BarSeries {
  return { identity, bars: buildCandles(trades, identity.interval) };
}

test("a fully reported identity resolves to a frozen canonical identity with a stable key", () => {
  const resolved = resolveBarIdentity({ ...IDENTITY });
  assert.equal(resolved.status, "available");
  if (resolved.status !== "available") return;
  assert.deepEqual(resolved.identity, IDENTITY);
  assert.ok(Object.isFrozen(resolved.identity));
  assert.equal(
    barIdentityKey(resolved.identity),
    "bar-identity/v1|" + ASSET + "|pumpswap|" + WSOL + "|9|1m|trades@3",
  );
  // Key order does not depend on property order.
  const reordered: BarIdentity = {
    dataVersion: "trades@3",
    interval: "1m",
    quoteDecimals: 9,
    quoteMint: WSOL,
    venue: "pumpswap",
    asset: ASSET,
  };
  assert.equal(barIdentityKey(reordered), barIdentityKey(IDENTITY));
  assert.ok(sameBarIdentity(reordered, IDENTITY));
});

test("a missing identity part is unavailable, never defaulted", async (t) => {
  await t.test("each missing field is listed in field order", () => {
    for (const field of BAR_IDENTITY_FIELDS) {
      for (const absent of [undefined, null]) {
        const input = { ...IDENTITY, [field]: absent };
        assert.deepEqual(resolveBarIdentity(input), { status: "unavailable", missing: [field] });
      }
    }
    assert.deepEqual(resolveBarIdentity({}), { status: "unavailable", missing: [...BAR_IDENTITY_FIELDS] });
  });
  await t.test("unknown quote precision is not assumed from the quote mint", () => {
    const { quoteDecimals: _omitted, ...rest } = IDENTITY;
    assert.deepEqual(resolveBarIdentity(rest), { status: "unavailable", missing: ["quoteDecimals"] });
  });
  await t.test("present parts are still validated when others are missing", () => {
    assert.throws(() => resolveBarIdentity({ asset: "not-a-mint" }), /asset must be a base58/);
    assert.throws(() => resolveBarIdentity({ asset: WSOL, quoteMint: WSOL }), /must differ/);
  });
});

test("invalid identity parts are refused", () => {
  const bad: [keyof BarIdentity, unknown, RegExp][] = [
    ["asset", "", /asset/],
    ["asset", "0OIl111111111111111111111111111111", /asset/],
    ["asset", "short", /asset/],
    ["quoteMint", "synthetic-quote", /quoteMint/],
    ["quoteMint", 7, /quoteMint/],
    ["venue", "PumpSwap", /venue/],
    ["venue", "pump|swap", /venue/],
    ["venue", "-pumpswap", /venue/],
    ["venue", "a".repeat(33), /venue/],
    ["quoteDecimals", -1, /quoteDecimals/],
    ["quoteDecimals", 256, /quoteDecimals/],
    ["quoteDecimals", 6.5, /quoteDecimals/],
    ["quoteDecimals", "9", /quoteDecimals/],
    ["interval", "7m", /interval/],
    ["interval", "toString", /interval/],
    ["dataVersion", "", /dataVersion/],
    ["dataVersion", "v1|v2", /dataVersion/],
    ["dataVersion", "v".repeat(65), /dataVersion/],
  ];
  for (const [field, value, pattern] of bad) {
    const input = { ...IDENTITY, [field]: value } as BarIdentity;
    assert.throws(() => resolveBarIdentity(input), pattern, field + "=" + String(value));
    assert.throws(() => barIdentityKey(input), pattern, field + "=" + String(value));
    assert.throws(() => barIdentityDifferences(input, IDENTITY), pattern);
  }
  assert.throws(() => barIdentityKey({ ...IDENTITY, asset: WSOL }), /must differ/);
  assert.throws(() => resolveBarIdentity(null as never), /object/);
});

test("identities that differ in any one field are different series", () => {
  const variants: [keyof BarIdentity, BarIdentity][] = [
    ["asset", { ...IDENTITY, asset: OTHER_ASSET }],
    ["venue", { ...IDENTITY, venue: "raydium-launchlab" }],
    ["quoteMint", { ...IDENTITY, quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }],
    ["quoteDecimals", { ...IDENTITY, quoteDecimals: 6 }],
    ["interval", { ...IDENTITY, interval: "5m" }],
    ["dataVersion", { ...IDENTITY, dataVersion: "trades@4" }],
  ];
  const keys = [barIdentityKey(IDENTITY)];
  for (const [field, variant] of variants) {
    assert.deepEqual(barIdentityDifferences(IDENTITY, variant), [field]);
    assert.equal(sameBarIdentity(IDENTITY, variant), false);
    keys.push(barIdentityKey(variant));
  }
  keys.forEach((key, i) => assert.ok(!keys.slice(i + 1).includes(key), key));
  assert.deepEqual(
    barIdentityDifferences(IDENTITY, { ...IDENTITY, venue: "meteora-dbc", dataVersion: "v9" }),
    ["venue", "dataVersion"],
  );
});

test("bars from different sources are never merged by accident", async (t) => {
  const early = series([trade(100, 1), trade(200, 2)]);
  await t.test("another venue's bars for the same buckets are refused, not summed", () => {
    const otherVenue = series([trade(200, 5, 999n, 999n)], { ...IDENTITY, venue: "raydium-launchlab" });
    assert.deepEqual(combineBarSeries(early, otherVenue), {
      status: "refused",
      reason: "identity-mismatch",
      fields: ["venue"],
    });
  });
  await t.test("another data version is refused even when the bars are identical", () => {
    const rebuilt = { identity: { ...IDENTITY, dataVersion: "trades@4" }, bars: early.bars };
    assert.deepEqual(combineBarSeries(early, rebuilt), {
      status: "refused",
      reason: "identity-mismatch",
      fields: ["dataVersion"],
    });
  });
  await t.test("a conflicting bar under the same identity is refused with its bucket time", () => {
    const conflicting = series([trade(200, 2.5), trade(300, 3)]);
    assert.deepEqual(combineBarSeries(early, conflicting), {
      status: "refused",
      reason: "conflicting-bars",
      times: [180],
    });
    const moreVolume = series([trade(200, 2, 11n, 100n)]);
    assert.equal(combineBarSeries(early, moreVolume).status, "refused");
  });
});

test("series of one identity combine without double counting an overlapping bar", () => {
  const backfill = series([trade(100, 1), trade(200, 2)]);
  const live = series([trade(200, 2), trade(300, 3), trade(400, 4)]);
  const before = structuredClone(backfill);
  const result = combineBarSeries(backfill, live);
  assert.equal(result.status, "combined");
  if (result.status !== "combined") return;
  assert.deepEqual(result.series.identity, IDENTITY);
  assert.deepEqual(result.series.bars.map((bar) => bar.time), [60, 180, 300, 360]);
  const shared = result.series.bars[1]!;
  assert.equal(shared.volumeBase, 10n);
  assert.equal(shared.volumeQuote, 100n);
  assert.equal(shared.trades, 1);
  assert.doesNotThrow(() => assertBarSeries(result.series));
  // Inputs are untouched and the result does not alias them.
  assert.deepEqual(backfill, before);
  result.series.bars[0]!.close = 99;
  assert.equal(backfill.bars[0]!.close, 1);
  // Empty series combine to the other side.
  const empty: BarSeries = { identity: IDENTITY, bars: [] };
  const fromEmpty = combineBarSeries(empty, live);
  assert.equal(fromEmpty.status, "combined");
  if (fromEmpty.status === "combined") assert.deepEqual(fromEmpty.series.bars, live.bars);
});

test("an identified series refuses bars that do not belong to its identity", () => {
  const good = series([trade(100, 1), trade(200, 2)]);
  assert.doesNotThrow(() => assertBarSeries(good));
  const first = good.bars[0]!;
  const withBar = (bar: Candle): BarSeries => ({ identity: IDENTITY, bars: [bar] });

  assert.throws(() => assertBarSeries(withBar({ ...first, time: 90 })), /not aligned to the 1m interval/);
  assert.throws(() => assertBarSeries(withBar({ ...first, time: 60.5 })), /not aligned/);
  assert.throws(
    () => assertBarSeries({ identity: { ...IDENTITY, interval: "5m" }, bars: [{ ...first, time: 60 }] }),
    /not aligned to the 5m interval/,
  );
  const { quoteMint: _mint, quoteDecimals: _decimals, ...legacy } = first;
  assert.throws(() => assertBarSeries(withBar(legacy)), /quote mint/);
  assert.throws(
    () => assertBarSeries(withBar({ ...first, quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" })),
    /quote mint/,
  );
  assert.throws(() => assertBarSeries(withBar({ ...first, quoteDecimals: null })), /quote precision/);
  assert.throws(() => assertBarSeries(withBar({ ...first, quoteDecimals: 6 })), /quote precision/);
  // The underlying candle rules still apply: order, OHLC range, volume type.
  assert.throws(() => assertBarSeries({ identity: IDENTITY, bars: [...good.bars].reverse() }), /increasing/);
  assert.throws(() => assertBarSeries(withBar({ ...first, high: 0.5 })), /high is below its low|outside its range/);
  assert.throws(() => assertBarSeries(withBar({ ...first, volumeBase: -1n })), /volume/);
  assert.throws(() => assertBarSeries({ identity: IDENTITY } as BarSeries), /bars array/);
  assert.throws(() => combineBarSeries(good, withBar({ ...first, time: 90 })), /not aligned/);
});

test("missing bars stay missing: no forward-fill and no invented volume", () => {
  const bars = series([trade(100, 1, 10n, 100n), trade(290, 3, 30n, 300n)]);
  const slots = barSlots(bars, 0, 360);
  assert.deepEqual(
    slots.map((slot) => [slot.time, slot.status]),
    [
      [0, "missing"],
      [60, "observed"],
      [120, "missing"],
      [180, "missing"],
      [240, "observed"],
      [300, "missing"],
    ],
  );
  for (const slot of slots) {
    if (slot.status === "missing") {
      // A missing slot carries no price and no volume at all, not a copy of the previous close.
      assert.deepEqual(Object.keys(slot).sort(), ["status", "time"]);
    }
  }
  const observed = slots.filter((slot) => slot.status === "observed").map((slot) => slot.bar);
  assert.deepEqual(observed, bars.bars);
  // OHLCV of each observed bar is passed through exactly; nothing is smoothed or rescaled.
  assert.deepEqual(
    observed.map((bar) => [bar.open, bar.high, bar.low, bar.close, bar.volumeBase, bar.volumeQuote, bar.trades]),
    [
      [1, 1, 1, 1, 10n, 100n, 1],
      [3, 3, 3, 3, 30n, 300n, 1],
    ],
  );
  const totalVolume = observed.reduce((sum, bar) => sum + bar.volumeQuote, 0n);
  assert.equal(totalVolume, 400n);
});

test("bar windows are bounded, aligned and clipped to the range", () => {
  const bars = series([trade(30, 1), trade(130, 2), trade(250, 3)]);
  assert.deepEqual(barSlots(bars, 120, 240).map((slot) => slot.status), ["observed", "missing"]);
  assert.deepEqual(barSlots(bars, 120, 120), []);
  assert.deepEqual(barSlots({ identity: IDENTITY, bars: [] }, 0, 120).map((slot) => slot.status), ["missing", "missing"]);
  for (const [from, to] of [[30, 120], [0, 90], [120, 60], [-60, 60], [NaN, 60], [0, Infinity], [0.5, 60]]) {
    assert.throws(() => barSlots(bars, from!, to!), /bar window/, from + ".." + to);
  }
  assert.equal(barSlots(bars, 0, MAX_BAR_SLOTS * 60).length, MAX_BAR_SLOTS);
  assert.throws(() => barSlots(bars, 0, (MAX_BAR_SLOTS + 1) * 60), /exceeds/);
  // Returned bars are copies.
  const slot = barSlots(bars, 0, 60)[0]!;
  assert.equal(slot.status, "observed");
  if (slot.status === "observed") {
    slot.bar.close = 42;
    assert.equal(bars.bars[0]!.close, 1);
  }
});
