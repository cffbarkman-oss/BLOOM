import { ByteReader, PublicKey } from "@bark/solana";
import { DISCRIMINATORS, matchesDiscriminator } from "./programs.js";
import type { CurveState } from "./curve.js";
import { describeUnknownTail, refuseChangedProgram, type LayoutRead, type UnknownTail } from "./layout.js";

/**
 * On-chain account decoders.
 *
 * Historical prefixes are confirmed against captured bytes:
 *
 *   BondingCurve v1 - 49 bytes  (legacy: five u64 + complete)
 *   BondingCurve v2 - 166 bytes (adds creator, quote mint, fees, depth)
 *   Global          - 1088 bytes
 *
 * BR-2026-12-01-015 reports extensions to 206 and 1104 bytes respectively.
 * Decode the historical fields, retain the reported extension fields as opaque
 * bytes, and fingerprint any unknown trailing bytes. Partial known widths are refused.
 */

export const BONDING_CURVE_V1_LENGTH = 49;
export const BONDING_CURVE_V2_LENGTH = 166;
export const GLOBAL_LENGTH = 1088;
export const BONDING_CURVE_CURRENT_LENGTH = 206;
export const GLOBAL_CURRENT_LENGTH = 1104;

export type CurveLayout = "v1" | "v2" | "extended-unknown";

export interface BondingCurveAccount extends CurveState {
  address: PublicKey;
  layout: CurveLayout;
  creator: PublicKey | null;
  /** Null/zeroed for SOL-quoted curves. */
  quoteMint: PublicKey | null;
  creatorFeeBps: bigint;
  canEditCreatorFee: boolean;
  isHolderReward: boolean;
  isMayhemMode: boolean;
  isCashbackCoin: boolean;
  /** Accrued creator fees, claimable through collect_creator_fee. */
  creatorFee: bigint;
  /** Accrued protocol fees. */
  protocolFees: bigint;
  depth: number;
  initialVirtualQuoteReserves: bigint;
  postCompleteBaseOut: bigint;
  postCompleteQuoteIn: bigint;
  /** Unavailable even when extension bytes exist; no interpreted Block-0 facts. */
  createdAtSlot: bigint | null;
  taxExemptCreator: PublicKey | null;
  /** Opaque copies of the reported extension fields; null if absent. */
  createdAtSlotRaw: Uint8Array | null;
  taxExemptCreatorRaw: Uint8Array | null;
  readonly unknownTail?: UnknownTail;
  /** Unrecognised bytes after the known fields. */
  trailing: Uint8Array;
}

export class AccountDecodeError extends Error {
  public override readonly name = "AccountDecodeError";
}

const ZERO_KEY = new Uint8Array(32);

function isZeroKey(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (byte !== 0) {
      return false;
    }
  }
  return true;
}

/**
 * Decodes a bonding-curve account.
 *
 * Throws on a mismatched discriminator rather than returning a half-filled
 * object: decoding the wrong account type is how an indexer attributes one
 * mint's reserves to another.
 *
 * With a read context on the mainnet path (owner pick A8), a curve longer than
 * this decoder knows pauses the pump.fun venue, and a paused venue's curves are
 * refused as "unavailable: venue program changed", so no price or quote is made
 * from them. Without a read context the decode is unchanged.
 */
export function decodeBondingCurve(
  address: PublicKey | string,
  data: Uint8Array,
  read?: LayoutRead,
): BondingCurveAccount {
  if (!matchesDiscriminator(data, DISCRIMINATORS.bondingCurveAccount)) {
    throw new AccountDecodeError(
      "Not a pump.fun bonding curve account (unexpected discriminator)",
    );
  }
  if (
    data.length !== BONDING_CURVE_V1_LENGTH &&
    data.length !== BONDING_CURVE_V2_LENGTH &&
    data.length < BONDING_CURVE_CURRENT_LENGTH
  ) {
    throw new AccountDecodeError(
      "Bonding curve account has an unexpected length: " + data.length,
    );
  }

  const reader = new ByteReader(data);
  reader.skip(8);

  const state: CurveState = {
    virtualTokenReserves: reader.u64(),
    virtualQuoteReserves: reader.u64(),
    realTokenReserves: reader.u64(),
    realQuoteReserves: reader.u64(),
    tokenTotalSupply: reader.u64(),
    complete: reader.bool(),
  };

  if (data.length === BONDING_CURVE_V1_LENGTH) {
    return checked<BondingCurveAccount>(read, {
      address: new PublicKey(address),
      layout: "v1",
      creator: null,
      quoteMint: null,
      creatorFeeBps: 0n,
      canEditCreatorFee: false,
      isHolderReward: false,
      isMayhemMode: false,
      isCashbackCoin: false,
      creatorFee: 0n,
      protocolFees: 0n,
      depth: 0,
      initialVirtualQuoteReserves: 0n,
      postCompleteBaseOut: 0n,
      postCompleteQuoteIn: 0n,
      createdAtSlot: null,
      taxExemptCreator: null,
      createdAtSlotRaw: null,
      taxExemptCreatorRaw: null,
      trailing: reader.rest(),
      ...state,
    });
  }

  const creator = new PublicKey(reader.bytes(32));
  const isMayhemMode = reader.bool();
  const isCashbackCoin = reader.bool();
  const quoteMintBytes = reader.bytes(32);
  const creatorFeeBps = reader.u64();
  const canEditCreatorFee = reader.bool();
  const isHolderReward = reader.bool();
  const creatorFee = reader.u64();
  const protocolFees = reader.u64();
  const depth = reader.u8();
  const initialVirtualQuoteReserves = reader.u64();
  const postCompleteBaseOut = reader.u64();
  const postCompleteQuoteIn = reader.u64();

  const hasExtension = data.length >= BONDING_CURVE_CURRENT_LENGTH;
  // TODO(frontier: F3) No tax applicability, exemption, or fee meaning from the reported offsets.
  const createdAtSlotRaw = hasExtension ? Uint8Array.from(reader.bytes(8)) : null;
  const taxExemptCreatorRaw = hasExtension ? Uint8Array.from(reader.bytes(32)) : null;
  // Buffer.slice can alias caller memory; keep the returned evidence independent.
  const trailing = reader.rest().map((byte) => byte);

  return checked<BondingCurveAccount>(read, {
    address: new PublicKey(address),
    layout: trailing.length === 0 ? "v2" : "extended-unknown",
    creator,
    quoteMint: isZeroKey(quoteMintBytes) ? null : new PublicKey(quoteMintBytes),
    creatorFeeBps,
    canEditCreatorFee,
    isHolderReward,
    isMayhemMode,
    isCashbackCoin,
    creatorFee,
    protocolFees,
    depth,
    initialVirtualQuoteReserves,
    postCompleteBaseOut,
    postCompleteQuoteIn,
    createdAtSlot: null,
    taxExemptCreator: null,
    createdAtSlotRaw,
    taxExemptCreatorRaw,
    ...(trailing.length === 0 ? {} : { unknownTail: describeUnknownTail(trailing) }),
    trailing,
    ...state,
  });
}

/** Global configuration account, owner = PUMP_PROGRAM_ID. */
export interface GlobalConfig {
  address: PublicKey;
  layout: "v1" | "v2" | "extended-unknown";
  authority: PublicKey;
  feeRecipient: PublicKey;
  initialVirtualTokenReserves: bigint;
  initialVirtualSolReserves: bigint;
  initialRealTokenReserves: bigint;
  tokenTotalSupply: bigint;
  feeBasisPoints: number;
  withdrawAuthority: PublicKey;
  enableMigrate: boolean;
  poolMigrationFee: bigint;
  creatorFeeBasisPoints: number;
  feeRecipients: PublicKey[];
  setCreatorAuthority: PublicKey;
  adminSetCreatorAuthority: PublicKey;
  createV2Enabled: boolean;
  whitelistPda: PublicKey;
  reservedFeeRecipient: PublicKey;
  mayhemModeEnabled: boolean;
  reservedFeeRecipients: PublicKey[];
  isCashbackEnabled: boolean;
  buybackFeeRecipients: PublicKey[];
  buybackBasisPoints: number;
  initialVirtualQuoteReserves: bigint;
  whitelistedQuoteMints: PublicKey[];
  creatorFeeConfigurable: boolean;
  maxConfigurableCreatorFeeBps: bigint;
  holderRewardClaimAuthority: PublicKey;
  isHolderRewardEnabled: boolean;
  maxCurveDepth: number;
  /** Unavailable even when extension bytes exist; no interpreted fee facts. */
  minConfigurableCreatorFeeBps: bigint | null;
  block0TaxBps: bigint | null;
  /** Opaque copies of the reported extension fields; null if absent. */
  minConfigurableCreatorFeeBpsRaw: Uint8Array | null;
  block0TaxBpsRaw: Uint8Array | null;
  readonly unknownTail?: UnknownTail;
  /** Unrecognised bytes after the known fields. */
  trailing: Uint8Array;
}

/**
 * Narrows a decoded u64 rate to its public `number` field, or refuses the account.
 *
 * Beyond the safe integer range one double stands for several integers, so a plain Number() would
 * report a rate that the account does not hold. Such a value is never rounded or clamped.
 */
function exactRate(value: bigint, field: string): number {
  const narrowed = Number(value);
  if (!Number.isSafeInteger(narrowed)) {
    throw new AccountDecodeError("Global account " + field + " is not a safe integer: " + value);
  }
  return narrowed;
}

function readKeys(reader: ByteReader, count: number): PublicKey[] {
  const keys: PublicKey[] = [];
  for (let i = 0; i < count; i += 1) {
    keys.push(new PublicKey(reader.bytes(32)));
  }
  return keys;
}

/**
 * Decodes the singleton global config.
 *
 * Cross-checks against the capture: feeRecipient matches the recipient seen in
 * live TradeEvents, the four launch constants match the documented parameters
 * exactly. The fixture checks the historical 1088-byte prefix.
 *
 * Takes the same optional read context as decodeBondingCurve (A8).
 */
export function decodeGlobalConfig(
  address: PublicKey | string,
  data: Uint8Array,
  read?: LayoutRead,
): GlobalConfig {
  if (!matchesDiscriminator(data, DISCRIMINATORS.globalAccount)) {
    throw new AccountDecodeError("Not the pump.fun global account");
  }
  if (data.length !== GLOBAL_LENGTH && data.length < GLOBAL_CURRENT_LENGTH) {
    throw new AccountDecodeError(
      "Global account has an unexpected length: " + data.length,
    );
  }

  const reader = new ByteReader(data);
  reader.skip(8);
  const initialized = reader.bool();
  if (!initialized) {
    throw new AccountDecodeError("Global account is not initialised");
  }

  const config = {
    address: new PublicKey(address),
    authority: new PublicKey(reader.bytes(32)),
    feeRecipient: new PublicKey(reader.bytes(32)),
    initialVirtualTokenReserves: reader.u64(),
    initialVirtualSolReserves: reader.u64(),
    initialRealTokenReserves: reader.u64(),
    tokenTotalSupply: reader.u64(),
    feeBasisPoints: reader.u64(),
    withdrawAuthority: new PublicKey(reader.bytes(32)),
    enableMigrate: reader.bool(),
    poolMigrationFee: reader.u64(),
    creatorFeeBasisPoints: reader.u64(),
    feeRecipients: readKeys(reader, 7),
    setCreatorAuthority: new PublicKey(reader.bytes(32)),
    adminSetCreatorAuthority: new PublicKey(reader.bytes(32)),
    createV2Enabled: reader.bool(),
    whitelistPda: new PublicKey(reader.bytes(32)),
    reservedFeeRecipient: new PublicKey(reader.bytes(32)),
    mayhemModeEnabled: reader.bool(),
    reservedFeeRecipients: readKeys(reader, 7),
    isCashbackEnabled: reader.bool(),
    buybackFeeRecipients: readKeys(reader, 8),
    buybackBasisPoints: reader.u64(),
    initialVirtualQuoteReserves: reader.u64(),
    whitelistedQuoteMints: readKeys(reader, 1),
    creatorFeeConfigurable: reader.bool(),
    maxConfigurableCreatorFeeBps: reader.u64(),
    holderRewardClaimAuthority: new PublicKey(reader.bytes(32)),
    isHolderRewardEnabled: reader.bool(),
    maxCurveDepth: reader.u8(),
  };

  const hasExtension = data.length >= GLOBAL_CURRENT_LENGTH;
  // TODO(frontier: F3) No interpretation of reported tax or fee extension bytes.
  const minConfigurableCreatorFeeBpsRaw = hasExtension ? Uint8Array.from(reader.bytes(8)) : null;
  const block0TaxBpsRaw = hasExtension ? Uint8Array.from(reader.bytes(8)) : null;
  // Buffer.slice can alias caller memory; keep the returned evidence independent.
  const trailing = reader.rest().map((byte) => byte);
  const layout: GlobalConfig["layout"] = trailing.length > 0 ? "extended-unknown" : hasExtension ? "v2" : "v1";
  // The A8 rule runs before the rates are narrowed. A changed program can leave any bytes in the
  // rate slots. Refusing on those first would leave the venue unpaused.
  const decoded = checked(read, {
    ...config,
    layout,
    minConfigurableCreatorFeeBps: null,
    block0TaxBps: null,
    minConfigurableCreatorFeeBpsRaw,
    block0TaxBpsRaw,
    ...(trailing.length === 0 ? {} : { unknownTail: describeUnknownTail(trailing) }),
    trailing,
  });
  return {
    ...decoded,
    feeBasisPoints: exactRate(decoded.feeBasisPoints, "fee_basis_points"),
    creatorFeeBasisPoints: exactRate(decoded.creatorFeeBasisPoints, "creator_fee_basis_points"),
    buybackBasisPoints: exactRate(decoded.buybackBasisPoints, "buyback_basis_points"),
  };
}

/** Applies the A8 read rule to a decoded pump.fun account before it is returned. */
function checked<T extends { address: PublicKey; layout: string }>(read: LayoutRead | undefined, account: T): T {
  refuseChangedProgram(read, account.layout, account.address.toBase58(), message => new AccountDecodeError(message));
  return account;
}
