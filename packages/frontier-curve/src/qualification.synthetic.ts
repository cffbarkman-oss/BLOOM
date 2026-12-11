import { isDeepStrictEqual } from "node:util";
import type { CurveParams, ExactRational } from "@bark/curve";
import { createConfigAEngine } from "./config-a.synthetic.js";
import { ConservativeIntegerPolicy } from "./policy.js";
import { difference, divide, floor, rational } from "./rational.js";
import { Q, U, type Path } from "./model.synthetic.js";

// The DBC single-interval adapter stores sqrt(price) and liquidity scaled by 2^64.
function sqrtFloor(n: bigint): bigint {
  if (n < 2n) return n;
  let upper = n;
  let next = (upper + 1n) / 2n;
  while (next < upper) {
    upper = next;
    next = (upper + n / upper) / 2n;
  }
  return upper;
}

function encodeOpening(path: Path, x: ExactRational, y: ExactRational) {
  if (path === "launchlab-cpmm") {
    const encoded = ConservativeIntegerPolicy.opening({ x, y });
    if (encoded.x.numerator <= 0n || encoded.x.numerator > U || encoded.y.numerator > U)
      throw new RangeError("LaunchLab reserve outside u64");
    return { fields: { base: encoded.x.numerator, quote: encoded.y.numerator }, ...encoded };
  }
  const price = divide(y, x);
  const sqrt = sqrtFloor(price.numerator * Q * Q / price.denominator);
  const liquidity = floor(rational(x.numerator * sqrt, x.denominator));
  if (sqrt <= 0n || sqrt >= Q * Q || liquidity <= 0n || liquidity >= Q * Q)
    throw new RangeError("DBC interval outside positive u128");
  return { fields: { sqrt, liquidity }, x: rational(liquidity, sqrt), y: rational(liquidity * sqrt, Q * Q) };
}

function qualify(path: Path, params: CurveParams, disclosed?: unknown) {
  const { x, y } = createConfigAEngine(params, "exact-out").opening;
  if (params.maxSupply > U || params.netQuoteTarget > U) throw new RangeError("allocation outside u64");
  const encoded = encodeOpening(path, x, y);
  const target = divide(y, x);
  const priceCrossProduct = difference(rational(encoded.y.numerator * target.denominator, encoded.y.denominator),
    rational(encoded.x.numerator * target.numerator, encoded.x.denominator));
  const disclosure = { synthetic: true, profile: "test", path, params: structuredClone(params),
    fields: encoded.fields, ideal: { x, y }, effective: { x: encoded.x, y: encoded.y },
    difference: { token: difference(encoded.x, x), quote: difference(encoded.y, y), priceCrossProduct } } as const;
  return { admitted: isDeepStrictEqual(disclosure, disclosed), disclosure };
}

export const venueConfigurations = {
  "dbc-damm": (params, disclosure?: unknown) => qualify("dbc-damm", params, disclosure),
  "launchlab-cpmm": (params, disclosure?: unknown) => qualify("launchlab-cpmm", params, disclosure),
} satisfies Record<Path, (params: CurveParams, disclosure?: unknown) => ReturnType<typeof qualify>>;
