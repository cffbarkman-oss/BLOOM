import { encodeBase58 } from "@bark/solana";

/**
 * Moonshot CurveAccount, from the current decoder source rather than the stale IDL.
 *
 * The published IDL describes 73 bytes and no discriminator; the chain has 409-byte Anchor accounts whose
 * discriminator is sha256("account:CurveAccount") = 085b531c84d8f816. The difference is the tail: a
 * migration_target enum and 327 reserved bytes. carbon-moonshot-decoder 0.6.2 shows the current fields, and
 * the arithmetic closes exactly: 8 + 73 + 1 + 327 = 409.
 */

export const MOONSHOT_PROGRAM_ID = "MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagDL3qcqUQTrG";
export const MOONSHOT_CURVE_SIZE = 409;
export const MOONSHOT_CURVE_DISCRIMINATOR = "085b531c84d8f816";

export interface MoonshotCurve {
  totalSupply: bigint;
  curveAmount: bigint;
  mint: string;
  decimals: number;
  collateralCurrency: number;
  curveType: number;
  marketcapThreshold: bigint;
  marketcapCurrency: number;
  migrationFee: bigint;
  coefB: number;
  bump: number;
  migrationTarget: number;
}

export class MoonshotDecodeError extends Error {
  public override readonly name = "MoonshotDecodeError";
}

function u64(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value;
}

function u32(data: Uint8Array, offset: number): number {
  return ((data[offset] as number) | ((data[offset + 1] as number) << 8) | ((data[offset + 2] as number) << 16) | ((data[offset + 3] as number) << 24)) >>> 0;
}

export function decodeMoonshotCurve(data: Uint8Array): MoonshotCurve {
  if (data.length !== MOONSHOT_CURVE_SIZE) throw new MoonshotDecodeError("Moonshot curve must be 409 bytes, got " + data.length);
  let disc = "";
  for (let i = 0; i < 8; i += 1) disc += (data[i] as number).toString(16).padStart(2, "0");
  if (disc !== MOONSHOT_CURVE_DISCRIMINATOR) throw new MoonshotDecodeError("Not a Moonshot CurveAccount");
  return {
    totalSupply: u64(data, 8),
    curveAmount: u64(data, 16),
    mint: encodeBase58(data.slice(24, 56)),
    decimals: data[56] as number,
    collateralCurrency: data[57] as number,
    curveType: data[58] as number,
    marketcapThreshold: u64(data, 59),
    marketcapCurrency: data[67] as number,
    migrationFee: u64(data, 68),
    coefB: u32(data, 76),
    bump: data[80] as number,
    migrationTarget: data[81] as number,
  };
}

/** Share of the curve already sold, in bps and ppm; no price is claimed. */
export function moonshotSold(curve: Pick<MoonshotCurve, "totalSupply" | "curveAmount">): { soldBps: number; soldPpm: number } {
  if (curve.totalSupply <= 0n) throw new RangeError("total supply is zero: sold share is undefined");
  if (curve.curveAmount < 0n || curve.curveAmount > curve.totalSupply) {
    throw new RangeError("curve inventory outside total supply: sold share is undefined");
  }
  const sold = curve.totalSupply - curve.curveAmount;
  return {
    soldBps: Math.min(10_000, Number((sold * 10_000n) / curve.totalSupply)),
    soldPpm: Math.min(1_000_000, Number((sold * 1_000_000n) / curve.totalSupply)),
  };
}
