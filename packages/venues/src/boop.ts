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

export function decodeBoopBondingCurve(data: Uint8Array): BoopBondingCurve {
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

/** SOL per token from the virtual reserves. The mint decimals are required: the live curve holds 1e18 raw tokens, which is 1e9 tokens only if the mint has 9 decimals. */
export function boopPrice(curve: Pick<BoopBondingCurve, "virtualSolReserves" | "virtualTokenReserves">, tokenDecimals: number): number {
  if (curve.virtualTokenReserves <= 0n) throw new Error("virtual token reserves are zero: no price");
  if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 18) throw new Error("token decimals must be read from the mint, 0..18");
  const sol = Number(curve.virtualSolReserves) / 1e9;
  const tokens = Number(curve.virtualTokenReserves) / 10 ** tokenDecimals;
  return sol / tokens;
}

export interface BoopProgress {
  progressBps: number;
  progressPpm: number;
  eligible: boolean;
}

export function boopProgress(curve: Pick<BoopBondingCurve, "solReserves" | "graduationTarget">): BoopProgress {
  if (curve.graduationTarget <= 0n) throw new Error("graduation target is zero: progress is undefined");
  return {
    progressBps: Math.min(10_000, Number((curve.solReserves * 10_000n) / curve.graduationTarget)),
    progressPpm: Math.min(1_000_000, Number((curve.solReserves * 1_000_000n) / curve.graduationTarget)),
    eligible: curve.solReserves >= curve.graduationTarget,
  };
}
