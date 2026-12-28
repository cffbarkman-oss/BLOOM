import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildCandles, type Interval, type Marker } from "@bark/chart";
import { composeTokenPage, type TokenPageInput } from "../src/page.js";

// Synthetic fixtures only, offline. The mint is a made-up text and every time is chosen by hand.

const MINT = "synthetic-mint";

/** Candles built by the real chart code from one trade at each time. */
function candlesAt(times: readonly number[], interval: Interval = "1m"): TokenPageInput["candles"] {
  return buildCandles(times.map((timestamp) => ({ timestamp, price: 2, baseSize: 10n, quoteSize: 20n })), interval);
}

function marker(time: number, label = "at " + time): Marker {
  return { time, kind: "graduation", label };
}

function input(candles: TokenPageInput["candles"], markers: Marker[], window?: TokenPageInput["window"]): TokenPageInput {
  return {
    identity: { mint: MINT, symbol: "TST", name: "Synthetic", decimals: 6 },
    tradeSubject: { mint: MINT, chain: "solana" },
    candles,
    markers,
    cost: { platformFeeBps: 0, priorityLamports: 0n, rentLamports: 0n, totalLamports: 0n },
    risks: [],
    concentration: { holders: 1, top10Bps: 0, hhi: 0 },
    flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
    launch: { targetLamports: 100n, raisedLamports: 0n, reservedReleasedBps: 0 },
    authenticity: { verified: false, warnings: [] },
    now: 1_700_000_000,
    ...(window === undefined ? {} : { window }),
  };
}

/** Times of the markers the page keeps, in page order. */
function kept(candles: TokenPageInput["candles"], times: readonly number[], window?: TokenPageInput["window"]): number[] {
  return composeTokenPage(input(candles, times.map((time) => marker(time)), window)).markers.map((m) => m.time);
}

describe("default marker window of a token page", () => {
  test("a marker one second after the newest candle starts is kept", () => {
    assert.deepEqual(kept(candlesAt([60, 120, 180]), [181]), [181]);
  });

  test("the newest candle lasts one gap, for every interval", () => {
    for (const [interval, seconds] of [["1m", 60], ["5m", 300], ["15m", 900], ["1h", 3_600], ["4h", 14_400], ["1d", 86_400]] as const) {
      const start = 20_000 * 86_400;
      const last = start + 2 * seconds;
      const candles = candlesAt([start, start + seconds, last], interval);
      assert.deepEqual(candles.map((c) => c.time), [start, start + seconds, last], interval);
      assert.deepEqual(kept(candles, [last + seconds, last + seconds - 1, last]), [last, last + seconds - 1], interval);
    }
  });

  test("two candles are enough to show the gap", () => {
    assert.deepEqual(kept(candlesAt([60, 120]), [120, 179, 180]), [120, 179]);
  });

  test("a marker before the first candle is dropped, one at its start is kept", () => {
    assert.deepEqual(kept(candlesAt([60, 120, 180]), [-1, 0, 59, 60]), [60]);
  });

  test("uneven gaps use the smallest one, wherever it falls", () => {
    // Quiet minutes have no candle, so the gaps here are 60, 180 and 300 seconds in some order.
    for (const starts of [[60, 120, 300, 600], [60, 240, 300, 600], [60, 360, 540, 600]]) {
      assert.deepEqual(kept(candlesAt(starts), [600, 659, 660, 779, 899]), [600, 659], starts.join());
    }
  });

  test("one candle keeps only the markers at its start, because its interval is unknown", () => {
    assert.deepEqual(kept(candlesAt([120]), [119, 120, 121, 179, 180]), [120]);
  });

  test("no candles keep every marker, sorted by time", () => {
    const times = [9_999, Number.MAX_SAFE_INTEGER, 0, 1_700_000_000, 60];
    assert.deepEqual(kept([], times), [0, 60, 9_999, 1_700_000_000, Number.MAX_SAFE_INTEGER]);
    assert.deepEqual(kept([], []), []);
  });

  test("markers sharing a second in the newest candle keep their order", () => {
    const markers = [marker(200, "b"), marker(200, "a"), marker(60, "first")];
    const page = composeTokenPage(input(candlesAt([60, 120, 180]), markers));
    assert.deepEqual(page.markers.map((m) => m.label), ["first", "b", "a"]);
    assert.deepEqual(markers.map((m) => m.label), ["b", "a", "first"], "the caller's list is not reordered");
  });

  test("fractional starts never end the window before the newest candle starts", () => {
    const [base] = candlesAt([60]);
    const candles = [{ ...base!, time: 60 }, { ...base!, time: 60.25 }];
    assert.deepEqual(kept(candles, [60, 60.25, 60.5]), [60, 60.25]);
  });
});

describe("explicit marker window of a token page", () => {
  const times = [0, 60, 100, 150, 180, 181, 239, 240, 500];

  test("an explicit window decides alone, whatever the candles are", () => {
    for (const candles of [[], candlesAt([120]), candlesAt([60, 120, 180])]) {
      assert.deepEqual(kept(candles, times, { from: 100, to: 180 }), [100, 150, 180]);
      assert.deepEqual(kept(candles, times, { from: 0, to: 0 }), [0]);
      assert.deepEqual(kept(candles, times, { from: 240, to: 1_000 }), [240, 500]);
    }
  });

  test("a bound left out of an explicit window falls back to a candle start", () => {
    const partial = (window: { from?: number; to?: number }): TokenPageInput["window"] => window as TokenPageInput["window"];
    const candles = candlesAt([60, 120, 180]);
    assert.deepEqual(kept(candles, times, partial({ from: 100 })), [100, 150, 180]);
    assert.deepEqual(kept(candles, times, partial({ to: 150 })), [60, 100, 150]);
    assert.deepEqual(kept([], times, partial({})), [0]);
  });

  test("an unusable explicit window is still refused", () => {
    const candles = candlesAt([60, 120, 180]);
    assert.throws(() => kept(candles, times, { from: 200, to: 100 }), { name: "RangeError", message: /starts after it ends/ });
    for (const bound of [NaN, Infinity, -Infinity]) {
      assert.throws(() => kept(candles, times, { from: bound, to: 100 }), { name: "RangeError", message: /finite numbers/ });
      assert.throws(() => kept(candles, times, { from: 0, to: bound }), { name: "RangeError", message: /finite numbers/ });
    }
  });
});

describe("marker validation of a token page", () => {
  test("a marker without a finite time is always refused", () => {
    const cases: [string, TokenPageInput["candles"], TokenPageInput["window"]][] = [
      ["no candles", [], undefined],
      ["one candle", candlesAt([60]), undefined],
      ["three candles", candlesAt([60, 120, 180]), undefined],
      ["explicit window", candlesAt([60, 120, 180]), { from: 0, to: 1_000 }],
    ];
    for (const [name, candles, window] of cases) {
      for (const time of [NaN, Infinity, -Infinity, undefined, null, "60"]) {
        const markers = [marker(60), marker(time as number, "bad")];
        assert.throws(() => composeTokenPage(input(candles, markers, window)),
          { name: "TypeError", message: /marker 1 must be an object with a finite time/ }, name + " / " + String(time));
      }
    }
  });
});
