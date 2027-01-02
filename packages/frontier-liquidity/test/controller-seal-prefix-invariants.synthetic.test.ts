import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PublicKey, SPL_TOKEN_PROGRAM, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import {
  timerBuckets, verifyPrefixes, verifySealedProgram, type Binding, type Checkpoint, type Prefix,
} from "../src/controller.synthetic.js";
import {
  summarizeLiquidityTimerBucketAudit, type LiquidityTimerBucketAuditInput,
} from "../src/timer-bucket-audit.js";

const labels = { synthetic: true, profile: "test", cluster: "localnet" } as const;
const refusal = { name: "Error", message: "Incomplete synthetic principal evidence" };
const address = (byte: number) => encodeBase58(Buffer.alloc(32, byte));
const digest = (payload: Uint8Array) => createHash("sha256").update(payload).digest("hex");
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const token = SPL_TOKEN_PROGRAM.toString();
const program = address(1);
const programData = findProgramAddress([decodeBase58(program)], new PublicKey(loader)).address.toString();
const payload = Buffer.from("synthetic controller");
const seal = { ...labels, program, binaryHash: digest(payload) };

function deployment(binary = payload) {
  const executable = Buffer.alloc(36);
  executable.writeUInt32LE(2);
  executable.set(decodeBase58(programData), 4);
  const header = Buffer.alloc(45);
  header.writeUInt32LE(3);
  header[44] = 9; // Reserved even with no upgrade authority.
  return [
    { address: program, owner: loader, executable: true, data: executable },
    { address: programData, owner: loader, executable: false, data: Buffer.concat([header, binary]) },
  ];
}

test("one payload byte seals in either loader account order", () => {
  const byte = Buffer.from([0]);
  const binding = { ...seal, binaryHash: digest(byte) };
  const rows = deployment(byte);
  assert.equal(verifySealedProgram(binding, rows), binding.binaryHash);
  assert.equal(verifySealedProgram(binding, rows.reverse()), binding.binaryHash);
});

test("a bare ProgramData header refuses even the empty payload digest", () => {
  const empty = Buffer.alloc(0);
  assert.throws(() => verifySealedProgram({ ...seal, binaryHash: digest(empty) }, deployment(empty)), refusal);
});

test("the seal binds every payload byte in order", () => {
  const truncated = { ...seal, binaryHash: seal.binaryHash.slice(0, -1) };
  assert.throws(() => verifySealedProgram(truncated, deployment()), refusal);
  for (const binary of [payload.subarray(0, -1), Buffer.from(payload).reverse()]) {
    const rows = deployment(binary);
    const replacement = { ...seal, binaryHash: digest(binary) };
    assert.equal(verifySealedProgram(replacement, rows), replacement.binaryHash);
    assert.throws(() => verifySealedProgram(seal, rows), refusal);
    assert.throws(() => verifySealedProgram(replacement, deployment()), refusal);
  }
});

test("a consistent substitute link cannot redirect the loader PDA", () => {
  const [executable, data] = deployment();
  data.address = address(99);
  executable.data.set(decodeBase58(data.address), 4);
  assert.throws(() => verifySealedProgram(seal, [executable, data]), refusal);
});

test("a truncated executable cannot shadow the genuine program", () => {
  const [executable, data] = deployment();
  const short = { ...executable, data: executable.data.subarray(0, 35) };
  for (const rows of [[short, data], [short, executable, data], [executable, short, data]]) {
    assert.throws(() => verifySealedProgram(seal, rows), refusal);
  }
});

const vaults = [address(9), address(10), address(11)];
const maxU64 = (1n << 64n) - 1n;
const maxU128 = (1n << 128n) - 1n;
const offsets = [90_000n, 89_999n, 0n, 90_001n, 89_999n] as const;

function tokenAccount(address: string, mint: string, owner: string, units: bigint) {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(mint));
  data.set(decodeBase58(owner), 32);
  data.writeBigUInt64LE(units, 64);
  data[108] = 1;
  return { address, owner: token, executable: false, data };
}

// Two replacements and recovery in one slot. Only the index distinguishes the first and last reads.
function history(principal = 109n) {
  const binding: Binding = {
    ...seal, genesis: address(2), state: address(3), principalMint: address(4), feeMint: address(5),
    fees: address(6), intake: address(7), source: address(8), principal, accrued: 0n, initialFeeBalance: 0n,
  };
  const stateKey = decodeBase58(binding.state);
  const custody = findProgramAddress([stateKey], new PublicKey(program));
  const owner = custody.address.toString();
  const receiver = findProgramAddress([Buffer.from("intake"), stateKey], new PublicKey(program)).address.toString();
  const expected: Checkpoint[] = [...vaults, vaults[0]].map(position => ({ position, claimed: 0n }));
  const states = expected.map(({ position }) => {
    const state = Buffer.alloc(288);
    state.writeBigUInt64LE(1n);
    state.writeBigUInt64LE(principal, 16);
    [position, binding.principalMint, binding.fees, binding.feeMint, binding.intake, receiver]
      .forEach((key, index) => state.set(decodeBase58(key), 24 + index * 32));
    state.set([custody.bump, 1, 1, 1], 216);
    state.set(decodeBase58(binding.source), 220);
    state.writeBigUInt64LE(principal * 11n / 100n, 256);
    state.writeBigUInt64LE(90_000n, 264);
    state.writeBigInt64LE(1n, 272);
    return state;
  });
  const prefixes: Prefix[] = expected.map(({ position }, index) => ({
    ...labels, genesis: binding.genesis, slot: 42, index,
    accounts: [
      ...deployment(),
      { address: binding.state, owner: program, executable: false, data: states[index] },
      ...[binding.principalMint, binding.feeMint].map(address => {
        const data = Buffer.alloc(82);
        data.writeBigUInt64LE(address === binding.principalMint ? maxU64 : 0n, 36);
        data[45] = 1;
        return { address, owner: token, executable: false, data };
      }),
      ...vaults.map(vault => tokenAccount(vault, binding.principalMint, owner, vault === position ? principal : 0n)),
      tokenAccount(binding.fees, binding.feeMint, owner, 0n),
      tokenAccount(binding.intake, binding.feeMint, receiver, 0n),
    ],
  }));
  return { input: { binding, expected, prefixes, secondsFromMigration: offsets }, states, owner };
}

function refusedHistory(input: LiquidityTimerBucketAuditInput, index: number) {
  assert.throws(() => verifyPrefixes(input.binding, input.expected, input.prefixes), refusal);
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.deepEqual(summarizeLiquidityTimerBucketAudit(input), report);
  assert.equal(report.verdict, "fail");
  assert.deepEqual(report.custody, {
    gate: "custody-prefixes", verdict: "fail", verifiedCheckpoints: index,
    refusals: [{ code: "custody-refused", index }],
    bindingDigest: null, evidenceSetRef: null, controlSnapshotRef: null, controlSurplus: null,
  });
  return report;
}

test("same-slot recovery preserves every shorter history's commitments", () => {
  const { input: { binding, expected, prefixes } } = history();
  const proof = verifyPrefixes(binding, expected, prefixes);
  assert.deepEqual(proof.positionsOrLpRefs, [...vaults, vaults[0]]);
  assert.notEqual(proof.principalCustodyRefs[0], proof.principalCustodyRefs[3]);
  for (let count = 1; count < prefixes.length; count++) {
    const part = verifyPrefixes(binding, expected.slice(0, count), prefixes.slice(0, count));
    assert.deepEqual(part.principalCustodyRefs, proof.principalCustodyRefs.slice(0, count));
    assert.equal(part.controlSnapshotRef, proof.principalCustodyRefs[count - 1]);
    assert.notEqual(part.evidenceSetRef, proof.evidenceSetRef);
  }
});

test("a missing recovery bank withholds even the verified prefix proof", () => {
  const { input } = history();
  input.prefixes.pop();
  assert.throws(() => verifyPrefixes(input.binding, input.expected, input.prefixes), refusal);
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.equal(report.verdict, "fail");
  assert.equal(report.custody.verifiedCheckpoints, 3);
  assert.deepEqual(report.custody.refusals, [{ code: "checkpoint-count-mismatch", index: null }]);
  assert.equal(report.custody.controlSnapshotRef, null);
});

test("swapping matching bank and checkpoint pairs breaks index order", () => {
  const { input } = history();
  input.prefixes.splice(1, 2, input.prefixes[2], input.prefixes[1]);
  input.expected.splice(1, 2, input.expected[2], input.expected[1]);
  assert.equal(refusedHistory(input, 1).sealed.verdict, "pass");
});

test("renumbered banks still have to match the original positions", () => {
  const { input } = history();
  const [first, second] = input.prefixes.slice(1, 3);
  input.prefixes.splice(1, 2, { ...second, index: 1 }, { ...first, index: 2 });
  assert.equal(refusedHistory(input, 1).sealed.verdict, "pass");
});

test("account order affects only that bank's reference and the evidence set", () => {
  const { input: { binding, expected, prefixes } } = history();
  const before = verifyPrefixes(binding, expected, prefixes);
  // Address lookup accepts either order. The witness binds row order.
  prefixes[2].accounts = [...prefixes[2].accounts].reverse();
  const after = verifyPrefixes(binding, expected, prefixes);
  assert.notEqual(after.evidenceSetRef, before.evidenceSetRef);
  assert.notEqual(after.principalCustodyRefs[2], before.principalCustodyRefs[2]);
  assert.equal(after.controlSnapshotRef, before.controlSnapshotRef);
  assert.deepEqual(after.principalCustodyRefs.slice(0, 2), before.principalCustodyRefs.slice(0, 2));
});

test("two retired vaults can quarantine the remaining mint supply", () => {
  const { input, owner } = history();
  const recovery = input.prefixes[3];
  const remaining = maxU64 - input.binding.principal;
  const fundRetired = (first: bigint, second: bigint) => {
    recovery.accounts = recovery.accounts.map(row => vaults.slice(1).includes(row.address)
      ? tokenAccount(row.address, input.binding.principalMint, owner, row.address === vaults[1] ? first : second) : row);
  };
  fundRetired(remaining - 1n, 1n);
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.equal(report.verdict, "pass");
  assert.deepEqual(report.custody.controlSurplus, { position: 0n, feeReserve: 0n, intake: 0n, retired: remaining });
  assert.equal(report.timer.basis, 109n);
  fundRetired(remaining, 1n);
  refusedHistory(input, 3);
  fundRetired(maxU64, maxU64);
  refusedHistory(input, 3);
});

test("every rounding remainder conserves units through the cliff", () => {
  for (const base of [1n, 1n << 53n, maxU64 - 99n, maxU128 - 99n]) {
    for (let units = base; units < base + 100n; units++) {
      for (const seconds of [0n, 89_999n, 90_000n, 90_001n, 1n << 128n]) {
        const { timed, controllerOnly, restricted } = timerBuckets(units, seconds);
        const context = `${units} units at ${seconds}s`;
        assert.ok(timed >= 0n && controllerOnly >= 0n, context);
        assert.equal(timed + controllerOnly, restricted, context);
        assert.equal(restricted, units, context);
        // A remainder in [0, 100) uniquely determines the floor.
        if (seconds < 90_000n) {
          const remainder = 11n * units - 100n * timed;
          assert.ok(remainder >= 0n && remainder < 100n, context);
        } else {
          assert.equal(timed, 0n, context);
        }
      }
    }
  }
});

test("valid audit rows match direct splits through the u64 ceiling", () => {
  for (const principal of [1n, 10n, 109n, (1n << 53n) + 1n, maxU64]) {
    const { input } = history(principal);
    const report = summarizeLiquidityTimerBucketAudit(input);
    assert.equal(report.verdict, "pass", String(principal));
    assert.equal(report.timer.basis, principal);
    assert.deepEqual(report.timer.schedule, offsets.map(secondsFromMigration => {
      const { timed, controllerOnly, restricted } = timerBuckets(principal, secondsFromMigration);
      return { secondsFromMigration, timed, controllerOnly, restricted };
    }));
  }
});

test("a one-unit principal change refuses even within one rounding bucket", () => {
  const { input } = history();
  input.binding.principal = 108n;
  const report = refusedHistory(input, 0);
  assert.equal(report.sealed.verdict, "pass");
  assert.equal(report.timer.verdict, "pass");
  assert.deepEqual(report.timer.schedule[1], { secondsFromMigration: 89_999n, timed: 11n, controllerOnly: 97n, restricted: 108n });
});

test("stored timer discrepancies fail custody while the schedule stays exact", () => {
  for (const [field, value] of [[256, 10n], [256, 12n], [264, 90_001n]] as const) {
    const { input, states } = history();
    states[2].writeBigUInt64LE(value, field);
    const report = refusedHistory(input, 2);
    assert.equal(report.sealed.verdict, "pass");
    // The audit recomputes splits from the binding. Custody checks the stored amounts.
    assert.equal(report.timer.verdict, "pass");
    assert.deepEqual(report.timer.refusals, []);
    assert.deepEqual(report.timer.schedule.slice(0, 2), [
      { secondsFromMigration: 90_000n, timed: 0n, controllerOnly: 109n, restricted: 109n },
      { secondsFromMigration: 89_999n, timed: 11n, controllerOnly: 98n, restricted: 109n },
    ]);
  }
});

test("independent failures retain every seal and offset refusal in order", () => {
  const { input, states } = history();
  states[1].writeBigUInt64LE(0n, 256);
  for (const index of [2, 3]) {
    const bank = input.prefixes[index];
    bank.accounts = bank.accounts.filter(row => row.address !== programData);
  }
  const report = refusedHistory({ ...input, secondsFromMigration: [-1n, 90_000n, -2n] }, 1);
  assert.deepEqual(report.sealed, {
    gate: "sealed-program", verdict: "fail", sealedPrefixes: 2, deployedSha256: null,
    refusals: [{ code: "program-refused", index: 2 }, { code: "program-refused", index: 3 }],
  });
  assert.deepEqual(report.timer, {
    gate: "timer-buckets", verdict: "fail", basis: 109n,
    refusals: [{ code: "offset-refused", index: 0 }, { code: "offset-refused", index: 2 }],
    schedule: [{ secondsFromMigration: 90_000n, timed: 0n, controllerOnly: 109n, restricted: 109n }],
  });
});

test("invalid bases take precedence over invalid offsets", () => {
  for (const principal of [-1n, 0n, maxU128 + 1n]) {
    assert.throws(() => timerBuckets(principal, 0n), refusal);
    const { input } = history();
    input.binding.principal = principal;
    const report = refusedHistory({ ...input, secondsFromMigration: [-1n, 0n] }, 0);
    assert.deepEqual(report.timer, {
      gate: "timer-buckets", verdict: "fail", basis: principal,
      refusals: [{ code: "basis-refused", index: null }], schedule: [],
    });
  }
});

test("a number principal fails both custody and timer gates", () => {
  const { input } = history();
  input.binding.principal = 109 as unknown as bigint;
  // A positive number reaches mixed bigint arithmetic in verifyPrefixes.
  assert.throws(() => verifyPrefixes(input.binding, input.expected, input.prefixes), TypeError);
  assert.throws(() => timerBuckets(input.binding.principal, 0n), refusal);
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.deepEqual(summarizeLiquidityTimerBucketAudit(input), report);
  assert.equal(report.verdict, "fail");
  assert.deepEqual(report.custody.refusals, [{ code: "custody-refused", index: 0 }]);
  assert.deepEqual(report.timer.refusals, [{ code: "basis-refused", index: null }]);
  assert.deepEqual(report.timer.schedule, []);
});
