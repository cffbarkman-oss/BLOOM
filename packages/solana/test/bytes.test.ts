import assert from "node:assert/strict";
import { test } from "node:test";
import { ByteReader, fromHex, toHex } from "../src/bytes.js";

/** Independent little-endian two's-complement encoder (test oracle; does not use ByteReader). */
function le(value: bigint, bytes: number): number[] {
  let unsigned = BigInt.asUintN(bytes * 8, value);
  const out: number[] = [];
  for (let i = 0; i < bytes; i += 1) {
    out.push(Number(unsigned & 0xffn));
    unsigned >>= 8n;
  }
  return out;
}

const INPUT_KINDS = [
  (bytes: number[]) => Uint8Array.from(bytes),
  (bytes: number[]) => Buffer.from(bytes),
] as const;

test("AUD-138: ByteReader bytes and rest are independent snapshots for Uint8Array and Buffer", async (t) => {
  for (const input of [Uint8Array.of(1, 2, 3, 4), Buffer.from([1, 2, 3, 4])]) {
    const reader = new ByteReader(input);
    const head = reader.bytes(2);
    const tail = reader.rest();
    assert.equal(Buffer.isBuffer(head), Buffer.isBuffer(input));
    assert.equal(Buffer.isBuffer(tail), Buffer.isBuffer(input));
    input.fill(9);
    assert.deepEqual([...head], [1, 2]);
    assert.deepEqual([...tail], [3, 4]);
    assert.equal(reader.remaining, 0);
    head[0] = 0;
    tail[0] = 0;
    assert.deepEqual([...input], [9, 9, 9, 9]);
  }

  await t.test("F10: the oracle encoder is little-endian two's complement", () => {
    assert.deepEqual(le(1n, 8), [1, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(le(-1n, 4), [0xff, 0xff, 0xff, 0xff]);
    assert.deepEqual(le(-(1n << 63n), 8), [0, 0, 0, 0, 0, 0, 0, 0x80]);
    assert.deepEqual(le(0x0102n, 2), [0x02, 0x01]);
  });

  await t.test("F10: u64 is unsigned little-endian over the full range", () => {
    const cases: Array<[number[], bigint]> = [
      [le(0n, 8), 0n],
      [[1, 0, 0, 0, 0, 0, 0, 0], 1n],
      [[0, 0, 0, 0, 0, 0, 0, 1], 1n << 56n],
      [[0x08, 0x07, 0x06, 0x05, 0x04, 0x03, 0x02, 0x01], 0x0102030405060708n],
      [[0, 0, 0, 0, 0, 0, 0, 0x80], 1n << 63n], // sign bit set: still positive
      [[0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], (1n << 64n) - 1n],
      [le(BigInt(Number.MAX_SAFE_INTEGER) + 2n, 8), 9_007_199_254_740_993n], // beyond 2^53
    ];
    for (const make of INPUT_KINDS) {
      for (const [bytes, expected] of cases) {
        const reader = new ByteReader(make(bytes));
        assert.equal(reader.u64(), expected, bytes.join(","));
        assert.equal(reader.position, 8);
        assert.equal(reader.remaining, 0);
      }
    }
  });

  await t.test("F10: i64 sign-extends at exactly 2^63", () => {
    const cases: bigint[] = [
      0n, 1n, -1n, -2n,
      (1n << 63n) - 1n, // max
      -(1n << 63n), // min: the sign-bit boundary itself
      -(1n << 63n) + 1n,
      -1_700_000_000n,
    ];
    for (const make of INPUT_KINDS) {
      for (const value of cases) {
        assert.equal(new ByteReader(make(le(value, 8))).i64(), value, value.toString());
      }
    }
    assert.equal(new ByteReader(Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f])).i64(), (1n << 63n) - 1n);
    assert.equal(new ByteReader(Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0x80])).i64(), -(1n << 63n));
  });

  await t.test("F10: i128 (signed AMM virtual reserves) sign-extends at exactly 2^127", () => {
    const cases: bigint[] = [
      0n, 1n, -1n,
      (1n << 63n), -(1n << 63n), (1n << 64n), -(1n << 64n), (1n << 64n) - 1n, -((1n << 64n) - 1n),
      (1n << 127n) - 1n, // max
      -(1n << 127n), // min: the sign-bit boundary itself
      -(1n << 127n) + 1n,
      -8_415_430_628n,
    ];
    for (const make of INPUT_KINDS) {
      for (const value of cases) {
        const reader = new ByteReader(make(le(value, 16)));
        assert.equal(reader.i128(), value, value.toString());
        assert.equal(reader.position, 16);
      }
    }
    assert.equal(new ByteReader(Uint8Array.from(new Array<number>(16).fill(0xff))).i128(), -1n);
    assert.equal(new ByteReader(Uint8Array.from([...new Array<number>(15).fill(0), 0x80])).i128(), -(1n << 127n));
    assert.equal(new ByteReader(Uint8Array.from([...new Array<number>(15).fill(0xff), 0x7f])).i128(), (1n << 127n) - 1n);
    // A low-half pattern that is negative as an i64 is positive inside an i128.
    assert.equal(new ByteReader(Uint8Array.from([...le(-1n, 8), ...le(0n, 8)])).i128(), (1n << 64n) - 1n);
  });

  await t.test("F10: u32 stays unsigned at its maximum and u16 is little-endian", () => {
    assert.equal(new ByteReader(Uint8Array.of(0xff, 0xff, 0xff, 0xff)).u32(), 4_294_967_295);
    assert.equal(new ByteReader(Uint8Array.of(0, 0, 0, 0x80)).u32(), 2_147_483_648);
    assert.equal(new ByteReader(Uint8Array.of(0x02, 0x01)).u16(), 0x0102);
  });

  await t.test("F10: sequential reads advance by width, including at unaligned offsets", () => {
    const reader = new ByteReader(Uint8Array.from([
      0x2a, ...le(-2n, 8), ...le((1n << 64n) - 2n, 8), ...le(-(1n << 100n), 16), 0x01,
    ]));
    assert.equal(reader.u8(), 0x2a);
    assert.equal(reader.i64(), -2n);
    assert.equal(reader.position, 9);
    assert.equal(reader.u64(), (1n << 64n) - 2n);
    assert.equal(reader.i128(), -(1n << 100n));
    assert.equal(reader.position, 33);
    assert.equal(reader.bool(), true);
    assert.equal(reader.remaining, 0);
  });

  await t.test("F10: a short read throws RangeError and does not move the cursor", () => {
    for (const [width, read] of [
      [8, (r: ByteReader) => r.u64()],
      [8, (r: ByteReader) => r.i64()],
      [16, (r: ByteReader) => r.i128()],
    ] as const) {
      // One byte short of the width after a one-byte read.
      const reader = new ByteReader(new Uint8Array(width));
      reader.u8();
      assert.throws(
        () => read(reader),
        (error: unknown) => error instanceof RangeError
          && error.message === `Buffer underflow: need ${width} byte(s) at offset 1, have ${width - 1}`,
      );
      assert.equal(reader.position, 1);
      assert.equal(reader.remaining, width - 1);
      // Exactly the width fits, and nothing more.
      const exact = new ByteReader(new Uint8Array(width));
      assert.equal(read(exact), 0n);
      assert.equal(exact.remaining, 0);
      assert.throws(() => exact.u8(), RangeError);
    }
  });
});

test("AUD-139: hex captures require complete hexadecimal byte pairs", () => {
  assert.deepEqual(fromHex("0xAb01"), Uint8Array.of(171, 1));
  assert.equal(toHex(fromHex("aB01")), "ab01");
  assert.deepEqual(fromHex(""), Uint8Array.of());
  assert.throws(() => fromHex("f"), /even length/);
  assert.throws(() => fromHex("1g"), /Invalid hex string/);
  assert.throws(() => fromHex("a "), /Invalid hex string/);
});
