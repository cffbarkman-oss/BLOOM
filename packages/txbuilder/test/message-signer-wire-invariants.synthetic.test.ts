import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import {
  MessageError,
  UnsupportedVersionError,
  assembleTransaction,
  compileMessage,
  createAccount,
  createAta,
  initializeMint,
  keypairFromSeed,
  mintTo,
  pubkeyBytes,
  setAuthority,
  shortVec,
  u64,
  verifySignature,
  type AccountMeta,
  type Instruction,
} from "../src/index.js";

// Synthetic accounts and blockhash. The program IDs are independent wire expectations.
const system = "1".repeat(32);
const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const rent = "SysvarRent111111111111111111111111111111111";
const associatedToken = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const blockhash = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);

function address(tag: number): string {
  return encodeBase58(Uint8Array.from({ length: 32 }, (_, i) => tag + i));
}

function meta(pubkey: string, access: "read" | "write", isSigner = false): AccountMeta {
  return { pubkey, isSigner, isWritable: access === "write" };
}

const payer = address(90);
const mint = address(20);
const destination = address(70);
const authority = address(0);
const delegate = address(40);

test("merged privileges preserve encounter order and every instruction index", () => {
  const first = address(80);
  const second = address(10);
  const observer = address(30);
  const instructions: Instruction[] = [
    {
      programId: system,
      keys: [
        meta(destination, "read"), meta(first, "read", true), meta(second, "write"),
        meta(delegate, "read", true), meta(mint, "write"), meta(observer, "read"),
        meta(payer, "read"), meta(first, "write"),
      ],
      data: Uint8Array.of(0xff, 0),
    },
    {
      programId: token,
      keys: [
        meta(authority, "read", true), meta(second, "read", true), meta(system, "read"),
        meta(destination, "write"), meta(first, "read"), meta(mint, "read"),
      ],
      data: Uint8Array.of(0x80),
    },
  ];
  // The first two co-signers gain opposite privileges. The payer gains both.
  const keys = [payer, first, second, delegate, authority, destination, mint, system, observer, token];
  const message = compileMessage(instructions, payer, blockhash);
  assert.deepEqual(message.keys, keys);
  assert.equal(message.numRequiredSignatures, 5);
  assert.equal(message.numReadonlySigned, 2);
  assert.equal(message.numReadonlyUnsigned, 3);
  assert.deepEqual(message.bytes, Uint8Array.from([
    5, 2, 3, 10, ...keys.flatMap(key => [...decodeBase58(key)]), ...blockhash, 2,
    7, 8, 5, 1, 2, 3, 6, 8, 0, 1, 2, 0xff, 0,
    9, 6, 4, 2, 7, 5, 1, 6, 1, 0x80,
  ]));
});

test("an absent payer precedes both account creation signers", () => {
  const ix = createAccount(authority, mint, 1n, 82n, token);
  const message = compileMessage([ix], payer, blockhash);
  assert.deepEqual(message.keys, [payer, authority, mint, system]);
  assert.deepEqual([...message.bytes.subarray(0, 4)], [3, 0, 1, 4]);
  const body = message.bytes.subarray(4 + 5 * 32);
  assert.deepEqual([...body.subarray(0, 6)], [1, 3, 2, 1, 2, 52]);
});

test("invalid blockhash lengths and empty plans raise MessageError", () => {
  const ix = createAta(payer, authority, mint, destination);
  for (const length of [0, 31, 33, 64]) {
    assert.throws(() => compileMessage([ix], payer, new Uint8Array(length)), (error: unknown) =>
      error instanceof MessageError && error.message === `recent blockhash must be 32 bytes, got ${length}`);
  }
  assert.throws(() => compileMessage([], payer, blockhash), (error: unknown) =>
    error instanceof MessageError && /at least one instruction/.test(error.message));
});

test("malformed addresses fail in each message key position", () => {
  const ix = mintTo(mint, destination, authority, 1n);
  const invalid = /invalid base58 public key/;
  for (const bad of [address(1) + "11", "1".repeat(31), "1".repeat(33), "0".repeat(32)]) {
    assert.throws(() => pubkeyBytes(bad), invalid);
    assert.throws(() => compileMessage([ix], bad, blockhash), invalid);
    assert.throws(() => compileMessage([{ ...ix, programId: bad }], payer, blockhash), invalid);
    assert.throws(() => compileMessage([{ ...ix, keys: [meta(bad, "read")] }], payer, blockhash), invalid);
  }
});

test("shortVec delimits empty and full one-byte instruction vectors exactly", () => {
  for (const count of [0, 127]) {
    const keys = Array.from({ length: count }, () => meta(payer, "read"));
    const data = new Uint8Array(count).fill(0xfe);
    const { bytes } = compileMessage([{ programId: system, keys, data }], payer, blockhash);
    const length = shortVec(count);
    assert.equal(length.byteLength, 1);
    assert.equal(new DataView(length.buffer, length.byteOffset, 1).getUint8(0), count);
    // Two account keys and one blockhash follow the header and key count.
    const body = bytes.subarray(4 + 3 * 32);
    assert.deepEqual(body, Uint8Array.from([1, 1, count, ...new Uint8Array(count), count, ...data]));
  }
});

test("shortVec rejects invalid numbers and the compiler writes wide data lengths", () => {
  for (const count of [-1, Number.MIN_VALUE, 127.5, NaN, Infinity, -Infinity]) {
    assert.throws(() => shortVec(count), /non-negative integer/);
  }
  const lengths: Array<[number, number[]]> = [
    [128, [0x80, 0x01]], [16_383, [0xff, 0x7f]], [16_384, [0x80, 0x80, 0x01]], [65_535, [0xff, 0xff, 0x03]],
  ];
  for (const [count, encoded] of lengths) {
    assert.deepEqual([...shortVec(count)], encoded);
    const data = new Uint8Array(count).fill(0xfe);
    const { bytes } = compileMessage([{ programId: token, keys: [], data }], payer, blockhash);
    // The instruction names program index 1 and no operands. Then come the length and the data.
    const body = bytes.subarray(4 + 3 * 32);
    assert.deepEqual([...body.subarray(0, 3 + encoded.length)], [1, 1, 0, ...encoded]);
    assert.deepEqual(body.subarray(3 + encoded.length), data);
  }
  for (const count of [65_536, 65_664, 2 ** 20]) {
    assert.throws(() => shortVec(count), /above 65535/);
    const ix = { programId: token, keys: [], data: new Uint8Array(count) };
    assert.throws(() => compileMessage([ix], payer, blockhash), /above 65535/);
  }
});

test("compact limits apply independently to keys, metas and instructions", () => {
  const empty = { programId: system, keys: [], data: new Uint8Array() };
  const repeated = Array.from({ length: 128 }, () => meta(payer, "read"));
  const unique = Array.from({ length: 126 }, (_, i) => meta(address(100 + i), "read"));
  const instructions = Array<Instruction>(128).fill(empty);
  // The payer and the program bring 126 operands to 128 accounts.
  assert.throws(() => compileMessage([{ ...empty, keys: unique }], payer, blockhash), (error: unknown) =>
    error instanceof MessageError && error.message === "a message lists at most 127 accounts, got 128");
  const maxKeys = compileMessage([{ ...empty, keys: unique.slice(1) }], payer, blockhash);
  assert.deepEqual([...maxKeys.bytes.subarray(0, 4)], [1, 0, 126, 127]);
  // Operands and instructions repeat accounts, so their counts go on into two bytes.
  const body = (plan: Instruction[]) => compileMessage(plan, payer, blockhash).bytes.subarray(4 + 3 * 32);
  assert.deepEqual([...body([{ ...empty, keys: repeated }])], [1, 1, 0x80, 0x01, ...new Uint8Array(128), 0]);
  assert.deepEqual([...body(instructions.slice(1))], [127, ...instructions.slice(1).flatMap(() => [1, 0, 0])]);
  assert.deepEqual([...body(instructions)], [0x80, 0x01, ...instructions.flatMap(() => [1, 0, 0])]);
  const limit = /above 65535/;
  const operands = Array<AccountMeta>(65_536).fill(meta(payer, "read"));
  assert.throws(() => compileMessage([{ ...empty, keys: operands }], payer, blockhash), limit);
  assert.throws(() => compileMessage(Array<Instruction>(65_536).fill(empty), payer, blockhash), limit);
});

const maxU64 = (1n << 64n) - 1n;

test("u64 round trips compact boundaries and exact high balances", () => {
  for (const amount of [
    0n, 127n, 128n, 16_383n, 16_384n, (1n << 53n) + 1n, 1n << 63n, maxU64 - 1n, maxU64,
  ]) {
    const bytes = u64(amount);
    assert.equal(bytes.byteLength, 8);
    assert.equal(new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true), amount);
  }
});

test("each u64 instruction field refuses underflow and overflow", () => {
  for (const bad of [-1n, maxU64 + 1n]) {
    assert.throws(() => u64(bad), /u64 out of range/);
    assert.throws(() => createAccount(payer, mint, bad, 82n, token), /u64 out of range/);
    assert.throws(() => createAccount(payer, mint, 1n, bad, token), /u64 out of range/);
    assert.throws(() => mintTo(mint, destination, authority, bad), /u64 out of range/);
  }
});

test("createAccount separates lamports, space and owner bytes", () => {
  const ix = createAccount(payer, mint, 0xf0e0_d0c0_b0a0_9080n, 0x0807_0605_0403_0201n, authority);
  assert.deepEqual(ix, {
    programId: system,
    keys: [meta(payer, "write", true), meta(mint, "write", true)],
    data: Uint8Array.from([
      0, 0, 0, 0, 0x80, 0x90, 0xa0, 0xb0, 0xc0, 0xd0, 0xe0, 0xf0,
      1, 2, 3, 4, 5, 6, 7, 8, ...Array.from({ length: 32 }, (_, i) => i),
    ]),
  });
});

test("initializeMint keeps freeze and mint authorities distinct", () => {
  const keys = [meta(mint, "write"), meta(rent, "read")];
  assert.deepEqual(initializeMint(mint, 0, authority, null), {
    programId: token, keys, data: Uint8Array.from([0, 0, ...decodeBase58(authority), 0]),
  });
  assert.deepEqual(initializeMint(mint, 9, authority, delegate), {
    programId: token, keys, data: Uint8Array.from([0, 9, ...decodeBase58(authority), 1, ...decodeBase58(delegate)]),
  });
  for (const decimals of [-1, 0.1, 10, NaN, Infinity]) {
    assert.throws(() => initializeMint(mint, decimals, authority, delegate), /decimals/);
  }
});

test("setAuthority binds each grant and revocation to its discriminator", () => {
  const keys = [meta(mint, "write"), meta(authority, "read", true)];
  const roles = [["mintTokens", 0], ["freezeAccount", 1], ["accountOwner", 2], ["closeAccount", 3]] as const;
  for (const [role, tag] of roles) {
    assert.deepEqual(setAuthority(mint, authority, role, delegate), {
      programId: token, keys, data: Uint8Array.from([6, tag, 1, ...decodeBase58(delegate)]),
    });
    assert.deepEqual(setAuthority(mint, authority, role, null), {
      programId: token, keys, data: Uint8Array.of(6, tag, 0),
    });
  }
  for (const bad of ["__proto__", ["mintTokens"], "freezeaccount"]) {
    assert.throws(() => setAuthority(mint, authority, bad as never, null), /unknown authority type/);
  }
});

test("embedded owners and authorities require valid public keys", () => {
  const bad = "1".repeat(31);
  const invalid = /invalid base58 public key/;
  assert.throws(() => createAccount(payer, mint, 1n, 82n, bad), invalid);
  assert.throws(() => initializeMint(mint, 9, bad, delegate), invalid);
  assert.throws(() => initializeMint(mint, 9, authority, bad), invalid);
  assert.throws(() => setAuthority(mint, authority, "accountOwner", bad), invalid);
});

test("mintTo preserves the low unit above safe integer precision", () => {
  assert.deepEqual(mintTo(mint, destination, authority, (1n << 53n) + 1n), {
    programId: token,
    keys: [meta(mint, "write"), meta(destination, "write"), meta(authority, "read", true)],
    data: Uint8Array.of(7, 1, 0, 0, 0, 0, 0, 32, 0),
  });
});

test("createAta grants write access only to payer and destination", () => {
  assert.deepEqual(createAta(payer, authority, mint, destination), {
    programId: associatedToken,
    keys: [
      meta(payer, "write", true), meta(destination, "write"), meta(authority, "read"),
      meta(mint, "read"), meta(system, "read"), meta(token, "read"),
    ],
    data: new Uint8Array(),
  });
});

// Two fixed synthetic seeds. Only the fee payer is writable.
const feeSigner = keypairFromSeed(Uint8Array.from({ length: 32 }, (_, i) => 11 + i));
const mintSigner = keypairFromSeed(Uint8Array.from({ length: 32 }, (_, i) => 211 - i));
const signers = [feeSigner, mintSigner];

function mintMessages() {
  const ix = mintTo(mint, destination, encodeBase58(mintSigner.publicKey), maxU64);
  const legacy = compileMessage([ix], encodeBase58(feeSigner.publicKey), blockhash).bytes;
  const v0 = Uint8Array.from([0x80, ...legacy, 0]); // No address table lookups.
  return { legacy, v0 };
}

function signaturesFor(message: Uint8Array): Uint8Array[] {
  return signers.map(signer => signer.sign(message));
}

test("synthetic signing refuses malformed seed widths", () => {
  for (const width of [0, 31, 33, 64]) {
    assert.throws(() => keypairFromSeed(new Uint8Array(width)), /seed must be 32 bytes/);
  }
});

test("legacy and v0 wire slots verify against their respective signer keys", () => {
  const { legacy, v0 } = mintMessages();
  assert.deepEqual([...legacy.subarray(0, 4)], [2, 1, 1, 5]);
  for (const message of [legacy, v0]) {
    const wire = assembleTransaction(message, signaturesFor(message), 2);
    assert.equal(wire[0], 2);
    const body = wire.subarray(1 + 2 * 64);
    assert.deepEqual(body, message);
    for (const [index, signer] of signers.entries()) {
      const start = 1 + index * 64;
      const slot = wire.subarray(start, start + 64);
      assert.equal(verifySignature(body, slot, signer.publicKey), true);
      assert.equal(verifySignature(body, slot, signers[1 - index].publicKey), false);
    }
  }
});

test("a bit flip at every message byte invalidates both signatures", () => {
  const { legacy, v0 } = mintMessages();
  for (const message of [legacy, v0]) {
    const signatures = signaturesFor(message);
    const header = message === v0 ? 1 : 0;
    for (let i = 0; i < message.length; i++) {
      const changed = message.slice();
      changed[i] ^= 1;
      for (const [slot, signer] of signers.entries()) {
        assert.equal(verifySignature(changed, signatures[slot], signer.publicKey), false, `slot ${slot}, byte ${i}`);
      }
      const refusal = i < header ? UnsupportedVersionError
        : i === header ? /header requires 3 signatures/ : /signature 0 does not verify/;
      assert.throws(() => assembleTransaction(changed, signatures, 2), refusal, `message byte ${i}`);
    }
  }
});

test("every byte in each signature slot is authenticated", () => {
  const { legacy, v0 } = mintMessages();
  for (const message of [legacy, v0]) {
    const signatures = signaturesFor(message);
    for (const [slot, signer] of signers.entries()) {
      const refusal = new RegExp(`signature ${slot} does not verify against message signer key ${slot}`);
      for (let i = 0; i < 64; i++) {
        const changed = signatures[slot].slice();
        changed[i] ^= 1;
        const slots = signatures.slice();
        slots[slot] = changed;
        assert.equal(verifySignature(message, changed, signer.publicKey), false, `slot ${slot}, byte ${i}`);
        assert.throws(() => assembleTransaction(message, slots, 2), refusal, `signature byte ${i}`);
      }
    }
  }
});

test("a fresh payer signature cannot reuse stale mint approval", () => {
  const { legacy, v0 } = mintMessages();
  for (const message of [legacy, v0]) {
    const changed = message.slice();
    const amountStart = changed.length - (message === v0 ? 9 : 8);
    changed[amountStart] ^= 1;
    const signatures = [feeSigner.sign(changed), mintSigner.sign(message)];
    assert.throws(() => assembleTransaction(changed, signatures, 2), /signature 1 does not verify/);
  }
});

test("v0 compact key counts locate the full second signer", () => {
  // Canonical counts for 127, 128, 16383 and 16384. One signer byte is missing.
  for (const count of [[0x7f], [0x80, 1], [0xff, 0x7f], [0x80, 0x80, 1]]) {
    const partial = Uint8Array.from([
      0x80, 2, 1, 0, ...count, ...feeSigner.publicKey, ...mintSigner.publicKey.subarray(0, 31),
    ]);
    assert.throws(() => assembleTransaction(partial, signaturesFor(partial), 2), /shorter than its signer keys/);
  }
  for (const count of [[0x80], [0xff, 0xff], [0x80, 0x80, 0x80]]) {
    const partial = Uint8Array.from([0x80, 2, 1, 0, ...count]);
    assert.throws(() => assembleTransaction(partial, signaturesFor(partial), 2), /key count is malformed/);
  }
});

test("only v1 reports UnsupportedVersionError across unsupported version tags", () => {
  const { v0 } = mintMessages();
  // Unknown versions currently throw plain Error. Only v1 has a dedicated error type.
  for (let version = 1; version <= 127; version++) {
    const message = v0.slice();
    message[0] = 0x80 | version;
    const signatures = signaturesFor(message);
    assert.throws(() => assembleTransaction(message, signatures, 2), (error: unknown) => {
      if (version === 1) return error instanceof UnsupportedVersionError && error.version === 1;
      return error instanceof Error && error.constructor === Error &&
        error.message === `cannot assemble a v${version} transaction: unknown message version`;
    }, `v${version}`);
  }
});
