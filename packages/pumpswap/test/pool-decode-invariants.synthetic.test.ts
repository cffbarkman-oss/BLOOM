import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PublicKey } from "@bark/solana";
import type { LayoutRead } from "../src/layout.js";
import {
  decodePool, POOL_DECODED_LENGTH, POOL_OBSERVED_LENGTH, PoolDecodeError, type Pool,
} from "../src/pool.js";

type Fields = Omit<Pool, "address" | "layout" | "unknownTail" | "trailing">;
const u64Max = (1n << 64n) - 1n;
const discriminator = Uint8Array.of(0xf1, 0x9a, 0x6d, 0x04, 0x11, 0xb1, 0x6d, 0xbc);

function syntheticKey(start: number): PublicKey {
  return new PublicKey(Uint8Array.from({ length: 32 }, (_, i) => start + i));
}

const address = syntheticKey(224);
const sample: Fields = {
  poolBump: 0xa5,
  index: 0x8123,
  creator: syntheticKey(0),
  baseMint: syntheticKey(32),
  quoteMint: syntheticKey(64),
  lpMint: syntheticKey(96),
  poolBaseTokenAccount: syntheticKey(128),
  poolQuoteTokenAccount: syntheticKey(160),
  lpSupply: 0xfedc_ba98_7654_3210n,
  coinCreator: syntheticKey(192),
  isMayhemMode: true,
  isCashbackCoin: false,
  virtualQuoteReserves: -0x1234_5678_9abc_def0_0123_4567_89ab_cdefn,
  creatorFeeBps: 257n,
  canEditCreatorFee: false,
  isHolderReward: true,
  protocolFees: 0x0123_4567_89ab_cdefn,
  creatorFees: 0x8000_0000_0000_0001n,
};

// Fixed offsets from docs/pumpswap.md, independent of the decoder's cursor and constants.
function poolBytes(fields: Fields = sample, tail: Uint8Array = new Uint8Array()): Uint8Array {
  const bytes = new Uint8Array(287 + tail.length);
  const view = new DataView(bytes.buffer);
  bytes.set(discriminator);
  bytes[8] = fields.poolBump;
  view.setUint16(9, fields.index, true);
  bytes.set(fields.creator.toBytes(), 11);
  bytes.set(fields.baseMint.toBytes(), 43);
  bytes.set(fields.quoteMint.toBytes(), 75);
  bytes.set(fields.lpMint.toBytes(), 107);
  bytes.set(fields.poolBaseTokenAccount.toBytes(), 139);
  bytes.set(fields.poolQuoteTokenAccount.toBytes(), 171);
  view.setBigUint64(203, fields.lpSupply, true);
  bytes.set(fields.coinCreator.toBytes(), 211);
  bytes[243] = Number(fields.isMayhemMode);
  bytes[244] = Number(fields.isCashbackCoin);
  view.setBigUint64(245, fields.virtualQuoteReserves & u64Max, true);
  view.setBigInt64(253, fields.virtualQuoteReserves >> 64n, true);
  view.setBigUint64(261, fields.creatorFeeBps, true);
  bytes[269] = Number(fields.canEditCreatorFee);
  bytes[270] = Number(fields.isHolderReward);
  view.setBigUint64(271, fields.protocolFees, true);
  view.setBigUint64(279, fields.creatorFees, true);
  bytes.set(tail, 287);
  return bytes;
}

function checkFields(changes: Partial<Fields>): void {
  const fields = { ...sample, ...changes };
  assert.deepEqual(decodePool(address, poolBytes(fields)), {
    address, ...fields, layout: "pool", trailing: new Uint8Array(),
  });
}

test("every length from 0 to 286 raises PoolDecodeError", () => {
  const full = poolBytes();
  for (let length = 0; length < full.length; length++) {
    // The missing bytes still exist beyond the view.
    const short = full.subarray(0, length);
    assert.throws(() => decodePool(address, short), PoolDecodeError, `length ${length}`);
  }
});

test("a valid discriminator elsewhere cannot rescue a wrong header", () => {
  const bytes = poolBytes(sample, discriminator);
  bytes.fill(0, 0, 8);
  assert.throws(() => decodePool(address, bytes), PoolDecodeError);
});

test("both account sizes refuse every single-byte discriminator substitution", () => {
  for (const bytes of [poolBytes(), poolBytes(sample, new Uint8Array(14))]) {
    for (let i = 0; i < discriminator.length; i++) {
      for (let mask = 1; mask <= 0xff; mask++) {
        const tampered = bytes.slice();
        tampered[i] ^= mask;
        assert.throws(() => decodePool(address, tampered), PoolDecodeError,
          `length ${bytes.length}, byte ${i}, XOR ${mask}`);
      }
    }
  }
});

test("287 and 301 bytes agree through the last fee byte", () => {
  const tail = new Uint8Array(14);
  const prefix = poolBytes();
  const observed = poolBytes(sample, tail);
  assert.equal(POOL_DECODED_LENGTH, prefix.length);
  assert.equal(POOL_OBSERVED_LENGTH, observed.length);
  const pool = decodePool(address, prefix);
  assert.deepEqual(pool, { address, ...sample, layout: "pool", trailing: new Uint8Array() });
  assert.deepEqual(decodePool(address, observed), {
    ...pool, layout: "observed-unmapped", trailing: tail,
    unknownTail: { length: 14, sha256: createHash("sha256").update(tail).digest("hex") },
  });
});

// Synthetic reads preserve unknown extensions as evidence.
function checkExtension(tail: Uint8Array): void {
  const pool = decodePool(address, poolBytes(sample, tail));
  assert.deepEqual(pool, {
    address, ...sample, layout: "extended-unknown", trailing: tail,
    unknownTail: { length: tail.length, sha256: createHash("sha256").update(tail).digest("hex") },
  });
}

test("shorter and oversized tails never qualify as observed", () => {
  for (let length = 1; length < 14; length++) checkExtension(new Uint8Array(length));
  for (const length of [15, 16, 1024]) checkExtension(new Uint8Array(length));
  checkExtension(poolBytes({ ...sample, creatorFees: 0n }));
});

test("a write anywhere in the observed tail changes its classification", () => {
  for (let i = 0; i < 14; i++) {
    const tail = new Uint8Array(14);
    tail[i] = 0x80;
    checkExtension(tail);
  }
});

test("mainnet reads refuse unknown pool tails and pause PumpSwap", () => {
  for (const length of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 1024]) {
    const tail = new Uint8Array(length);
    if (length === 14) tail[13] = 1;
    const bytes = poolBytes(sample, tail);
    const pausedVenues: LayoutRead["pausedVenues"] = {};
    assert.throws(() => decodePool(address, bytes, { network: "mainnet", pausedVenues }),
      (error: unknown) => error instanceof PoolDecodeError && error.message === "PumpSwap unavailable: venue program changed",
      `length ${bytes.length}`);
    assert.equal(pausedVenues.pumpswap?.reason, "venue-program-changed", `length ${bytes.length}`);
  }

  for (const bytes of [poolBytes(), poolBytes(sample, new Uint8Array(14))]) {
    const pausedVenues: LayoutRead["pausedVenues"] = {};
    const expected = decodePool(address, bytes);
    assert.deepEqual(decodePool(address, bytes, { network: "mainnet", pausedVenues }), expected);
    assert.deepEqual(pausedVenues, {});
  }
});

test("the supplied address stays independent of both creators", () => {
  const bytes = poolBytes();
  const other = syntheticKey(17);
  assert.deepEqual(decodePool(other.toBase58(), bytes), { ...decodePool(address, bytes), address: other });
});

test("bump and little-endian index span their unsigned widths independently", () => {
  checkFields({ poolBump: 0, index: 0xffff });
  checkFields({ poolBump: 255, index: 0 });
  checkFields({ poolBump: 1, index: 0x0100 });
});

test("changing one creator, mint or reserve vault preserves all other fields", () => {
  for (const field of [
    "creator", "coinCreator", "baseMint", "quoteMint", "lpMint", "poolBaseTokenAccount", "poolQuoteTokenAccount",
  ] as const) {
    const bytes = sample[field].toBytes();
    bytes[0] ^= 0x80;
    bytes[31] ^= 1;
    checkFields({ [field]: new PublicKey(bytes) });
  }
});

test("LP supply and fee counters retain every unsigned bit", () => {
  for (const field of ["lpSupply", "creatorFeeBps", "protocolFees", "creatorFees"] as const) {
    for (const value of [0n, 1n, (1n << 53n) + 1n, 1n << 63n, u64Max]) {
      checkFields({ [field]: value });
    }
  }
});

test("signed virtual reserves survive both i128 limits and limb crossings", () => {
  for (const virtualQuoteReserves of [
    -(1n << 127n), -(1n << 64n) - 1n, -1n, 0n, 1n, u64Max, u64Max + 1n, (1n << 127n) - 1n,
  ]) {
    checkFields({ virtualQuoteReserves });
  }
});

test("all sixteen flag combinations preserve independent creator permissions and modes", () => {
  for (let mask = 0; mask < 16; mask++) {
    checkFields({
      isMayhemMode: Boolean(mask & 1),
      isCashbackCoin: Boolean(mask & 2),
      canEditCreatorFee: Boolean(mask & 4),
      isHolderReward: Boolean(mask & 8),
    });
  }
});

test("repeated decodes preserve the input and return independent tails", () => {
  for (const tail of [new Uint8Array(), new Uint8Array(14), Uint8Array.of(7, 0, 9)]) {
    const original = poolBytes(sample, tail);
    // Buffer.slice aliases storage, unlike Uint8Array.slice.
    for (const bytes of [original.slice(), Buffer.copyBytesFrom(original)]) {
      const first = decodePool(address, bytes);
      assert.deepEqual(Uint8Array.from(bytes), original);
      const second = decodePool(address, bytes);
      assert.deepEqual(second, first);
      assert.deepEqual(Uint8Array.from(bytes), original);
      first.trailing.fill(0xff);
      assert.deepEqual(Uint8Array.from(second.trailing), tail);
      assert.deepEqual(Uint8Array.from(bytes), original);
    }
  }
});

test("neither rejection path mutates the caller's backing bytes", () => {
  const bytes = poolBytes();
  const before = bytes.slice();
  assert.throws(() => decodePool(address, bytes.subarray(0, -1)), PoolDecodeError);
  assert.deepEqual(bytes, before);
  bytes[7] ^= 1;
  const tampered = bytes.slice();
  assert.throws(() => decodePool(address, bytes), PoolDecodeError);
  assert.deepEqual(bytes, tampered);
});
