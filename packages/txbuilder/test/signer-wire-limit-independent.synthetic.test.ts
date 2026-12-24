/**
 * Independent money check for Solana's 1232-byte wire limit on `assembleTransaction`.
 *
 * Written from the public contract alone. Messages are built by hand from the wire format, sizes come
 * from arithmetic in this file, and signatures are checked with node:crypto. All data is synthetic.
 */
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { test } from "node:test";
import { assembleTransaction, keypairFromSeed, UnsupportedVersionError } from "../src/index.js";

const LIMIT = 1232;
const LIMIT_TEXT = "1232-byte wire limit";
const VERSIONS = ["legacy", "v0"] as const;
const SIGNER_COUNTS = Array.from({ length: 12 }, (_, i) => i + 1);
type Version = (typeof VERSIONS)[number];
type Draw = (low: number, high: number) => number;

/** One local signer per filled seed. */
const signers = Array.from({ length: 128 }, (_, i) => keypairFromSeed(new Uint8Array(32).fill(i + 1)));

/** mulberry32, with both ends of the range included. */
function seeded(seed: number): Draw {
  let a = seed >>> 0;
  return (low, high) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return low + (((t ^ (t >>> 14)) >>> 0) % (high - low + 1));
  };
}

const randomBytes = (pick: Draw, length: number): number[] => Array.from({ length }, () => pick(0, 255));

/** compact-u16, written out for one, two and three bytes. */
function compact(value: number): number[] {
  if (value < 0x80) return [value];
  if (value < 0x4000) return [(value & 0x7f) | 0x80, value >> 7];
  return [(value & 0x7f) | 0x80, ((value >> 7) & 0x7f) | 0x80, value >> 14];
}

/** The smallest wire size this builder makes: one program key and one empty instruction. */
function smallest(count: number, version: Version): number {
  const keys = count + 1;
  const message = 3 + compact(keys).length + 32 * keys + 32 + 1 + 3 + (version === "v0" ? 2 : 0);
  return compact(count).length + 64 * count + message;
}

/** A well-formed message whose signed transaction is exactly `total` bytes on the wire. */
function buildMessage(pick: Draw, count: number, version: Version, total: number) {
  let room = total - smallest(count, version);
  assert.ok(room >= 0, `no ${version} message with ${count} signers fits in ${total} bytes`);
  const extraKeys = pick(0, Math.min(3, Math.floor(room / 32)));
  room -= 32 * extraKeys;
  const keyCount = count + 1 + extraKeys;

  // One lookup table: its address, one to three writable entries and one read-only entry.
  const writable = version === "v0" && room >= 40 ? pick(0, 3) : 0;
  const table = writable > 0 ? [...randomBytes(pick, 32), writable, ...randomBytes(pick, writable), 1, pick(0, 255)] : [];
  room -= table.length;
  const usable = keyCount + (writable > 0 ? writable + 1 : 0);

  const instruction = (accounts: number, data: number): number[] => [
    pick(count, keyCount - 1),
    ...compact(accounts), ...Array.from({ length: accounts }, () => pick(0, usable - 1)),
    ...compact(data), ...randomBytes(pick, data),
  ];
  const instructions: number[][] = [];
  for (let wanted = pick(0, 2); wanted > 0 && room >= 20; wanted -= 1) {
    const next = instruction(pick(0, 5), pick(0, 12));
    instructions.push(next);
    room -= next.length;
  }
  // The last instruction fills the room that is left with accounts and data.
  let accounts = pick(0, Math.min(8, room));
  let data = room - accounts;
  // At each step of the data length prefix, one size needs an extra account.
  if (data === 128 || data === 16_385) [accounts, data] = [accounts + 1, data - 1];
  if (data > 16_385) data -= 2;
  else if (data > 128) data -= 1;
  instructions.push(instruction(accounts, data));

  const bytes = Uint8Array.from([
    ...(version === "v0" ? [0x80] : []),
    count, pick(0, count - 1), pick(0, keyCount - count),
    ...compact(keyCount),
    ...signers.slice(0, count).flatMap((signer) => Array.from(signer.publicKey)),
    ...randomBytes(pick, 32 * (keyCount - count)),
    ...randomBytes(pick, 32),
    ...compact(instructions.length),
    ...instructions.flat(),
    ...(version === "v0" ? [table.length > 0 ? 1 : 0, ...table] : []),
  ]);
  assert.equal(compact(count).length + 64 * count + bytes.length, total, "the test builder missed its target size");
  return { bytes, longData: data > 127, table: table.length > 0 };
}

const signAll = (message: Uint8Array, count: number): Uint8Array[] =>
  signers.slice(0, count).map((signer) => signer.sign(message));

/** Take returned bytes apart by offset and check each slot against the key inside the returned message. */
function checkWire(wire: Uint8Array, message: Uint8Array, count: number): void {
  assert.equal(wire[0], count);
  const body = wire.subarray(1 + 64 * count);
  assert.ok(Buffer.from(body).equals(Buffer.from(message)), "the message changed on the wire");
  const keysAt = (body[0] === 0x80 ? 1 : 0) + 3 + 1;
  for (let i = 0; i < count; i += 1) {
    const x = Buffer.from(body.subarray(keysAt + 32 * i, keysAt + 32 * (i + 1))).toString("base64url");
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
    assert.ok(verify(null, body, key, wire.subarray(1 + 64 * i, 65 + 64 * i)), `slot ${i} does not verify`);
  }
}

/** The refusal must name the real size, apart from the limit it also quotes. */
function sizeRefusal(total: number): (error: unknown) => boolean {
  return (error) => {
    assert.ok(error instanceof Error && !(error instanceof UnsupportedVersionError));
    assert.ok(error.message.includes(LIMIT_TEXT), error.message);
    assert.match(error.message.replace(LIMIT_TEXT, ""), new RegExp(`\\b${total}\\b`));
    return true;
  };
}

/** A refusal for another reason, with no word about size. */
function otherRefusal(reason: RegExp): (error: unknown) => boolean {
  return (error) => {
    assert.ok(error instanceof Error);
    assert.doesNotMatch(error.message, /wire limit/);
    assert.match(error.message, reason);
    return true;
  };
}

test("seeded messages come back up to 1232 bytes and are refused above it", (t) => {
  let [accepted, refused, longData, tables] = [0, 0, 0, 0];
  for (const version of VERSIONS) {
    for (const count of SIGNER_COUNTS) {
      const low = smallest(count, version);
      const tally = { accepted: 0, refused: 0 };
      for (const seed of [1, 0xba2c, 0x7fffffff]) {
        const pick = seeded(seed + 1000 * count + (version === "v0" ? 500 : 0));
        const far = seed === 1 ? pick(17_700, 22_000) : pick(2 * LIMIT, 6 * LIMIT);
        const boundary = [1229, 1230, 1231, 1232, 1233, 1234, 1235, 1236];
        for (const total of [...boundary, low, pick(low, LIMIT), pick(LIMIT + 1, 3 * LIMIT), far]) {
          const { bytes, ...shape } = buildMessage(pick, count, version, total);
          const signatures = signAll(bytes, count);
          if (total > LIMIT) {
            assert.throws(() => assembleTransaction(bytes, signatures, count), sizeRefusal(total));
            tally.refused += 1;
            continue;
          }
          const wire = assembleTransaction(bytes, signatures, count);
          assert.ok(wire.length <= LIMIT, `${wire.length} bytes were returned`);
          assert.equal(wire.length, total);
          checkWire(wire, bytes, count);
          tally.accepted += 1;
          if (shape.longData) longData += 1;
          if (shape.table) tables += 1;
        }
      }
      assert.deepEqual(tally, { accepted: 18, refused: 18 }, `${version} with ${count} signers`);
      accepted += tally.accepted;
      refused += tally.refused;
    }
  }
  assert.ok(longData > 100 && tables > 30, `thin coverage: ${longData} long data, ${tables} tables`);
  t.diagnostic(`accepted ${accepted}, refused ${refused}, long data ${longData}, lookup tables ${tables}`);
});

test("a wrong signature count is reported before the size", () => {
  const pick = seeded(2);
  for (const version of VERSIONS) {
    for (const count of [1, 2, 7, 11]) {
      for (const total of [LIMIT, LIMIT + 1, 3000]) {
        const { bytes } = buildMessage(pick, count, version, total);
        const good = signAll(bytes, count + 1);
        const wrong = [[count - 1, count], [count + 1, count], [count, count + 1], [count + 1, count + 1], [count - 1, count - 1]];
        for (const [given, required] of wrong as [number, number][]) {
          assert.throws(() => assembleTransaction(bytes, good.slice(0, given), required), otherRefusal(/signatures|signers/));
        }
      }
    }
  }
});

test("the size is reported before any signature is judged", () => {
  const pick = seeded(3);
  for (const version of VERSIONS) {
    for (const count of [1, 2, 7, 12]) {
      for (const total of [LIMIT, LIMIT + 1]) {
        const { bytes } = buildMessage(pick, count, version, total);
        for (const bad of [new Uint8Array(64), new Uint8Array(63), new Uint8Array(65), new Uint8Array(0)]) {
          for (const slot of [0, count - 1]) {
            const signatures = signAll(bytes, count);
            signatures[slot] = bad;
            const expected = total > LIMIT ? sizeRefusal(total) : otherRefusal(/64 bytes|does not verify/);
            assert.throws(() => assembleTransaction(bytes, signatures, count), expected);
          }
        }
      }
    }
  }
});

test("a v1 message is an unsupported version whatever its size", () => {
  const pick = seeded(4);
  for (const total of [400, LIMIT, LIMIT + 1, 5000]) {
    const { bytes } = buildMessage(pick, 2, "v0", total);
    bytes[0] = 0x81;
    for (const signatures of [signAll(bytes, 2), [new Uint8Array(64), new Uint8Array(64)]]) {
      assert.throws(() => assembleTransaction(bytes, signatures, 2), UnsupportedVersionError);
    }
  }
});

test("messages with 13 or more signers never fit", () => {
  const pick = seeded(5);
  for (const version of VERSIONS) {
    for (const count of [13, 14, 19, 20, 127]) {
      const total = smallest(count, version);
      const { bytes } = buildMessage(pick, count, version, total);
      assert.throws(() => assembleTransaction(bytes, signAll(bytes, count), count), sizeRefusal(total));
    }
  }
  // A legacy header stops at 127 signers, so only v0 can reach 128. The wire format then needs a
  // two-byte count, but the assembler writes one byte and its reported size counts one.
  const total = smallest(128, "v0");
  const { bytes } = buildMessage(pick, 128, "v0", total);
  assert.throws(() => assembleTransaction(bytes, signAll(bytes, 128), 128), sizeRefusal(total - 1));
});

test("only the bytes in view count, and the result is a fresh copy", () => {
  const pick = seeded(6);
  for (const version of VERSIONS) {
    for (const total of [LIMIT, LIMIT + 1]) {
      const { bytes } = buildMessage(pick, 3, version, total);
      const backing = new Uint8Array(4096).fill(0xa5);
      backing.set(bytes, 77);
      for (const message of [Buffer.from(bytes), backing.subarray(77, 77 + bytes.length)]) {
        const signatures = signAll(bytes, 3).map((signature) => Buffer.concat([Buffer.alloc(9), signature]).subarray(9));
        if (total > LIMIT) {
          assert.throws(() => assembleTransaction(message, signatures, 3), sizeRefusal(total));
          continue;
        }
        const wire = assembleTransaction(message, signatures, 3);
        assert.deepEqual(Uint8Array.from(message), bytes, "the input message was changed");
        message.fill(0);
        for (const signature of signatures) signature.fill(0);
        assert.equal(wire.length, total);
        checkWire(wire, bytes, 3);
        backing.set(bytes, 77);
      }
    }
  }
});
