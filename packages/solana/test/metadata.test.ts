import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { concatBytes, fromHex, utf8 } from "../src/bytes.js";
import { isOnCurve } from "../src/ed25519.js";
import {
  MAX_METADATA_CREATORS,
  MAX_METADATA_NAME_LENGTH,
  MAX_METADATA_SYMBOL_LENGTH,
  MAX_METADATA_URI_LENGTH,
  METADATA_SEED,
  METADATA_V1_KEY,
  MetadataReadError,
  TOKEN_METADATA_PROGRAM,
  findMetadataAddress,
  readMintMetadata,
  readTokenMetadata,
} from "../src/metadata.js";
import { createProgramAddress } from "../src/pda.js";
import { PublicKey, SPL_TOKEN_PROGRAM } from "../src/public-key.js";
import type { RpcAccountInfo } from "../src/types.js";

// Synthetic accounts only: every vector below is built for this test, none was
// read from a cluster.

const filled = (byte: number): PublicKey => new PublicKey(new Uint8Array(32).fill(byte));
const AUTHORITY = filled(0x11);
const MINT = filled(0x22);
const FIRST_CREATOR = filled(0x33);
const SECOND_CREATOR = filled(0x44);
const PUMP_MINT = "BQn2Wz514RzRoMSg32wAa8YZa4xDvNSzh127SmYYpump";
const ACCOUNT_LENGTH = 679;

const u16 = (value: number): Uint8Array => new Uint8Array([value & 0xff, value >> 8]);
const u32 = (value: number): Uint8Array =>
  new Uint8Array([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24]);
const text = (value: string | Uint8Array, padTo = 0): Uint8Array => {
  const raw = typeof value === "string" ? utf8(value) : value;
  const body = new Uint8Array(Math.max(raw.length, padTo));
  body.set(raw);
  return concatBytes(u32(body.length), body);
};
const creator = (address: PublicKey, verified: number, share: number): Uint8Array =>
  concatBytes(address.toBytes(), new Uint8Array([verified, share]));

interface Parts {
  key: Uint8Array;
  updateAuthority: Uint8Array;
  mint: Uint8Array;
  name: Uint8Array;
  symbol: Uint8Array;
  uri: Uint8Array;
  fee: Uint8Array;
  creators: Uint8Array;
  primarySale: Uint8Array;
  mutable: Uint8Array;
  tail: Uint8Array;
}

/** A padded MetadataV1 account; each part can be replaced with raw bytes. */
function metadataBytes(overrides: Partial<Parts> = {}): Uint8Array {
  const parts: Parts = {
    key: new Uint8Array([METADATA_V1_KEY]),
    updateAuthority: AUTHORITY.toBytes(),
    mint: MINT.toBytes(),
    name: text("Bark Test", MAX_METADATA_NAME_LENGTH),
    symbol: text("BARK", MAX_METADATA_SYMBOL_LENGTH),
    uri: text("ipfs://bark", MAX_METADATA_URI_LENGTH),
    fee: u16(0),
    creators: new Uint8Array([0]),
    primarySale: new Uint8Array([0]),
    mutable: new Uint8Array([1]),
    tail: new Uint8Array(0),
    ...overrides,
  };
  return concatBytes(
    parts.key, parts.updateAuthority, parts.mint, parts.name, parts.symbol, parts.uri,
    parts.fee, parts.creators, parts.primarySale, parts.mutable, parts.tail,
  );
}

function rpcAccount(data: Uint8Array, owner = TOKEN_METADATA_PROGRAM.toBase58()): RpcAccountInfo {
  return {
    data: [Buffer.from(data).toString("base64"), "base64"],
    executable: false,
    lamports: 5_616_720,
    owner,
    rentEpoch: 0,
    space: data.length,
  };
}

const refused = (data: Uint8Array, pattern: RegExp, message?: string): void => {
  assert.throws(() => readTokenMetadata(data), (error: unknown) =>
    error instanceof MetadataReadError && pattern.test(error.message), message);
};

// Hand-written byte vector, one field per line, independent of metadataBytes.
const VECTOR_HEX = [
  "04", // key: MetadataV1
  "11".repeat(32), // update authority
  "22".repeat(32), // mint
  "20000000" + "4261726b2054657374" + "00".repeat(23), // name: 32 bytes, "Bark Test" + NUL padding
  "0a000000" + "4241524b" + "00".repeat(6), // symbol: 10 bytes, "BARK" + NUL padding
  "c8000000" + "697066733a2f2f6261726b" + "00".repeat(189), // uri: 200 bytes, "ipfs://bark" + NUL padding
  "f401", // seller fee: 500 basis points
  "01" + "02000000", // creators: Some, two entries
  "33".repeat(32) + "01" + "3c", // creator 1: verified, share 60
  "44".repeat(32) + "00" + "28", // creator 2: unverified, share 40
  "01", // primary sale happened
  "00", // immutable
  "00".repeat(283), // optional tail and zero padding up to 679 bytes
].join("");

describe("Metaplex token metadata", () => {
  test("reads every field of a hand-written byte vector", () => {
    const data = fromHex(VECTOR_HEX);
    assert.equal(data.length, ACCOUNT_LENGTH);
    const metadata = readTokenMetadata(data);
    assert.equal(metadata.updateAuthority.toBase58(), AUTHORITY.toBase58());
    assert.equal(metadata.mint.toBase58(), MINT.toBase58());
    assert.equal(metadata.name, "Bark Test");
    assert.equal(metadata.symbol, "BARK");
    assert.equal(metadata.uri, "ipfs://bark");
    assert.equal(metadata.sellerFeeBasisPoints, 500);
    assert.deepEqual(metadata.creators?.map((entry) => [entry.address.toBase58(), entry.verified, entry.share]), [
      [FIRST_CREATOR.toBase58(), true, 60],
      [SECOND_CREATOR.toBase58(), false, 40],
    ]);
    assert.equal(metadata.primarySaleHappened, true);
    assert.equal(metadata.isMutable, false);
  });

  test("builder and byte vector agree", () => {
    const built = metadataBytes({
      fee: u16(500),
      creators: concatBytes(new Uint8Array([1]), u32(2), creator(FIRST_CREATOR, 1, 60), creator(SECOND_CREATOR, 0, 40)),
      primarySale: new Uint8Array([1]),
      mutable: new Uint8Array([0]),
      tail: new Uint8Array(283),
    });
    assert.deepEqual(built, fromHex(VECTOR_HEX));
  });

  test("a missing creator list is null and mutability is reported", () => {
    const metadata = readTokenMetadata(metadataBytes());
    assert.equal(metadata.creators, null);
    assert.equal(metadata.isMutable, true);
    assert.equal(metadata.primarySaleHappened, false);
    assert.deepEqual(readTokenMetadata(metadataBytes({ creators: concatBytes(new Uint8Array([1]), u32(0)) })).creators, []);
  });

  test("trims only trailing NUL padding", () => {
    assert.equal(readTokenMetadata(metadataBytes({ name: text("Bark") })).name, "Bark");
    assert.equal(readTokenMetadata(metadataBytes({ name: text("", MAX_METADATA_NAME_LENGTH) })).name, "");
    assert.equal(readTokenMetadata(metadataBytes({ name: text("AB\0CD", MAX_METADATA_NAME_LENGTH) })).name, "AB\0CD");
    assert.equal(readTokenMetadata(metadataBytes({ symbol: text("\0BARK", MAX_METADATA_SYMBOL_LENGTH) })).symbol, "\0BARK");
    assert.equal(readTokenMetadata(metadataBytes({ uri: text(" ipfs://bark ") })).uri, " ipfs://bark ");
  });

  test("keeps multi-byte UTF-8 that fills the field exactly", () => {
    const name = "🐕 Bark Ruff ✓ Ünïcode ok!";
    assert.equal(utf8(name).length, MAX_METADATA_NAME_LENGTH);
    assert.equal(readTokenMetadata(metadataBytes({ name: text(name) })).name, name);
    const symbol = "🐕🐕";
    assert.equal(utf8(symbol).length, MAX_METADATA_SYMBOL_LENGTH - 2);
    assert.equal(readTokenMetadata(metadataBytes({ symbol: text(symbol, MAX_METADATA_SYMBOL_LENGTH) })).symbol, symbol);
  });

  test("accepts each string at its exact byte limit", () => {
    const metadata = readTokenMetadata(metadataBytes({
      name: text("n".repeat(MAX_METADATA_NAME_LENGTH)),
      symbol: text("s".repeat(MAX_METADATA_SYMBOL_LENGTH)),
      uri: text("u".repeat(MAX_METADATA_URI_LENGTH)),
    }));
    assert.equal(metadata.name.length, MAX_METADATA_NAME_LENGTH);
    assert.equal(metadata.symbol.length, MAX_METADATA_SYMBOL_LENGTH);
    assert.equal(metadata.uri.length, MAX_METADATA_URI_LENGTH);
  });

  test("refuses over-long strings instead of truncating them", () => {
    refused(metadataBytes({ name: text("n".repeat(MAX_METADATA_NAME_LENGTH + 1)) }), /name is 33 bytes, above the 32-byte limit/);
    refused(metadataBytes({ symbol: text("s".repeat(MAX_METADATA_SYMBOL_LENGTH + 1)) }), /symbol is 11 bytes/);
    refused(metadataBytes({ uri: text("u".repeat(MAX_METADATA_URI_LENGTH + 1)) }), /uri is 201 bytes/);
    // Padding counts too: the limit applies to the stored length, not the trimmed text.
    refused(metadataBytes({ name: text("Bark", MAX_METADATA_NAME_LENGTH + 1) }), /name is 33 bytes/);
    // A huge length prefix is refused before any read or allocation.
    refused(metadataBytes({ name: concatBytes(u32(0xffff_ffff), new Uint8Array(4)) }), /name is 4294967295 bytes/);
  });

  test("refuses ill-formed UTF-8 in every string field", () => {
    const bad: Array<[string, number[]]> = [
      ["lone continuation byte", [0x80]],
      ["overlong slash", [0xc0, 0xaf]],
      ["overlong three-byte form", [0xe0, 0x80, 0xaf]],
      ["UTF-16 surrogate", [0xed, 0xa0, 0x80]],
      ["above U+10FFFF", [0xf4, 0x90, 0x80, 0x80]],
      ["invalid lead byte", [0xff]],
      ["lead byte above F4", [0xf5, 0x80, 0x80, 0x80]],
      ["truncated before NUL padding", [0x42, 0xe2, 0x82]],
      ["continuation missing mid-text", [0xe2, 0x41, 0x82]],
    ];
    for (const [label, bytes] of bad) {
      const raw = new Uint8Array(bytes);
      refused(metadataBytes({ name: text(raw, MAX_METADATA_NAME_LENGTH) }), /name is not valid UTF-8/, label);
      refused(metadataBytes({ symbol: text(raw, MAX_METADATA_SYMBOL_LENGTH) }), /symbol is not valid UTF-8/, label);
      refused(metadataBytes({ uri: text(raw) }), /uri is not valid UTF-8/, label);
    }
  });

  test("UTF-8 handling matches a fatal TextDecoder", () => {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    // One padded account reused for every candidate: the name bytes sit after
    // key(1), update authority(32), mint(32) and the u32 length prefix (32).
    const data = metadataBytes();
    const nameStart = 1 + 32 + 32 + 4;
    let checked = 0;
    let accepted = 0;
    const compare = (bytes: Uint8Array): void => {
      let expected: string | undefined;
      try {
        expected = decoder.decode(bytes).replace(/\0+$/u, "");
      } catch {
        expected = undefined;
      }
      data.fill(0, nameStart, nameStart + MAX_METADATA_NAME_LENGTH);
      data.set(bytes, nameStart);
      let actual: string | undefined;
      try {
        actual = readTokenMetadata(data).name;
      } catch (error) {
        if (!(error instanceof MetadataReadError)) throw error;
        actual = undefined;
      }
      if (actual !== expected) {
        assert.fail("bytes " + Buffer.from(bytes).toString("hex") + ": got " + JSON.stringify(actual) +
          ", TextDecoder " + JSON.stringify(expected));
      }
      if (expected !== undefined) accepted += 1;
      checked += 1;
    };
    // Every single byte and every pair after a non-ASCII byte; then each
    // multi-byte lead with the boundary values of its continuation ranges.
    const edges = [0x00, 0x41, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc2, 0xf4, 0xff];
    const fourByteEdges = [0x41, 0x7f, 0x80, 0x8f, 0x90, 0xbf, 0xc0];
    for (let a = 0; a < 256; a += 1) {
      compare(new Uint8Array([a]));
      if (a < 0x80) continue;
      for (let b = 0; b < 256; b += 1) compare(new Uint8Array([a, b]));
      if (a < 0xc0) continue;
      for (const b of edges) for (const c of edges) compare(new Uint8Array([a, b, c]));
      if (a < 0xe0) continue;
      for (const b of fourByteEdges) {
        for (const c of fourByteEdges) for (const d of fourByteEdges) compare(new Uint8Array([a, b, c, d]));
      }
    }
    // Seeded xorshift samples, half of them biased to high bytes.
    let seed = 0x2545f491;
    for (let n = 0; n < 4000; n += 1) {
      const sample = new Uint8Array(1 + (n % MAX_METADATA_NAME_LENGTH));
      for (let i = 0; i < sample.length; i += 1) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        sample[i] = n % 2 === 0 ? 0x80 | (seed & 0x7f) : seed & 0xff;
      }
      compare(sample);
    }
    assert.equal(checked, 58_816);
    assert.equal(accepted, 3_916);
  });

  test("refuses other account kinds", () => {
    for (const key of [0, 1, 2, 3, 5, 6, 7, 11, 255]) {
      refused(metadataBytes({ key: new Uint8Array([key]) }), new RegExp("Not a MetadataV1 account: key " + key + "$"));
    }
  });

  test("refuses every truncation of a valid account", () => {
    const full = metadataBytes({
      creators: concatBytes(new Uint8Array([1]), u32(1), creator(FIRST_CREATOR, 1, 100)),
    });
    assert.equal(readTokenMetadata(full).creators?.length, 1);
    for (let length = 0; length < full.length; length += 1) {
      refused(full.subarray(0, length), /^Metadata account is truncated: Buffer underflow/);
    }
  });

  test("refuses bool and option bytes other than 0 or 1", () => {
    refused(metadataBytes({ creators: new Uint8Array([2]) }), /Invalid creators option byte: 2/);
    refused(
      metadataBytes({ creators: concatBytes(new Uint8Array([1]), u32(1), creator(FIRST_CREATOR, 2, 100)) }),
      /Invalid creator verified byte: 2/,
    );
    refused(metadataBytes({ primarySale: new Uint8Array([2]) }), /Invalid primary sale happened byte: 2/);
    refused(metadataBytes({ mutable: new Uint8Array([255]) }), /Invalid is mutable byte: 255/);
  });

  test("refuses more creators than the program allows", () => {
    const entries = (count: number): Uint8Array => concatBytes(
      new Uint8Array([1]), u32(count),
      ...Array.from({ length: count }, (_, i) => creator(filled(0x50 + i), 1, i === 0 ? 100 : 0)),
    );
    assert.equal(readTokenMetadata(metadataBytes({ creators: entries(MAX_METADATA_CREATORS) })).creators?.length, 5);
    refused(metadataBytes({ creators: entries(MAX_METADATA_CREATORS + 1) }), /Too many creators: 6 \(max 5\)/);
    refused(metadataBytes({ creators: concatBytes(new Uint8Array([1]), u32(0xffff_ffff)) }), /Too many creators/);
  });

  test("refuses a seller fee above 10000 basis points", () => {
    assert.equal(readTokenMetadata(metadataBytes({ fee: u16(10_000) })).sellerFeeBasisPoints, 10_000);
    refused(metadataBytes({ fee: u16(10_001) }), /Seller fee is above 10000 basis points: 10001/);
  });

  test("ignores the optional tail and leaves the input untouched", () => {
    const data = metadataBytes({ tail: new Uint8Array(ACCOUNT_LENGTH).fill(0xab) });
    const before = Uint8Array.from(data);
    const metadata = readTokenMetadata(data);
    assert.equal(metadata.name, "Bark Test");
    assert.deepEqual(data, before);
    assert.deepEqual(readTokenMetadata(Buffer.from(data)), metadata);
  });

  test("derives the metadata address from metadata, program and mint seeds", () => {
    const found = findMetadataAddress(PUMP_MINT);
    const explicit = createProgramAddress(
      [utf8("metadata"), TOKEN_METADATA_PROGRAM.toBytes(), new PublicKey(PUMP_MINT).toBytes(), new Uint8Array([found.bump])],
      TOKEN_METADATA_PROGRAM,
    );
    assert.equal(found.address.toBase58(), explicit.toBase58());
    assert.equal(isOnCurve(found.address.toBytes()), false);
    // The bump is the highest one that yields an off-curve address.
    for (let bump = found.bump + 1; bump <= 255; bump += 1) {
      assert.throws(() => createProgramAddress(
        [METADATA_SEED, TOKEN_METADATA_PROGRAM.toBytes(), new PublicKey(PUMP_MINT).toBytes(), new Uint8Array([bump])],
        TOKEN_METADATA_PROGRAM,
      ), /on the ed25519 curve/);
    }
    assert.equal(TOKEN_METADATA_PROGRAM.toBase58(), "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
    assert.equal(findMetadataAddress(new PublicKey(PUMP_MINT)).address.toBase58(), found.address.toBase58());
    assert.notEqual(findMetadataAddress(MINT).address.toBase58(), found.address.toBase58());
  });

  test("an RPC account must sit at the mint's PDA and name the mint", () => {
    const address = findMetadataAddress(MINT).address;
    const data = metadataBytes({ tail: new Uint8Array(ACCOUNT_LENGTH - metadataBytes().length) });
    const metadata = readMintMetadata(MINT, address.toBase58(), rpcAccount(data));
    assert.equal(metadata.name, "Bark Test");
    assert.equal(metadata.updateAuthority.toBase58(), AUTHORITY.toBase58());

    assert.throws(() => readMintMetadata(MINT, findMetadataAddress(PUMP_MINT).address, rpcAccount(data)),
      (error: unknown) => error instanceof MetadataReadError && /is not the metadata address of mint/.test(error.message));
    const otherMint = metadataBytes({ mint: new PublicKey(PUMP_MINT).toBytes() });
    assert.throws(() => readMintMetadata(MINT, address, rpcAccount(otherMint)),
      (error: unknown) => error instanceof MetadataReadError && /^Metadata names mint BQn2/.test(error.message));
    assert.throws(() => readMintMetadata(MINT, address, rpcAccount(data, SPL_TOKEN_PROGRAM.toBase58())),
      /program-owned non-executable account/);
    assert.throws(() => readMintMetadata(MINT, address, { ...rpcAccount(data), executable: true }),
      /program-owned non-executable account/);
    assert.throws(() => readMintMetadata(MINT, address, rpcAccount(fromHex("06" + "00".repeat(100)))),
      (error: unknown) => error instanceof MetadataReadError && /key 6/.test(error.message));
  });
});
