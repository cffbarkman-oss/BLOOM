import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  RESAMPLE_MAX_BUCKETS,
  ResampleError,
  resampleOhlcv,
  type OhlcvBar,
  type ResampleErrorCode,
  type ResampleResult,
  type ResampledBar,
  type ResampledBucket,
} from "../src/resample.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 17, 12, 0, 0);

function bar(startMs: number, open: bigint, high: bigint, low: bigint, close: bigint, volume: bigint): OhlcvBar {
  return { startMs, open, high, low, close, volume };
}

/** A flat-ish 1m bar whose fields encode its minute, so a mix-up is visible. */
function minuteBar(minute: number, startMs = T0): OhlcvBar {
  const m = 100n * BigInt(minute + 1);
  return bar(startMs + minute * MINUTE, m + 5n, m + 9n, m + 1n, m + 4n, BigInt(minute + 1) * 1_000n);
}

function resampled(result: ResampleResult): ResampledBucket[] {
  assert.equal(result.status, "resampled");
  return result.buckets;
}

function barAt(buckets: ResampledBucket[], at: number): ResampledBar {
  const found = buckets[at];
  assert.ok(found !== undefined && found.kind === "bar", "bucket " + at + " should be a bar");
  return found;
}

function refuses(run: () => unknown, code: ResampleErrorCode, position?: number | null): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof ResampleError, "expected a ResampleError, got " + String(error));
    assert.equal(error.name, "ResampleError");
    assert.equal(error.code, code);
    if (position !== undefined) assert.equal(error.position, position);
    return true;
  });
}

/** Deterministic 32-bit LCG so the reference comparison is reproducible offline. */
function lcg(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1_664_525) + 1_013_904_223) >>> 0;
    return x;
  };
}

/** Brute-force reference: filter every source bar into its bucket by division, no cursor. */
function reference(bars: readonly OhlcvBar[], baseMs: number, targetMs: number, coverStart: number, coverEnd: number): ResampledBucket[] {
  const out: ResampledBucket[] = [];
  const first = Math.floor(coverStart / targetMs) * targetMs;
  const last = Math.ceil(coverEnd / targetMs) * targetMs;
  for (let startMs = first; startMs < last; startMs += targetMs) {
    const endMs = startMs + targetMs;
    const partial = startMs < coverStart || endMs > coverEnd;
    const inside = bars.filter((b) => Math.floor(b.startMs / targetMs) * targetMs === startMs)
      .sort((a, b) => a.startMs - b.startMs);
    if (inside.length === 0) {
      out.push({ kind: "gap", startMs, endMs, partial });
      continue;
    }
    out.push({
      kind: "bar",
      startMs,
      endMs,
      open: inside[0]!.open,
      high: inside.reduce((h, b) => (b.high > h ? b.high : h), inside[0]!.high),
      low: inside.reduce((l, b) => (b.low < l ? b.low : l), inside[0]!.low),
      close: inside[inside.length - 1]!.close,
      volume: inside.reduce((v, b) => v + b.volume, 0n),
      sourceBars: inside.length,
      expectedSourceBars: targetMs / baseMs,
      partial,
    });
  }
  return out;
}

describe("resampleOhlcv", () => {
  test("identity resample returns every bar unchanged", () => {
    const source = [0, 1, 2, 3].map((minute) => minuteBar(minute));
    const result = resampleOhlcv(source, { baseIntervalMs: MINUTE, targetIntervalMs: MINUTE });
    assert.equal(result.status, "resampled");
    assert.deepEqual(result.status === "resampled" ? result.coverage : null, { startMs: T0, endMs: T0 + 4 * MINUTE, from: "bars" });
    assert.deepEqual(resampled(result), source.map((b) => ({
      kind: "bar", startMs: b.startMs, endMs: b.startMs + MINUTE, open: b.open, high: b.high, low: b.low,
      close: b.close, volume: b.volume, sourceBars: 1, expectedSourceBars: 1, partial: false,
    })));
  });

  test("identity resample still marks a missing base slot as a gap", () => {
    const buckets = resampled(resampleOhlcv([minuteBar(0), minuteBar(2)], { baseIntervalMs: MINUTE, targetIntervalMs: MINUTE }));
    assert.deepEqual(buckets.map((b) => b.kind), ["bar", "gap", "bar"]);
    assert.deepEqual(buckets[1], { kind: "gap", startMs: T0 + MINUTE, endMs: T0 + 2 * MINUTE, partial: false });
  });

  test("five 1m bars roll up into one exact 5m bar", () => {
    const source = [
      bar(T0, 1_000n, 1_200n, 990n, 1_100n, 7n),
      bar(T0 + MINUTE, 1_100n, 1_500n, 1_050n, 1_400n, 11n),
      bar(T0 + 2 * MINUTE, 1_400n, 1_450n, 800n, 900n, 0n),
      bar(T0 + 3 * MINUTE, 900n, 1_000n, 850n, 990n, 13n),
      bar(T0 + 4 * MINUTE, 990n, 1_010n, 970n, 1_005n, 17n),
      bar(T0 + 5 * MINUTE, 1_005n, 1_005n, 1_005n, 1_005n, 1n),
      bar(T0 + 6 * MINUTE, 1_005n, 1_600n, 1_001n, 1_590n, 2n),
      bar(T0 + 7 * MINUTE, 1_590n, 1_590n, 700n, 701n, 3n),
      bar(T0 + 8 * MINUTE, 701n, 720n, 699n, 710n, 4n),
      bar(T0 + 9 * MINUTE, 710n, 712n, 705n, 711n, 5n),
    ];
    const buckets = resampled(resampleOhlcv(source, { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE }));
    assert.deepEqual(buckets, [
      { kind: "bar", startMs: T0, endMs: T0 + 5 * MINUTE, open: 1_000n, high: 1_500n, low: 800n, close: 1_005n, volume: 48n, sourceBars: 5, expectedSourceBars: 5, partial: false },
      { kind: "bar", startMs: T0 + 5 * MINUTE, endMs: T0 + 10 * MINUTE, open: 1_005n, high: 1_600n, low: 699n, close: 711n, volume: 15n, sourceBars: 5, expectedSourceBars: 5, partial: false },
    ]);
  });

  test("input order does not matter and the input is not mutated", () => {
    const source = [3, 0, 4, 1, 2].map((minute) => minuteBar(minute));
    const before = source.map((b) => ({ ...b }));
    const shuffled = resampleOhlcv(source, { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE });
    const sorted = resampleOhlcv([...source].sort((a, b) => a.startMs - b.startMs), { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE });
    assert.deepEqual(shuffled, sorted);
    assert.deepEqual(source, before);
    const only = barAt(resampled(shuffled), 0);
    assert.equal(only.open, minuteBar(0).open);
    assert.equal(only.close, minuteBar(4).close);
  });

  test("an empty target bucket is a gap marker, never a flat bar", () => {
    const source = [0, 1, 2, 3, 4, 10, 11, 12, 13, 14].map((minute) => minuteBar(minute));
    const buckets = resampled(resampleOhlcv(source, { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE }));
    assert.equal(buckets.length, 3);
    assert.deepEqual(buckets[1], { kind: "gap", startMs: T0 + 5 * MINUTE, endMs: T0 + 10 * MINUTE, partial: false });
    assert.equal(Object.hasOwn(buckets[1]!, "close"), false);
    assert.equal(Object.hasOwn(buckets[1]!, "volume"), false);
    assert.equal(barAt(buckets, 2).open, minuteBar(10).open);
  });

  test("a partly filled bucket reports its source bar count", () => {
    const buckets = resampled(resampleOhlcv([minuteBar(0), minuteBar(3), minuteBar(4)], { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE }));
    const only = barAt(buckets, 0);
    assert.equal(only.sourceBars, 3);
    assert.equal(only.expectedSourceBars, 5);
    assert.equal(only.partial, false);
  });

  test("the final bucket the series did not fill is flagged partial", () => {
    const source = [0, 1, 2, 3, 4, 5, 6].map((minute) => minuteBar(minute));
    const buckets = resampled(resampleOhlcv(source, { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE }));
    assert.equal(barAt(buckets, 0).partial, false);
    const last = barAt(buckets, 1);
    assert.equal(last.partial, true);
    assert.equal(last.sourceBars, 2);
    assert.equal(last.close, minuteBar(6).close);
  });

  test("a stated window decides partial and adds leading and trailing gaps", () => {
    const source = [5, 6].map((minute) => minuteBar(minute));
    const options = { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE };
    // The caller watched the whole 00..10 range: the second bucket is complete, just quiet.
    const closed = resampleOhlcv(source, { ...options, window: { startMs: T0, endMs: T0 + 10 * MINUTE } });
    assert.equal(closed.status, "resampled");
    assert.deepEqual(closed.status === "resampled" ? closed.coverage : null, { startMs: T0, endMs: T0 + 10 * MINUTE, from: "window" });
    const closedBuckets = resampled(closed);
    assert.deepEqual(closedBuckets[0], { kind: "gap", startMs: T0, endMs: T0 + 5 * MINUTE, partial: false });
    assert.equal(barAt(closedBuckets, 1).partial, false);
    // Live chart: now is 00:07, so the bucket is still open.
    const live = resampled(resampleOhlcv(source, { ...options, window: { startMs: T0 + 5 * MINUTE, endMs: T0 + 7 * MINUTE } }));
    assert.equal(live.length, 1);
    assert.equal(barAt(live, 0).partial, true);
    // Observation started mid-bucket and ran past the last bar into an unfilled bucket.
    const wide = resampled(resampleOhlcv(source, { ...options, window: { startMs: T0 + 3 * MINUTE, endMs: T0 + 12 * MINUTE } }));
    assert.deepEqual(wide.map((b) => [b.kind, b.partial]), [["gap", true], ["bar", false], ["gap", true]]);
  });

  test("a window with no bars yields only gaps", () => {
    const buckets = resampled(resampleOhlcv([], { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE, window: { startMs: T0, endMs: T0 + 15 * MINUTE } }));
    assert.deepEqual(buckets.map((b) => b.kind), ["gap", "gap", "gap"]);
    assert.ok(buckets.every((b) => !b.partial));
  });

  test("no bars and no window is empty, not a flat series", () => {
    assert.deepEqual(resampleOhlcv([], { baseIntervalMs: MINUTE, targetIntervalMs: HOUR }), {
      status: "empty", baseIntervalMs: MINUTE, targetIntervalMs: HOUR,
    });
  });

  test("volume sums above 2^53 stay exact", () => {
    const big = 2n ** 53n + 1n;
    const price = 2n ** 64n + 3n;
    const source = [0, 1, 2].map((minute) => bar(T0 + minute * MINUTE, price, price + BigInt(minute), price, price, big + BigInt(minute)));
    const only = barAt(resampled(resampleOhlcv(source, { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE })), 0);
    assert.equal(only.volume, 3n * big + 3n);
    assert.equal(only.volume, 27_021_597_764_222_982n);
    assert.equal(only.high, price + 2n);
    // The total is not representable as a double, so number maths could not have produced it.
    assert.notEqual(BigInt(Number(only.volume)), only.volume);
  });

  test("daily buckets split at midnight UTC", () => {
    const evening = Date.UTC(2026, 11, 16, 21, 0, 0);
    const source = [0, 1, 2, 3, 4, 5].map((hour) => bar(evening + hour * HOUR, 10n, 20n, 9n, 11n + BigInt(hour), 1n + BigInt(hour)));
    const result = resampleOhlcv(source, { baseIntervalMs: HOUR, targetIntervalMs: DAY });
    const buckets = resampled(result);
    assert.equal(buckets.length, 2);
    const first = barAt(buckets, 0);
    const second = barAt(buckets, 1);
    assert.equal(new Date(first.startMs).toISOString(), "2026-12-16T00:00:00.000Z");
    assert.equal(new Date(second.startMs).toISOString(), "2026-12-17T00:00:00.000Z");
    assert.equal(first.endMs, second.startMs);
    // 21:00, 22:00, 23:00 belong to the 16th; 00:00, 01:00, 02:00 to the 17th.
    assert.deepEqual([first.sourceBars, first.volume, first.close], [3, 6n, 13n]);
    assert.deepEqual([second.sourceBars, second.volume, second.close], [3, 15n, 16n]);
    assert.equal(first.expectedSourceBars, 24);
    assert.equal(first.partial, true);
    assert.equal(second.partial, true);
  });

  test("weekly buckets align to the epoch, so they start on Thursday", () => {
    const buckets = resampled(resampleOhlcv([bar(Date.UTC(2026, 11, 14), 1n, 1n, 1n, 1n, 0n)], { baseIntervalMs: DAY, targetIntervalMs: 7 * DAY }));
    const only = barAt(buckets, 0);
    assert.equal(new Date(only.startMs).getUTCDay(), 4);
    assert.equal(new Date(only.startMs).toISOString(), "2026-12-10T00:00:00.000Z");
  });

  test("duplicate bars are refused with both positions named", () => {
    const source = [minuteBar(0), minuteBar(1), minuteBar(2), minuteBar(1)];
    refuses(() => resampleOhlcv(source, { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE }), "duplicate-bar", 3);
    assert.throws(() => resampleOhlcv(source, { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE }), /bars 1 and 3 both start at/);
  });

  test("a bar off the base grid is refused as misaligned", () => {
    const shifted = { ...minuteBar(2), startMs: T0 + 2 * MINUTE + 1 };
    refuses(() => resampleOhlcv([minuteBar(0), shifted], { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE }), "misaligned-bar", 1);
    // 1h bars must sit on whole UTC hours, not on a local half-hour offset.
    refuses(() => resampleOhlcv([bar(Date.UTC(2026, 11, 17, 5, 30), 1n, 1n, 1n, 1n, 0n)], { baseIntervalMs: HOUR, targetIntervalMs: DAY }), "misaligned-bar", 0);
  });

  test("a target that is not a whole multiple is refused", () => {
    refuses(() => resampleOhlcv([minuteBar(0)], { baseIntervalMs: 5 * MINUTE, targetIntervalMs: 7 * MINUTE }), "non-multiple-target", null);
    refuses(() => resampleOhlcv([minuteBar(0)], { baseIntervalMs: 5 * MINUTE, targetIntervalMs: MINUTE }), "non-multiple-target", null);
    refuses(() => resampleOhlcv([minuteBar(0)], { baseIntervalMs: 2 * HOUR, targetIntervalMs: 3 * HOUR }), "non-multiple-target", null);
  });

  test("intervals must be positive safe integers", () => {
    for (const [baseIntervalMs, targetIntervalMs] of [[0, MINUTE], [MINUTE, 0], [-MINUTE, MINUTE], [MINUTE, Number.NaN], [1.5, 3], [MINUTE, Infinity], [MINUTE, 2 ** 53]]) {
      refuses(() => resampleOhlcv([], { baseIntervalMs: baseIntervalMs!, targetIntervalMs: targetIntervalMs! }), "invalid-interval", null);
    }
  });

  test("malformed and inconsistent bars are refused, never repaired", async (t) => {
    const ok = minuteBar(0);
    const options = { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE };
    const cases: [string, unknown, ResampleErrorCode][] = [
      ["null bar", null, "invalid-bar"],
      ["number price", { ...ok, close: 504 }, "invalid-bar"],
      ["missing volume", { startMs: ok.startMs, open: ok.open, high: ok.high, low: ok.low, close: ok.close }, "invalid-bar"],
      ["negative start", { ...ok, startMs: -MINUTE }, "invalid-bar"],
      ["fractional start", { ...ok, startMs: T0 + 0.5 }, "invalid-bar"],
      ["start past the safe range", { ...ok, startMs: Number.MAX_SAFE_INTEGER }, "invalid-bar"],
      ["high below low", { ...ok, high: 1n, low: 2n, open: 1n, close: 1n }, "inconsistent-bar"],
      ["open above high", { ...ok, open: ok.high + 1n }, "inconsistent-bar"],
      ["close below low", { ...ok, close: ok.low - 1n }, "inconsistent-bar"],
      ["zero price", bar(T0, 0n, 0n, 0n, 0n, 0n), "inconsistent-bar"],
      ["negative volume", { ...ok, volume: -1n }, "inconsistent-bar"],
    ];
    for (const [label, bad, code] of cases) {
      await t.test(label, () => {
        refuses(() => resampleOhlcv([minuteBar(1), bad as OhlcvBar], options), code, 1);
      });
    }
    refuses(() => resampleOhlcv("bars" as unknown as OhlcvBar[], options), "invalid-bar", null);
  });

  test("a bad window or a bar outside it is refused", () => {
    const options = { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE };
    for (const window of [{ startMs: T0, endMs: T0 }, { startMs: T0 + MINUTE, endMs: T0 }, { startMs: T0 + 1, endMs: T0 + MINUTE }, { startMs: T0, endMs: T0 + MINUTE + 1 }, { startMs: -MINUTE, endMs: 0 }]) {
      refuses(() => resampleOhlcv([], { ...options, window }), "invalid-window", null);
    }
    refuses(() => resampleOhlcv([], { ...options, window: null as unknown as { startMs: number; endMs: number } }), "invalid-window", null);
    refuses(() => resampleOhlcv([minuteBar(0), minuteBar(5)], { ...options, window: { startMs: T0, endMs: T0 + 5 * MINUTE } }), "bar-outside-window", 1);
    refuses(() => resampleOhlcv([minuteBar(0)], { ...options, window: { startMs: T0 + MINUTE, endMs: T0 + 5 * MINUTE } }), "bar-outside-window", 0);
  });

  test("a span needing too many buckets is refused before building", () => {
    const options = { baseIntervalMs: MINUTE, targetIntervalMs: MINUTE };
    assert.equal(RESAMPLE_MAX_BUCKETS, 1_000_000);
    refuses(() => resampleOhlcv([], { ...options, window: { startMs: 0, endMs: (RESAMPLE_MAX_BUCKETS + 1) * MINUTE } }), "too-many-buckets", null);
    refuses(() => resampleOhlcv([bar(0, 1n, 1n, 1n, 1n, 0n), bar(2 * 10 ** 7 * MINUTE, 1n, 1n, 1n, 1n, 0n)], options), "too-many-buckets", null);
    const atLimit = resampled(resampleOhlcv([], { ...options, window: { startMs: 0, endMs: RESAMPLE_MAX_BUCKETS * MINUTE } }));
    assert.equal(atLimit.length, RESAMPLE_MAX_BUCKETS);
    // A last bucket that would end past 2^53 is refused, not rounded.
    const top = Number.MAX_SAFE_INTEGER - (Number.MAX_SAFE_INTEGER % MINUTE) - MINUTE;
    refuses(() => resampleOhlcv([bar(top, 1n, 1n, 1n, 1n, 0n)], { baseIntervalMs: MINUTE, targetIntervalMs: 7 * DAY }), "too-many-buckets", null);
  });

  test("seeded random series match a brute-force reference", () => {
    const next = lcg(20261217);
    const targets = [1, 2, 3, 5, 15, 60, 1440];
    for (let round = 0; round < 300; round += 1) {
      const factor = targets[next() % targets.length]!;
      const baseMs = [MINUTE, 5 * MINUTE, HOUR][next() % 3]!;
      const slots = 1 + (next() % 400);
      const origin = (Date.UTC(2026, 0, 1) / baseMs + (next() % 5_000)) * baseMs;
      const source: OhlcvBar[] = [];
      for (let slot = 0; slot < slots; slot += 1) {
        if (next() % 3 === 0) continue;
        const low = 1n + BigInt(next() % 1_000_000);
        const high = low + BigInt(next() % 50_000);
        const span = high - low + 1n;
        source.push(bar(origin + slot * baseMs, low + BigInt(next()) % span, high, low, low + BigInt(next()) % span, BigInt(next()) * 2n ** 40n));
      }
      // Reverse half the rounds: order must not matter.
      if (round % 2 === 1) source.reverse();
      const targetMs = baseMs * factor;
      const result = resampleOhlcv(source, { baseIntervalMs: baseMs, targetIntervalMs: targetMs });
      if (source.length === 0) {
        assert.equal(result.status, "empty");
        continue;
      }
      const starts = source.map((b) => b.startMs);
      const coverStart = Math.min(...starts);
      const coverEnd = Math.max(...starts) + baseMs;
      assert.deepEqual(resampled(result), reference(source, baseMs, targetMs, coverStart, coverEnd), "round " + round);
    }
  });

  test("a two-step roll-up matches the direct one", () => {
    const next = lcg(42);
    const source: OhlcvBar[] = [];
    for (let minute = 0; minute < 3 * 60; minute += 1) {
      if (next() % 4 === 0) continue;
      const low = 50n + BigInt(next() % 100);
      source.push(bar(T0 + minute * MINUTE, low + 1n, low + 7n, low, low + 3n, BigInt(next() % 9_000)));
    }
    const direct = resampled(resampleOhlcv(source, { baseIntervalMs: MINUTE, targetIntervalMs: HOUR }));
    const fiveMinute = resampled(resampleOhlcv(source, { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE }))
      .filter((b): b is ResampledBar => b.kind === "bar")
      .map((b) => bar(b.startMs, b.open, b.high, b.low, b.close, b.volume));
    const twoStep = resampled(resampleOhlcv(fiveMinute, { baseIntervalMs: 5 * MINUTE, targetIntervalMs: HOUR }));
    const prices = (buckets: ResampledBucket[]) => buckets.map((b) => b.kind === "bar" ? [b.startMs, b.open, b.high, b.low, b.close, b.volume] : [b.startMs]);
    assert.equal(direct.length, 3);
    assert.deepEqual(prices(twoStep), prices(direct));
  });
});
