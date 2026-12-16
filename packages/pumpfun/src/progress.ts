import { quoteBuyForTokens, type CurveState } from "./curve.js";

/**
 * Graduation progress of a decoded bonding curve.
 *
 * Exact and integer-only: everything is read from the curve account's own
 * reserves (decodeBondingCurve, or a CurveState from the curve model), with no
 * launch parameters, floats or network reads.
 *
 *   quoteToGraduate = quote that must still enter the curve to buy the last
 *                     real tokens, by the exact-output rule in curve.ts
 *                     (quoteBuyForTokens): floor(rT x vQ / (vT - rT)) + 1
 *   progress        = realQuoteReserves / (realQuoteReserves + quoteToGraduate)
 *
 * The curve completes when its real token reserves reach zero, so the
 * denominator is the real quote this curve holds at the moment a buy-out from
 * here completes it. On a fresh curve with the observed launch parameters it
 * is 85,005,359,057, one lamport above completionQuoteReserves(): the final
 * buy rounds up. Unlike graduationProgress() in curve.ts this needs no global
 * launch parameters and is never a float.
 *
 * Amounts are quote base units: lamports for a SOL curve (quoteMint null),
 * otherwise the quote mint's base units. quoteToGraduate is what enters the
 * curve only. The venue's protocol and creator fees are charged on top of it,
 * and any first-slot (Block 0) tax is not modelled (frontier F11). Bark adds no
 * fee here: its fee is 0 bps.
 *
 * States:
 *   graduated - the complete flag is set. The flag alone decides, whatever the
 *               reserves say: a migrated curve keeps the flag and its reserves
 *               no longer describe a curve.
 *   bonding   - the flag is clear and the reserves price a buy-out.
 *   unknown   - a field is missing, or the reserves contradict an open curve
 *               (no real tokens left with the flag clear, a negative reserve,
 *               or reserves the curve formula cannot price). Unknown is never
 *               shown as 0% or as graduated.
 *
 * This is a pure function over reserves. The venue rule for an
 * "extended-unknown" account layout (owner decision A8) is the caller's.
 */

/** An exact fraction, 0 <= numerator <= denominator and denominator > 0. Not reduced. */
export interface GraduationRatio {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

/** A field curveGraduation needs; listed when it is missing. */
export type GraduationField =
  | "complete"
  | "virtualTokenReserves"
  | "virtualQuoteReserves"
  | "realTokenReserves"
  | "realQuoteReserves";

/**
 * The curve fields curveGraduation reads. A decoded BondingCurveAccount and a
 * CurveState both fit; a record from a store or wire may leave fields out.
 */
export type CurveGraduationInput = {
  readonly [K in GraduationField]?: CurveState[K] | null;
};

export type CurveGraduation =
  | {
      readonly status: "bonding";
      /** realQuoteReserves / (realQuoteReserves + quoteToGraduate); always below 1. */
      readonly progress: GraduationRatio;
      /** The curve's real quote reserves. */
      readonly quoteRaised: bigint;
      /** Quote into the curve that completes it, venue fees excluded. At least 1. */
      readonly quoteToGraduate: bigint;
    }
  | {
      readonly status: "graduated";
      /** Always 1/1. */
      readonly progress: GraduationRatio;
      /** Always 0. */
      readonly quoteToGraduate: bigint;
    }
  | {
      readonly status: "unknown";
      readonly reason: "missing-fields";
      readonly missing: readonly GraduationField[];
    }
  | {
      readonly status: "unknown";
      readonly reason: "inconsistent-reserves";
    };

const GRADUATION_FIELDS: readonly GraduationField[] = [
  "complete",
  "virtualTokenReserves",
  "virtualQuoteReserves",
  "realTokenReserves",
  "realQuoteReserves",
];

function isMissing(curve: CurveGraduationInput, field: GraduationField): boolean {
  return field === "complete"
    ? typeof curve.complete !== "boolean"
    : typeof curve[field] !== "bigint";
}

/** Graduation progress and the quote still needed, from a decoded curve. */
export function curveGraduation(curve: CurveGraduationInput): CurveGraduation {
  if (curve.complete === true) {
    return { status: "graduated", progress: { numerator: 1n, denominator: 1n }, quoteToGraduate: 0n };
  }

  const { complete, virtualTokenReserves, virtualQuoteReserves, realTokenReserves, realQuoteReserves } = curve;
  if (
    complete !== false ||
    typeof virtualTokenReserves !== "bigint" ||
    typeof virtualQuoteReserves !== "bigint" ||
    typeof realTokenReserves !== "bigint" ||
    typeof realQuoteReserves !== "bigint"
  ) {
    return {
      status: "unknown",
      reason: "missing-fields",
      missing: GRADUATION_FIELDS.filter((field) => isMissing(curve, field)),
    };
  }

  if (
    realTokenReserves <= 0n ||
    realQuoteReserves < 0n ||
    virtualQuoteReserves <= 0n ||
    realTokenReserves >= virtualTokenReserves
  ) {
    return { status: "unknown", reason: "inconsistent-reserves" };
  }

  // The checks above are the ones quoteBuyForTokens refuses on, so it cannot
  // throw here. It reads neither the supply nor the fee parameters.
  const reserves: CurveState = {
    virtualTokenReserves,
    virtualQuoteReserves,
    realTokenReserves,
    realQuoteReserves,
    tokenTotalSupply: 0n,
    complete: false,
  };
  const quoteToGraduate = quoteBuyForTokens(reserves, realTokenReserves);
  return {
    status: "bonding",
    progress: { numerator: realQuoteReserves, denominator: realQuoteReserves + quoteToGraduate },
    quoteRaised: realQuoteReserves,
    quoteToGraduate,
  };
}

/**
 * Progress as a percentage string, rounded down so an open curve never reads
 * 100%. A graduated curve reads 100%, an unknown one reads "unknown".
 *
 *   formatGraduation(curveGraduation(curve))    -> "42.84%"
 *   formatGraduation(curveGraduation(curve), 0) -> "42%"
 */
export function formatGraduation(graduation: CurveGraduation, fractionDigits = 2): string {
  if (!Number.isInteger(fractionDigits) || fractionDigits < 0 || fractionDigits > 18) {
    throw new RangeError("fractionDigits must be an integer from 0 to 18");
  }
  if (graduation.status === "unknown") {
    return "unknown";
  }
  let scale = 1n;
  for (let digit = 0; digit < fractionDigits; digit += 1) {
    scale *= 10n;
  }
  const { numerator, denominator } = graduation.progress;
  const scaled = (numerator * 100n * scale) / denominator;
  const whole = (scaled / scale).toString();
  if (fractionDigits === 0) {
    return whole + "%";
  }
  return whole + "." + (scaled % scale).toString().padStart(fractionDigits, "0") + "%";
}
