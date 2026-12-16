import { readProgramAccountData } from "./account-data.js";
import { ByteReader } from "./bytes.js";
import { PublicKey } from "./public-key.js";
import type { RpcAccountInfo, RpcLoadedAddresses } from "./types.js";

/**
 * Address lookup tables (ALTs) and v0 message account keys.
 *
 * A v0 message lists only its static account keys. Every other account is named by
 * (table address, one-byte index) and the runtime appends the looked-up addresses after the static
 * keys: first every lookup's writable indexes, then every lookup's readonly indexes, in message
 * order. Instruction account indexes, balance arrays and token-balance `accountIndex` values all
 * point into that combined list, so a decoder that cannot expand the lookups must not attribute a
 * swap at all, rather than attribute it to whichever static key happens to sit at that position.
 *
 * Account layout (bincode `ProgramState::LookupTable(LookupTableMeta)`, upstream
 * `address-lookup-table-interface/src/state.rs`): u32 variant (0 uninitialized, 1 lookup table),
 * u64 deactivation slot (u64::MAX = never deactivated), u64 last extended slot, u8 start index of
 * the last extension, Option<Pubkey> authority (u8 tag 0/1, then 32 bytes when 1), u16 padding.
 * The metadata is always padded to 56 bytes; the 32-byte addresses follow from offset 56.
 *
 * Table entries are append-only: an address, once written at an index, never changes, and a
 * closed table cannot be recreated at the same address (its address derives from a slot that is
 * no longer recent). That is why a later snapshot of a table resolves an earlier transaction's
 * lookups exactly, and why a snapshot too short for an index is "unknown", not a reason to guess.
 */

export const ADDRESS_LOOKUP_TABLE_PROGRAM = new PublicKey("AddressLookupTab1e1111111111111111111111111");

/** Serialized size of the table metadata; addresses start at this offset. */
export const LOOKUP_TABLE_META_SIZE = 56;

/** A table holds at most 256 addresses (indexes are one byte). */
export const LOOKUP_TABLE_MAX_ADDRESSES = 256;

/** v0 account indexes are one byte, so static plus looked-up keys never exceed 256. */
const MAX_MESSAGE_ACCOUNT_KEYS = 256;

/** The deactivation slot of a table nobody has deactivated (u64::MAX on chain). */
const NEVER_DEACTIVATED = (1n << 64n) - 1n;

export interface AddressLookupTable {
  /** The table account's own address: the key a v0 message lookup names. */
  address: PublicKey;
  /**
   * Slot at which deactivation was requested, or null when it never was (u64::MAX on chain).
   *
   * A non-null slot does not by itself mean the table is unusable: the runtime keeps serving
   * lookups until that slot leaves the SlotHashes sysvar (about 512 slots), and only then can the
   * table be closed. Telling the two apart needs SlotHashes, which this reader does not take.
   * Deactivation never changes the stored addresses.
   */
  deactivationSlot: bigint | null;
  /** Slot of the most recent extension. */
  lastExtendedSlot: bigint;
  /** First index that the most recent extension wrote (0-255). */
  lastExtendedSlotStartIndex: number;
  /** Key that must sign changes, or null once the table is frozen. */
  authority: PublicKey | null;
  /** Stored addresses, index 0 first. */
  addresses: readonly PublicKey[];
}

export class AddressLookupTableReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AddressLookupTableReadError";
  }
}

function isTableLength(length: number): boolean {
  const body = length - LOOKUP_TABLE_META_SIZE;
  return body >= 0 && body % PublicKey.LENGTH === 0 && body / PublicKey.LENGTH <= LOOKUP_TABLE_MAX_ADDRESSES;
}

/**
 * Reads raw lookup-table account bytes.
 *
 * Accepts exactly what the runtime's own deserializer accepts, plus the 256-address ceiling the
 * program enforces, and throws `AddressLookupTableReadError` for anything else (short or ragged
 * data, an uninitialized account, an unknown variant or option tag). Matching bytes are not proof
 * that the address program owns the account: use `readAddressLookupTableAccount` for RPC data.
 */
export function readAddressLookupTable(address: PublicKey | string, data: Uint8Array): AddressLookupTable {
  if (!isTableLength(data.length)) {
    throw new AddressLookupTableReadError(
      "Lookup table account has " + data.length + " bytes: expected " + LOOKUP_TABLE_META_SIZE +
        " bytes of metadata plus up to " + LOOKUP_TABLE_MAX_ADDRESSES + " 32-byte addresses",
    );
  }
  const reader = new ByteReader(data.subarray(0, LOOKUP_TABLE_META_SIZE));
  const variant = reader.u32();
  if (variant === 0) throw new AddressLookupTableReadError("Lookup table account is uninitialized");
  if (variant !== 1) throw new AddressLookupTableReadError("Unknown lookup table account variant " + variant);
  const deactivation = reader.u64();
  const lastExtendedSlot = reader.u64();
  const lastExtendedSlotStartIndex = reader.u8();
  const authorityTag = reader.u8();
  if (authorityTag !== 0 && authorityTag !== 1) {
    throw new AddressLookupTableReadError("Invalid lookup table authority tag " + authorityTag);
  }
  const authority = authorityTag === 1 ? new PublicKey(reader.bytes(PublicKey.LENGTH)) : null;

  const addresses: PublicKey[] = [];
  for (let offset = LOOKUP_TABLE_META_SIZE; offset < data.length; offset += PublicKey.LENGTH) {
    addresses.push(new PublicKey(data.subarray(offset, offset + PublicKey.LENGTH)));
  }
  return {
    address: new PublicKey(address),
    deactivationSlot: deactivation === NEVER_DEACTIVATED ? null : deactivation,
    lastExtendedSlot,
    lastExtendedSlotStartIndex,
    authority,
    addresses,
  };
}

/**
 * Reads a lookup table from an RPC account after checking the envelope: owned by the address
 * lookup table program, not executable, and a supported size.
 */
export function readAddressLookupTableAccount(address: PublicKey | string, account: RpcAccountInfo): AddressLookupTable {
  const data = readProgramAccountData(account, {
    program: ADDRESS_LOOKUP_TABLE_PROGRAM.toBase58(),
    name: "address lookup table",
    size: isTableLength,
  });
  return readAddressLookupTable(address, data);
}

/** One `addressTableLookups` entry of a v0 message (the RPC "json" encoding shape). */
export interface MessageAddressTableLookup {
  accountKey: PublicKey | string;
  writableIndexes: readonly number[];
  readonlyIndexes: readonly number[];
}

/** Why a lookup could not be resolved from the tables supplied. */
export type LookupGap =
  | { kind: "table-missing"; lookup: number; table: string }
  | {
      kind: "index-out-of-range";
      lookup: number;
      table: string;
      index: number;
      writable: boolean;
      /** Addresses in the supplied snapshot. */
      tableLength: number;
    };

export type MessageKeyResolution =
  | {
      status: "resolved";
      /** Static keys, then loaded writable, then loaded readonly: the order every index uses. */
      accountKeys: string[];
      /** Same shape as the RPC's `meta.loadedAddresses`. */
      loadedAddresses: RpcLoadedAddresses;
    }
  | {
      /** A table was not supplied or is too short for an index. No keys are returned. */
      status: "unknown";
      gaps: LookupGap[];
    }
  | {
      /** The message or the supplied tables are malformed. */
      status: "invalid";
      reason: string;
    };

function isU8(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 255;
}

function keyText(value: PublicKey | string): string | null {
  try {
    return new PublicKey(value).toBase58();
  } catch {
    return null;
  }
}

/**
 * Expands a v0 message's account keys from caller-supplied, already decoded tables.
 *
 * Returns "unknown" with every gap when a named table is absent from `tables` or an index lies
 * beyond the snapshot supplied; it never returns a partial list, because every key after a gap
 * would sit at the wrong position. A deactivated table still resolves: deactivation does not
 * change stored addresses, and a recorded transaction's lookups were valid when it executed.
 * Returns "invalid" for a malformed message (a non-u8 index, a lookup with no indexes, more than
 * 256 keys in total, a key that is not an address) or for two snapshots of the same table.
 */
export function resolveMessageAccountKeys(message: {
  staticAccountKeys: readonly (PublicKey | string)[];
  addressTableLookups: readonly MessageAddressTableLookup[];
}, tables: readonly AddressLookupTable[]): MessageKeyResolution {
  const staticKeys: string[] = [];
  for (const key of message.staticAccountKeys) {
    const text = keyText(key);
    if (text === null) return { status: "invalid", reason: "static account key " + staticKeys.length + " is not an address" };
    staticKeys.push(text);
  }
  if (staticKeys.length === 0) return { status: "invalid", reason: "a v0 message has at least one static account key" };

  for (let i = 0; i < tables.length; i += 1) {
    const address = tables[i]!.address;
    if (tables.slice(i + 1).some((other) => other.address.equals(address))) {
      return { status: "invalid", reason: "two snapshots supplied for lookup table " + address.toBase58() };
    }
  }

  let total = staticKeys.length;
  const writableKeys: string[] = [];
  const readonlyKeys: string[] = [];
  const gaps: LookupGap[] = [];
  for (let lookup = 0; lookup < message.addressTableLookups.length; lookup += 1) {
    const entry = message.addressTableLookups[lookup]!;
    const table = keyText(entry.accountKey);
    if (table === null) return { status: "invalid", reason: "lookup " + lookup + " table key is not an address" };
    const indexes = [...entry.writableIndexes, ...entry.readonlyIndexes];
    if (indexes.length === 0) return { status: "invalid", reason: "lookup " + lookup + " loads no accounts" };
    if (!indexes.every(isU8)) return { status: "invalid", reason: "lookup " + lookup + " has an index outside 0-255" };
    total += indexes.length;
    if (total > MAX_MESSAGE_ACCOUNT_KEYS) {
      return { status: "invalid", reason: "message names more than " + MAX_MESSAGE_ACCOUNT_KEYS + " account keys" };
    }

    const snapshot = tables.find((candidate) => candidate.address.equals(table));
    if (snapshot === undefined) {
      gaps.push({ kind: "table-missing", lookup, table });
      continue;
    }
    for (const [list, isWritable] of [[entry.writableIndexes, true], [entry.readonlyIndexes, false]] as const) {
      for (const index of list) {
        const found = snapshot.addresses[index];
        if (found === undefined) {
          gaps.push({ kind: "index-out-of-range", lookup, table, index, writable: isWritable, tableLength: snapshot.addresses.length });
        } else {
          (isWritable ? writableKeys : readonlyKeys).push(found.toBase58());
        }
      }
    }
  }

  if (gaps.length > 0) return { status: "unknown", gaps };
  return {
    status: "resolved",
    accountKeys: [...staticKeys, ...writableKeys, ...readonlyKeys],
    loadedAddresses: { writable: writableKeys, readonly: readonlyKeys },
  };
}
