import { ByteReader, PublicKey } from "@bark/solana";
import { DISCRIMINATORS, matchesDiscriminator } from "./programs.js";
import { describeLayout, type LayoutEvidence } from "./layout.js";

/**
 * Swap events.
 *
 * SellEvent decodes in full and the captured payload consumes exactly its 441
 * body bytes. BuyEvent uses the same shape plus three fields the sell path does
 * not carry (min_base_amount_out, quote_amount_in_with_lp_fee, user_quote_amount_in)
 * and has not been observed in this capture - it is decoded from the IDL and
 * marked as such.
 *
 * The relevant fee arithmetic, verified on the sell:
 *
 *   1,140,772,847,528 base in
 *   gross out            8,415,430,628
 *   lp fee   20 bps         16,830,862
 *   protocol  5 bps          4,207,716
 *   creator  75 bps         63,115,730
 *   user received        8,331,276,320
 *
 * Every fee is ceil(gross x bps / 10,000), and the three sum to exactly 1% of
 * gross. The pool's quote reserve falls by gross, not by the user's proceeds.
 */

export type AmmSellEvent = AmmSellEventFields & LayoutEvidence<"sell">;

interface AmmSellEventFields {
  /** Direction from the event discriminator, independent of layout drift. */
  side: "sell";
  timestamp: number;
  baseAmountIn: bigint;
  minQuoteAmountOut: bigint;
  userBaseTokenReserves: bigint;
  userQuoteTokenReserves: bigint;
  poolBaseTokenReserves: bigint;
  poolQuoteTokenReserves: bigint;
  quoteAmountOut: bigint;
  lpFeeBasisPoints: number;
  lpFee: bigint;
  protocolFeeBasisPoints: number;
  protocolFee: bigint;
  quoteAmountOutWithoutLpFee: bigint;
  userQuoteAmountOut: bigint;
  pool: PublicKey;
  user: PublicKey;
  userBaseTokenAccount: PublicKey;
  userQuoteTokenAccount: PublicKey;
  protocolFeeRecipient: PublicKey;
  protocolFeeRecipientTokenAccount: PublicKey;
  coinCreator: PublicKey;
  coinCreatorFeeBasisPoints: number;
  coinCreatorFee: bigint;
  cashbackFeeBasisPoints: number;
  cashback: bigint;
  buybackFeeBasisPoints: number;
  buybackFee: bigint;
  virtualQuoteReserves: bigint;
  canBoost: boolean;
  baseSupply: bigint;
  holderRewardsBps: number;
  holderRewards: bigint;
  creatorFeeUnclaimed: bigint;
  quoteTransferFee: bigint;
  trailing: Uint8Array;
}

export type AmmBuyEvent = AmmBuyEventFields & LayoutEvidence<"buy">;

interface AmmBuyEventFields {
  /** Direction from the event discriminator, independent of layout drift. */
  side: "buy";
  timestamp: number;
  baseAmountOut: bigint;
  maxQuoteAmountIn: bigint;
  userBaseTokenReserves: bigint;
  userQuoteTokenReserves: bigint;
  poolBaseTokenReserves: bigint;
  poolQuoteTokenReserves: bigint;
  quoteAmountIn: bigint;
  lpFeeBasisPoints: number;
  lpFee: bigint;
  protocolFeeBasisPoints: number;
  protocolFee: bigint;
  quoteAmountInWithLpFee: bigint;
  userQuoteAmountIn: bigint;
  pool: PublicKey;
  user: PublicKey;
  userBaseTokenAccount: PublicKey;
  userQuoteTokenAccount: PublicKey;
  protocolFeeRecipient: PublicKey;
  protocolFeeRecipientTokenAccount: PublicKey;
  coinCreator: PublicKey;
  coinCreatorFeeBasisPoints: number;
  coinCreatorFee: bigint;
  trackVolume: boolean;
  totalUnclaimedTokens: bigint;
  totalClaimedTokens: bigint;
  currentSolVolume: bigint;
  lastUpdateTimestamp: number;
  minBaseAmountOut: bigint;
  ixName: string;
  cashbackFeeBasisPoints: number;
  cashback: bigint;
  buybackFeeBasisPoints: number;
  buybackFee: bigint;
  virtualQuoteReserves: bigint;
  canBoost: boolean;
  baseSupply: bigint;
  holderRewardsBps: number;
  holderRewards: bigint;
  creatorFeeUnclaimed: bigint;
  quoteTransferFee: bigint;
  trailing: Uint8Array;
  /** True when decoded from the IDL without a live sample. */
  unverified: boolean;
}

export type AmmSwapEvent = AmmSellEvent | AmmBuyEvent;

export class EventDecodeError extends Error {
  public override readonly name = "EventDecodeError";
}

/** Preserve the public decoder error contract for bounds-checked reads. */
function withEventDecodeError<T>(decode: () => T): T {
  try {
    return decode();
  } catch (error) {
    if (error instanceof RangeError) {
      throw new EventDecodeError(error.message, { cause: error });
    }
    throw error;
  }
}

function readString(reader: ByteReader): string {
  const length = reader.u32();
  return new TextDecoder().decode(reader.bytes(length));
}

export function decodeSellEvent(data: Uint8Array): AmmSellEvent {
  return withEventDecodeError(() => readSellEvent(data));
}

function readSellEvent(data: Uint8Array): AmmSellEvent {
  if (!matchesDiscriminator(data, DISCRIMINATORS.sellEvent)) {
    throw new EventDecodeError("Not a PumpSwap SellEvent");
  }
  const r = new ByteReader(data);
  r.skip(8);
  const event: AmmSellEventFields = {
    side: "sell",
    timestamp: Number(r.i64()),
    baseAmountIn: r.u64(),
    minQuoteAmountOut: r.u64(),
    userBaseTokenReserves: r.u64(),
    userQuoteTokenReserves: r.u64(),
    poolBaseTokenReserves: r.u64(),
    poolQuoteTokenReserves: r.u64(),
    quoteAmountOut: r.u64(),
    lpFeeBasisPoints: Number(r.u64()),
    lpFee: r.u64(),
    protocolFeeBasisPoints: Number(r.u64()),
    protocolFee: r.u64(),
    quoteAmountOutWithoutLpFee: r.u64(),
    userQuoteAmountOut: r.u64(),
    pool: new PublicKey(r.bytes(32)),
    user: new PublicKey(r.bytes(32)),
    userBaseTokenAccount: new PublicKey(r.bytes(32)),
    userQuoteTokenAccount: new PublicKey(r.bytes(32)),
    protocolFeeRecipient: new PublicKey(r.bytes(32)),
    protocolFeeRecipientTokenAccount: new PublicKey(r.bytes(32)),
    coinCreator: new PublicKey(r.bytes(32)),
    coinCreatorFeeBasisPoints: Number(r.u64()),
    coinCreatorFee: r.u64(),
    cashbackFeeBasisPoints: Number(r.u64()),
    cashback: r.u64(),
    buybackFeeBasisPoints: Number(r.u64()),
    buybackFee: r.u64(),
    virtualQuoteReserves: 0n,
    canBoost: false,
    baseSupply: 0n,
    holderRewardsBps: 0,
    holderRewards: 0n,
    creatorFeeUnclaimed: 0n,
    quoteTransferFee: 0n,
    trailing: new Uint8Array(0),
  };
  event.virtualQuoteReserves = r.i128();
  event.canBoost = r.bool();
  event.baseSupply = r.u64();
  event.holderRewardsBps = Number(r.u64());
  event.holderRewards = r.u64();
  event.creatorFeeUnclaimed = r.u64();
  event.quoteTransferFee = r.u64();
  event.trailing = r.rest();
  return { ...event, ...describeLayout("sell", event.trailing) };
}

export function decodeBuyEvent(data: Uint8Array): AmmBuyEvent {
  return withEventDecodeError(() => readBuyEvent(data));
}

function readBuyEvent(data: Uint8Array): AmmBuyEvent {
  if (!matchesDiscriminator(data, DISCRIMINATORS.buyEvent)) {
    throw new EventDecodeError("Not a PumpSwap BuyEvent");
  }
  const r = new ByteReader(data);
  r.skip(8);
  const event: AmmBuyEventFields = {
    side: "buy",
    timestamp: Number(r.i64()),
    baseAmountOut: r.u64(),
    maxQuoteAmountIn: r.u64(),
    userBaseTokenReserves: r.u64(),
    userQuoteTokenReserves: r.u64(),
    poolBaseTokenReserves: r.u64(),
    poolQuoteTokenReserves: r.u64(),
    quoteAmountIn: r.u64(),
    lpFeeBasisPoints: Number(r.u64()),
    lpFee: r.u64(),
    protocolFeeBasisPoints: Number(r.u64()),
    protocolFee: r.u64(),
    quoteAmountInWithLpFee: r.u64(),
    userQuoteAmountIn: r.u64(),
    pool: new PublicKey(r.bytes(32)),
    user: new PublicKey(r.bytes(32)),
    userBaseTokenAccount: new PublicKey(r.bytes(32)),
    userQuoteTokenAccount: new PublicKey(r.bytes(32)),
    protocolFeeRecipient: new PublicKey(r.bytes(32)),
    protocolFeeRecipientTokenAccount: new PublicKey(r.bytes(32)),
    coinCreator: new PublicKey(r.bytes(32)),
    coinCreatorFeeBasisPoints: Number(r.u64()),
    coinCreatorFee: r.u64(),
    trackVolume: r.bool(),
    totalUnclaimedTokens: r.u64(),
    totalClaimedTokens: r.u64(),
    currentSolVolume: r.u64(),
    lastUpdateTimestamp: Number(r.i64()),
    minBaseAmountOut: r.u64(),
    ixName: readString(r),
    cashbackFeeBasisPoints: Number(r.u64()),
    cashback: r.u64(),
    buybackFeeBasisPoints: Number(r.u64()),
    buybackFee: r.u64(),
    virtualQuoteReserves: 0n,
    canBoost: false,
    baseSupply: 0n,
    holderRewardsBps: 0,
    holderRewards: 0n,
    creatorFeeUnclaimed: 0n,
    quoteTransferFee: 0n,
    trailing: new Uint8Array(0),
    unverified: true,
  };
  event.virtualQuoteReserves = r.i128();
  event.canBoost = r.bool();
  event.baseSupply = r.u64();
  event.holderRewardsBps = Number(r.u64());
  event.holderRewards = r.u64();
  event.creatorFeeUnclaimed = r.u64();
  event.quoteTransferFee = r.u64();
  event.trailing = r.rest();
  return { ...event, ...describeLayout("buy", event.trailing) };
}

/**
 * Emitted when a curve graduates and its liquidity becomes a PumpSwap pool.
 *
 * 344 bytes total, consuming exactly. Worth noting what it reveals: base_mint
 * here is wrapped SOL and quote_mint is the token, i.e. pools exist with SOL on
 * the BASE side. Any code that assumes "quote is always SOL" is wrong for part
 * of the market.
 */
export type AmmCreatePoolEvent = AmmCreatePoolEventFields & LayoutEvidence<"create-pool">;

interface AmmCreatePoolEventFields {
  timestamp: number;
  index: number;
  creator: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
  baseMintDecimals: number;
  quoteMintDecimals: number;
  baseAmountIn: bigint;
  quoteAmountIn: bigint;
  poolBaseAmount: bigint;
  poolQuoteAmount: bigint;
  minimumLiquidity: bigint;
  initialLiquidity: bigint;
  lpTokenAmountOut: bigint;
  poolBump: number;
  pool: PublicKey;
  lpMint: PublicKey;
  userBaseTokenAccount: PublicKey;
  userQuoteTokenAccount: PublicKey;
  coinCreator: PublicKey;
  isMayhemMode: boolean;
  creatorFeeBps: bigint;
  canEditCreatorFee: boolean;
  isHolderReward: boolean;
  trailing: Uint8Array;
}

export function decodeCreatePoolEvent(data: Uint8Array): AmmCreatePoolEvent {
  return withEventDecodeError(() => readCreatePoolEvent(data));
}

function readCreatePoolEvent(data: Uint8Array): AmmCreatePoolEvent {
  if (!matchesDiscriminator(data, DISCRIMINATORS.createPoolEvent)) {
    throw new EventDecodeError("Not a PumpSwap CreatePoolEvent");
  }
  const r = new ByteReader(data);
  r.skip(8);
  const event: AmmCreatePoolEventFields = {
    timestamp: Number(r.i64()),
    index: r.u16(),
    creator: new PublicKey(r.bytes(32)),
    baseMint: new PublicKey(r.bytes(32)),
    quoteMint: new PublicKey(r.bytes(32)),
    baseMintDecimals: r.u8(),
    quoteMintDecimals: r.u8(),
    baseAmountIn: r.u64(),
    quoteAmountIn: r.u64(),
    poolBaseAmount: r.u64(),
    poolQuoteAmount: r.u64(),
    minimumLiquidity: r.u64(),
    initialLiquidity: r.u64(),
    lpTokenAmountOut: r.u64(),
    poolBump: r.u8(),
    pool: new PublicKey(r.bytes(32)),
    lpMint: new PublicKey(r.bytes(32)),
    userBaseTokenAccount: new PublicKey(r.bytes(32)),
    userQuoteTokenAccount: new PublicKey(r.bytes(32)),
    coinCreator: new PublicKey(r.bytes(32)),
    isMayhemMode: r.bool(),
    creatorFeeBps: r.u64(),
    canEditCreatorFee: r.bool(),
    isHolderReward: r.bool(),
    trailing: new Uint8Array(0),
  };
  event.trailing = r.rest();
  return { ...event, ...describeLayout("create-pool", event.trailing) };
}

export function decodeSwapEvent(data: Uint8Array): AmmSwapEvent | null {
  if (matchesDiscriminator(data, DISCRIMINATORS.sellEvent)) {
    return decodeSellEvent(data);
  }
  if (matchesDiscriminator(data, DISCRIMINATORS.buyEvent)) {
    return decodeBuyEvent(data);
  }
  return null;
}
