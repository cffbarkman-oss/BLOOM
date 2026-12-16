import { readProgramAccountData } from "./account-data.js";
import { ByteReader } from "./bytes.js";
import { findProgramAddress, type ProgramAddress } from "./pda.js";
import { PublicKey } from "./public-key.js";
import type { RpcAccountInfo } from "./types.js";

/**
 * Metaplex Token Metadata accounts: address derivation and a strict reader for
 * the fixed prefix of a `MetadataV1` account.
 *
 * Layout (Borsh, as written by the Token Metadata program):
 * key(u8 = 4) update_authority(32) mint(32)
 * name(u32 len + bytes) symbol(u32 len + bytes) uri(u32 len + bytes)
 * seller_fee_basis_points(u16) creators(Option<Vec<address(32) verified(bool) share(u8)>>)
 * primary_sale_happened(bool) is_mutable(bool), then an optional tail
 * (edition nonce, token standard, collection, uses, collection details,
 * programmable config) that this reader does not interpret.
 *
 * The program pads name, symbol and uri with NUL bytes up to their maximum
 * length, so the stored length prefix is normally the maximum. Only trailing
 * NULs are removed; every other byte is kept. A string longer than the
 * program's maximum, or one that is not well-formed UTF-8, is refused rather
 * than cut or replaced, because the program can never write either.
 *
 * Reading these bytes says nothing about whether the name is honest. A decoded
 * name or symbol is the creator's claim; it is not a verified identity.
 */

const TOKEN_METADATA_PROGRAM_ID = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";

export const TOKEN_METADATA_PROGRAM = new PublicKey(TOKEN_METADATA_PROGRAM_ID);

/** First seed of every metadata address: ["metadata", program, mint]. */
export const METADATA_SEED = "metadata";

/** `Key::MetadataV1` discriminator byte. */
export const METADATA_V1_KEY = 4;

/** Program limits, in UTF-8 bytes, including the NUL padding it adds. */
export const MAX_METADATA_NAME_LENGTH = 32;
export const MAX_METADATA_SYMBOL_LENGTH = 10;
export const MAX_METADATA_URI_LENGTH = 200;
export const MAX_METADATA_CREATORS = 5;

const MAX_BASIS_POINTS = 10_000;

export class MetadataReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MetadataReadError";
  }
}

export interface MetadataCreator {
  address: PublicKey;
  verified: boolean;
  /** Percentage share of creator royalties as stored (the program keeps the sum at 100). */
  share: number;
}

export interface TokenMetadata {
  updateAuthority: PublicKey;
  mint: PublicKey;
  /** Trailing NUL padding removed; interior characters kept exactly. */
  name: string;
  symbol: string;
  uri: string;
  /**
   * Creator royalty the metadata declares (0-10,000). A stored fact about the
   * token only: Bark neither charges it nor enforces it.
   */
  sellerFeeBasisPoints: number;
  /** `null` when the account stores no creator list (Borsh `None`). */
  creators: MetadataCreator[] | null;
  primarySaleHappened: boolean;
  /** Whether the update authority may still change this metadata. */
  isMutable: boolean;
}

/** Metadata address for a mint: PDA of ["metadata", program, mint] under the Token Metadata program. */
export function findMetadataAddress(mint: PublicKey | string): ProgramAddress {
  return findProgramAddress(
    [METADATA_SEED, TOKEN_METADATA_PROGRAM.toBytes(), new PublicKey(mint).toBytes()],
    TOKEN_METADATA_PROGRAM,
  );
}

/**
 * Reads the fixed prefix of a raw `MetadataV1` account.
 *
 * Raw bytes only: matching this layout is not proof that the Token Metadata
 * program owns the account. Use {@link readMintMetadata} for RPC accounts.
 */
export function readTokenMetadata(data: Uint8Array): TokenMetadata {
  try {
    return metadataFields(new ByteReader(data));
  } catch (error) {
    if (error instanceof RangeError) {
      throw new MetadataReadError("Metadata account is truncated: " + error.message);
    }
    throw error;
  }
}

/**
 * Reads the metadata of `mint` from an RPC account fetched at `address`.
 *
 * Refuses unless the address is the mint's metadata PDA, the Token Metadata
 * program owns the account, and the stored mint is `mint`. Owner and encoding
 * failures come from {@link readProgramAccountData}.
 */
export function readMintMetadata(
  mint: PublicKey | string,
  address: PublicKey | string,
  account: RpcAccountInfo,
): TokenMetadata {
  const expectedMint = new PublicKey(mint);
  if (!findMetadataAddress(expectedMint).address.equals(address)) {
    throw new MetadataReadError(
      "Account " + String(address) + " is not the metadata address of mint " + expectedMint.toBase58(),
    );
  }
  const bytes = readProgramAccountData(account, {
    program: TOKEN_METADATA_PROGRAM_ID,
    name: "Metaplex metadata",
    // Accounts may be resized; the reader bounds-checks every field instead.
    size: () => true,
  });
  const metadata = readTokenMetadata(bytes);
  if (!metadata.mint.equals(expectedMint)) {
    throw new MetadataReadError(
      "Metadata names mint " + metadata.mint.toBase58() + ", expected " + expectedMint.toBase58(),
    );
  }
  return metadata;
}

function metadataFields(reader: ByteReader): TokenMetadata {
  const key = reader.u8();
  if (key !== METADATA_V1_KEY) {
    throw new MetadataReadError("Not a MetadataV1 account: key " + key);
  }
  const updateAuthority = new PublicKey(reader.bytes(32));
  const mint = new PublicKey(reader.bytes(32));
  const name = paddedText(reader, "name", MAX_METADATA_NAME_LENGTH);
  const symbol = paddedText(reader, "symbol", MAX_METADATA_SYMBOL_LENGTH);
  const uri = paddedText(reader, "uri", MAX_METADATA_URI_LENGTH);
  const sellerFeeBasisPoints = reader.u16();
  if (sellerFeeBasisPoints > MAX_BASIS_POINTS) {
    throw new MetadataReadError("Seller fee is above 10000 basis points: " + sellerFeeBasisPoints);
  }
  let creators: MetadataCreator[] | null = null;
  if (strictFlag(reader, "creators option")) {
    const count = reader.u32();
    if (count > MAX_METADATA_CREATORS) {
      throw new MetadataReadError("Too many creators: " + count + " (max " + MAX_METADATA_CREATORS + ")");
    }
    creators = [];
    for (let i = 0; i < count; i += 1) {
      const address = new PublicKey(reader.bytes(32));
      const verified = strictFlag(reader, "creator verified");
      creators.push({ address, verified, share: reader.u8() });
    }
  }
  const primarySaleHappened = strictFlag(reader, "primary sale happened");
  const isMutable = strictFlag(reader, "is mutable");
  return { updateAuthority, mint, name, symbol, uri, sellerFeeBasisPoints, creators, primarySaleHappened, isMutable };
}

/** Borsh bool and Option tag: only 0 and 1 are valid, as in the program's own deserializer. */
function strictFlag(reader: ByteReader, field: string): boolean {
  const byte = reader.u8();
  if (byte > 1) {
    throw new MetadataReadError("Invalid " + field + " byte: " + byte);
  }
  return byte === 1;
}

function paddedText(reader: ByteReader, field: string, max: number): string {
  const length = reader.u32();
  if (length > max) {
    throw new MetadataReadError("Metadata " + field + " is " + length + " bytes, above the " + max + "-byte limit");
  }
  const bytes = reader.bytes(length);
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) {
    end -= 1;
  }
  return utf8Text(bytes.subarray(0, end), field);
}

/**
 * Strict UTF-8 to string (Unicode Table 3-7 well-formed sequences): no
 * overlong forms, no surrogates, nothing above U+10FFFF, no truncated
 * sequence. Any other byte sequence is refused, never replaced with U+FFFD.
 */
function utf8Text(bytes: Uint8Array, field: string): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const lead = bytes[i] as number;
    if (lead < 0x80) {
      out += String.fromCharCode(lead);
      i += 1;
      continue;
    }
    let width: number;
    let point: number;
    let low = 0x80;
    let high = 0xbf;
    if (lead >= 0xc2 && lead <= 0xdf) {
      width = 2;
      point = lead & 0x1f;
    } else if (lead >= 0xe0 && lead <= 0xef) {
      width = 3;
      point = lead & 0x0f;
      if (lead === 0xe0) low = 0xa0;
      if (lead === 0xed) high = 0x9f;
    } else if (lead >= 0xf0 && lead <= 0xf4) {
      width = 4;
      point = lead & 0x07;
      if (lead === 0xf0) low = 0x90;
      if (lead === 0xf4) high = 0x8f;
    } else {
      throw invalidText(field, i);
    }
    if (i + width > bytes.length) {
      throw invalidText(field, i);
    }
    for (let k = 1; k < width; k += 1) {
      const next = bytes[i + k] as number;
      if (next < (k === 1 ? low : 0x80) || next > (k === 1 ? high : 0xbf)) {
        throw invalidText(field, i);
      }
      point = (point << 6) | (next & 0x3f);
    }
    out += String.fromCodePoint(point);
    i += width;
  }
  return out;
}

function invalidText(field: string, offset: number): MetadataReadError {
  return new MetadataReadError("Metadata " + field + " is not valid UTF-8 at byte " + offset);
}
