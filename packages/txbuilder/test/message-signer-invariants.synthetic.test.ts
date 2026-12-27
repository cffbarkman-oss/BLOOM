import assert from "node:assert/strict";
import { timingSafeEqual } from "node:crypto";
import { test } from "node:test";
import { detectTransactionVersion, encodeBase58 } from "@bark/solana";
import {
  UnsupportedVersionError,
  assembleTransaction,
  compileMessage,
  keypairFromSeed,
  shortVec,
  verifySignature,
  type AccountMeta,
} from "../src/index.js";

// Fixed synthetic signers in expected wire order.
const signers = [17, 43, 91].map(tag => keypairFromSeed(new Uint8Array(32).fill(tag)));
const [payer, writer, reader] = signers.map(signer => encodeBase58(signer.publicKey));
const program = encodeBase58(new Uint8Array(32).fill(101));
const destination = encodeBase58(new Uint8Array(32).fill(102));
const observer = encodeBase58(new Uint8Array(32).fill(103));
const blockhash = Uint8Array.from({ length: 32 }, (_, i) => 200 + i);
const data = Uint8Array.of(0, 0x80, 0xff);

function meta(pubkey: string, isSigner = false, isWritable = false): AccountMeta {
  return { pubkey, isSigner, isWritable };
}

function compile(keys: AccountMeta[]) {
  return compileMessage([{ programId: program, keys, data }], payer, blockhash);
}

const mixed = [meta(observer), meta(reader, true), meta(destination, false, true), meta(writer, true, true)];

test("payer promotion and header counts hold for every combination of roles", () => {
  // Each bit adds one optional account. The program always occupies a read-only slot.
  for (let mask = 0; mask < 16; mask++) {
    const operands = mixed.filter((_, i) => (mask & (1 << i)) !== 0);
    const message = compile([...operands, meta(payer)]);
    const expected = [
      payer,
      ...(mask & 8 ? [writer] : []),
      ...(mask & 2 ? [reader] : []),
      ...(mask & 4 ? [destination] : []),
      program,
      ...(mask & 1 ? [observer] : []),
    ];
    const required = 1 + (mask & 8 ? 1 : 0) + (mask & 2 ? 1 : 0);
    const header = [required, mask & 2 ? 1 : 0, mask & 1 ? 2 : 1];
    assert.deepEqual(message.keys, expected, `roles ${mask}`);
    assert.deepEqual([message.numRequiredSignatures, message.numReadonlySigned, message.numReadonlyUnsigned], header);
    assert.deepEqual([...message.bytes.subarray(0, 4)], [...header, expected.length]);
  }
});

test("shared accounts keep their indices when two instructions reverse their operands", () => {
  const keys = [meta(reader, true), meta(destination, false, true), meta(writer, true), meta(observer)];
  const message = compileMessage([
    { programId: program, keys, data },
    { programId: program, keys: keys.slice().reverse(), data: new Uint8Array() },
  ], payer, blockhash);
  assert.deepEqual(message.keys, [payer, reader, writer, destination, program, observer]);
  assert.equal(new Set(message.keys).size, 6);
  assert.deepEqual([...message.bytes.subarray(0, 4)], [3, 2, 2, 6]);
  assert.deepEqual([...message.bytes.subarray(4 + 7 * 32)], [
    2, 4, 4, 1, 3, 2, 5, 3, ...data, 4, 4, 5, 2, 3, 1, 0,
  ]);
});

// Repeated operands share one key but keep each instruction position.
test("duplicate operands reuse the observer index around a signer", () => {
  const message = compile([meta(observer), meta(reader, true), meta(observer)]);
  assert.deepEqual(message.keys, [payer, reader, program, observer]);
  assert.deepEqual([...message.bytes.subarray(0, 4)], [2, 1, 2, 4]);
  assert.deepEqual([...message.bytes.subarray(4 + 5 * 32)], [1, 2, 3, 3, 1, 3, 3, ...data]);
});

test("repeated metas combine signer and write privileges in either order", () => {
  const operands = [meta(writer, true), meta(writer, false, true)];
  for (const keys of [operands, operands.slice().reverse()]) {
    const message = compile(keys);
    assert.deepEqual(message.keys, [payer, writer, program]);
    assert.deepEqual([...message.bytes.subarray(0, 4)], [2, 0, 1, 3]);
    assert.deepEqual([...message.bytes.subarray(4 + 4 * 32)], [1, 2, 2, 1, 1, 3, ...data]);
  }
});

// The Solana reader exposes the decoded count through the message offset.
// Empty signature slots serve as padding for this length probe.
function checkLength(count: number, expected: number[]) {
  const encoded = shortVec(count);
  assert.deepEqual([...encoded], expected);
  const messageOffset = expected.length + 64 * count;
  const frame = new Uint8Array(messageOffset + 1);
  frame.set(encoded);
  frame[messageOffset] = 0x80;
  assert.deepEqual(detectTransactionVersion(frame), { version: 0, messageOffset });
}

test("shortVec round-trips both one-byte endpoints through the wire reader", () => {
  checkLength(0, [0]);
  checkLength(127, [0x7f]);
});

test("shortVec round-trips 128 in two bytes", {
  todo: "F6 shortVec rejects 128 at packages/txbuilder/src/message.ts:26",
}, () => checkLength(128, [0x80, 1]));

test("shortVec round-trips 16383 in two bytes", {
  todo: "F6 shortVec rejects 16383 at packages/txbuilder/src/message.ts:26",
}, () => checkLength(16_383, [0xff, 0x7f]));

test("shortVec round-trips 16384 in three bytes", {
  todo: "F6 shortVec rejects 16384 at packages/txbuilder/src/message.ts:26",
}, () => checkLength(16_384, [0x80, 0x80, 1]));

function signatures(message: Uint8Array) {
  return signers.map(signer => signer.sign(message));
}

// Header probes include only the signer prefix of the static table.
// Large counts exercise the assembler's cursor without claiming a sendable transaction.
function headerProbes(count: number[], withKeys = true) {
  const keys = withKeys ? signers.flatMap(signer => [...signer.publicKey]) : [];
  const legacy = Uint8Array.from([3, 1, 0, ...count, ...keys]);
  return [legacy, Uint8Array.from([0x80, ...legacy])];
}

test("canonical compact counts locate all three signers at each width", () => {
  for (const count of [[0x7f], [0x80, 1], [0xff, 0x7f], [0x80, 0x80, 1]]) {
    for (const message of headerProbes(count)) {
      const wire = assembleTransaction(message, signatures(message), 3);
      assert.deepEqual(wire.subarray(1 + 3 * 64), message);
    }
  }
  for (const message of headerProbes([0])) {
    assert.throws(() => assembleTransaction(message, signatures(message), 3), /more signers than it has account keys/);
  }
});

test("signed overlong counts fail before signer verification", () => {
  for (const count of [[0x80, 0], [0xff, 0], [0x80, 0x81, 0], [0xff, 0xff, 0]]) {
    for (const message of headerProbes(count)) {
      assert.throws(() => assembleTransaction(message, signatures(message), 3), /key count is not canonical/);
    }
  }
  for (const message of headerProbes([0x80, 0x80, 0x81, 0])) {
    assert.throws(() => assembleTransaction(message, signatures(message), 3), /key count is malformed/);
  }
});

test("truncated compact counts fail even with fresh signatures", () => {
  for (const count of [[0x80], [0xff], [0x80, 0x80], [0xff, 0xff]]) {
    for (const message of headerProbes(count, false)) {
      assert.throws(() => assembleTransaction(message, signatures(message), 3), /key count is malformed/);
    }
  }
});

function messages() {
  const legacy = compile([...mixed, meta(payer)]).bytes;
  // One v0 lookup table with distinct writable and read-only indices.
  const table = new Uint8Array(32).fill(104);
  const v0 = Uint8Array.from([0x80, ...legacy, 1, ...table, 1, 7, 1, 8]);
  return [legacy, v0];
}

const messageOffset = 1 + 3 * 64;

function signedWire(message: Uint8Array) {
  const approvals = signatures(message);
  const wire = assembleTransaction(message, approvals, 3);
  const body = wire.subarray(messageOffset);
  const slots = signers.map((_, i) => wire.subarray(1 + i * 64, 1 + (i + 1) * 64));
  return { wire, approvals, body, slots };
}

test("wire signatures verify against the exact compiled signer prefix", () => {
  for (const [prefix, message] of messages().entries()) {
    const { wire, approvals, body, slots } = signedWire(message);
    assert.equal(wire[0], 3);
    assert.deepEqual(detectTransactionVersion(wire), { version: prefix ? 0 : "legacy", messageOffset });
    assert.deepEqual(body, message);
    for (const [i, signer] of signers.entries()) {
      const start = prefix + 4 + i * 32;
      const key = body.subarray(start, start + 32);
      assert.deepEqual(key, signer.publicKey);
      assert.ok(timingSafeEqual(slots[i], approvals[i]));
      assert.equal(verifySignature(body, slots[i], key), true);
    }
  }
});

test("every message byte binds all three wire signatures including v0 lookups", () => {
  for (const message of messages()) {
    const { body, slots } = signedWire(message);
    for (let byte = 0; byte < body.length; byte++) {
      const changed = body.slice();
      changed[byte] ^= 0x80;
      for (const [i, signer] of signers.entries()) {
        assert.equal(verifySignature(changed, slots[i], signer.publicKey), false, `slot ${i}, message byte ${byte}`);
      }
    }
  }
});

test("each signature byte is checked even after two valid approvals", () => {
  for (const message of messages()) {
    const { body, slots } = signedWire(message);
    for (const [i, signer] of signers.entries()) {
      for (let byte = 0; byte < 64; byte++) {
        const changed = slots.map(slot => slot.slice());
        changed[i][byte] ^= 0x80;
        const label = `slot ${i}, signature byte ${byte}`;
        assert.equal(verifySignature(body, changed[i], signer.publicKey), false, label);
        assert.throws(() => assembleTransaction(body, changed, 3), new RegExp(`signature ${i} does not verify`), label);
      }
    }
  }
});

test("all five incorrect signer orders fail at the first displaced slot", () => {
  for (const message of messages()) {
    const { body, slots } = signedWire(message);
    for (const order of [[0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const reordered = order.map(i => slots[i]);
      for (const [i, source] of order.entries()) {
        assert.equal(verifySignature(body, reordered[i], signers[i].publicKey), i === source);
      }
      const first = order[0] === 0 ? 1 : 0;
      assert.throws(() => assembleTransaction(body, reordered, 3), new RegExp(`signature ${first} does not verify`));
    }
  }
});

test("changing the payer reorders signer keys and invalidates prior approvals", () => {
  const keys = [...mixed, meta(payer, true, true)];
  const original = compile(keys);
  const next = compileMessage([{ programId: program, keys, data }], writer, blockhash);
  assert.deepEqual(original.keys.slice(0, 3), [payer, writer, reader]);
  assert.deepEqual(next.keys.slice(0, 3), [writer, payer, reader]);
  const [oldPayer, oldWriter, oldReader] = signatures(original.bytes);
  const fresh = signatures(next.bytes);
  assert.throws(() => assembleTransaction(next.bytes, [oldWriter, oldPayer, oldReader], 3), /signature 0 does not verify/);
  assert.throws(() => assembleTransaction(next.bytes, fresh, 3), /signature 0 does not verify/);
  const wire = assembleTransaction(next.bytes, [fresh[1], fresh[0], fresh[2]], 3);
  assert.equal(verifySignature(wire.subarray(messageOffset), wire.subarray(1, 65), signers[1].publicKey), true);
});

test("changing a lookup index requires fresh read-only approval", () => {
  const [, v0] = messages();
  const changed = v0.slice();
  changed[changed.length - 1] ^= 1;
  const fresh = signatures(changed);
  const stale = [fresh[0], fresh[1], signers[2].sign(v0)];
  assert.throws(() => assembleTransaction(changed, stale, 3), /signature 2 does not verify/);
  assert.deepEqual(assembleTransaction(changed, fresh, 3).subarray(messageOffset), changed);
});

test("v1 refusal takes precedence over incomplete headers and missing approvals", () => {
  const [legacy] = messages();
  for (const message of [Uint8Array.of(0x81), Uint8Array.from([0x81, ...legacy])]) {
    assert.throws(() => assembleTransaction(message, [], 3), (error: unknown) =>
      error instanceof UnsupportedVersionError && error.version === 1);
  }
});
