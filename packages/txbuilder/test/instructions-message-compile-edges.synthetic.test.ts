import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import {
  ATA_PROGRAM,
  MessageError,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  compileMessage,
  createAccount,
  createAta,
  initializeMint,
  mintTo,
  pubkeyBytes,
  setAuthority,
  shortVec,
  u64,
  type AccountMeta,
  type AuthorityType,
  type Instruction,
} from "../src/index.js";

// Synthetic byte patterns only. No signing or validator execution.
const bytes = (start: number) => Uint8Array.from({ length: 32 }, (_, i) => start + i);
const address = (start: number) => encodeBase58(bytes(start));
const payer = address(180);
const sponsor = address(150);
const mint = address(140);
const destination = address(160);
const authority = address(0);
const freeze = address(170);
const successor = address(190);
const blockhash = bytes(200);
const badKey = { name: "Error", message: "invalid base58 public key: expected 32 bytes" };
const tooLong = /shortvec values above 65535/;

test("u64 and MintTo agree with independent little-endian amounts", () => {
  const amounts = [
    [0n, [0, 0, 0, 0, 0, 0, 0, 0]],
    [1n, [1, 0, 0, 0, 0, 0, 0, 0]],
    [0x8000_0000_0000_0001n, [1, 0, 0, 0, 0, 0, 0, 128]],
    [(1n << 64n) - 1n, [255, 255, 255, 255, 255, 255, 255, 255]],
  ] as const;
  for (const [amount, expected] of amounts) {
    assert.deepEqual(u64(amount), Uint8Array.from(expected));
    assert.deepEqual(mintTo(mint, destination, authority, amount).data, Uint8Array.of(7, ...expected));
  }
  for (const amount of [-1n, 1n << 64n]) {
    assert.throws(() => u64(amount), /u64 out of range/);
    assert.throws(() => mintTo(mint, destination, authority, amount), /u64 out of range/);
  }
});

test("malformed addresses cannot become authority grants or program IDs", () => {
  assert.deepEqual(pubkeyBytes(authority), bytes(0));
  const grant = setAuthority(mint, authority, "mintTokens", successor);
  for (const bad of ["", "1".repeat(31), "1".repeat(33), "0" + authority.slice(1)]) {
    assert.throws(() => pubkeyBytes(bad), badKey);
    assert.throws(() => initializeMint(mint, 9, bad, freeze), badKey);
    assert.throws(() => initializeMint(mint, 9, authority, bad), badKey);
    assert.throws(() => setAuthority(mint, authority, "mintTokens", bad), badKey);
    // A malformed program fails during public key encoding, before index lookup.
    assert.throws(() => compileMessage([grant, { ...grant, programId: bad }], payer, blockhash), badKey);
  }
});

test("inherited and boxed authority names cannot select MintTokens", () => {
  const invalid: unknown[] = ["constructor", "toString", Object("mintTokens")];
  for (const role of invalid) {
    for (const next of [null, successor]) {
      assert.throws(() => setAuthority(mint, authority, role as AuthorityType, next), /unknown authority type/);
    }
  }
});

test("sponsored minting separates fee payment, issuance and authority changes", () => {
  const instructions = [
    createAccount(sponsor, mint, 1n, 82n, TOKEN_PROGRAM),
    initializeMint(mint, 9, authority, freeze),
    createAta(sponsor, payer, mint, destination),
    mintTo(mint, destination, authority, 0x8000_0000_0000_0001n),
    setAuthority(mint, authority, "mintTokens", successor),
    setAuthority(mint, freeze, "freezeAccount", null),
  ];
  // The payer appears only as ATA owner. The successor appears only in data.
  const rent = "SysvarRent111111111111111111111111111111111";
  const keys = [payer, sponsor, mint, authority, freeze, destination, SYSTEM_PROGRAM, TOKEN_PROGRAM, rent, ATA_PROGRAM];
  freezePlan(instructions);
  const before = structuredClone(instructions);
  const message = compileMessage(instructions, payer, blockhash);
  assert.deepEqual(instructions, before);
  assert.deepEqual(message.keys, keys);
  assert.equal(message.numRequiredSignatures, 5);
  assert.equal(message.numReadonlySigned, 2);
  assert.equal(message.numReadonlyUnsigned, 4);
  assert.deepEqual(message.bytes, Uint8Array.from([
    5, 2, 4, 10, ...keys.flatMap(key => [...decodeBase58(key)]), ...blockhash, 6,
    // CreateAccount, InitializeMint with freeze authority, CreateAta
    6, 2, 1, 2, 52, 0, 0, 0, 0,
    1, 0, 0, 0, 0, 0, 0, 0, 82, 0, 0, 0, 0, 0, 0, 0, ...decodeBase58(TOKEN_PROGRAM),
    7, 2, 2, 8, 67, 0, 9, ...bytes(0), 1, ...bytes(170),
    9, 6, 1, 5, 0, 2, 6, 7, 0,
    // MintTo, grant mint authority, revoke freeze authority
    7, 3, 2, 5, 3, 9, 7, 1, 0, 0, 0, 0, 0, 0, 128,
    7, 2, 2, 3, 35, 6, 0, 1, ...bytes(190),
    7, 2, 2, 4, 3, 6, 1, 0,
  ]));
});

function freezePlan(instructions: Instruction[]): void {
  // Typed array contents need separate snapshots.
  for (const ix of instructions) {
    for (const meta of ix.keys) Object.freeze(meta);
    Object.freeze(ix.keys);
    Object.freeze(ix);
  }
  Object.freeze(instructions);
}

test("split privileges survive every instruction order without mutating callers", () => {
  const read = { pubkey: mint, isSigner: false, isWritable: false };
  const sign = { ...read, isSigner: true };
  const write = { ...read, isWritable: true };
  const other = { pubkey: sponsor, isSigner: true, isWritable: true };
  const owner = { pubkey: payer, isSigner: false, isWritable: false };
  const backing = Uint8Array.from({ length: 36 }, (_, i) => i);
  const hash = backing.subarray(2, 34);
  for (const [first, second] of [[sign, write], [write, sign]]) {
    for (const roles of [[read, first, second], [first, read, second], [first, second, read]]) {
      const plan = roles.map((role, i) => ({
        programId: TOKEN_PROGRAM,
        keys: [role, other, owner, role],
        data: backing.subarray(i + 1, i + 3),
      }));
      freezePlan(plan);
      const before = structuredClone({ plan, backing });
      const result = compileMessage(plan, payer, hash);
      assert.deepEqual(result.keys, [payer, mint, sponsor, TOKEN_PROGRAM]);
      assert.deepEqual(result.bytes, Uint8Array.from([
        3, 0, 1, 4, ...bytes(180), ...bytes(140), ...bytes(150), ...decodeBase58(TOKEN_PROGRAM),
        ...bytes(2), 3,
        3, 4, 1, 2, 0, 1, 2, 1, 2,
        3, 4, 1, 2, 0, 1, 2, 2, 3,
        3, 4, 1, 2, 0, 1, 2, 3, 4,
      ]));
      result.bytes.fill(0);
      result.keys.reverse();
      assert.deepEqual({ plan, backing }, before);
    }
  }
});

test("invalid blockhash views and empty plans raise MessageError", () => {
  const plan = [mintTo(mint, destination, authority, 1n)];
  freezePlan(plan);
  const before = structuredClone(plan);
  const storage = new Uint8Array(35).fill(0xff);
  for (const length of [0, 31, 33]) {
    assert.throws(() => compileMessage(plan, payer, storage.subarray(1, 1 + length)), (error: unknown) =>
      error instanceof MessageError && error.message === `recent blockhash must be 32 bytes, got ${length}`);
  }
  assert.deepEqual(plan, before);
  assert.throws(() => compileMessage([], payer, blockhash), MessageError);
});

test("unregistered programs and accounts cannot alias index zero", () => {
  // Change one address between registration and serialization. A compiler must either refuse the
  // unregistered address or snapshot the first read so the compiled message matches ix verbatim.
  const ix = mintTo(mint, destination, authority, 1n);
  const baseline = compileMessage([ix], payer, blockhash);
  let programReads = 0;
  const changingProgram = {
    ...ix,
    get programId() { return programReads++ === 0 ? TOKEN_PROGRAM : ATA_PROGRAM; },
  };
  try {
    const compiled = compileMessage([changingProgram], payer, blockhash);
    assert.deepEqual(compiled, baseline);
  } catch (error: unknown) {
    assert.ok(error instanceof MessageError && error.message === "program id was not registered");
  }

  const replacement = mintTo(successor, destination, authority, 1n);
  let keyListReads = 0;
  const changingAccount = {
    ...ix,
    get keys() { return keyListReads++ === 0 ? ix.keys : replacement.keys; },
  };
  try {
    const compiled = compileMessage([changingAccount], payer, blockhash);
    assert.deepEqual(compiled, baseline);
  } catch (error: unknown) {
    assert.ok(error instanceof MessageError && error.message === "account was not registered: " + successor);
  }
});

test("shortVec keeps every width boundary and rejects overflow before narrowing", () => {
  assert.deepEqual(shortVec(0), Uint8Array.of(0));
  assert.deepEqual(shortVec(127), Uint8Array.of(0x7f));
  assert.deepEqual(shortVec(128), Uint8Array.of(0x80, 0x01));
  assert.deepEqual(shortVec(16_383), Uint8Array.of(0xff, 0x7f));
  assert.deepEqual(shortVec(16_384), Uint8Array.of(0x80, 0x80, 0x01));
  assert.deepEqual(shortVec(65_535), Uint8Array.of(0xff, 0xff, 0x03));
  // Narrowed to 16 bits first, 65,537 would look like one.
  for (const count of [65_536, 65_537, 2 ** 32, 2 ** 32 + 1, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => shortVec(count), tooLong, String(count));
  }
  const invalid: unknown[] = [-1, 0.5, 127.5, NaN, Infinity, -Infinity, "1", Object(1)];
  for (const count of invalid) {
    assert.throws(() => shortVec(count as number), /non-negative integer/, String(count));
  }
});

test("accounts stop at 127 while the other three lengths widen at 128 and stop at 65535", () => {
  // Count limits belong to compilation. Packet size is checked at assembly.
  const signer = (pubkey: string): AccountMeta => ({ pubkey, isSigner: true, isWritable: true });
  const signers = Array.from({ length: 125 }, (_, i) => signer(address(i)));
  const empty = { programId: SYSTEM_PROGRAM, keys: [], data: new Uint8Array() };
  const prefix = Array<Instruction>(126).fill(empty);
  const keys = [...signers, signer(payer), signers[0]];
  const payload = Uint8Array.from({ length: 127 }, (_, i) => 255 - i);
  const last = { ...empty, keys, data: payload.slice() };
  const result = compileMessage([...prefix, last], payer, blockhash);
  assert.deepEqual(result.keys, [payer, ...signers.map(s => s.pubkey), SYSTEM_PROGRAM]);
  assert.deepEqual(result.bytes, Uint8Array.from([
    126, 0, 1, 127, ...bytes(180), ...signers.flatMap((_, i) => [...bytes(i)]), ...new Uint8Array(32),
    ...blockhash, 127, ...prefix.flatMap(() => [126, 0, 0]),
    126, 127, ...signers.map((_, i) => i + 1), 0, 1, 127, ...payload,
  ]));

  // One more of each keeps the same accounts, so only the widened length and its content move.
  const table = [...result.bytes.subarray(0, 4 + 128 * 32)];
  const operands = [...signers.map((_, i) => i + 1), 0, 1];
  const wider = (plan: Instruction[], count: number[], tail: number[]) => {
    freezePlan(plan);
    assert.deepEqual(compileMessage(plan, payer, blockhash).bytes, Uint8Array.from([
      ...table, ...count, ...prefix.flatMap(() => [126, 0, 0]), ...tail,
    ]));
  };
  wider([...prefix, empty, last], [0x80, 1], [126, 0, 0, 126, 127, ...operands, 127, ...payload]);
  wider([...prefix, { ...last, keys: [...keys, signer(payer)] }], [127], [126, 0x80, 1, ...operands, 0, 127, ...payload]);
  wider([...prefix, { ...last, data: new Uint8Array(128) }], [127], [126, 127, ...operands, 0x80, 1, ...new Uint8Array(128)]);

  const accountLimit = { name: "MessageError", message: "a message lists at most 127 accounts, got 128" };
  const overflow = {
    accounts: { plan: [...prefix, { ...last, keys: [...signers, signer(payer), signer(successor)] }], refusal: accountLimit },
    instructions: { plan: Array<Instruction>(65_536).fill(empty), refusal: tooLong },
    operands: { plan: [...prefix, { ...last, keys: Array<AccountMeta>(65_536).fill(signer(payer)) }], refusal: tooLong },
    data: { plan: [...prefix, { ...last, data: new Uint8Array(65_536) }], refusal: tooLong },
  };
  for (const [field, { plan, refusal }] of Object.entries(overflow)) {
    freezePlan(plan);
    const before = structuredClone(plan);
    assert.throws(() => compileMessage(plan, payer, blockhash), refusal, field);
    assert.deepEqual(plan, before, field);
  }
});
