import { encodeBase58 } from "@bark/solana";

/**
 * Boop bonding curve, from the published boop IDL (program boop8hVGQGqehUK2iVEMEnMrL5RbjywRzHKBmBE7ry4).
 *
 * 125 bytes: 8-byte discriminator, creator and mint, six u64 reserves and targets, three fee fields and a
 * status enum. Boop prices on virtual reserves like LaunchLab, and graduation is measured against
 * graduation_target rather than a market cap.
 */

export const BOOP_PROGRAM_ID = "boop8hVGQGqehUK2iVEMEnMrL5RbjywRzHKBmBE7ry4";
export const BOOP_CURVE_SIZE = 125;
export const BOOP_CURVE_DISCRIMINATOR = "17b7f83760d8ac60";

export interface BoopBondingCurve {
  creator: string;
  mint: string;
  virtualSolReserves: bigint;
  virtualTokenReserves: bigint;
  graduationTarget: bigint;
  graduationFee: bigint;
  solReserves: bigint;
  tokenReserves: bigint;
  dampingTerm: number;
  swapFeeBasisPoints: number;
  tokenForStakersBasisPoints: number;
  status: number;
}

export class BoopDecodeError extends Error {
  public override readonly name = "BoopDecodeError";
}

function u64(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value;
}

function pubkey(data: Uint8Array, offset: number): string {
  return encodeBase58(data.slice(offset, offset + 32));
}

/**
 * Decodes a Boop BondingCurve account. Only a Uint8Array (a Buffer is one) is accepted: an array, an
 * ArrayBuffer, a string or a wider typed array of the right length is refused with a TypeError rather than
 * read element by element, since a Uint16Array carrying the discriminator would otherwise decode to garbage.
 */
export function decodeBoopBondingCurve(data: Uint8Array): BoopBondingCurve {
  if (!(data instanceof Uint8Array)) throw new TypeError("Boop curve data must be a Uint8Array, got " + kindOf(data));
  if (data.length !== BOOP_CURVE_SIZE) throw new BoopDecodeError("Boop curve must be 125 bytes, got " + data.length);
  let disc = "";
  for (let i = 0; i < 8; i += 1) disc += (data[i] as number).toString(16).padStart(2, "0");
  if (disc !== BOOP_CURVE_DISCRIMINATOR) throw new BoopDecodeError("Not a Boop bonding curve account");
  return {
    creator: pubkey(data, 8),
    mint: pubkey(data, 40),
    virtualSolReserves: u64(data, 72),
    virtualTokenReserves: u64(data, 80),
    graduationTarget: u64(data, 88),
    graduationFee: u64(data, 96),
    solReserves: u64(data, 104),
    tokenReserves: u64(data, 112),
    dampingTerm: data[120] as number,
    swapFeeBasisPoints: data[121] as number,
    tokenForStakersBasisPoints: (data[122] as number) | ((data[123] as number) << 8),
    status: data[124] as number,
  };
}

/** Names the type of a refused input (for example Uint16Array or null) for an error message, never its value. */
function kindOf(value: unknown): string {
  if (value === null) return "null";
  if (typeof value !== "object") return typeof value;
  return Object.prototype.toString.call(value).slice(8, -1);
}

function requireObject(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null) throw new TypeError(what + " must be an object, got " + kindOf(value));
  return value as Record<string, unknown>;
}

/** A reserve or target must be a bigint as on chain, never a number, a string or undefined; the caller checks its range. */
function requireBigint(value: unknown, what: string): bigint {
  if (typeof value !== "bigint") throw new TypeError(what + " must be a bigint, got " + kindOf(value));
  return value;
}

/**
 * SOL per token from the virtual reserves. The mint decimals are required: the live curve holds 1e18 raw tokens, which is 1e9 tokens only if the mint has 9 decimals.
 *
 * Fails closed: each reserve is read once and must be a bigint, virtual SOL must be 0 or more and virtual
 * tokens more than 0. A reserve too large for a float, or a quotient that overflows, throws a RangeError
 * instead of returning Infinity or a false 0.
 */
export function boopPrice(curve: Pick<BoopBondingCurve, "virtualSolReserves" | "virtualTokenReserves">, tokenDecimals: number): number {
  const fields = requireObject(curve, "Boop curve");
  const virtualSolReserves = requireBigint(fields.virtualSolReserves, "virtual SOL reserves");
  const virtualTokenReserves = requireBigint(fields.virtualTokenReserves, "virtual token reserves");
  if (virtualSolReserves < 0n) throw new RangeError("virtual SOL reserves are negative: no price");
  if (virtualTokenReserves < 0n) throw new RangeError("virtual token reserves are negative: no price");
  if (virtualTokenReserves === 0n) throw new RangeError("virtual token reserves are zero: no price");
  if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 18) throw new Error("token decimals must be read from the mint, 0..18");
  const sol = Number(virtualSolReserves) / 1e9;
  const tokens = Number(virtualTokenReserves) / 10 ** tokenDecimals;
  // Number() of a bigint past about 1.8e308 is Infinity: as a divisor it would make the price a false 0.
  if (!Number.isFinite(sol) || !Number.isFinite(tokens)) throw new RangeError("Boop reserves overflow a float: no price");
  const price = sol / tokens;
  if (!Number.isFinite(price)) throw new RangeError("Boop price is not finite: no price");
  return price;
}

export interface BoopProgress {
  progressBps: number;
  progressPpm: number;
  eligible: boolean;
}

/**
 * Graduation progress, floored, from real SOL reserves against graduation_target. Fails closed like boopPrice:
 * both values must be bigints, reserves 0 or more and the target more than 0. A curve at or past its target
 * returns exactly 10,000 bps and 1,000,000 ppm before any Number conversion, so no value can overflow.
 */
export function boopProgress(curve: Pick<BoopBondingCurve, "solReserves" | "graduationTarget">): BoopProgress {
  const fields = requireObject(curve, "Boop curve");
  const solReserves = requireBigint(fields.solReserves, "SOL reserves");
  const graduationTarget = requireBigint(fields.graduationTarget, "graduation target");
  if (solReserves < 0n) throw new RangeError("SOL reserves are negative: progress is undefined");
  if (graduationTarget < 0n) throw new RangeError("graduation target is negative: progress is undefined");
  if (graduationTarget === 0n) throw new RangeError("graduation target is zero: progress is undefined");
  if (solReserves >= graduationTarget) return { progressBps: 10_000, progressPpm: 1_000_000, eligible: true };
  // Below the target both quotients are under their caps, so the conversions are exact.
  return {
    progressBps: Number((solReserves * 10_000n) / graduationTarget),
    progressPpm: Number((solReserves * 1_000_000n) / graduationTarget),
    eligible: false,
  };
}
