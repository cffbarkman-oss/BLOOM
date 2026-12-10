import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { encodeBase58 } from "@bark/solana";
import { decodeDammV2Pool, decodeDbcVirtualPool, MeteoraDecodeError } from "../src/index.js";

const MAX_U64 = (1n << 64n) - 1n;
const MAX_U128 = (1n << 128n) - 1n;
const amounts = fc.tuple(fc.bigInt({ min: 0n, max: MAX_U64 }), fc.bigInt({ min: 0n, max: MAX_U128 }));
const examples: [bigint, bigint][][] = [
  [[0n, 0n]], [[1n, 1n]], [[(1n << 53n) + 1n, (1n << 64n) + 1n]], [[MAX_U64, MAX_U128]],
];

function putU128(data: Buffer, offset: number, value: bigint): void {
  data.writeBigUInt64LE(value & MAX_U64, offset);
  data.writeBigUInt64LE(value >> 64n, offset + 8);
}

function pubkey(data: Buffer, offset: number, byte: number): string {
  const bytes = Buffer.alloc(32, byte);
  data.set(bytes, offset);
  return encodeBase58(bytes);
}

// Arbitrary synthetic payloads using literal IDL offsets, independent of decoder constants.
function damm(amount: bigint, wide: bigint) {
  const data = Buffer.alloc(1112, 0xa5);
  data.set(Buffer.from("f19a6d0411b16dbc", "hex"));
  const expected = {
    tokenAMint: pubkey(data, 168, 0x11), tokenBMint: pubkey(data, 200, 0x22),
    tokenAVault: pubkey(data, 232, 0x33), tokenBVault: pubkey(data, 264, 0x44),
    creator: pubkey(data, 648, 0x55),
    liquidity: wide, sqrtPrice: MAX_U128 - wide,
    tokenAAmount: amount, tokenBAmount: MAX_U64 - amount, layoutVersion: 1,
    poolStatus: { status: "unsupported", raw: 0xa5, reason: "Unknown DAMM v2 pool status" },
  };
  putU128(data, 360, expected.liquidity);
  putU128(data, 456, expected.sqrtPrice);
  data.writeBigUInt64LE(expected.tokenAAmount, 680);
  data.writeBigUInt64LE(expected.tokenBAmount, 688);
  data[696] = expected.layoutVersion;
  return { "synthetic": true, data, expected };
}

function dbc(amount: bigint, wide: bigint) {
  const data = Buffer.alloc(424, 0xa5);
  data.set(Buffer.from("d5e005d16245775c", "hex"));
  const expected = {
    config: pubkey(data, 72, 0x11), creator: pubkey(data, 104, 0x22),
    baseMint: pubkey(data, 136, 0x33), baseVault: pubkey(data, 168, 0x44), quoteVault: pubkey(data, 200, 0x55),
    baseReserve: amount, quoteReserve: MAX_U64 - amount, sqrtPrice: wide,
    isMigrated: true, migrationProgress: 3,
    creatorBaseFee: amount >> 1n, creatorQuoteFee: MAX_U64 - (amount >> 1n),
  };
  data.writeBigUInt64LE(expected.baseReserve, 232);
  data.writeBigUInt64LE(expected.quoteReserve, 240);
  putU128(data, 280, expected.sqrtPrice);
  data[305] = 1;
  data[308] = expected.migrationProgress;
  data.writeBigUInt64LE(expected.creatorBaseFee, 352);
  data.writeBigUInt64LE(expected.creatorQuoteFee, 360);
  return { "synthetic": true, data, expected };
}

function accountViews(data: Buffer, prefixLength: number): Uint8Array[] {
  // Include a nonzero byteOffset, and ensure a future tail is not read as part of any field.
  const padded = Buffer.concat([Buffer.alloc(13, 0xff), data, Buffer.alloc(17, 0xbb)]);
  const view = (length: number) => new Uint8Array(padded.buffer, padded.byteOffset + 13, length);
  return [data.subarray(0, prefixLength), data, view(data.length), view(data.length + 17)];
}

test("DAMM v2 decodes all fields exactly at the known prefix, full length and with future tails", () => {
  fc.assert(fc.property(amounts, ([amount, wide]) => {
    const { data, expected } = damm(amount, wide);
    for (const view of accountViews(data, 697)) assert.deepEqual(decodeDammV2Pool(view), expected);
  }), { seed: 20261204, numRuns: 32, examples });
});

test("DBC decodes all fields exactly at the known prefix, full length and with future tails", () => {
  fc.assert(fc.property(amounts, ([amount, wide]) => {
    const { data, expected } = dbc(amount, wide);
    for (const view of accountViews(data, 368)) assert.deepEqual(decodeDbcVirtualPool(view), expected);
  }), { seed: 20261204, numRuns: 32, examples });
});

test("DAMM v2 rejects every truncation before the last decoded field", () => {
  const { data } = damm(1n, 2n);
  for (let length = 0; length < 697; length += 1) {
    assert.throws(() => decodeDammV2Pool(data.subarray(0, length)), {
      name: "MeteoraDecodeError", message: `DAMM v2 pool account is truncated: ${length} bytes`,
    });
  }
});

test("DBC rejects every truncation before the last decoded field", () => {
  const { data } = dbc(1n, 2n);
  for (let length = 0; length < 368; length += 1) {
    assert.throws(() => decodeDbcVirtualPool(data.subarray(0, length)), {
      name: "MeteoraDecodeError", message: `DBC virtual pool account is truncated: ${length} bytes`,
    });
  }
});

test("Meteora account decoders distinguish both discriminators at their minimum prefix lengths", () => {
  const dammData = damm(1n, 2n).data.subarray(0, 697);
  const dbcData = dbc(1n, 2n).data.subarray(0, 368);
  const dammTag = Buffer.from(dammData.subarray(0, 8));
  const dbcTag = Buffer.from(dbcData.subarray(0, 8));
  dammData.set(dbcTag);
  dbcData.set(dammTag);
  assert.throws(() => decodeDammV2Pool(dammData), MeteoraDecodeError);
  assert.throws(() => decodeDbcVirtualPool(dbcData), MeteoraDecodeError);
  dammData.set(dammTag);
  dbcData.set(dbcTag);
  for (let i = 0; i < 8; i += 1) {
    const a = Buffer.from(dammData);
    const b = Buffer.from(dbcData);
    a[i] ^= 1;
    b[i] ^= 1;
    assert.throws(() => decodeDammV2Pool(a), MeteoraDecodeError);
    assert.throws(() => decodeDbcVirtualPool(b), MeteoraDecodeError);
  }
});

test("DBC distinguishes observed migration flags from unsupported flag values", () => {
  const { data } = dbc(1n, 2n);
  data[305] = 0;
  assert.equal(decodeDbcVirtualPool(data).isMigrated, false);
  data[305] = 1;
  assert.equal(decodeDbcVirtualPool(data).isMigrated, true);
  for (const flag of [2, 255]) {
    data[305] = flag;
    assert.throws(() => decodeDbcVirtualPool(data), MeteoraDecodeError);
  }
});

test("DAMM v2 pool_status does not stand in for the undocumented circuit-breaker bitmask", () => {
  const { data, expected } = damm(1n, 2n);
  for (const status of [0, 1]) {
    data[481] = status;
    assert.deepEqual(decodeDammV2Pool(data), {
      ...expected, poolStatus: { status: "observed", raw: status, value: status === 0 ? "enabled" : "disabled" },
    });
  }
});

test("DAMM v2 unknown pool_status values and undocumented layouts stay unsupported", () => {
  const { data } = damm(1n, 2n);
  data[481] = 0;
  data[696] = 0;
  assert.deepEqual(decodeDammV2Pool(data).poolStatus, { status: "observed", raw: 0, value: "enabled" });
  for (const raw of [2, 255]) {
    data[481] = raw;
    assert.deepEqual(decodeDammV2Pool(data).poolStatus, { status: "unsupported", raw, reason: "Unknown DAMM v2 pool status" });
  }
  for (const version of [2, 255]) {
    data[696] = version;
    for (const raw of [0, 1, 255]) {
      data[481] = raw;
      assert.deepEqual(decodeDammV2Pool(data).poolStatus, { status: "unsupported", raw, reason: "Unknown DAMM v2 pool layout" });
    }
  }
});
