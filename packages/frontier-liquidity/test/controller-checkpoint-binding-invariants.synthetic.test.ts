import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PublicKey, SPL_TOKEN_PROGRAM, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import {
  timerBuckets, verifyPrefixes, verifySealedProgram, type Account, type Binding, type Checkpoint, type Prefix,
} from "../src/controller.synthetic.js";

const labels = { synthetic: true, profile: "test", cluster: "localnet" } as const;
const refusal = { name: "Error", message: "Incomplete synthetic principal evidence" };
const address = (tag: number) => encodeBase58(Buffer.alloc(32, tag));
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const token = SPL_TOKEN_PROGRAM.toString();
const payload = Buffer.from("synthetic checkpoint controller");
const half = 1n << 63n;
const binding: Binding = {
  ...labels, program: address(1), binaryHash: digest(payload), genesis: address(2), state: address(3),
  principalMint: address(4), feeMint: address(5), fees: address(6), intake: address(7), source: address(8),
  // Leave one unit of supply for the intake surplus.
  principal: 101n, accrued: 2n * half - 4n, initialFeeBalance: 2n * half - 2n,
};

function deployment(program: string): [Account, Account] {
  const programData = findProgramAddress([decodeBase58(program)], new PublicKey(loader)).address.toString();
  const executable = Buffer.concat([Buffer.of(2, 0, 0, 0), decodeBase58(programData)]);
  const data = Buffer.concat([Buffer.alloc(45), payload]);
  data.writeUInt32LE(3);
  return [
    { address: program, owner: loader, executable: true, data: executable },
    { address: programData, owner: loader, executable: false, data },
  ];
}

test("verifySealedProgram distinguishes identical binaries at different addresses", () => {
  const other = { ...binding, program: address(10) };
  for (const [own, foreign] of [[binding, other], [other, binding]]) {
    const accounts = deployment(own.program);
    assert.equal(verifySealedProgram(own, accounts), binding.binaryHash);
    assert.throws(() => verifySealedProgram(foreign, accounts), refusal, "wrong program");
    const binaryHash = digest(Buffer.concat([payload, Buffer.of(0)]));
    assert.throws(() => verifySealedProgram({ ...own, binaryHash }, accounts), refusal, "wrong digest");
  }
});

test("verifySealedProgram requires every label and both loader account roles", () => {
  const accounts = deployment(binding.program);
  assert.equal(verifySealedProgram(binding, accounts), binding.binaryHash);
  for (const change of [{ synthetic: false }, { profile: "localnet" }, { cluster: "devnet" }]) {
    const invalid = { ...binding, ...change } as Binding;
    assert.throws(() => verifySealedProgram(invalid, accounts), refusal, JSON.stringify(change));
  }
  for (const row of accounts) {
    for (const change of [{ address: address(11) }, { owner: token }, { executable: !row.executable }]) {
      const changed = accounts.map(account => account === row ? { ...row, ...change } : account);
      assert.throws(() => verifySealedProgram(binding, changed), refusal, `${row.address} ${JSON.stringify(change)}`);
    }
  }
  const [program, data] = accounts;
  const unsealed = Buffer.from(data.data);
  unsealed[12] = 1;
  assert.throws(() => verifySealedProgram(binding, [program, { ...data, data: unsealed }]), refusal);
});

const position = address(9);
const programId = new PublicKey(binding.program);
const stateKey = decodeBase58(binding.state);
const custody = findProgramAddress([stateKey], programId);
const owner = custody.address.toString();
const receiver = findProgramAddress([Buffer.from("intake"), stateKey], programId).address.toString();

function balance(address: string, mint: string, authority: string, units: bigint): Account {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(mint));
  data.set(decodeBase58(authority), 32);
  data.writeBigUInt64LE(units, 64);
  data[108] = 1;
  return { address, owner: token, executable: false, data };
}

// Supply the three observed balances independently of the expected claim.
function bank(index: number, slot: number, amounts: { remaining: bigint; reserve: bigint; intake: bigint }): Prefix {
  const b = binding;
  const state = Buffer.alloc(288);
  state.writeBigUInt64LE(1n);
  state.writeBigUInt64LE(amounts.remaining, 8);
  state.writeBigUInt64LE(b.principal, 16);
  [position, b.principalMint, b.fees, b.feeMint, b.intake, receiver]
    .forEach((key, i) => state.set(decodeBase58(key), 24 + 32 * i));
  state.set([custody.bump, 1, 1, 1], 216);
  state.set(decodeBase58(b.source), 220);
  state.writeBigUInt64LE(11n, 256);
  state.writeBigUInt64LE(90_000n, 264);
  state.writeBigInt64LE(1n, 272);
  state.writeBigUInt64LE(b.accrued, 280);
  const mint = Buffer.alloc(82);
  mint.writeBigUInt64LE(2n * half - 1n, 36);
  mint[45] = 1;
  return {
    ...labels, index, slot, genesis: b.genesis,
    accounts: [
      ...deployment(b.program),
      { address: b.state, owner: b.program, executable: false, data: state },
      ...[b.principalMint, b.feeMint].map(address => ({ address, owner: token, executable: false, data: Buffer.from(mint) })),
      balance(position, b.principalMint, owner, b.principal),
      balance(b.fees, b.feeMint, owner, amounts.reserve),
      balance(b.intake, b.feeMint, receiver, amounts.intake),
    ],
  };
}

// The two middle claims round to the same Number. Two units remain outside the lot.
const lastSlot = Number.MAX_SAFE_INTEGER;
const middle = { remaining: half - 4n, reserve: half - 2n, intake: half };
const opening = bank(0, 0, { remaining: binding.accrued, reserve: binding.initialFeeBalance, intake: 0n });
const first = bank(1, lastSlot - 1, middle);
const second = bank(2, lastSlot - 1, { remaining: half - 5n, reserve: half - 3n, intake: half + 1n });
const settled = bank(3, lastSlot, { remaining: 0n, reserve: 2n, intake: binding.accrued });
const prefixes = [opening, first, second, settled];
const expected: Checkpoint[] = [0n, half, half + 1n, binding.accrued].map(claimed => ({ position, claimed }));
const noSurplus = { position: 0n, feeReserve: 0n, intake: 0n, retired: 0n };

test("verifyPrefixes requires contiguous indices and one bank per checkpoint", () => {
  const proof = verifyPrefixes(binding, expected, prefixes);
  assert.deepEqual(proof.quarantinedSurplus, expected.map(() => noSurplus));
  assert.equal(proof.principalCustodyRefs.length, expected.length);
  assert.equal(proof.controlSnapshotRef, proof.principalCustodyRefs[3]);
  const cases: [string, Prefix[]][] = [
    ["swapped indices", [opening, { ...first, index: 2 }, { ...second, index: 1 }, settled]],
    ["duplicate index", [opening, first, { ...second, index: 1 }, settled]],
    ["missing bank", prefixes.slice(0, -1)],
    ["extra bank", [...prefixes, { ...settled, index: 4 }]],
    ["foreign genesis", [opening, first, { ...second, genesis: address(12) }, settled]],
    ["negative slot", [{ ...opening, slot: -1 }, first, second, settled]],
    ["fractional slot", [{ ...opening, slot: 0.5 }, first, second, settled]],
    ["regressed slot", [opening, first, { ...second, slot: first.slot - 1 }, settled]],
    ["unsafe slot", [opening, first, second, { ...settled, slot: lastSlot + 1 }]],
  ];
  for (const [reason, banks] of cases) assert.throws(() => verifyPrefixes(binding, expected, banks), refusal, reason);
});

test("verifyPrefixes permits equal claims but rejects one unit of regression", () => {
  const lateStart = prefixes.slice(1).map((prefix, index) => ({ ...prefix, index }));
  assert.throws(() => verifyPrefixes(binding, expected.slice(1), lateStart), refusal, "nonzero opening claim");
  const repeated = [opening, first, { ...first, index: 2 }, settled];
  const plateau = [expected[0], expected[1], expected[1], expected[3]];
  assert.deepEqual(verifyPrefixes(binding, plateau, repeated).quarantinedSurplus, plateau.map(() => noSurplus));
  // Keep each bank matched to its checkpoint and restore index order.
  const backwards = [opening, { ...second, index: 1 }, { ...first, index: 2 }, settled];
  const regressed = [expected[0], expected[2], expected[1], expected[3]];
  assert.throws(() => verifyPrefixes(binding, regressed, backwards), refusal);
});

test("verifyPrefixes binds each claim even with surplus in custody", () => {
  // Both claims fit the same token balances. Only the remaining allowance distinguishes them.
  const funded = bank(1, first.slot, { ...middle, intake: half + 1n });
  const banks = [opening, funded, second, settled];
  assert.deepEqual(verifyPrefixes(binding, expected, banks).quarantinedSurplus[1], { ...noSurplus, intake: 1n });
  const overflow = bank(1, first.slot, { ...middle, intake: half + 2n });
  assert.throws(() => verifyPrefixes(binding, expected, [opening, overflow, second, settled]), refusal);
  const overstated = [expected[0], expected[2], expected[2], expected[3]];
  assert.throws(() => verifyPrefixes(binding, overstated, banks), refusal);
  for (const delta of [-1n, 1n]) {
    // Keep the combined balance exact while leaving one account short.
    const shifted = bank(1, first.slot, { ...middle, reserve: middle.reserve - delta, intake: middle.intake + delta });
    assert.throws(() => verifyPrefixes(binding, expected, [opening, shifted, second, settled]), refusal, String(delta));
  }
});

test("timerBuckets transfers exactly the timed share at second 90000", () => {
  const lots = (1n << 121n) + 1n;
  const max = (1n << 128n) - 1n;
  const huge = 1n << 1024n;
  // Each complete hundred contributes eleven units. At u128 max the remaining 55 contribute six.
  const cases = [
    [1n, 0n], [9n, 0n], [10n, 1n],
    [100n * lots - 1n, 11n * lots - 1n], [100n * lots, 11n * lots], [100n * lots + 1n, 11n * lots],
    [max, 11n * (max / 100n) + 6n],
  ];
  for (const [units, share] of cases) {
    const check = (seconds: bigint, timed: bigint) => {
      const split = timerBuckets(units, seconds);
      const context = `${units} units at ${seconds}s`;
      assert.deepEqual(split, { synthetic: true, profile: "test", timed, controllerOnly: units - timed, restricted: units }, context);
      assert.ok(split.timed >= 0n && split.controllerOnly >= 0n, context);
      assert.equal(split.timed + split.controllerOnly, units, context);
    };
    for (const seconds of [0n, 1n, 89_999n]) check(seconds, share);
    for (const seconds of [90_000n, 90_001n, (1n << 64n) + 1n, huge, huge + 89_999n]) check(seconds, 0n);
  }
  assert.throws(() => timerBuckets(max, -1n), refusal);
  assert.throws(() => timerBuckets(0n, 0n), refusal);
  assert.throws(() => timerBuckets(max + 1n, 90_000n), refusal);
});
