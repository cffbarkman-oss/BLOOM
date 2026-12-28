import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  ASSOCIATED_TOKEN_PROGRAM,
  SPL_TOKEN_PROGRAM,
  SYSTEM_PROGRAM as SOLANA_SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  decodeBase58,
  encodeBase58,
} from "@bark/solana";
import {
  ATA_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  compileMessage,
  createAccount,
  pubkeyBytes,
  u64,
} from "../src/index.js";

// Synthetic only: every account is a byte pattern. Nothing is signed or sent.
const U64_MAX = (1n << 64n) - 1n;
// Matched on name and full message, so a stray TypeError fails.
const OUT_OF_RANGE = { name: "Error", message: "u64 out of range" };
const BAD_ADDRESS = { name: "Error", message: "invalid base58 public key: expected 32 bytes" };

const CREATOR_BYTES = Uint8Array.from({ length: 32 }, (_, i) => 0x40 + i);
const ACCOUNT_BYTES = Uint8Array.from({ length: 32 }, (_, i) => 0xff - i);
const creator = encodeBase58(CREATOR_BYTES);
const account = encodeBase58(ACCOUNT_BYTES);

// The decoded bytes were computed independently from the published addresses.
const PROGRAMS = [
  { id: SYSTEM_PROGRAM, text: "1".repeat(32), hex: "00".repeat(32), reference: SOLANA_SYSTEM_PROGRAM },
  {
    id: TOKEN_PROGRAM,
    text: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    hex: "06ddf6e1d765a193d9cbe146ceeb79ac1cb485ed5f5b37913a8cf5857eff00a9",
    reference: SPL_TOKEN_PROGRAM,
  },
  {
    id: ATA_PROGRAM,
    text: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
    hex: "8c97258f4e2489f1bb3d1029148e0d830b5a1399daff1084048e7bd8dbe9f859",
    reference: ASSOCIATED_TOKEN_PROGRAM,
  },
];

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const readU64 = (bytes: Uint8Array, offset = 0) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(offset, true);

/** Values an untyped caller could pass as an amount. None is a primitive bigint. */
const NOT_BIGINTS: readonly unknown[] = [
  0, 1, -1, 1.5, NaN, Infinity, "1", "", true, null, undefined, Symbol("1"), [], [1n], {}, () => 1n,
  Object(5n), { valueOf: () => 5n },
];

/** Not one is a primitive string, though PublicKey could read some as 32 bytes. */
const NOT_STRINGS: readonly unknown[] = [
  new Uint8Array(32), CREATOR_BYTES, Buffer.from(CREATOR_BYTES), Array.from(CREATOR_BYTES),
  new Array(32).fill("x"), { length: 32 }, SPL_TOKEN_PROGRAM, new String(TOKEN_PROGRAM), [TOKEN_PROGRAM],
  { toString: () => TOKEN_PROGRAM }, 32, 32n, true, null, undefined, Symbol("1"), () => TOKEN_PROGRAM,
];

test("program IDs are the canonical addresses with their pinned bytes", () => {
  for (const { id, text, hex: expected, reference } of PROGRAMS) {
    assert.equal(id, text);
    assert.equal(hex(pubkeyBytes(id)), expected);
    assert.equal(encodeBase58(Buffer.from(expected, "hex")), id);
    assert.equal(id, reference.toBase58());
  }
  const ids = PROGRAMS.map(program => program.id);
  assert.equal(new Set([...ids, TOKEN_2022_PROGRAM.toBase58()]).size, 4, "no ID may alias another or Token-2022");
});

test("u64 encodes zero, the maximum and distinct byte positions exactly", () => {
  assert.deepEqual(u64(0n), Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0));
  assert.deepEqual(u64(1n), Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 0));
  assert.deepEqual(u64(0x0102_0304_0506_0708n), Uint8Array.of(8, 7, 6, 5, 4, 3, 2, 1));
  assert.deepEqual(u64(U64_MAX - 1n), Uint8Array.of(254, 255, 255, 255, 255, 255, 255, 255));
  assert.deepEqual(u64(U64_MAX), Uint8Array.of(255, 255, 255, 255, 255, 255, 255, 255));
});

test("u64 gives each of the 64 bits its own little-endian position", () => {
  for (let bit = 0; bit < 64; bit += 1) {
    const only = new Uint8Array(8);
    only[bit >> 3] = 1 << (bit & 7);
    assert.deepEqual(u64(1n << BigInt(bit)), only, "bit " + bit);
    // The complement proves that no other bit is dropped.
    assert.deepEqual(u64(U64_MAX ^ (1n << BigInt(bit))), only.map(byte => 255 - byte), "all but bit " + bit);
  }
});

test("u64 carries across every byte boundary without losing a unit", () => {
  for (let width = 1; width < 8; width += 1) {
    const edge = 1n << BigInt(8 * width);
    const below = Uint8Array.from({ length: 8 }, (_, i) => (i < width ? 255 : 0));
    const at = Uint8Array.from({ length: 8 }, (_, i) => (i === width ? 1 : 0));
    assert.deepEqual(u64(edge - 1n), below, "below byte " + width);
    assert.deepEqual(u64(edge), at, "at byte " + width);
    for (const value of [edge - 1n, edge, edge + 1n]) assert.equal(readU64(u64(value)), value);
  }
});

test("u64 refuses both neighbours of its range and every wrapped alias", () => {
  for (const value of [-1n, 1n << 64n]) assert.throws(() => u64(value), OUT_OF_RANGE, String(value));
  // Each alias shares the low 64 bits of a valid amount, which a wrapping encoder would accept.
  for (const amount of [0n, 1n, 1_461_600n, 1n << 63n, U64_MAX]) {
    assert.equal(readU64(u64(amount)), amount);
    for (const shift of [1n << 64n, 1n << 65n, 1n << 128n]) {
      assert.throws(() => u64(amount + shift), OUT_OF_RANGE, String(amount + shift));
      assert.throws(() => u64(amount - shift), OUT_OF_RANGE, String(amount - shift));
    }
  }
});

test("u64 refuses everything that is not a primitive bigint", () => {
  for (const value of NOT_BIGINTS) {
    const refusal = { name: "Error", message: "u64 value must be a bigint, received " + typeof value };
    assert.throws(() => u64(value as bigint), refusal, inspect(value));
  }
});

test("u64 never reads an amount that could change after the check", () => {
  let reads = 0;
  // Two in-range answers pass both comparisons. The next would wrap to the maximum.
  const shifting = { valueOf: () => (reads++ < 2 ? 1n : -1n) };
  assert.throws(() => u64(shifting as unknown as bigint), {
    name: "Error",
    message: "u64 value must be a bigint, received object",
  });
  assert.equal(reads, 0);
});

test("pubkeyBytes covers exactly the values that fit 32 bytes", () => {
  const max = "JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG";
  assert.equal(max.length, 44);
  assert.equal(hex(pubkeyBytes(max)), "ff".repeat(32));
  // The next value also has 44 characters, so the width check must refuse it.
  assert.throws(() => pubkeyBytes(max.slice(0, -1) + "H"), BAD_ADDRESS);
  assert.equal(hex(pubkeyBytes("1".repeat(31) + "2")), "00".repeat(31) + "01");
  for (let zeros = 0; zeros <= 32; zeros += 1) {
    const bytes = Uint8Array.from({ length: 32 }, (_, i) => (i < zeros ? 0 : 0x80 + i));
    assert.deepEqual(pubkeyBytes(encodeBase58(bytes)), bytes, zeros + " leading zeros");
  }
});

test("pubkeyBytes refuses every other decoded width", () => {
  for (let width = 0; width <= 64; width += 1) {
    if (width === 32) continue;
    for (const fill of [0, 1, 255]) {
      const text = encodeBase58(new Uint8Array(width).fill(fill));
      assert.throws(() => pubkeyBytes(text), BAD_ADDRESS, `${width} bytes of ${fill}`);
    }
  }
});

test("pubkeyBytes refuses more than 44 characters before decoding any of them", t => {
  // The BigInt decoder converts each digit with BigInt, so its calls show whether decoding began.
  // Text over 44 characters always takes that path, so the control decodes 45 characters directly.
  const digits = t.mock.method(globalThis, "BigInt");
  decodeBase58("z".repeat(45));
  assert.equal(digits.mock.callCount(), 45, "control: the decoder is observed");
  digits.mock.resetCalls();
  for (const text of ["z".repeat(45), "1".repeat(45), "1" + ATA_PROGRAM, ATA_PROGRAM + "1", "z".repeat(4_096)]) {
    assert.throws(() => pubkeyBytes(text), BAD_ADDRESS, text.length + " characters");
    assert.equal(digits.mock.callCount(), 0, text.length + " characters were decoded");
  }
});

test("pubkeyBytes refuses one bad character at any position", () => {
  // Look-alikes, padding, separators, NUL, a fullwidth digit and an emoji.
  for (const bad of ["0", "O", "I", "l", " ", "\t", "\n", "+", "/", "=", "-", "_", ".", "\0", "\uff11", "\u{1f436}"]) {
    for (let at = 0; at < TOKEN_PROGRAM.length; at += 1) {
      const text = TOKEN_PROGRAM.slice(0, at) + bad + TOKEN_PROGRAM.slice(at + 1);
      assert.throws(() => pubkeyBytes(text), BAD_ADDRESS, JSON.stringify(text));
    }
  }
  // At 43 characters, the ID stays within the limit after padding.
  for (const text of [" " + TOKEN_PROGRAM, TOKEN_PROGRAM + " ", TOKEN_PROGRAM + "\n", "0x" + "ab".repeat(20)]) {
    assert.ok(text.length <= 44);
    assert.throws(() => pubkeyBytes(text), BAD_ADDRESS, JSON.stringify(text));
  }
});

test("pubkeyBytes refuses values that only look like 32 bytes", () => {
  for (const value of NOT_STRINGS) {
    assert.throws(() => pubkeyBytes(value as string), BAD_ADDRESS, inspect(value));
  }
});

test("a refused address is not carried by the error", () => {
  // The decoder's own error keeps its input. A pasted secret must not travel with the refusal.
  const pasted = "Bark" + "0".repeat(40);
  assert.throws(() => pubkeyBytes(pasted), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.cause, undefined);
    assert.equal(inspect(error, { depth: null, showHidden: true }).includes(pasted), false);
    return true;
  });
});

test("encoder results are private copies", () => {
  for (const encode of [() => u64(U64_MAX), () => pubkeyBytes(TOKEN_PROGRAM)]) {
    const first = encode();
    const second = encode();
    const expected = Uint8Array.from(second);
    // The backing buffer holds the value alone, so sending `.buffer` leaks no neighbouring bytes.
    assert.equal(first.byteOffset, 0);
    assert.equal(first.buffer.byteLength, first.byteLength);
    // Both results are live, so a reused buffer fails here.
    first.fill(0x5a);
    assert.deepEqual(second, expected);
    assert.deepEqual(encode(), expected);
  }
});

test("createAccount encodes the exact mint account instruction", () => {
  assert.deepEqual(createAccount(creator, account, 1_461_600n, 82n, TOKEN_PROGRAM), {
    programId: "1".repeat(32),
    keys: [
      { pubkey: creator, isSigner: true, isWritable: true },
      { pubkey: account, isSigner: true, isWritable: true },
    ],
    data: Uint8Array.of(
      0, 0, 0, 0, // u32 discriminator: CreateAccount
      0x60, 0x4d, 0x16, 0, 0, 0, 0, 0, // u64 lamports
      0x52, 0, 0, 0, 0, 0, 0, 0, // u64 space
      0x06, 0xdd, 0xf6, 0xe1, 0xd7, 0x65, 0xa1, 0x93, 0xd9, 0xcb, 0xe1, 0x46, 0xce, 0xeb, 0x79, 0xac,
      0x1c, 0xb4, 0x85, 0xed, 0x5f, 0x5b, 0x37, 0x91, 0x3a, 0x8c, 0xf5, 0x85, 0x7e, 0xff, 0x00, 0xa9,
    ),
  });
});

test("createAccount keeps its fields apart at both ends of each range", () => {
  const amounts = [0n, 1n, 1n << 63n, U64_MAX];
  const owners = [...PROGRAMS.map(program => ({ id: program.id, hex: program.hex })), { id: creator, hex: hex(CREATOR_BYTES) }];
  for (const lamports of amounts) {
    for (const space of amounts) {
      for (const owner of owners) {
        const { data } = createAccount(creator, account, lamports, space, owner.id);
        const context = `${lamports} lamports, ${space} bytes, owner ${owner.id}`;
        assert.equal(data.byteLength, 52, context);
        assert.equal(hex(data.subarray(0, 4)), "00000000", context);
        assert.equal(readU64(data, 4), lamports, context);
        assert.equal(readU64(data, 12), space, context);
        assert.equal(hex(data.subarray(20)), owner.hex, context);
      }
    }
  }
});

test("swapping the creator and the new account changes only their order", () => {
  const forward = createAccount(creator, account, 7n, 9n, ATA_PROGRAM);
  const reverse = createAccount(account, creator, 7n, 9n, ATA_PROGRAM);
  assert.deepEqual(forward.keys.map(key => key.pubkey), [creator, account]);
  assert.deepEqual(reverse, { ...forward, keys: [...forward.keys].reverse() });
});

test("createAccount refuses a bad lamports, space or owner field", () => {
  const build = (lamports: unknown, space: unknown, owner: unknown) =>
    () => createAccount(creator, account, lamports as bigint, space as bigint, owner as string);
  assert.doesNotThrow(build(1n, 82n, TOKEN_PROGRAM), "control: only the replaced field is at fault");
  for (const value of [-1n, 1n << 64n, (1n << 64n) + 82n]) {
    assert.throws(build(value, 82n, TOKEN_PROGRAM), OUT_OF_RANGE, "lamports " + value);
    assert.throws(build(1n, value, TOKEN_PROGRAM), OUT_OF_RANGE, "space " + value);
  }
  for (const value of NOT_BIGINTS) {
    const refusal = { name: "Error", message: "u64 value must be a bigint, received " + typeof value };
    assert.throws(build(value, 82n, TOKEN_PROGRAM), refusal, "lamports " + inspect(value));
    assert.throws(build(1n, value, TOKEN_PROGRAM), refusal, "space " + inspect(value));
  }
  const malformed = ["", "1".repeat(31), "1".repeat(33), "0" + TOKEN_PROGRAM.slice(1), ATA_PROGRAM + "1"];
  for (const value of [...malformed, ...NOT_STRINGS]) {
    assert.throws(build(1n, 82n, value), BAD_ADDRESS, "owner " + inspect(value));
  }
});

test("a malformed creator or new account never reaches a compiled message", () => {
  const compile = (from: string, created: string) =>
    () => compileMessage([createAccount(from, created, 1n, 82n, TOKEN_PROGRAM)], creator, new Uint8Array(32).fill(9));
  assert.doesNotThrow(compile(creator, account));
  for (const bad of ["", "1".repeat(31), "0" + account.slice(1), account + "1", { length: 32 } as unknown as string]) {
    assert.throws(compile(bad, account), BAD_ADDRESS, "creator " + inspect(bad));
    assert.throws(compile(creator, bad), BAD_ADDRESS, "new account " + inspect(bad));
  }
});

test("createAccount leaves its inputs alone and shares nothing between calls", () => {
  const args = Object.freeze([creator, account, U64_MAX, 82n, creator] as const);
  const first = createAccount(...args);
  const second = createAccount(...args);
  const expected = structuredClone(second);
  assert.deepEqual(first, expected);

  first.data.fill(0x5a);
  for (const key of first.keys) Object.assign(key, { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false });
  first.keys.length = 1;
  first.programId = TOKEN_PROGRAM;
  assert.deepEqual(second, expected);
  assert.deepEqual(createAccount(...args), expected);

  // The address bytes behind the arguments and the exported IDs keep their values too.
  assert.deepEqual(args, [encodeBase58(CREATOR_BYTES), encodeBase58(ACCOUNT_BYTES), U64_MAX, 82n, creator]);
  assert.deepEqual(CREATOR_BYTES, Uint8Array.from({ length: 32 }, (_, i) => 0x40 + i));
  assert.deepEqual(ACCOUNT_BYTES, Uint8Array.from({ length: 32 }, (_, i) => 0xff - i));
  for (const { id, text } of PROGRAMS) assert.equal(id, text);
});
