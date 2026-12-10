import { ByteReader, PublicKey } from "@bark/solana";
import { DISCRIMINATORS, matchesDiscriminator } from "./programs.js";
import { describeLayout, type LayoutEvidence } from "./layout.js";

/**
 * Pool account decoder.
 *
 * The IDL fields consume 279 bytes plus an 8-byte discriminator. The 301-byte
 * captured layout therefore has 14 unmapped bytes, preserved verbatim as
 * extended-unknown rather than guessed at.
 *
 * Note that Pool does not store reserves: base and quote balances live in the
 * two token accounts it points at. Pricing reads those accounts, never this
 * struct.
 */

export const POOL_DECODED_LENGTH = 287;
export const POOL_OBSERVED_LENGTH = 301;

export type Pool = PoolFields & LayoutEvidence<"pool">;

interface PoolFields {
  address: PublicKey;
  poolBump: number;
  index: number;
  creator: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
  lpMint: PublicKey;
  poolBaseTokenAccount: PublicKey;
  poolQuoteTokenAccount: PublicKey;
  lpSupply: bigint;
  coinCreator: PublicKey;
  isMayhemMode: boolean;
  isCashbackCoin: boolean;
  virtualQuoteReserves: bigint;
  creatorFeeBps: bigint;
  canEditCreatorFee: boolean;
  isHolderReward: boolean;
  protocolFees: bigint;
  creatorFees: bigint;
  trailing: Uint8Array;
}

export class PoolDecodeError extends Error {
  public override readonly name = "PoolDecodeError";
}

export function decodePool(address: PublicKey | string, data: Uint8Array): Pool {
  if (!matchesDiscriminator(data, DISCRIMINATORS.pool)) {
    throw new PoolDecodeError("Not a PumpSwap pool account");
  }
  if (data.length < POOL_DECODED_LENGTH) {
    throw new PoolDecodeError("Buffer underflow: pool account requires at least " + POOL_DECODED_LENGTH + " bytes, have " + data.length);
  }

  const reader = new ByteReader(data);
  reader.skip(8);

  const pool: PoolFields = {
    address: new PublicKey(address),
    poolBump: reader.u8(),
    index: reader.u16(),
    creator: new PublicKey(reader.bytes(32)),
    baseMint: new PublicKey(reader.bytes(32)),
    quoteMint: new PublicKey(reader.bytes(32)),
    lpMint: new PublicKey(reader.bytes(32)),
    poolBaseTokenAccount: new PublicKey(reader.bytes(32)),
    poolQuoteTokenAccount: new PublicKey(reader.bytes(32)),
    lpSupply: reader.u64(),
    coinCreator: new PublicKey(reader.bytes(32)),
    isMayhemMode: reader.bool(),
    isCashbackCoin: reader.bool(),
    virtualQuoteReserves: reader.i128(),
    creatorFeeBps: reader.u64(),
    canEditCreatorFee: reader.bool(),
    isHolderReward: reader.bool(),
    protocolFees: reader.u64(),
    creatorFees: reader.u64(),
    trailing: new Uint8Array(0),
  };

  pool.trailing = reader.rest();
  return { ...pool, ...describeLayout("pool", pool.trailing) };
}
