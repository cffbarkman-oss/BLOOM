import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  BOOP_CURVE_DISCRIMINATOR, BOOP_CURVE_SIZE, BoopDecodeError, boopPrice, boopProgress, decodeBoopBondingCurve,
} from "../src/boop.js";

// Synthetic: every curve here is built in this file. No live account, network or environment is read.

const DISCRIMINATOR_BYTES = Array.from({ length: 8 }, (_, i) => Number.parseInt(BOOP_CURVE_DISCRIMINATOR.slice(i * 2, i * 2 + 2), 16));

/** Little-endian u64 into a byte view at an IDL offset. */
function putU64(bytes: Uint8Array, offset: number, value: bigint): void {
  for (let i = 0; i < 8; i += 1) bytes[offset + i] = Number((value >> BigInt(8 * i)) & 0xffn);
}

/** A well-formed synthetic curve: 30 SOL virtual, 1.073e18 raw virtual tokens, 40 of 85 SOL raised. */
function syntheticCurve(): Uint8Array {
  const bytes = new Uint8Array(BOOP_CURVE_SIZE);
  bytes.set(DISCRIMINATOR_BYTES, 0);
  bytes.fill(7, 8, 40);
  bytes.fill(9, 40, 72);
  putU64(bytes, 72, 30_000_000_000n);
  putU64(bytes, 80, 1_073_000_000_000_000_000n);
  putU64(bytes, 88, 85_000_000_000n);
  putU64(bytes, 96, 6_000_000_000n);
  putU64(bytes, 104, 40_000_000_000n);
  putU64(bytes, 112, 0xffff_ffff_ffff_ffffn);
  bytes[120] = 3;
  bytes[121] = 100;
  bytes[122] = 0xf4;
  bytes[123] = 0x01;
  bytes[124] = 1;
  return bytes;
}

const U64_MAX = 0xffff_ffff_ffff_ffffn;
const HUGE = 10n ** 400n; // Number(HUGE) is Infinity

describe("decodeBoopBondingCurve input type (synthetic)", () => {
  test("a Uint8Array decodes every field at the IDL offsets", () => {
    const curve = decodeBoopBondingCurve(syntheticCurve());
    assert.equal(curve.virtualSolReserves, 30_000_000_000n);
    assert.equal(curve.virtualTokenReserves, 1_073_000_000_000_000_000n);
    assert.equal(curve.graduationTarget, 85_000_000_000n);
    assert.equal(curve.graduationFee, 6_000_000_000n);
    assert.equal(curve.solReserves, 40_000_000_000n);
    assert.equal(curve.tokenReserves, U64_MAX);
    assert.equal(curve.dampingTerm, 3);
    assert.equal(curve.swapFeeBasisPoints, 100);
    assert.equal(curve.tokenForStakersBasisPoints, 500);
    assert.equal(curve.status, 1);
    assert.notEqual(curve.creator, curve.mint);
    const lowFee = syntheticCurve();
    lowFee[121] = 25;
    lowFee[124] = 0;
    const decodedLowFee = decodeBoopBondingCurve(lowFee);
    assert.equal(decodedLowFee.swapFeeBasisPoints, 25);
    assert.equal(decodedLowFee.status, 0);
  });

  test("a Buffer and an offset subarray view decode identically", () => {
    const bytes = syntheticCurve();
    const expected = decodeBoopBondingCurve(bytes);
    assert.deepEqual(decodeBoopBondingCurve(Buffer.from(bytes)), expected);
    const padded = new Uint8Array(BOOP_CURVE_SIZE + 10);
    padded.set(bytes, 3);
    assert.deepEqual(decodeBoopBondingCurve(padded.subarray(3, 3 + BOOP_CURVE_SIZE)), expected);
  });

  test("a Uint16Array carrying the discriminator is refused, not decoded", () => {
    const wide = new Uint16Array(BOOP_CURVE_SIZE);
    wide.set(syntheticCurve());
    wide[72] = 0xffff;
    assert.throws(() => decodeBoopBondingCurve(wide as unknown as Uint8Array), { name: "TypeError", message: /must be a Uint8Array, got Uint16Array/ });
  });

  test("plain arrays, buffers, views, strings and nullish values are TypeErrors", () => {
    const refused: [unknown, string][] = [
      [Array.from(syntheticCurve()), "Array"],
      [syntheticCurve().buffer, "ArrayBuffer"],
      [new DataView(syntheticCurve().buffer), "DataView"],
      [new Uint8ClampedArray(syntheticCurve()), "Uint8ClampedArray"],
      ["x".repeat(BOOP_CURVE_SIZE), "string"],
      [{ length: BOOP_CURVE_SIZE }, "Object"],
      [null, "null"],
      [undefined, "undefined"],
      [125, "number"],
    ];
    for (const [input, kind] of refused) {
      assert.throws(() => decodeBoopBondingCurve(input as Uint8Array), (error: unknown) => {
        assert.ok(error instanceof TypeError, kind);
        assert.ok(!(error instanceof BoopDecodeError), kind);
        assert.equal(error.message, "Boop curve data must be a Uint8Array, got " + kind);
        return true;
      });
    }
  });

  test("a Uint8Array keeps the BoopDecodeError checks for length and discriminator", () => {
    assert.throws(() => decodeBoopBondingCurve(new Uint8Array(0)), (error: unknown) => error instanceof BoopDecodeError && /125 bytes, got 0/.test(error.message));
    assert.throws(() => decodeBoopBondingCurve(new Uint8Array(126)), (error: unknown) => error instanceof BoopDecodeError && /got 126/.test(error.message));
    const wrong = syntheticCurve();
    wrong[7] = (wrong[7] as number) ^ 1;
    assert.throws(() => decodeBoopBondingCurve(wrong), (error: unknown) => error instanceof BoopDecodeError && /Not a Boop/.test(error.message));
  });
});

describe("boopPrice inputs and float overflow (synthetic)", () => {
  test("prices decoded and hand-built curves from the virtual reserves", () => {
    assert.equal(boopPrice(decodeBoopBondingCurve(syntheticCurve()), 9), 30 / 1_073_000_000);
    assert.equal(boopPrice({ virtualSolReserves: 30_000_000_000n, virtualTokenReserves: 1_073_000_000_000_000n }, 6), 30 / 1_073_000_000);
    assert.equal(boopPrice({ virtualSolReserves: 1_000_000_000n, virtualTokenReserves: 1n }, 0), 1);
    assert.equal(boopPrice({ virtualSolReserves: 1n, virtualTokenReserves: 10n ** 18n }, 18), 1e-9);
  });

  test("zero virtual SOL prices at exactly 0, and u64 extremes stay finite", () => {
    assert.equal(boopPrice({ virtualSolReserves: 0n, virtualTokenReserves: 1n }, 9), 0);
    const top = boopPrice({ virtualSolReserves: U64_MAX, virtualTokenReserves: 1n }, 18);
    assert.ok(Number.isFinite(top) && top > 1e28 && top < 2e28);
    const bottom = boopPrice({ virtualSolReserves: 1n, virtualTokenReserves: U64_MAX }, 0);
    assert.ok(Number.isFinite(bottom) && bottom > 0 && bottom < 1e-28);
  });

  test("negative virtual SOL reserves are refused instead of a negative price", () => {
    assert.throws(() => boopPrice({ virtualSolReserves: -10n, virtualTokenReserves: 100n }, 6), { name: "RangeError", message: "virtual SOL reserves are negative: no price" });
    assert.throws(() => boopPrice({ virtualSolReserves: -1n, virtualTokenReserves: 1n }, 0), RangeError);
  });

  test("zero or negative virtual token reserves are refused", () => {
    assert.throws(() => boopPrice({ virtualSolReserves: 1n, virtualTokenReserves: 0n }, 6), { name: "RangeError", message: "virtual token reserves are zero: no price" });
    assert.throws(() => boopPrice({ virtualSolReserves: 1n, virtualTokenReserves: -1n }, 6), { name: "RangeError", message: "virtual token reserves are negative: no price" });
  });

  test("numbers, strings, nullish and missing reserves are TypeErrors", () => {
    const cases: [unknown, string][] = [
      [{ virtualSolReserves: 1_000_000_000, virtualTokenReserves: 1_000_000_000n }, "virtual SOL reserves must be a bigint, got number"],
      [{ virtualSolReserves: 1_000_000_000n, virtualTokenReserves: "1000000000" }, "virtual token reserves must be a bigint, got string"],
      [{ virtualSolReserves: null, virtualTokenReserves: 1n }, "virtual SOL reserves must be a bigint, got null"],
      [{ virtualSolReserves: 1n }, "virtual token reserves must be a bigint, got undefined"],
      [{}, "virtual SOL reserves must be a bigint, got undefined"],
      [null, "Boop curve must be an object, got null"],
      [undefined, "Boop curve must be an object, got undefined"],
      [30n, "Boop curve must be an object, got bigint"],
    ];
    for (const [curve, message] of cases) {
      assert.throws(() => boopPrice(curve as Parameters<typeof boopPrice>[0], 9), { name: "TypeError", message });
    }
  });

  test("a reserve too large for a float is refused, never Infinity or 0", () => {
    assert.throws(() => boopPrice({ virtualSolReserves: HUGE, virtualTokenReserves: 1n }, 9), { name: "RangeError", message: "Boop reserves overflow a float: no price" });
    // On the old code a huge divisor made this curve price at a false 0.
    assert.throws(() => boopPrice({ virtualSolReserves: 1_000_000_000n, virtualTokenReserves: HUGE }, 9), { name: "RangeError", message: "Boop reserves overflow a float: no price" });
  });

  test("finite reserves whose quotient overflows are refused", () => {
    assert.throws(() => boopPrice({ virtualSolReserves: 10n ** 300n, virtualTokenReserves: 1n }, 18), { name: "RangeError", message: "Boop price is not finite: no price" });
  });

  test("decimals outside 0..18 keep the read-from-the-mint refusal", () => {
    for (const decimals of [-1, 19, 6.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => boopPrice({ virtualSolReserves: 1n, virtualTokenReserves: 1n }, decimals), /read from the mint/);
    }
  });

  test("each reserve getter is read exactly once", () => {
    const reads = { sol: 0, tokens: 0 };
    const curve = {
      get virtualSolReserves() { reads.sol += 1; return reads.sol === 1 ? 2_000_000_000n : -2_000_000_000n; },
      get virtualTokenReserves() { reads.tokens += 1; return reads.tokens === 1 ? 1_000_000_000n : 0n; },
    };
    assert.equal(boopPrice(curve, 9), 2);
    assert.deepEqual(reads, { sol: 1, tokens: 1 });
  });
});

describe("boopProgress inputs and bigint clamping (synthetic)", () => {
  test("progress floors below the target and is not eligible", () => {
    assert.deepEqual(boopProgress(decodeBoopBondingCurve(syntheticCurve())), { progressBps: 4705, progressPpm: 470_588, eligible: false });
    assert.deepEqual(boopProgress({ solReserves: 0n, graduationTarget: 85_000_000_000n }), { progressBps: 0, progressPpm: 0, eligible: false });
    assert.deepEqual(boopProgress({ solReserves: 1n, graduationTarget: 3n }), { progressBps: 3333, progressPpm: 333_333, eligible: false });
    assert.deepEqual(boopProgress({ solReserves: 84_999_999_999n, graduationTarget: 85_000_000_000n }), { progressBps: 9999, progressPpm: 999_999, eligible: false });
  });

  test("at or past the target it returns the exact caps and is eligible", () => {
    const full = { progressBps: 10_000, progressPpm: 1_000_000, eligible: true };
    assert.deepEqual(boopProgress({ solReserves: 85_000_000_000n, graduationTarget: 85_000_000_000n }), full);
    assert.deepEqual(boopProgress({ solReserves: 85_000_000_001n, graduationTarget: 85_000_000_000n }), full);
    assert.deepEqual(boopProgress({ solReserves: U64_MAX, graduationTarget: 1n }), full);
    assert.deepEqual(boopProgress({ solReserves: HUGE, graduationTarget: 1n }), full);
  });

  test("bigint values beyond 2^53 stay exact below the target", () => {
    assert.deepEqual(boopProgress({ solReserves: 2n ** 199n, graduationTarget: 2n ** 200n }), { progressBps: 5000, progressPpm: 500_000, eligible: false });
    assert.deepEqual(boopProgress({ solReserves: HUGE - 1n, graduationTarget: HUGE }), { progressBps: 9999, progressPpm: 999_999, eligible: false });
  });

  test("negative SOL reserves are refused instead of negative progress", () => {
    assert.throws(() => boopProgress({ solReserves: -1n, graduationTarget: 100n }), { name: "RangeError", message: "SOL reserves are negative: progress is undefined" });
    assert.throws(() => boopProgress({ solReserves: -HUGE, graduationTarget: 1n }), RangeError);
  });

  test("a zero or negative graduation target is refused", () => {
    assert.throws(() => boopProgress({ solReserves: 0n, graduationTarget: 0n }), { name: "RangeError", message: "graduation target is zero: progress is undefined" });
    assert.throws(() => boopProgress({ solReserves: 1n, graduationTarget: -5n }), { name: "RangeError", message: "graduation target is negative: progress is undefined" });
  });

  test("numbers, strings, nullish and missing values are TypeErrors", () => {
    const cases: [unknown, string][] = [
      [{ solReserves: 50, graduationTarget: 100n }, "SOL reserves must be a bigint, got number"],
      [{ solReserves: 50n, graduationTarget: 100 }, "graduation target must be a bigint, got number"],
      [{ solReserves: "50", graduationTarget: 100n }, "SOL reserves must be a bigint, got string"],
      [{ solReserves: 50n }, "graduation target must be a bigint, got undefined"],
      [{}, "SOL reserves must be a bigint, got undefined"],
      [null, "Boop curve must be an object, got null"],
      [undefined, "Boop curve must be an object, got undefined"],
      ["curve", "Boop curve must be an object, got string"],
    ];
    for (const [curve, message] of cases) {
      assert.throws(() => boopProgress(curve as Parameters<typeof boopProgress>[0]), { name: "TypeError", message });
    }
  });

  test("bps is the floor of ppm over 100, and eligible means 10,000 bps", () => {
    const targets = [1n, 3n, 7n, 100n, 9_999n, 85_000_000_000n, U64_MAX];
    for (const graduationTarget of targets) {
      const sols = [0n, 1n, graduationTarget / 3n, graduationTarget / 2n, graduationTarget - 1n, graduationTarget, graduationTarget + 1n];
      for (const solReserves of sols) {
        const progress = boopProgress({ solReserves, graduationTarget });
        assert.ok(Number.isSafeInteger(progress.progressBps) && progress.progressBps >= 0 && progress.progressBps <= 10_000);
        assert.ok(Number.isSafeInteger(progress.progressPpm) && progress.progressPpm >= 0 && progress.progressPpm <= 1_000_000);
        assert.equal(progress.progressBps, Math.floor(progress.progressPpm / 100));
        assert.equal(progress.eligible, progress.progressBps === 10_000);
        assert.equal(progress.eligible, solReserves >= graduationTarget);
      }
    }
  });
});
