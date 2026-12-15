import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import { decodeBase58 } from "../src/base58.js";
import { concatBytes, fromHex } from "../src/bytes.js";
import {
  ADDRESS_LOOKUP_TABLE_PROGRAM,
  AddressLookupTableReadError,
  LOOKUP_TABLE_MAX_ADDRESSES,
  LOOKUP_TABLE_META_SIZE,
  readAddressLookupTable,
  readAddressLookupTableAccount,
  resolveMessageAccountKeys,
  type AddressLookupTable,
  type MessageAddressTableLookup,
} from "../src/lookup-table.js";
import { PublicKey } from "../src/public-key.js";
import type { RpcAccountInfo } from "../src/types.js";

const U64_MAX = (1n << 64n) - 1n;

function u64le(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  for (let i = 0; i < 8; i += 1) out[i] = Number((value >> BigInt(8 * i)) & 0xffn);
  return out;
}

/** Synthetic metadata laid out as bincode writes `ProgramState::LookupTable(meta)`, padded to 56. */
function meta(options: {
  variant?: number;
  deactivation?: bigint;
  lastExtended?: bigint;
  startAt?: number;
  authority?: Uint8Array | null;
  authorityTag?: number;
} = {}): Uint8Array {
  const out = new Uint8Array(LOOKUP_TABLE_META_SIZE);
  new DataView(out.buffer).setUint32(0, options.variant ?? 1, true);
  out.set(u64le(options.deactivation ?? U64_MAX), 4);
  out.set(u64le(options.lastExtended ?? 0n), 12);
  out[20] = options.startAt ?? 0;
  const authority = options.authority === undefined ? synthetic(200) : options.authority;
  out[21] = options.authorityTag ?? (authority === null ? 0 : 1);
  if (authority !== null) out.set(authority, 22);
  return out;
}

/** A distinct synthetic 32-byte address per seed. */
function synthetic(seed: number): Uint8Array {
  const out = new Uint8Array(32).fill(seed);
  out[0] = 0xa0;
  return out;
}

function syntheticKeys(count: number, from = 1): Uint8Array[] {
  return Array.from({ length: count }, (_, i) => synthetic(from + i));
}

function base58(bytes: Uint8Array): string {
  return new PublicKey(bytes).toBase58();
}

function envelope(data: Uint8Array, overrides: Partial<RpcAccountInfo> = {}): RpcAccountInfo {
  return {
    data: [Buffer.from(data).toString("base64"), "base64"],
    executable: false,
    lamports: 1_000_000,
    owner: ADDRESS_LOOKUP_TABLE_PROGRAM.toBase58(),
    rentEpoch: 0,
    space: data.length,
    ...overrides,
  };
}

const TABLE_A = base58(synthetic(1));
const TABLE_B = base58(synthetic(2));
const STATIC_PAYER = base58(synthetic(90));
const STATIC_PROGRAM = base58(synthetic(91));

/**
 * Recorded devnet vectors (genesis EtWTRABZ...KrZBG), read 14 Dec 2026 with public read-only RPC.
 * Two v0 transactions from finalized slot 532877632 (block positions 6 and 10; signatures not kept),
 * each with one lookup, plus the table accounts they name (finalized context slots 532878169 and
 * 532878175). The account bytes are kept as metadata hex plus the stored addresses and pinned by the
 * SHA-256 of the full account data; `loaded` is the node's own `meta.loadedAddresses`.
 */
const RECORDED_WIDE = {
  address: "3nQugoFHfUPsDuupLkfXqbHLCAczvrvbSLNLKBs3pNsN",
  meta: "01000000fffffffffffffffff3f3831d000000001201ab6ebe11e13fc1c01966104b0853723e5dc4c9bb91e8e56e04deb219a31123c70000",
  sha256: "09068927952604e197744a85bdf15f71e69d4a6f932938b3c3f9b83f0a5bbe72",
  lamports: 7_274_560,
  stored: [
    "5pJUG7jjfQxQ8jmrbdpNNCZrNmqXXkppKPNMs4Twfyfc",
    "FbVd1fsYKpEj1Bzupbjo2VGJyfgLU9aw4r8U5uuR8v6s",
    "ABmRssy3d6b73g94qTvFS9mkQoC4KkGP7RRWeuskWUsW",
    "FsfE3TvAj3sjfe7TW3Rfi48FvHyF7LuA6GJyREhQmtUU",
    "Ei1gqB9fyR7F7JBPz49YjkAD5karR4iqxPoyYczJGk8Q",
    "FpSA9zvS9fkUD9MG73i6Y4JcWUA8MjSSni6sARRFwZWd",
    "9xMBPy3aRD92QvkhYZfVwJ6ZvfLTzM84pX6ZbjBnHfGP",
    "6VSa6R4X5gm3dAMHDPFvFdNWeTY8vgQMNaUEKvPyqrqk",
    "FP7MRz61w5HEhFa3s4ifn26A3yQGHVdvPjhqu34jfQPt",
    "BA55m7rzft2vzfD2rbCw55nyVC6ZEv6rJ4MEmxY3V3aE",
    "2swmsmWgoaPEEaHXZX5BbLXSJS4xShsAZxjwX1g31kDV",
    "6Xec3vTwoj52UXmohiBCs86KNRMbcPi4vtgRXrvjecrC",
    "SysvarS1otHashes111111111111111111111111111",
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    "11111111111111111111111111111111",
    "8pxHmAUFnJQuzaXYSJ9LLHdSm89J2Ve9pF93TCzFHcT3",
    "FwagBBXsQVcn7iAT3bGV4cHBs8oU2wnazL9Ue9BTVRru",
    "2hkCYPQL9uW3DdybJkxF1VXSEf9UwsHRh76iUPPqzzRT",
    "DzUM9mVzFDg7qVnGB71rTi7HhfjnXaPubb8apJ3C1BEJ",
    "Cc7pt7j8147FYpsbb7miagJhBrp9PQzonfsUUipKHscw",
    "H5D52X4h1EinfYCsSwJHeeutcyukMsigiTm53HGh3e5z",
    "sAtmiNt6gsZ9GmaABzuUfTufpBtbQCuTiQN8yGJzeH6",
    "3JNuLyfQ3K7ksgtmhGbTVqm4xSJCZZqSdxMUB8P8iQqw",
    "3A4HAFY6GtUijGrospsjN4bEq2j3wtjwQWnocHDdDTWk",
    "FT7AjGeSS1ecbsiR4zivFtVJ2KqF2aJ3fQ2m9f1Atsf7",
    "6jH2zPwY58uPjWQPif7XtZM5B1AQAvtuZm1ifMNWTJvR",
    "EgpN7oUkJVRSf1eHh1DHjVzonLejJ2Ma4kJtHVFmeGx5",
    "SatRngpc6hC9uMXqS4dRk4trqhySktoxMXYSSRbjemd",
    "CHUoUzzHkzKXd5cUbZq6vGudyyKRcbpD3BBtpK2gMPGz",
    "CqkM3g59d36sE563dekRndGAufRQv6mH2BQPUgvS6m6s",
    "FFhvReMKGdftCGLqW2XXGGfW4MTJUAErWK9Z6gLAwsvU",
    "HSEmqgA8DeYjU4niK5yE2NXFvaM3iM5n4X3yGKfD4VeD",
    "5ATZbUaByMDTePxRdjAaisopAULwsjMFTrM4f5vXVJQu",
    "8YPyjrdjETeffu6fninyJufsq8yJXKYUkxZvSp3o4JG2",
    "BfwR6rayqvrGwL2oD2PWkPJCJ3RYTcjKnn4YafhVTrs1",
    "4k2tHWevUB2t74oiXxvJHyCQJGbg4HVJ2xEdXUGxs2cr",
    "2U867pMi6z9hhJMN9YEaxLVN1DtfMAVZs2acgTST5fdC",
    "Euc2StqdX5pZGZzuooD8rj5Vv4jjTEY5tfkFxNv9nsYe",
    "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  ],
  writableIndexes: [17, 23, 7, 6, 2, 9, 19, 18, 4, 8, 24, 1, 5, 3, 20],
  readonlyIndexes: [14, 13, 21, 10, 22, 0, 11, 25, 15, 29, 26],
  loaded: {
    writable: [
      "2hkCYPQL9uW3DdybJkxF1VXSEf9UwsHRh76iUPPqzzRT",
      "3A4HAFY6GtUijGrospsjN4bEq2j3wtjwQWnocHDdDTWk",
      "6VSa6R4X5gm3dAMHDPFvFdNWeTY8vgQMNaUEKvPyqrqk",
      "9xMBPy3aRD92QvkhYZfVwJ6ZvfLTzM84pX6ZbjBnHfGP",
      "ABmRssy3d6b73g94qTvFS9mkQoC4KkGP7RRWeuskWUsW",
      "BA55m7rzft2vzfD2rbCw55nyVC6ZEv6rJ4MEmxY3V3aE",
      "Cc7pt7j8147FYpsbb7miagJhBrp9PQzonfsUUipKHscw",
      "DzUM9mVzFDg7qVnGB71rTi7HhfjnXaPubb8apJ3C1BEJ",
      "Ei1gqB9fyR7F7JBPz49YjkAD5karR4iqxPoyYczJGk8Q",
      "FP7MRz61w5HEhFa3s4ifn26A3yQGHVdvPjhqu34jfQPt",
      "FT7AjGeSS1ecbsiR4zivFtVJ2KqF2aJ3fQ2m9f1Atsf7",
      "FbVd1fsYKpEj1Bzupbjo2VGJyfgLU9aw4r8U5uuR8v6s",
      "FpSA9zvS9fkUD9MG73i6Y4JcWUA8MjSSni6sARRFwZWd",
      "FsfE3TvAj3sjfe7TW3Rfi48FvHyF7LuA6GJyREhQmtUU",
      "H5D52X4h1EinfYCsSwJHeeutcyukMsigiTm53HGh3e5z",
    ],
    readonly: [
      "11111111111111111111111111111111",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      "sAtmiNt6gsZ9GmaABzuUfTufpBtbQCuTiQN8yGJzeH6",
      "2swmsmWgoaPEEaHXZX5BbLXSJS4xShsAZxjwX1g31kDV",
      "3JNuLyfQ3K7ksgtmhGbTVqm4xSJCZZqSdxMUB8P8iQqw",
      "5pJUG7jjfQxQ8jmrbdpNNCZrNmqXXkppKPNMs4Twfyfc",
      "6Xec3vTwoj52UXmohiBCs86KNRMbcPi4vtgRXrvjecrC",
      "6jH2zPwY58uPjWQPif7XtZM5B1AQAvtuZm1ifMNWTJvR",
      "8pxHmAUFnJQuzaXYSJ9LLHdSm89J2Ve9pF93TCzFHcT3",
      "CqkM3g59d36sE563dekRndGAufRQv6mH2BQPUgvS6m6s",
      "EgpN7oUkJVRSf1eHh1DHjVzonLejJ2Ma4kJtHVFmeGx5",
    ],
  },
} as const;

const RECORDED_SMALL = {
  address: "A6qgDx6RgiB1y6VqFYPHSwZM7iEt6LnttugjKLx1U54V",
  meta: "01000000ffffffffffffffff64e72c1f00000000000167652d6c496ada478d7fa0677b14af74b8f79ed108da8c6b4fa12f466876023b0000",
  sha256: "ed0bf39f077913112ea750678fc6444a4daed8a8aeb34df86648aa0da537d6c3",
  lamports: 2_885_440,
  stored: [
    "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM",
    "8Ks12pbrD6PXxfty1hVQiE9sc289zgU1zHkvXhrSdriF",
    "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN",
    "GjPqvGA8yNiWf1pRprwYKPdEqyCcQG7AUpvytM3Zk5vf",
    "65h5XUBJ5Q25YEafJEv2gbmHrk9kyEoZnYanknRgFc7g",
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    "11111111111111111111111111111111",
    "So11111111111111111111111111111111111111112",
    "Sysvar1nstructions1111111111111111111111111",
    "Ed7ZLSgxdV7BooZD1uvg9eHN9C43kftXaDDKC7rtZtqX",
    "E8XGVHn6tfigEQz1312tPP1W1Ynvt3KRYYdQUuuuXpoe",
  ],
  writableIndexes: [] as number[],
  readonlyIndexes: [10, 5, 8, 6],
  loaded: {
    writable: [] as string[],
    readonly: [
      "Ed7ZLSgxdV7BooZD1uvg9eHN9C43kftXaDDKC7rtZtqX",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      "So11111111111111111111111111111111111111112",
      "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    ],
  },
};

type Recorded = typeof RECORDED_WIDE | typeof RECORDED_SMALL;

function recordedBytes(vector: Recorded): Uint8Array {
  const data = concatBytes(fromHex(vector.meta), ...vector.stored.map((address) => decodeBase58(address)));
  assert.equal(createHash("sha256").update(data).digest("hex"), vector.sha256, "recorded bytes rebuilt exactly");
  return data;
}

function recordedLookup(vector: Recorded): MessageAddressTableLookup {
  return { accountKey: vector.address, writableIndexes: vector.writableIndexes, readonlyIndexes: vector.readonlyIndexes };
}

function recordedTable(vector: Recorded): AddressLookupTable {
  return readAddressLookupTableAccount(vector.address, envelope(recordedBytes(vector), { lamports: vector.lamports }));
}

function table(address: string, addresses: Uint8Array[], options: Parameters<typeof meta>[0] = {}): AddressLookupTable {
  return readAddressLookupTable(address, concatBytes(meta(options), ...addresses));
}

describe("address lookup tables", () => {
  test("reads a recorded devnet table account through its RPC envelope", () => {
    const wide = recordedTable(RECORDED_WIDE);
    assert.equal(wide.address.toBase58(), RECORDED_WIDE.address);
    assert.equal(wide.deactivationSlot, null);
    assert.equal(wide.lastExtendedSlot, 495_186_931n);
    assert.equal(wide.lastExtendedSlotStartIndex, 18);
    assert.equal(wide.authority?.toBase58(), "CYCf8sBj4zLZheRovh37rWLe7pK8Yn5G7nb4SeBmgfMG");
    assert.deepEqual(wide.addresses.map(String), [...RECORDED_WIDE.stored]);

    const small = recordedTable(RECORDED_SMALL);
    assert.equal(small.deactivationSlot, null);
    assert.equal(small.lastExtendedSlot, 523_036_516n);
    assert.equal(small.lastExtendedSlotStartIndex, 0);
    assert.equal(small.authority?.toBase58(), "7xcUXuZMtvYPfQM9PXNEUP2qS7SjoctjyVwVKZwfN9Wa");
    assert.equal(small.addresses.length, 12);
  });

  test("resolves recorded v0 lookups exactly as the devnet node reported them", () => {
    for (const vector of [RECORDED_WIDE, RECORDED_SMALL]) {
      const result = resolveMessageAccountKeys({
        staticAccountKeys: [STATIC_PAYER, STATIC_PROGRAM],
        addressTableLookups: [recordedLookup(vector)],
      }, [recordedTable(vector)]);
      assert.equal(result.status, "resolved");
      if (result.status !== "resolved") return;
      assert.deepEqual(result.loadedAddresses, { writable: [...vector.loaded.writable], readonly: [...vector.loaded.readonly] });
      assert.deepEqual(result.accountKeys, [STATIC_PAYER, STATIC_PROGRAM, ...vector.loaded.writable, ...vector.loaded.readonly]);
    }
  });

  test("every lookup's writable keys come before any readonly key, in lookup order", () => {
    const tables = [recordedTable(RECORDED_SMALL), recordedTable(RECORDED_WIDE)];
    const smallFirst = resolveMessageAccountKeys({
      staticAccountKeys: [STATIC_PAYER],
      addressTableLookups: [recordedLookup(RECORDED_SMALL), recordedLookup(RECORDED_WIDE)],
    }, tables);
    assert.equal(smallFirst.status, "resolved");
    if (smallFirst.status !== "resolved") return;
    assert.deepEqual(smallFirst.accountKeys, [
      STATIC_PAYER,
      ...RECORDED_WIDE.loaded.writable,
      ...RECORDED_SMALL.loaded.readonly,
      ...RECORDED_WIDE.loaded.readonly,
    ]);

    const a = syntheticKeys(4, 10);
    const b = syntheticKeys(4, 20);
    const mixed = resolveMessageAccountKeys({
      staticAccountKeys: [STATIC_PAYER],
      addressTableLookups: [
        { accountKey: TABLE_A, writableIndexes: [3, 0], readonlyIndexes: [1] },
        { accountKey: new PublicKey(TABLE_B), writableIndexes: [2], readonlyIndexes: [0, 3] },
      ],
    }, [table(TABLE_B, b), table(TABLE_A, a)]);
    assert.deepEqual(mixed, {
      status: "resolved",
      accountKeys: [STATIC_PAYER, ...[a[3]!, a[0]!, b[2]!, a[1]!, b[0]!, b[3]!].map(base58)],
      loadedAddresses: { writable: [a[3]!, a[0]!, b[2]!].map(base58), readonly: [a[1]!, b[0]!, b[3]!].map(base58) },
    });
  });

  test("a frozen table has no authority and its padding is ignored", () => {
    const bytes = concatBytes(meta({ authority: null, lastExtended: 77n, startAt: 2 }), ...syntheticKeys(3));
    bytes.fill(0xee, 22, LOOKUP_TABLE_META_SIZE);
    const frozen = readAddressLookupTable(TABLE_A, bytes);
    assert.equal(frozen.authority, null);
    assert.equal(frozen.lastExtendedSlot, 77n);
    assert.equal(frozen.lastExtendedSlotStartIndex, 2);
    assert.deepEqual(frozen.addresses.map(String), syntheticKeys(3).map(base58));
  });

  test("a deactivated table reports its slot and still resolves stored entries", () => {
    for (const slot of [0n, 532_877_000n, U64_MAX - 1n]) {
      const deactivated = table(TABLE_A, syntheticKeys(3), { deactivation: slot });
      assert.equal(deactivated.deactivationSlot, slot);
      const result = resolveMessageAccountKeys({
        staticAccountKeys: [STATIC_PAYER],
        addressTableLookups: [{ accountKey: TABLE_A, writableIndexes: [2], readonlyIndexes: [0] }],
      }, [deactivated]);
      assert.deepEqual(result, {
        status: "resolved",
        accountKeys: [STATIC_PAYER, base58(synthetic(3)), base58(synthetic(1))],
        loadedAddresses: { writable: [base58(synthetic(3))], readonly: [base58(synthetic(1))] },
      });
    }
    assert.equal(table(TABLE_A, [], { deactivation: U64_MAX }).deactivationSlot, null);
  });

  test("an index past the supplied snapshot is unknown and no keys are returned", () => {
    const short = table(TABLE_A, syntheticKeys(3));
    const result = resolveMessageAccountKeys({
      staticAccountKeys: [STATIC_PAYER],
      addressTableLookups: [{ accountKey: TABLE_A, writableIndexes: [0, 3], readonlyIndexes: [2, 255] }],
    }, [short]);
    assert.deepEqual(result, {
      status: "unknown",
      gaps: [
        { kind: "index-out-of-range", lookup: 0, table: TABLE_A, index: 3, writable: true, tableLength: 3 },
        { kind: "index-out-of-range", lookup: 0, table: TABLE_A, index: 255, writable: false, tableLength: 3 },
      ],
    });
    assert.equal("accountKeys" in result, false);

    // An older snapshot of the recorded table (before its last extension at index 18) is too short.
    const recorded = recordedTable(RECORDED_WIDE);
    const older: AddressLookupTable = { ...recorded, addresses: recorded.addresses.slice(0, 18) };
    const stale = resolveMessageAccountKeys({
      staticAccountKeys: [STATIC_PAYER],
      addressTableLookups: [recordedLookup(RECORDED_WIDE)],
    }, [older]);
    assert.equal(stale.status, "unknown");
    if (stale.status !== "unknown") return;
    assert.deepEqual(stale.gaps.map((gap) => gap.kind === "index-out-of-range" ? gap.index : -1), [23, 19, 18, 24, 20, 21, 22, 25, 29, 26]);
  });

  test("a table the caller did not supply is unknown, and every gap is listed", () => {
    const result = resolveMessageAccountKeys({
      staticAccountKeys: [STATIC_PAYER],
      addressTableLookups: [
        { accountKey: TABLE_A, writableIndexes: [9], readonlyIndexes: [] },
        { accountKey: TABLE_B, writableIndexes: [], readonlyIndexes: [0] },
      ],
    }, [table(TABLE_A, syntheticKeys(2))]);
    assert.deepEqual(result, {
      status: "unknown",
      gaps: [
        { kind: "index-out-of-range", lookup: 0, table: TABLE_A, index: 9, writable: true, tableLength: 2 },
        { kind: "table-missing", lookup: 1, table: TABLE_B },
      ],
    });
    const none = resolveMessageAccountKeys({
      staticAccountKeys: [STATIC_PAYER],
      addressTableLookups: [recordedLookup(RECORDED_SMALL)],
    }, []);
    assert.deepEqual(none, { status: "unknown", gaps: [{ kind: "table-missing", lookup: 0, table: RECORDED_SMALL.address }] });
  });

  test("a message without lookups resolves to its static keys", () => {
    assert.deepEqual(resolveMessageAccountKeys({ staticAccountKeys: [new PublicKey(STATIC_PAYER)], addressTableLookups: [] }, []), {
      status: "resolved",
      accountKeys: [STATIC_PAYER],
      loadedAddresses: { writable: [], readonly: [] },
    });
  });

  test("malformed table bytes are refused with a typed error", () => {
    const cases: Array<[Uint8Array, RegExp]> = [
      [new Uint8Array(0), /has 0 bytes/],
      [meta().subarray(0, LOOKUP_TABLE_META_SIZE - 1), /has 55 bytes/],
      [concatBytes(meta(), new Uint8Array(31)), /has 87 bytes/],
      [concatBytes(meta(), ...syntheticKeys(LOOKUP_TABLE_MAX_ADDRESSES + 1)), /has 8280 bytes/],
      [new Uint8Array(LOOKUP_TABLE_META_SIZE), /uninitialized/],
      [meta({ variant: 2 }), /Unknown lookup table account variant 2/],
      [meta({ authorityTag: 2 }), /Invalid lookup table authority tag 2/],
    ];
    for (const [bytes, message] of cases) {
      assert.throws(() => readAddressLookupTable(TABLE_A, bytes), (error: unknown) =>
        error instanceof AddressLookupTableReadError && error.name === "AddressLookupTableReadError" && message.test(error.message));
    }
    assert.deepEqual(readAddressLookupTable(TABLE_A, meta()).addresses, []);
  });

  test("a full table of 256 addresses reads, and its last index resolves", () => {
    const full = table(TABLE_A, syntheticKeys(LOOKUP_TABLE_MAX_ADDRESSES, 0));
    assert.equal(full.addresses.length, 256);
    const result = resolveMessageAccountKeys({
      staticAccountKeys: [STATIC_PAYER],
      addressTableLookups: [{ accountKey: TABLE_A, writableIndexes: [], readonlyIndexes: [255] }],
    }, [full]);
    assert.equal(result.status, "resolved");
    if (result.status !== "resolved") return;
    assert.deepEqual(result.loadedAddresses.readonly, [base58(synthetic(255))]);
  });

  test("the RPC envelope must be a lookup table program account of a supported size", () => {
    const bytes = recordedBytes(RECORDED_SMALL);
    assert.equal(ADDRESS_LOOKUP_TABLE_PROGRAM.toBase58(), "AddressLookupTab1e1111111111111111111111111");
    assert.throws(() => readAddressLookupTableAccount(RECORDED_SMALL.address, envelope(bytes, { owner: "11111111111111111111111111111111" })), /program-owned/);
    assert.throws(() => readAddressLookupTableAccount(RECORDED_SMALL.address, envelope(bytes, { executable: true })), /program-owned/);
    assert.throws(() => readAddressLookupTableAccount(RECORDED_SMALL.address, envelope(bytes, { space: bytes.length + 32 })), /unsupported account size/);
    assert.throws(() => readAddressLookupTableAccount(RECORDED_SMALL.address, envelope(bytes.subarray(0, bytes.length - 1))), /unsupported account size/);
  });

  test("malformed messages and duplicate snapshots are invalid, not unknown", () => {
    const a = table(TABLE_A, syntheticKeys(4));
    const resolve = (lookups: MessageAddressTableLookup[], staticKeys: string[] = [STATIC_PAYER], tables = [a]) =>
      resolveMessageAccountKeys({ staticAccountKeys: staticKeys, addressTableLookups: lookups }, tables);
    const invalid: Array<[ReturnType<typeof resolve>, RegExp]> = [
      [resolve([{ accountKey: TABLE_A, writableIndexes: [256], readonlyIndexes: [] }]), /outside 0-255/],
      [resolve([{ accountKey: TABLE_A, writableIndexes: [], readonlyIndexes: [-1] }]), /outside 0-255/],
      [resolve([{ accountKey: TABLE_A, writableIndexes: [1.5], readonlyIndexes: [] }]), /outside 0-255/],
      [resolve([{ accountKey: TABLE_A, writableIndexes: [], readonlyIndexes: [] }]), /lookup 0 loads no accounts/],
      [resolve([{ accountKey: "not-an-address", writableIndexes: [0], readonlyIndexes: [] }]), /lookup 0 table key/],
      [resolve([], []), /at least one static account key/],
      [resolve([], [STATIC_PAYER, "0OIl"]), /static account key 1 is not an address/],
      [resolve([{ accountKey: TABLE_A, writableIndexes: [0], readonlyIndexes: [] }], [STATIC_PAYER], [a, table(TABLE_A, syntheticKeys(5))]), /two snapshots/],
      [resolve([{ accountKey: TABLE_A, writableIndexes: Array.from({ length: 56 }, () => 0), readonlyIndexes: [] }], syntheticKeys(201).map(base58)), /more than 256 account keys/],
    ];
    for (const [result, reason] of invalid) {
      assert.equal(result.status, "invalid");
      if (result.status === "invalid") assert.match(result.reason, reason);
    }
    // Exactly 256 keys in total is the limit, not past it.
    const atLimit = resolve([{ accountKey: TABLE_A, writableIndexes: Array.from({ length: 56 }, () => 0), readonlyIndexes: [] }], syntheticKeys(200).map(base58));
    assert.equal(atLimit.status, "resolved");
    if (atLimit.status === "resolved") assert.equal(atLimit.accountKeys.length, 256);
  });
});
