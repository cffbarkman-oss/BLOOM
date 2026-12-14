import { ByteReader } from "./bytes.js";
import { PublicKey } from "./public-key.js";

/**
 * Token-2022 mint extensions that matter for risk and quotes.
 *
 * Reads the raw data of a Token-2022 (or legacy SPL Token) mint account into
 * typed facts: the base mint fields, then the TLV extension area. Layout
 * reference: solana-program/token-2022 at commit bb1cb315 (Apache-2.0),
 * `interface/src/state.rs` and `interface/src/extension/`. Facts only; no code
 * is copied from there.
 *
 * Account layout:
 * - bytes 0..82: base mint. mint_authority COption<Pubkey> (u32 tag + 32),
 *   supply u64, decimals u8, is_initialized u8, freeze_authority COption<Pubkey>.
 * - An 82-byte account has no extensions. A longer one zero-pads up to 165
 *   bytes, holds the account type at byte 165 (1 = mint) and TLV entries from
 *   byte 166: extension type u16, value length u16, value. A zero type or fewer
 *   than two bytes left ends the area, as in the program.
 *
 * What a successful read means: an extension that is absent from the result
 * was checked and is not in these bytes. Every input the program itself would
 * not accept is refused with `Token2022ExtensionError`, and a refused read is
 * unknown, never "no extensions". Extension types this module does not decode
 * are listed with their raw value, never dropped.
 *
 * The bytes alone do not prove which program owns the account or which slot
 * it was read at: the caller checks the owner (Token-2022) and keeps the slot.
 */

export const TOKEN_2022_MINT_BASE_LENGTH = 82;
/** Extensions start after a padded token-account-sized base and one account-type byte. */
const ACCOUNT_TYPE_OFFSET = 165;
const TLV_OFFSET = ACCOUNT_TYPE_OFFSET + 1;
/** Multisig accounts have this length and can never carry extensions. */
const MULTISIG_LENGTH = 355;
const ACCOUNT_TYPE_MINT = 1;
const MAX_FEE_BASIS_POINTS = 10_000;

/** Upstream `ExtensionType` names by number (0 is the empty-slot marker). */
const EXTENSION_NAMES: readonly string[] = [
  "Uninitialized",
  "TransferFeeConfig",
  "TransferFeeAmount",
  "MintCloseAuthority",
  "ConfidentialTransferMint",
  "ConfidentialTransferAccount",
  "DefaultAccountState",
  "ImmutableOwner",
  "MemoTransfer",
  "NonTransferable",
  "InterestBearingConfig",
  "CpiGuard",
  "PermanentDelegate",
  "NonTransferableAccount",
  "TransferHook",
  "TransferHookAccount",
  "ConfidentialTransferFeeConfig",
  "ConfidentialTransferFeeAmount",
  "MetadataPointer",
  "TokenMetadata",
  "GroupPointer",
  "TokenGroup",
  "GroupMemberPointer",
  "TokenGroupMember",
  "ConfidentialMintBurn",
  "ScaledUiAmount",
  "Pausable",
  "PausableAccount",
  "PermissionedBurn",
];
/** Known extensions that belong on token accounts; the program never writes them to a mint. */
const ACCOUNT_ONLY_TYPES: readonly number[] = [2, 5, 7, 8, 11, 13, 15, 17, 27];

const TRANSFER_FEE_CONFIG = 1;
const MINT_CLOSE_AUTHORITY = 3;
const DEFAULT_ACCOUNT_STATE = 6;
const NON_TRANSFERABLE = 9;
const PERMANENT_DELEGATE = 12;
const TRANSFER_HOOK = 14;

export class Token2022ExtensionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Token2022ExtensionError";
  }
}

/** One fee entry of the transfer fee extension. */
export interface Token2022TransferFee {
  /** First epoch in which this fee applies. */
  epoch: bigint;
  /** Cap on the fee for one transfer, in base units of the mint. */
  maximumFee: bigint;
  /** Fee in basis points of the transferred amount, 0 to 10,000. */
  basisPoints: number;
}

export interface Token2022TransferFeeConfig {
  /** Who may schedule a new fee; null when nobody can. */
  transferFeeConfigAuthority: PublicKey | null;
  /** Who may withdraw withheld fees from the mint and holder accounts. */
  withdrawWithheldAuthority: PublicKey | null;
  /** Fees already moved to the mint and waiting for withdrawal, in base units. */
  withheldAmount: bigint;
  /** Fee in force before `newerTransferFee.epoch`. */
  olderTransferFee: Token2022TransferFee;
  /** Fee in force from its own epoch on. */
  newerTransferFee: Token2022TransferFee;
}

/** One TLV entry, in account order. `name` is null for a type this module does not know. */
export interface Token2022ExtensionEntry {
  type: number;
  name: string | null;
  length: number;
}

/** An entry whose value this module does not decode: a known mint extension outside the risk set, or an unknown type. */
export interface Token2022UndecodedExtension {
  type: number;
  name: string | null;
  value: Uint8Array;
}

export interface Token2022Mint {
  mintAuthority: PublicKey | null;
  supply: bigint;
  decimals: number;
  freezeAuthority: PublicKey | null;
  /** Every initialized TLV entry in account order, decoded or not. */
  extensions: Token2022ExtensionEntry[];
  transferFeeConfig: Token2022TransferFeeConfig | null;
  /** Present when the mint can be closed; `closeAuthority` null means the extension is set but nobody holds it. */
  mintCloseAuthority: { closeAuthority: PublicKey | null } | null;
  /** A permanent delegate can transfer or burn tokens from every holder account. */
  permanentDelegate: { delegate: PublicKey | null } | null;
  /** Every transfer invokes `programId` when it is set. */
  transferHook: { authority: PublicKey | null; programId: PublicKey | null } | null;
  /** State given to every new holder account; "frozen" needs the freeze authority to thaw. */
  defaultAccountState: "initialized" | "frozen" | null;
  /** Holders cannot transfer the token at all. */
  nonTransferable: boolean;
  undecoded: Token2022UndecodedExtension[];
}

/** The fee in force at `epoch` and a newer fee that is scheduled but not yet in force. */
export interface Token2022TransferFeeAt {
  current: Token2022TransferFee;
  scheduled: Token2022TransferFee | null;
}

function refuse(message: string): never {
  throw new Token2022ExtensionError("Token-2022 mint: " + message);
}

function optionKey(reader: ByteReader, field: string): PublicKey | null {
  const tag = reader.u32();
  const key = reader.bytes(32);
  if (tag === 0) return null;
  if (tag !== 1) refuse(field + " has an invalid option tag " + tag);
  return new PublicKey(key);
}

/** A 32-byte key where all zeroes means none (upstream `MaybeNull<Address>`). */
function nullableKey(reader: ByteReader): PublicKey | null {
  const key = reader.bytes(32);
  return key.some(byte => byte !== 0) ? new PublicKey(key) : null;
}

function transferFee(reader: ByteReader): Token2022TransferFee {
  const epoch = reader.u64();
  const maximumFee = reader.u64();
  const basisPoints = reader.u16();
  if (basisPoints > MAX_FEE_BASIS_POINTS) refuse("transfer fee of " + basisPoints + " bps exceeds 10000");
  return { epoch, maximumFee, basisPoints };
}

function expectLength(type: number, value: Uint8Array, length: number): ByteReader {
  if (value.length !== length) {
    refuse((EXTENSION_NAMES[type] as string) + " value is " + value.length + " bytes, expected " + length);
  }
  return new ByteReader(value);
}

/**
 * Read a mint account's base fields and Token-2022 extensions.
 *
 * Throws `Token2022ExtensionError` for anything the token program would not
 * accept as an initialized mint: short or truncated data, a multisig-sized
 * account, non-zero padding, an account type other than mint, a bad option
 * tag, a TLV entry that runs past the end, a repeated or account-only type, a
 * known extension of the wrong size or an out-of-range value.
 */
export function readToken2022Mint(data: Uint8Array): Token2022Mint {
  if (data.length < TOKEN_2022_MINT_BASE_LENGTH) refuse("too short: " + data.length + " bytes");
  if (data.length === MULTISIG_LENGTH) refuse("355 bytes is a multisig account");
  if (data.length > TOKEN_2022_MINT_BASE_LENGTH && data.length < TLV_OFFSET) {
    refuse("extension area is truncated at " + data.length + " bytes");
  }
  const base = new ByteReader(data);
  const mintAuthority = optionKey(base, "mint authority");
  const supply = base.u64();
  const decimals = base.u8();
  const initialized = base.u8();
  const freezeAuthority = optionKey(base, "freeze authority");
  if (initialized === 0) refuse("not initialized");
  if (initialized !== 1) refuse("invalid initialized flag " + initialized);

  const mint: Token2022Mint = {
    mintAuthority,
    supply,
    decimals,
    freezeAuthority,
    extensions: [],
    transferFeeConfig: null,
    mintCloseAuthority: null,
    permanentDelegate: null,
    transferHook: null,
    defaultAccountState: null,
    nonTransferable: false,
    undecoded: [],
  };
  if (data.length === TOKEN_2022_MINT_BASE_LENGTH) return mint;

  for (let offset = TOKEN_2022_MINT_BASE_LENGTH; offset < ACCOUNT_TYPE_OFFSET; offset += 1) {
    if (data[offset] !== 0) refuse("padding byte " + offset + " is not zero");
  }
  const accountType = data[ACCOUNT_TYPE_OFFSET] as number;
  if (accountType !== ACCOUNT_TYPE_MINT) refuse("account type " + accountType + " is not a mint");

  const tlv = new ByteReader(data.subarray(TLV_OFFSET));
  while (tlv.remaining >= 2) {
    const type = tlv.u16();
    if (type === 0) break;
    if (tlv.remaining < 2) refuse("extension " + type + " has no length");
    const length = tlv.u16();
    if (tlv.remaining < length) refuse("extension " + type + " needs " + length + " bytes, " + tlv.remaining + " left");
    const value = tlv.bytes(length);
    if (mint.extensions.some(entry => entry.type === type)) refuse("extension " + type + " appears twice");
    if (ACCOUNT_ONLY_TYPES.includes(type)) refuse((EXTENSION_NAMES[type] as string) + " is a token-account extension");
    const name = EXTENSION_NAMES[type] ?? null;
    mint.extensions.push({ type, name, length });

    if (type === TRANSFER_FEE_CONFIG) {
      const reader = expectLength(type, value, 108);
      mint.transferFeeConfig = {
        transferFeeConfigAuthority: nullableKey(reader),
        withdrawWithheldAuthority: nullableKey(reader),
        withheldAmount: reader.u64(),
        olderTransferFee: transferFee(reader),
        newerTransferFee: transferFee(reader),
      };
    } else if (type === MINT_CLOSE_AUTHORITY) {
      mint.mintCloseAuthority = { closeAuthority: nullableKey(expectLength(type, value, 32)) };
    } else if (type === PERMANENT_DELEGATE) {
      mint.permanentDelegate = { delegate: nullableKey(expectLength(type, value, 32)) };
    } else if (type === TRANSFER_HOOK) {
      const reader = expectLength(type, value, 64);
      mint.transferHook = { authority: nullableKey(reader), programId: nullableKey(reader) };
    } else if (type === DEFAULT_ACCOUNT_STATE) {
      const code = expectLength(type, value, 1).u8();
      // The program refuses Uninitialized (0) as a default; 3 and above are not account states.
      if (code === 1) mint.defaultAccountState = "initialized";
      else if (code === 2) mint.defaultAccountState = "frozen";
      else refuse("default account state " + code + " is not initialized or frozen");
    } else if (type === NON_TRANSFERABLE) {
      expectLength(type, value, 0);
      mint.nonTransferable = true;
    } else {
      mint.undecoded.push({ type, name, value });
    }
  }
  return mint;
}

/**
 * The transfer fee in force at `epoch` (the newer fee from its own epoch on,
 * the older one before it) and the newer fee when it is still scheduled. The
 * epoch must come from the same slot-stamped read as the mint bytes.
 */
export function token2022TransferFeeAt(config: Token2022TransferFeeConfig, epoch: bigint): Token2022TransferFeeAt {
  if (typeof epoch !== "bigint" || epoch < 0n || epoch >= 1n << 64n) {
    throw new RangeError("epoch must be a u64 bigint");
  }
  if (epoch >= config.newerTransferFee.epoch) return { current: config.newerTransferFee, scheduled: null };
  return { current: config.olderTransferFee, scheduled: config.newerTransferFee };
}
