import { ByteReader, PublicKey } from "@bark/solana";
import { DISCRIMINATORS, matchesDiscriminator } from "./programs.js";
import { describeLayout, refuseChangedProgram, type LayoutEvidence, type LayoutRead, type UnknownTail } from "./layout.js";

/**
 * Pool account decoder.
 *
 * The IDL fields consume 279 bytes plus an 8-byte discriminator. The 301-byte
 * captured layout therefore has 14 unmapped bytes, preserved verbatim rather
 * than guessed at. That exact recorded shape (14 bytes, all zero) is labelled
 * "observed-unmapped": the known baseline, not drift (finding rev11-003). Any
 * other tail length, or a non-zero 14-byte tail, stays "extended-unknown", the
 * signal that the program has probably changed.
 *
 * Note that Pool does not store reserves: base and quote balances live in the
 * two token accounts it points at. Pricing reads those accounts, never this
 * struct.
 */

export const POOL_DECODED_LENGTH = 287;
export const POOL_OBSERVED_LENGTH = 301;

/** The recorded unmapped tail: bytes with no qualified field meaning, kept as evidence. */
interface ObservedPoolLayout {
  layout: "observed-unmapped";
  unknownTail: UnknownTail;
}

export type Pool = PoolFields & (LayoutEvidence<"pool"> | ObservedPoolLayout);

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

/**
 * With a read context on the mainnet path (owner pick A8), an "extended-unknown"
 * pool pauses the PumpSwap venue, and a paused venue's pools are refused as
 * "unavailable: venue program changed", so no price or quote is made from them.
 * Without a read context the decode is unchanged.
 */
export function decodePool(address: PublicKey | string, data: Uint8Array, read?: LayoutRead): Pool {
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
  const evidence = describeLayout("pool", pool.trailing);
  const observed = evidence.layout === "extended-unknown" && data.length === POOL_OBSERVED_LENGTH &&
    pool.trailing.every(byte => byte === 0);
  const decoded: Pool = observed
    ? { ...pool, layout: "observed-unmapped", unknownTail: evidence.unknownTail }
    : { ...pool, ...evidence };
  refuseChangedProgram(read, decoded.layout, decoded.address.toBase58(), message => new PoolDecodeError(message));
  return decoded;
}
