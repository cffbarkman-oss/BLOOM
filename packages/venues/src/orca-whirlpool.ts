import { encodeBase58 } from "@bark/solana";

/**
 * Orca Whirlpool pool state, from the Apache-2.0 program source.
 *
 * Account = 8-byte Anchor discriminator + fields. The field walk totals 653 bytes, which is the size
 * the program allocates; a wrong offset would not sum to that.
 *
 * fee_rate is stored in hundredths of a basis point (so 3000 = 30 bps), while protocol_fee_rate is in
 * basis points. That asymmetry is the program's, and mixing them up prices a swap wrong by 100x.
 */

export const ORCA_WHIRLPOOL_PROGRAM_ID = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
export const WHIRLPOOL_ACCOUNT_SIZE = 653;
export const WHIRLPOOL_DISCRIMINATOR = "3f95d10ce1806309";

export interface OrcaWhirlpool {
  whirlpoolsConfig: string;
  tickSpacing: number;
  /** Hundredths of a basis point: 3000 = 30 bps. */
  feeRateHundredthsBps: number;
  /** Basis points. */
  protocolFeeRateBps: number;
  liquidity: bigint;
  sqrtPrice: bigint;
  tickCurrentIndex: number;
  tokenMintA: string;
  tokenVaultA: string;
  tokenMintB: string;
  tokenVaultB: string;
  rewardLastUpdatedTimestamp: bigint;
}

export class OrcaDecodeError extends Error {
  public override readonly name = "OrcaDecodeError";
}

function u64(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value;
}

function u128(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 15; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value;
}

function u16(data: Uint8Array, offset: number): number {
  return (data[offset] as number) | ((data[offset + 1] as number) << 8);
}

function i32(data: Uint8Array, offset: number): number {
  const raw = (data[offset] as number) | ((data[offset + 1] as number) << 8) | ((data[offset + 2] as number) << 16) | ((data[offset + 3] as number) << 24);
  return raw | 0;
}

function pubkey(data: Uint8Array, offset: number): string {
  return encodeBase58(data.slice(offset, offset + 32));
}

export function decodeOrcaWhirlpool(data: Uint8Array): OrcaWhirlpool {
  if (data.length !== WHIRLPOOL_ACCOUNT_SIZE) {
    throw new OrcaDecodeError("Whirlpool must be 653 bytes, got " + data.length);
  }
  let disc = "";
  for (let i = 0; i < 8; i += 1) disc += (data[i] as number).toString(16).padStart(2, "0");
  if (disc !== WHIRLPOOL_DISCRIMINATOR) throw new OrcaDecodeError("Not an Orca Whirlpool account");
  return {
    whirlpoolsConfig: pubkey(data, 8),
    tickSpacing: u16(data, 41),
    feeRateHundredthsBps: u16(data, 45),
    protocolFeeRateBps: u16(data, 47),
    liquidity: u128(data, 49),
    sqrtPrice: u128(data, 65),
    tickCurrentIndex: i32(data, 81),
    tokenMintA: pubkey(data, 101),
    tokenVaultA: pubkey(data, 133),
    tokenMintB: pubkey(data, 181),
    tokenVaultB: pubkey(data, 213),
    rewardLastUpdatedTimestamp: u64(data, 261),
  };
}
