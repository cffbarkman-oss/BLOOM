import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildDevProfile, DevHistoryError, isCollapsed, type DevProfileOptions, type LaunchRecord } from "../src/dev.js";

// Synthetic, offline inputs only. Invalid creator history input must fail closed with
// DevHistoryError. It must never crash with a stray RangeError or TypeError, and never
// quietly turn into a profile or a "not collapsed" verdict.

function launch(mint: string, peak: bigint, current: bigint): LaunchRecord {
  return { mint, createdAt: 0, peakMarketCap: peak, currentMarketCap: current };
}

/** A record with deliberately wrong field types, as an untyped caller could send. */
function raw(fields: Record<string, unknown>): LaunchRecord {
  return { mint: "synthetic-raw", createdAt: 0, ...fields } as unknown as LaunchRecord;
}

function opts(fields: Record<string, unknown>): DevProfileOptions {
  return fields as unknown as DevProfileOptions;
}

const observed = launch("synthetic-observed", 1_000n, 900n);

describe("isCollapsed input checks", () => {
  test("NaN, infinite and out-of-range collapse ratios throw", () => {
    // The old code crashed inside BigInt() on NaN and the infinities, and accepted -0.5 or 2.
    const bad: unknown[] = [Number.NaN, Infinity, -Infinity, -0.5, -Number.MIN_VALUE, 1 + Number.EPSILON, 2, "0.05", true, 1n, null];
    for (const collapseRatio of bad) {
      assert.throws(() => isCollapsed(observed, opts({ collapseRatio })),
        { name: "DevHistoryError", message: /options\.collapseRatio must be a finite number from 0 to 1/ },
        "collapseRatio = " + String(collapseRatio));
    }
    // Under a negative ratio, even a collapsed-looking launch gets no verdict: the call throws.
    assert.throws(() => isCollapsed(launch("synthetic-dead", 1_000n, 0n), { collapseRatio: -0.5 }), DevHistoryError);
  });

  test("ratio bounds 0 and 1 are accepted and exact", () => {
    for (const zero of [0, -0]) {
      assert.equal(isCollapsed(launch("z0", 1_000n, 0n), { collapseRatio: zero }), true);
      assert.equal(isCollapsed(launch("z1", 1_000n, 1n), { collapseRatio: zero }), false);
    }
    assert.equal(isCollapsed(launch("o0", 1_000n, 1_000n), { collapseRatio: 1 }), true);
    assert.equal(isCollapsed(launch("o1", 1_000n, 1_001n), { collapseRatio: 1 }), false);
  });

  test("the default ratio and bps rounding stay exact", () => {
    // With the default 0.05: floor(99 * 500 / 10,000) = 4, and 5 is above 4.95.
    assert.equal(isCollapsed(launch("d4", 99n, 4n)), true);
    assert.equal(isCollapsed(launch("d5", 99n, 5n)), false);
    assert.equal(isCollapsed(launch("e50", 1_000n, 50n), {}), true);
    assert.equal(isCollapsed(launch("e51", 1_000n, 51n), { collapseRatio: undefined }), false);
    // 0.29 * 10,000 is 2899.9999999999995 in floating point; it rounds to 2,900 bps.
    assert.equal(isCollapsed(launch("r0", 10_000n, 2_900n), { collapseRatio: 0.29 }), true);
    assert.equal(isCollapsed(launch("r1", 10_000n, 2_901n), { collapseRatio: 0.29 }), false);
    // The documented 1 bps resolution: 0.00004 rounds to 0 bps, so only a zero cap collapses.
    assert.equal(isCollapsed(launch("b0", 1_000_000n, 1n), { collapseRatio: 0.000_04 }), false);
    assert.equal(isCollapsed(launch("b1", 1_000_000n, 0n), { collapseRatio: 0.000_04 }), true);
    // Bigint caps far above 2^53 keep every unit.
    const peak = 10n ** 30n;
    assert.equal(isCollapsed(launch("w0", peak, 5n * 10n ** 28n)), true);
    assert.equal(isCollapsed(launch("w1", peak, 5n * 10n ** 28n + 1n)), false);
  });

  test("non-bigint or negative market caps throw", () => {
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ peakMarketCap: 1_000, currentMarketCap: 0n }, /launch\.peakMarketCap must be a bigint/],
      [{ peakMarketCap: "1000", currentMarketCap: 0n }, /launch\.peakMarketCap must be a bigint/],
      [{ peakMarketCap: null, currentMarketCap: 0n }, /launch\.peakMarketCap must be a bigint/],
      [{ currentMarketCap: 0n }, /launch\.peakMarketCap must be a bigint/],
      [{ peakMarketCap: 1_000n, currentMarketCap: -1n }, /launch\.currentMarketCap must be a nonnegative bigint/],
      [{ peakMarketCap: 1_000n, currentMarketCap: 0 }, /launch\.currentMarketCap must be a nonnegative bigint/],
      [{ peakMarketCap: 1_000n, currentMarketCap: Number.NaN }, /launch\.currentMarketCap must be a nonnegative bigint/],
      [{ peakMarketCap: 1_000n }, /launch\.currentMarketCap must be a nonnegative bigint/],
      // Checked before the no-peak shortcut, so an unknown outcome cannot hide a bad cap.
      [{ peakMarketCap: 0n, currentMarketCap: -1n }, /launch\.currentMarketCap must be a nonnegative bigint/],
    ];
    for (const [fields, message] of cases) {
      assert.throws(() => isCollapsed(raw(fields)), { name: "DevHistoryError", message }, message.source);
    }
  });

  test("a negative peak still means no observed peak", () => {
    assert.equal(isCollapsed(launch("synthetic-no-peak", -5n, 0n)), false);
    assert.equal(isCollapsed(launch("synthetic-zero-peak", 0n, 0n), { collapseRatio: 1 }), false);
  });

  test("a missing launch or non-object options throw", () => {
    for (const missing of [null, undefined, 5, "synthetic-mint"]) {
      assert.throws(() => isCollapsed(missing as unknown as LaunchRecord),
        { name: "DevHistoryError", message: /launch must be a launch record/ }, String(missing));
    }
    for (const options of [null, 0.05, "0.05", [0.05]]) {
      assert.throws(() => isCollapsed(observed, options as unknown as DevProfileOptions),
        { name: "DevHistoryError", message: /options must be an object/ }, String(options));
    }
  });

  test("errors are DevHistoryError instances", () => {
    let caught: unknown;
    try {
      isCollapsed(observed, { collapseRatio: Number.NaN });
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof DevHistoryError);
    assert.ok(caught instanceof Error);
    assert.equal(caught.name, "DevHistoryError");
  });
});

describe("buildDevProfile input checks", () => {
  test("a blank or non-string creator throws", () => {
    for (const creator of ["", " ", "\t\n", undefined, null, 42]) {
      assert.throws(() => buildDevProfile(creator as unknown as string, [observed]),
        { name: "DevHistoryError", message: /creator must be a nonempty string/ }, JSON.stringify(creator) ?? "undefined");
    }
    // A padded name is kept exactly as given.
    assert.equal(buildDevProfile(" synthetic-creator ", []).creator, " synthetic-creator ");
  });

  test("sparse launches throw and name the first hole", () => {
    const literal = [observed, , observed] as LaunchRecord[];
    const lengthened = [observed];
    lengthened.length = 3;
    const deleted = [observed, observed, observed];
    delete deleted[2];
    const cases: Array<[LaunchRecord[], number]> = [[literal, 1], [lengthened, 1], [new Array<LaunchRecord>(2), 0], [deleted, 2]];
    for (const [launches, hole] of cases) {
      assert.throws(() => buildDevProfile("synthetic-creator", launches),
        { name: "DevHistoryError", message: new RegExp("launches must not be sparse: launches\\[" + hole + "\\] is a hole") });
    }
  });

  test("a non-array launches value or bad element throws", () => {
    for (const launches of [null, undefined, "synthetic", { length: 1, 0: observed }, new Set([observed])]) {
      assert.throws(() => buildDevProfile("synthetic-creator", launches as unknown as LaunchRecord[]),
        { name: "DevHistoryError", message: /launches must be an array/ });
    }
    // An explicit undefined is not a hole, but it is not a record either.
    assert.throws(() => buildDevProfile("synthetic-creator", [observed, undefined as unknown as LaunchRecord]),
      { name: "DevHistoryError", message: /launches\[1\] must be a launch record/ });
    assert.throws(() => buildDevProfile("synthetic-creator", [observed, launch("synthetic-negative", 1_000n, -1n)]),
      { name: "DevHistoryError", message: /launches\[1\]\.currentMarketCap must be a nonnegative bigint/ });
  });

  test("records below the minimum peak are checked too", () => {
    // The old filter silently dropped these records, so the bad input never surfaced.
    assert.throws(() => buildDevProfile("synthetic-creator", [launch("small", 10n, -1n)], { minPeakMarketCap: 100n }),
      { name: "DevHistoryError", message: /launches\[0\]\.currentMarketCap/ });
    assert.throws(() => buildDevProfile("synthetic-creator", [raw({ peakMarketCap: 10, currentMarketCap: 0n })], { minPeakMarketCap: 100n }),
      { name: "DevHistoryError", message: /launches\[0\]\.peakMarketCap must be a bigint/ });
  });

  test("invalid options throw even with no launches", () => {
    const badRatios: unknown[] = [Number.NaN, Infinity, -0.5, 2, "0.05", null];
    for (const collapseRatio of badRatios) {
      for (const launches of [[], [observed], [launch("synthetic-no-peak", 0n, 0n)]]) {
        assert.throws(() => buildDevProfile("synthetic-creator", launches, opts({ collapseRatio })),
          { name: "DevHistoryError", message: /options\.collapseRatio/ }, String(collapseRatio));
      }
    }
    // A NaN minimum dropped every launch on the old code, so the history read as empty.
    const badMinimums: unknown[] = [Number.NaN, 100, "100", null, -Infinity];
    for (const minPeakMarketCap of badMinimums) {
      assert.throws(() => buildDevProfile("synthetic-creator", [observed], opts({ minPeakMarketCap })),
        { name: "DevHistoryError", message: /options\.minPeakMarketCap must be a bigint/ }, String(minPeakMarketCap));
    }
    for (const options of [null, 1n, "synthetic"]) {
      assert.throws(() => buildDevProfile("synthetic-creator", [], options as unknown as DevProfileOptions),
        { name: "DevHistoryError", message: /options must be an object/ });
    }
  });

  test("bigint minimums keep their filter meaning", () => {
    const history = [launch("a", 50n, 1n), launch("b", 100n, 1n), launch("c", -5n, 0n)];
    assert.equal(buildDevProfile("synthetic-creator", history, { minPeakMarketCap: 100n }).launches, 1);
    assert.equal(buildDevProfile("synthetic-creator", history, { minPeakMarketCap: 0n }).launches, 2);
    assert.equal(buildDevProfile("synthetic-creator", history).launches, 2);
    // A negative bigint minimum also keeps the negative "no peak observed" record, as unknown.
    const all = buildDevProfile("synthetic-creator", history, { minPeakMarketCap: -10n });
    assert.deepEqual([all.launches, all.outcomeUnknown, all.collapsed], [3, 1, 2]);
  });

  test("valid input gives the same counts as isCollapsed", () => {
    const peaks = [-1n, 0n, 1n, 99n, 1_000n, 10n ** 24n];
    const ratios = [0, 0.05, 0.29, 0.5, 1];
    for (const collapseRatio of ratios) {
      const history: LaunchRecord[] = [];
      for (const peak of peaks) {
        for (const current of [0n, 1n, 4n, 5n, 50n, 290n, 500n, 1_000n, peak < 0n ? 0n : peak]) {
          history.push(launch("m" + history.length, peak, current));
        }
      }
      const profile = buildDevProfile("synthetic-creator", history, { collapseRatio, minPeakMarketCap: -1n });
      const expected = history.filter((entry) => isCollapsed(entry, { collapseRatio })).length;
      assert.equal(profile.collapsed, expected, "collapseRatio = " + collapseRatio);
      assert.equal(profile.launches, history.length);
      assert.equal(profile.outcomeUnknown, 18);
      assert.ok(profile.collapsed > 0 && profile.collapsed < history.length - 18, "the grid has both outcomes");
    }
  });

  test("a valid mixed history keeps its profile", () => {
    const profile = buildDevProfile("synthetic-creator", [
      launch("collapsed", 1_000n, 10n),
      launch("survived", 1_000n, 900n),
      launch("unseen", 0n, 0n),
    ], { collapseRatio: 0.05, minPeakMarketCap: 0n });
    assert.deepEqual(
      [profile.creator, profile.launches, profile.collapsed, profile.outcomeUnknown, profile.collapseRate, profile.medianPeakMarketCap],
      ["synthetic-creator", 3, 1, 1, 0.5, 1_000],
    );
    // Graduation is absent (unknown) on every record, so "no-graduations" is withheld.
    assert.deepEqual(profile.flags, ["high-collapse-rate"]);
    assert.equal(profile.graduationUnknown, 3);
  });
});
