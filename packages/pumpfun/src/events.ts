import { ByteReader, PublicKey } from "@bark/solana";
import { DISCRIMINATORS, matchesDiscriminator } from "./programs.js";
import { describeUnknownTail, type UnknownTail } from "./layout.js";

/**
 * Anchor event decoders.
 *
 * Historical extended-layout captures have a 383-byte sell body and a
 * 382-byte buy body (the only difference is one character in ixName).
 * BR-2026-12-01-015 reports the appended block0_fee field. The fixtures
 * check known lengths, and unknown bytes beyond decoded fields are retained.
 *
 * Two traps this module exists to avoid:
 *
 * 1. Offset 153 is fee_basis_points, not a fee *amount*, in both supported layouts.
 *    Code reading that slot as an amount reports a 95-lamport fee on every trade.
 * 2. The event carries both SOL and quote reserve pairs. For a SOL-quoted
 *    curve they are equal; for a USDC-quoted curve they are not, and using the
 *    SOL pair would report the wrong price.
 */

/**
 * Historical TradeEvent from the pinned May 8, 2025 IDL (excluding the
 * 8-byte discriminator):
 * https://github.com/pump-fun/pump-public-docs/blob/e2b66e4fce2fc130955912315167dc41e56956ad/idl/pump.json#L2863
 *
 * Field                     Borsh type      Bytes
 * mint                      pubkey              32
 * sol_amount                u64                  8
 * token_amount              u64                  8
 * is_buy                    bool                 1
 * user                      pubkey              32
 * timestamp                 i64                  8
 * virtual_sol_reserves      u64                  8
 * virtual_token_reserves    u64                  8
 * real_sol_reserves         u64                  8
 * real_token_reserves       u64                  8
 * fee_recipient             pubkey              32
 * fee_basis_points          u64                  8
 * fee                       u64                  8
 * creator                   pubkey              32
 * creator_fee_basis_points  u64                  8
 * creator_fee               u64                  8
 * -----------------------------------------------
 * v1 total                                      217
 */
export const TRADE_EVENT_V1_BODY_LENGTH = 217;

/**
 * The pinned May 2025 IDL ends at creator_fee. The later extension below is
 * documented in docs/pumpfun.md and checked by the extended-layout fixtures.
 * Its minimum assumes an empty ix_name and an empty shareholders vector.
 *
 * Field                     Borsh type      Bytes (minimum)
 * v1 prefix                                     217
 * track_volume              bool                 1
 * total_unclaimed_tokens    u64                  8
 * total_claimed_tokens      u64                  8
 * current_sol_volume        u64                  8
 * last_update_timestamp     i64                  8
 * ix_name                   string               4 + UTF-8 byte length
 * mayhem_mode               bool                 1
 * cashback_fee_basis_points u64                  8
 * cashback                  u64                  8
 * buyback_fee_basis_points  u64                  8
 * buyback_fee               u64                  8
 * shareholders              vec<(pubkey,u16)>    4 + 34 per shareholder
 * quote_mint                pubkey              32
 * quote_amount              u64                  8
 * virtual_quote_reserves    u64                  8
 * real_quote_reserves       u64                  8
 * holder_rewards_bps        u64                  8
 * holder_rewards            u64                  8
 * creator_fee_unclaimed     u64                  8
 * -----------------------------------------------
 * v2 minimum                                    371
 *
 * 375 is the minimum through creator_fee_unclaimed only for "sell" with
 * no shareholders; "buy" takes 374. Optional quote_transfer_fee and
 * block0_fee each add eight bytes when present.
 */
export const TRADE_EVENT_V2_MIN_BODY_LENGTH = 371;

export interface TradeEventBase {
  mint: PublicKey;
  /** Quote moved by the trade in lamports, before fees. */
  solAmount: bigint;
  /** Tokens moved by the trade in base units. */
  tokenAmount: bigint;
  isBuy: boolean;
  user: PublicKey;
  timestamp: number;
  virtualSolReserves: bigint;
  virtualTokenReserves: bigint;
  realSolReserves: bigint;
  realTokenReserves: bigint;
  feeRecipient: PublicKey;
}

/** Legacy 217-byte body, projected onto the original v1 interface. */
export interface TradeEventV1 extends TradeEventBase {
  layout: "v1";
  feeAmount: bigint;
  creatorFee: bigint;
}

export interface Shareholder {
  address: PublicKey;
  shareBps: number;
}

/** A complete known prefix is distinguishable from that prefix plus unknown bytes. */
type EventLayout<T extends string> =
  | { layout: T; prefixLayout?: never; unknownTail?: never }
  | { layout: "extended-unknown"; prefixLayout: T; unknownTail: UnknownTail };

function eventLayout<T extends string>(known: T, trailing: Uint8Array): EventLayout<T> {
  return trailing.length === 0
    ? { layout: known }
    : { layout: "extended-unknown", prefixLayout: known, unknownTail: describeUnknownTail(trailing) };
}

/** Decoded known fields of the extended trade payload. */
export type TradeEventV2 = TradeEventBase & EventLayout<"v2"> & {
  feeBasisPoints: number;
  fee: bigint;
  creator: PublicKey;
  creatorFeeBasisPoints: number;
  creatorFee: bigint;
  trackVolume: boolean;
  totalUnclaimedTokens: bigint;
  totalClaimedTokens: bigint;
  currentSolVolume: bigint;
  lastUpdateTimestamp: number;
  /** "buy" or "sell" - the instruction that produced this event. */
  ixName: string;
  mayhemMode: boolean;
  cashbackFeeBasisPoints: number;
  cashback: bigint;
  buybackFeeBasisPoints: number;
  buybackFee: bigint;
  shareholders: Shareholder[];
  /** Zeroed for SOL-quoted curves. */
  quoteMint: PublicKey | null;
  quoteAmount: bigint;
  virtualQuoteReserves: bigint;
  realQuoteReserves: bigint;
  holderRewardsBps: number;
  holderRewards: bigint;
  creatorFeeUnclaimed: bigint;
  /** Null when this field was absent in a historical payload. */
  quoteTransferFee: bigint | null;
  /** @deprecated No authoritative numeric Block-0 fee observation is available. */
  block0Fee: null;
  /** Raw bytes of the reported field, null when absent; no fee interpretation. */
  block0FeeRaw: Uint8Array | null;
  /** Bytes beyond the known layout, kept for forward compatibility. */
  trailing: Uint8Array;
};

export type TradeEvent = TradeEventV1 | TradeEventV2;

export class EventDecodeError extends Error {
  public override readonly name = "EventDecodeError";

  /**
   * True when the refused record also has bytes past the layout this decoder knows.
   *
   * No event is returned to carry that flag, so the refusal carries it. The venue program has
   * probably changed (owner pick A8), and the caller must count the drift. The `cause` is then the
   * drifted layout with its tail evidence. A cut or partial record is never drift.
   */
  public get extendedUnknown(): boolean {
    return (this.cause as Partial<EventLayout<string>> | null | undefined)?.layout === "extended-unknown";
  }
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

/**
 * Narrows a decoded u64 or i64 to its public `number` field, or refuses the whole record.
 *
 * Beyond the safe integer range one double stands for several integers, so a plain Number() would
 * report a rate or time that the bytes do not hold. Such a value is never rounded or clamped.
 *
 * Call this only after the whole record is read. A changed program can shift any bytes into these
 * slots, so the refusal has to say whether the layout drifted.
 */
function exactNumber(value: bigint, field: string, layout: EventLayout<string>): number {
  const narrowed = Number(value);
  if (!Number.isSafeInteger(narrowed)) {
    throw new EventDecodeError(
      field + " is not a safe integer: " + value,
      layout.layout === "extended-unknown" ? { cause: layout } : undefined,
    );
  }
  return narrowed;
}

/** The shared prefix as read, with its timestamp not yet narrowed. */
function readCommon(reader: ByteReader): Omit<TradeEventBase, "timestamp"> & { timestamp: bigint } {
  return {
    mint: new PublicKey(reader.bytes(32)),
    solAmount: reader.u64(),
    tokenAmount: reader.u64(),
    isBuy: reader.bool(),
    user: new PublicKey(reader.bytes(32)),
    timestamp: reader.i64(),
    virtualSolReserves: reader.u64(),
    virtualTokenReserves: reader.u64(),
    realSolReserves: reader.u64(),
    realTokenReserves: reader.u64(),
    feeRecipient: new PublicKey(reader.bytes(32)),
  };
}

function readString(reader: ByteReader): string {
  const length = reader.u32();
  return new TextDecoder().decode(reader.bytes(length));
}

function isZero(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (byte !== 0) {
      return false;
    }
  }
  return true;
}

function readOptionalU64(reader: ByteReader, field: string): bigint | null {
  if (reader.remaining === 0) {
    return null;
  }
  if (reader.remaining < 8) {
    throw new EventDecodeError("TradeEvent has a partial " + field + " field");
  }
  return reader.u64();
}

function readOptionalRaw8(reader: ByteReader, field: string, event = "TradeEvent"): Uint8Array | null {
  if (reader.remaining === 0) return null;
  if (reader.remaining < 8) {
    throw new EventDecodeError(event + " has a partial " + field + " field");
  }
  return Uint8Array.from(reader.bytes(8));
}

/**
 * Decodes a TradeEvent payload including its 8-byte discriminator.
 *
 * Layout is selected from the payload length so historical and current
 * transactions decode through one call site. The shared discriminator and
 * length alone cannot distinguish an exact historical body from a truncated
 * newer event of the same size.
 */
export function decodeTradeEvent(data: Uint8Array): TradeEvent {
  return withEventDecodeError(() => readTradeEvent(data));
}

function readTradeEvent(data: Uint8Array): TradeEvent {
  if (!matchesDiscriminator(data, DISCRIMINATORS.tradeEvent)) {
    throw new EventDecodeError("Not a pump.fun TradeEvent");
  }

  const reader = new ByteReader(data);
  reader.skip(8);
  const base = readCommon(reader);
  const bodyLength = data.length - 8;

  if (bodyLength === TRADE_EVENT_V1_BODY_LENGTH) {
    reader.skip(8); // fee_basis_points
    const feeAmount = reader.u64();
    reader.skip(32 + 8); // creator and creator_fee_basis_points
    const creatorFee = reader.u64();
    const layout = { layout: "v1" } as const;
    const timestamp = exactNumber(base.timestamp, "TradeEvent timestamp", layout);
    return { ...base, timestamp, ...layout, feeAmount, creatorFee };
  }

  if (bodyLength < TRADE_EVENT_V2_MIN_BODY_LENGTH) {
    throw new EventDecodeError(
      "TradeEvent body length " + bodyLength + " matches no known layout",
    );
  }

  const feeBasisPoints = reader.u64();
  const fee = reader.u64();
  const creator = new PublicKey(reader.bytes(32));
  const creatorFeeBasisPoints = reader.u64();
  const creatorFee = reader.u64();
  const trackVolume = reader.bool();
  const totalUnclaimedTokens = reader.u64();
  const totalClaimedTokens = reader.u64();
  const currentSolVolume = reader.u64();
  const lastUpdateTimestamp = reader.i64();
  const ixName = readString(reader);
  const mayhemMode = reader.bool();
  const cashbackFeeBasisPoints = reader.u64();
  const cashback = reader.u64();
  const buybackFeeBasisPoints = reader.u64();
  const buybackFee = reader.u64();

  const shareholderCount = reader.u32();
  const shareholders: Shareholder[] = [];
  for (let i = 0; i < shareholderCount; i += 1) {
    shareholders.push({
      address: new PublicKey(reader.bytes(32)),
      shareBps: reader.u16(),
    });
  }

  const quoteMintBytes = reader.bytes(32);
  const event = {
    ...base,
    feeBasisPoints,
    fee,
    creator,
    creatorFeeBasisPoints,
    creatorFee,
    trackVolume,
    totalUnclaimedTokens,
    totalClaimedTokens,
    currentSolVolume,
    lastUpdateTimestamp,
    ixName,
    mayhemMode,
    cashbackFeeBasisPoints,
    cashback,
    buybackFeeBasisPoints,
    buybackFee,
    shareholders,
    quoteMint: isZero(quoteMintBytes) ? null : new PublicKey(quoteMintBytes),
    quoteAmount: reader.u64(),
    virtualQuoteReserves: reader.u64(),
    realQuoteReserves: reader.u64(),
    holderRewardsBps: reader.u64(),
    holderRewards: reader.u64(),
    creatorFeeUnclaimed: reader.u64(),
    quoteTransferFee: readOptionalU64(reader, "quote_transfer_fee"),
    // TODO(frontier: F3) The reported Block-0 bytes do not establish fee or tax meaning.
    block0Fee: null,
    block0FeeRaw: readOptionalRaw8(reader, "block0_fee"),
  };

  // ByteReader.rest copies the remaining bytes, including for Buffer inputs.
  const trailing = reader.rest();
  const layout = eventLayout("v2", trailing);
  return {
    ...event,
    timestamp: exactNumber(event.timestamp, "TradeEvent timestamp", layout),
    feeBasisPoints: exactNumber(event.feeBasisPoints, "TradeEvent fee_basis_points", layout),
    creatorFeeBasisPoints: exactNumber(event.creatorFeeBasisPoints, "TradeEvent creator_fee_basis_points", layout),
    lastUpdateTimestamp: exactNumber(event.lastUpdateTimestamp, "TradeEvent last_update_timestamp", layout),
    cashbackFeeBasisPoints: exactNumber(event.cashbackFeeBasisPoints, "TradeEvent cashback_fee_basis_points", layout),
    buybackFeeBasisPoints: exactNumber(event.buybackFeeBasisPoints, "TradeEvent buyback_fee_basis_points", layout),
    holderRewardsBps: exactNumber(event.holderRewardsBps, "TradeEvent holder_rewards_bps", layout),
    ...layout,
    trailing,
  };
}

/** Emitted once when a curve is created. */
export type CreateEvent = EventLayout<"known"> & {
  name: string;
  symbol: string;
  uri: string;
  mint: PublicKey;
  bondingCurve: PublicKey;
  user: PublicKey;
  creator: PublicKey;
  timestamp: number;
  virtualTokenReserves: bigint;
  virtualSolReserves: bigint;
  realTokenReserves: bigint;
  tokenTotalSupply: bigint;
  tokenProgram: PublicKey;
  isMayhemMode: boolean;
  isCashbackEnabled: boolean;
  quoteMint: PublicKey | null;
  virtualQuoteReserves: bigint;
  creatorFeeBps: bigint;
  isHolderReward: boolean;
  depth: number;
  trailing: Uint8Array;
};

/** Emitted when a curve graduates and liquidity migrates. */
export type CompleteEvent = EventLayout<"known"> & {
  user: PublicKey;
  mint: PublicKey;
  bondingCurve: PublicKey;
  timestamp: number;
  quoteMint: PublicKey | null;
  trailing: Uint8Array;
};

export function decodeCreateEvent(data: Uint8Array): CreateEvent {
  return withEventDecodeError(() => readCreateEvent(data));
}

function readCreateEvent(data: Uint8Array): CreateEvent {
  if (!matchesDiscriminator(data, DISCRIMINATORS.createEvent)) {
    throw new EventDecodeError("Not a pump.fun CreateEvent");
  }
  const reader = new ByteReader(data);
  reader.skip(8);

  const name = readString(reader);
  const symbol = readString(reader);
  const uri = readString(reader);
  const mint = new PublicKey(reader.bytes(32));
  const bondingCurve = new PublicKey(reader.bytes(32));
  const user = new PublicKey(reader.bytes(32));
  const creator = new PublicKey(reader.bytes(32));
  const timestamp = reader.i64();
  const virtualTokenReserves = reader.u64();
  const virtualSolReserves = reader.u64();
  const realTokenReserves = reader.u64();
  const tokenTotalSupply = reader.u64();
  const tokenProgram = new PublicKey(reader.bytes(32));
  const isMayhemMode = reader.bool();
  const isCashbackEnabled = reader.bool();
  const quoteMintBytes = reader.bytes(32);
  const virtualQuoteReserves = reader.u64();
  const creatorFeeBps = reader.u64();
  const isHolderReward = reader.bool();
  const depth = reader.u8();
  const trailing = reader.rest();
  const layout = eventLayout("known", trailing);

  return {
    name,
    symbol,
    uri,
    mint,
    bondingCurve,
    user,
    creator,
    timestamp: exactNumber(timestamp, "CreateEvent timestamp", layout),
    virtualTokenReserves,
    virtualSolReserves,
    realTokenReserves,
    tokenTotalSupply,
    tokenProgram,
    isMayhemMode,
    isCashbackEnabled,
    quoteMint: isZero(quoteMintBytes) ? null : new PublicKey(quoteMintBytes),
    virtualQuoteReserves,
    creatorFeeBps,
    isHolderReward,
    depth,
    ...layout,
    trailing,
  };
}

export function decodeCompleteEvent(data: Uint8Array): CompleteEvent {
  return withEventDecodeError(() => readCompleteEvent(data));
}

function readCompleteEvent(data: Uint8Array): CompleteEvent {
  if (!matchesDiscriminator(data, DISCRIMINATORS.completeEvent)) {
    throw new EventDecodeError("Not a pump.fun CompleteEvent");
  }
  const reader = new ByteReader(data);
  reader.skip(8);
  const user = new PublicKey(reader.bytes(32));
  const mint = new PublicKey(reader.bytes(32));
  const bondingCurve = new PublicKey(reader.bytes(32));
  const timestamp = reader.i64();
  const quoteMintBytes = reader.bytes(32);
  const trailing = reader.rest();
  const layout = eventLayout("known", trailing);
  return {
    user,
    mint,
    bondingCurve,
    timestamp: exactNumber(timestamp, "CompleteEvent timestamp", layout),
    quoteMint: isZero(quoteMintBytes) ? null : new PublicKey(quoteMintBytes),
    ...layout,
    trailing,
  };
}

/**
 * The pool part of a buy that completes its curve.
 *
 * A buy larger than what is left on its curve completes the curve and continues in the pool the
 * migration would create (`buy_v3` in the pinned IDL). Its TradeEvent reports only the curve part,
 * and this event reports the pool part. The buyer's total is both parts together (research finding
 * res-pump-effective-reserves F2). Not yet seen in a recorded transaction.
 *
 * Layout and discriminator 6fb06d8b316cd5fb come from the pinned IDL; the table leaves out the
 * 8-byte discriminator. Facts only: the upstream repository has no licence, so no text is copied.
 * https://github.com/pump-fun/pump-public-docs/blob/e244b35ba70864c029411e81ed1bbd4dee4d2926/idl/pump.json#L14379
 * https://github.com/pump-fun/pump-public-docs/blob/e244b35ba70864c029411e81ed1bbd4dee4d2926/idl/pump.json#L12601
 *
 * Field                       Borsh type      Bytes
 * user                        pubkey             32
 * mint                        pubkey             32
 * bonding_curve               pubkey             32
 * quote_mint                  pubkey             32
 * timestamp                   i64                 8
 * base_out                    u64                 8
 * quote_in                    u64                 8
 * fee_basis_points            u64                 8
 * fee                         u64                 8
 * creator_fee_basis_points    u64                 8
 * creator_fee                 u64                 8
 * buyback_fee                 u64                 8
 * pool_base_reserves_before   u64                 8
 * pool_quote_reserves_before  u64                 8
 * pool_base_reserves_after    u64                 8
 * pool_quote_reserves_after   u64                 8
 * -------------------------------------------------
 * through pool_quote_reserves_after             224
 * block0_fee                  u64                 8
 * -------------------------------------------------
 * total                                         232
 *
 * The event first appeared without block0_fee: the IDL from its introduction (8cda1fa3, 8 Oct
 * 2026) to 639b87fb (13 Oct 2026) ends at pool_quote_reserves_after, and e244b35b (28 Nov 2026)
 * appended the field:
 * https://github.com/pump-fun/pump-public-docs/blob/639b87fb45c3adeffa6f7c4a1bf0cb85e392bf22/idl/pump.json#L14255
 * A 224-byte body therefore decodes with block0FeeRaw null, as TradeEvent's appended fields do,
 * and as there, length alone cannot tell it from a 232-byte body cut by exactly 8 bytes.
 */
export type PostCompleteBuyEvent = EventLayout<"known"> & {
  user: PublicKey;
  mint: PublicKey;
  bondingCurve: PublicKey;
  /** Zeroed for SOL-quoted curves, as in CompleteEvent and TradeEvent. */
  quoteMint: PublicKey | null;
  timestamp: number;
  /** Base units the pool part delivered to the buyer, as reported. */
  baseOut: bigint;
  /** Quote units the pool part took, as reported; whether it includes the fees below is not established. */
  quoteIn: bigint;
  /** Rates stay bigint like every u64 here, so nothing is rounded. */
  feeBasisPoints: bigint;
  fee: bigint;
  creatorFeeBasisPoints: bigint;
  creatorFee: bigint;
  buybackFee: bigint;
  /** The post-completion pool's reserves around the pool part, as reported. */
  poolBaseReservesBefore: bigint;
  poolQuoteReservesBefore: bigint;
  poolBaseReservesAfter: bigint;
  poolQuoteReservesAfter: bigint;
  /** Raw bytes of block0_fee, null when the body predates the field; no fee or tax meaning (F3). */
  block0FeeRaw: Uint8Array | null;
  /** Bytes beyond the known layout, kept for forward compatibility. */
  trailing: Uint8Array;
};

export function decodePostCompleteBuyEvent(data: Uint8Array): PostCompleteBuyEvent {
  return withEventDecodeError(() => readPostCompleteBuyEvent(data));
}

function readPostCompleteBuyEvent(data: Uint8Array): PostCompleteBuyEvent {
  if (!matchesDiscriminator(data, DISCRIMINATORS.postCompleteBuyEvent)) {
    throw new EventDecodeError("Not a pump.fun PostCompleteBuyEvent");
  }
  const reader = new ByteReader(data);
  reader.skip(8);
  const user = new PublicKey(reader.bytes(32));
  const mint = new PublicKey(reader.bytes(32));
  const bondingCurve = new PublicKey(reader.bytes(32));
  const quoteMintBytes = reader.bytes(32);
  const timestamp = reader.i64();
  const baseOut = reader.u64();
  const quoteIn = reader.u64();
  const feeBasisPoints = reader.u64();
  const fee = reader.u64();
  const creatorFeeBasisPoints = reader.u64();
  const creatorFee = reader.u64();
  const buybackFee = reader.u64();
  const poolBaseReservesBefore = reader.u64();
  const poolQuoteReservesBefore = reader.u64();
  const poolBaseReservesAfter = reader.u64();
  const poolQuoteReservesAfter = reader.u64();
  // Kept raw like TradeEvent's block0FeeRaw; the F3 marker in readTradeEvent covers its meaning.
  const block0FeeRaw = readOptionalRaw8(reader, "block0_fee", "PostCompleteBuyEvent");
  const trailing = reader.rest();
  const layout = eventLayout("known", trailing);
  return {
    user,
    mint,
    bondingCurve,
    quoteMint: isZero(quoteMintBytes) ? null : new PublicKey(quoteMintBytes),
    timestamp: exactNumber(timestamp, "PostCompleteBuyEvent timestamp", layout),
    baseOut,
    quoteIn,
    feeBasisPoints,
    fee,
    creatorFeeBasisPoints,
    creatorFee,
    buybackFee,
    poolBaseReservesBefore,
    poolQuoteReservesBefore,
    poolBaseReservesAfter,
    poolQuoteReservesAfter,
    block0FeeRaw,
    ...layout,
    trailing,
  };
}

export type PumpEvent =
  | { kind: "trade"; event: TradeEvent }
  | { kind: "create"; event: CreateEvent }
  | { kind: "complete"; event: CompleteEvent }
  | { kind: "postComplete"; event: PostCompleteBuyEvent }
  | { kind: "unknown"; discriminator: string };

/** Dispatches a raw event payload to the right decoder. */
export function decodePumpEvent(data: Uint8Array): PumpEvent {
  if (matchesDiscriminator(data, DISCRIMINATORS.tradeEvent)) {
    return { kind: "trade", event: decodeTradeEvent(data) };
  }
  if (matchesDiscriminator(data, DISCRIMINATORS.createEvent)) {
    return { kind: "create", event: decodeCreateEvent(data) };
  }
  if (matchesDiscriminator(data, DISCRIMINATORS.completeEvent)) {
    return { kind: "complete", event: decodeCompleteEvent(data) };
  }
  if (matchesDiscriminator(data, DISCRIMINATORS.postCompleteBuyEvent)) {
    return { kind: "postComplete", event: decodePostCompleteBuyEvent(data) };
  }
  let hex = "";
  for (let i = 0; i < Math.min(8, data.length); i += 1) {
    hex += (data[i] as number).toString(16).padStart(2, "0");
  }
  return { kind: "unknown", discriminator: hex };
}
