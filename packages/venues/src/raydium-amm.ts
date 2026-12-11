import { encodeBase58 } from "@bark/solana";

/**
 * Raydium AMM v4 pool state, decoded from the Apache-2.0 program source.
 *
 * The struct is AmmInfo, #[repr(C, packed)]: 16 u64 header, Fees (8 u64), StateData (144 bytes),
 * then nine pubkeys, padding and four u64s. The field walk totals exactly 752 bytes, which is the
 * account size the program itself asserts - the offset check is the total.
 *
 * Addresses are base58 strings, amounts are bigints. No float ever touches a reserve.
 */

export const RAYDIUM_AMM_V4_PROGRAM_ID = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
export const AMM_V4_ACCOUNT_SIZE = 752;

export interface RaydiumAmmV4Pool {
  status: bigint;
  coinDecimals: number;
  pcDecimals: number;
  tradeFeeNumerator: bigint;
  tradeFeeDenominator: bigint;
  swapFeeNumerator: bigint;
  swapFeeDenominator: bigint;
  coinVault: string;
  pcVault: string;
  coinMint: string;
  pcMint: string;
  lpMint: string;
  market: string;
  ammOwner: string;
  lpAmount: bigint;
}

export class RaydiumDecodeError extends Error {
  public override readonly name = "RaydiumDecodeError";
}

function u64(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value;
}

function pubkey(data: Uint8Array, offset: number): string {
  return encodeBase58(data.slice(offset, offset + 32));
}

export function decodeRaydiumAmmV4(data: Uint8Array): RaydiumAmmV4Pool {
  if (data.length !== AMM_V4_ACCOUNT_SIZE) {
    throw new RaydiumDecodeError("Raydium AMM v4 pool must be 752 bytes, got " + data.length);
  }
  return {
    status: u64(data, 0),
    coinDecimals: Number(u64(data, 32)),
    pcDecimals: Number(u64(data, 40)),
    tradeFeeNumerator: u64(data, 144),
    tradeFeeDenominator: u64(data, 152),
    swapFeeNumerator: u64(data, 176),
    swapFeeDenominator: u64(data, 184),
    coinVault: pubkey(data, 336),
    pcVault: pubkey(data, 368),
    coinMint: pubkey(data, 400),
    pcMint: pubkey(data, 432),
    lpMint: pubkey(data, 464),
    market: pubkey(data, 528),
    ammOwner: pubkey(data, 688),
    lpAmount: u64(data, 720),
  };
}
