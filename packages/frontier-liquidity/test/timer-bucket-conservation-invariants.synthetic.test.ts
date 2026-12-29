import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PublicKey, SPL_TOKEN_PROGRAM, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import {
  timerBuckets, verifyPrefixes, verifySealedProgram, type Account, type Binding, type Checkpoint, type Prefix,
} from "../src/controller.synthetic.js";
import {
  summarizeLiquidityTimerBucketAudit, type LiquidityAuditRefusal, type LiquidityAuditRefusalCode,
  type LiquidityTimerBucketAuditInput,
} from "../src/timer-bucket-audit.js";

const labels = { synthetic: true, profile: "test", cluster: "localnet" } as const;
const address = (tag: number) => encodeBase58(Buffer.alloc(32, tag));
const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const token = SPL_TOKEN_PROGRAM.toString();
const program = address(1), state = address(2);
const programData = findProgramAddress([decodeBase58(program)], new PublicKey(loader)).address.toString();
const custody = findProgramAddress([decodeBase58(state)], new PublicKey(program));
const receiver = findProgramAddress([Buffer.from("intake"), decodeBase58(state)], new PublicKey(program)).address.toString();
const payload = Buffer.from("synthetic timer controller");
const cliff = 90_000n;
const max64 = (1n << 64n) - 1n, max128 = (1n << 128n) - 1n;
const offsets = [0n, 1n, cliff - 1n, cliff, cliff + 1n, 1n << 128n];
const rejection = { name: "Error", message: "Incomplete synthetic principal evidence" };
const refusal = (code: LiquidityAuditRefusalCode, index: number | null = null) => ({ code, index });

function mint(supply: bigint) {
  const data = Buffer.alloc(82);
  data.writeBigUInt64LE(supply, 36);
  data[45] = 1;
  return data;
}

function balance(mintAddress: string, owner: string, units: bigint) {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(mintAddress));
  data.set(decodeBase58(owner), 32);
  data.writeBigUInt64LE(units, 64);
  data[108] = 1;
  return data;
}

// Three same-slot snapshots isolate checkpoint order from slot monotonicity.
// Each replacement moves the entire principal. No fees accrue.
function evidence(principal = 1n << 53n, binary = payload) {
  const binding: Binding = {
    ...labels, program, state, binaryHash: digest(binary), genesis: address(3),
    principalMint: address(4), feeMint: address(5), fees: address(6), intake: address(7), source: address(8),
    principal, accrued: 0n, initialFeeBalance: 0n,
  };
  const expected: Checkpoint[] = [9, 10, 11].map(tag => ({ position: address(tag), claimed: 0n }));
  const prefixes: Prefix[] = expected.map(({ position }, index) => {
    const executable = Buffer.concat([Buffer.from([2, 0, 0, 0]), decodeBase58(programData)]);
    const deployed = Buffer.concat([Buffer.alloc(45), binary]);
    deployed.writeUInt32LE(3);
    const data = Buffer.alloc(288);
    data.writeBigUInt64LE(1n);
    data.writeBigUInt64LE(principal, 16);
    [position, binding.principalMint, binding.fees, binding.feeMint, binding.intake, receiver]
      .forEach((value, i) => data.set(decodeBase58(value), 24 + 32 * i));
    data.set([custody.bump, 1, 1, 1], 216);
    data.set(decodeBase58(binding.source), 220);
    data.writeBigUInt64LE((principal / 100n) * 11n + (principal % 100n) * 11n / 100n, 256);
    data.writeBigUInt64LE(cliff, 264);
    data.writeBigInt64LE(1n, 272);
    const owner = custody.address.toString();
    const rows: [string, string, Buffer][] = [
      [program, loader, executable], [programData, loader, deployed], [state, program, data],
      [binding.principalMint, token, mint(max64)], [binding.feeMint, token, mint(0n)],
      [binding.fees, token, balance(binding.feeMint, owner, 0n)],
      [binding.intake, token, balance(binding.feeMint, receiver, 0n)],
    ];
    for (const vault of expected) {
      rows.push([vault.position, token, balance(binding.principalMint, owner, vault.position === position ? principal : 0n)]);
    }
    const accounts: Account[] = rows.map(([address, owner, data]) => ({ address, owner, data, executable: address === program }));
    return { ...labels, genesis: binding.genesis, slot: 42, index, accounts };
  });
  return { binding, expected, prefixes, secondsFromMigration: [...offsets] } satisfies LiquidityTimerBucketAuditInput;
}

function account(prefix: Prefix, address: string) {
  const row = prefix.accounts.find(a => a.address === address);
  assert.ok(row, address);
  return row;
}

function checkedSchedule(basis: bigint) {
  return offsets.map(secondsFromMigration => {
    const { timed, controllerOnly, restricted } = timerBuckets(basis, secondsFromMigration);
    const context = `basis=${basis}, seconds=${secondsFromMigration}`;
    assert.ok(timed >= 0n && controllerOnly >= 0n, context);
    assert.equal(timed + controllerOnly, basis, context);
    assert.equal(restricted, basis, context);
    // Bound the rounding error independently of the controller's division.
    const remainder = (secondsFromMigration < cliff ? 11n * basis : 0n) - 100n * timed;
    assert.ok(remainder >= 0n && remainder < 100n, context);
    return { secondsFromMigration, timed, controllerOnly, restricted };
  });
}

test("the split conserves every rounding residue across integer boundaries", () => {
  for (let i = 0n; i < 100n; i++) {
    for (const basis of [1n + i, (1n << 53n) + i, max64 - i, max128 - i]) checkedSchedule(basis);
  }
});

test("sealed u64 histories reproduce every controller bucket across the cliff", () => {
  const bases = [1n, max64];
  for (const bits of [8n, 32n, 53n, 63n]) {
    const power = 1n << bits;
    bases.push(power - 1n, power, power + 1n);
  }
  for (const basis of bases) {
    const report = summarizeLiquidityTimerBucketAudit(evidence(basis));
    assert.equal(report.verdict, "pass", String(basis));
    assert.deepEqual(report.timer, {
      gate: "timer-buckets", verdict: "pass", refusals: [], basis, schedule: checkedSchedule(basis),
    });
  }
});

test("u128 schedules stay exact beyond the SPL custody limit", () => {
  for (const basis of [max64 + 1n, (1n << 96n) + 99n, max128]) {
    const input = evidence(max64);
    input.binding.principal = basis;
    const report = summarizeLiquidityTimerBucketAudit(input);
    assert.equal(report.verdict, "fail");
    assert.deepEqual(report.custody.refusals, [refusal("custody-refused", 0)]);
    assert.equal(report.timer.verdict, "pass");
    assert.equal(report.timer.basis, basis);
    assert.deepEqual(report.timer.schedule, checkedSchedule(basis));
  }
});

test("a surplus crossing a rounding boundary creates no timed unit", () => {
  const input = evidence(109n);
  const last = input.prefixes[2];
  const vault = account(last, input.expected[2].position);
  vault.data = balance(input.binding.principalMint, custody.address.toString(), 110n);
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.equal(report.verdict, "pass");
  assert.equal(report.custody.controlSurplus?.position, 1n);
  assert.deepEqual(report.timer.schedule, checkedSchedule(109n));
});

test("zero and coercible principals cannot mint a schedule", () => {
  for (const invalid of [0n, -1n, max128 + 1n, 100, "100", null]) {
    const input = evidence(100n);
    input.binding.principal = invalid as bigint;
    assert.throws(() => timerBuckets(input.binding.principal, 0n), rejection);
    const report = summarizeLiquidityTimerBucketAudit(input);
    assert.equal(report.verdict, "fail");
    assert.deepEqual(report.timer.refusals, [refusal("basis-refused")]);
    assert.deepEqual(report.timer.schedule, []);
  }
});

test("a missing offset between valid buckets must refuse by index", {
  todo: "F7 sparse offsets silently pass via forEach, packages/frontier-liquidity/src/timer-bucket-audit.ts:127",
}, () => {
  const input = evidence();
  delete input.secondsFromMigration[2];
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.deepEqual([report.verdict, report.timer.verdict, report.timer.refusals],
    ["fail", "fail", [refusal("offset-refused", 2)]]);
});

test("distinct sealed binaries verify only against their own bindings", () => {
  const original = evidence();
  const alternate = evidence(original.binding.principal, Buffer.from(payload).reverse());
  for (const [own, other] of [[original, alternate], [alternate, original]]) {
    const { binding, expected, prefixes } = own;
    for (const prefix of prefixes) assert.equal(verifySealedProgram(binding, prefix.accounts), binding.binaryHash);
    const proof = verifyPrefixes(binding, expected, prefixes);
    assert.deepEqual(proof.positionsOrLpRefs, expected.map(step => step.position));
    assert.deepEqual(verifyPrefixes(binding, expected, prefixes), proof);
    refused({ ...own, binding: other.binding }, 0, [refusal("custody-refused", 0)], [0, 1, 2]);
  }
});

// Check direct verification and audit attribution on identical evidence.
function refused(input: LiquidityTimerBucketAuditInput, verified: number,
  refusals: LiquidityAuditRefusal[], badSeals: number[] = []) {
  const { binding, expected, prefixes } = input;
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const i of badSeals) assert.throws(() => verifySealedProgram(binding, prefixes[i].accounts), rejection);
    assert.throws(() => verifyPrefixes(binding, expected, prefixes), rejection);
  }
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.deepEqual(summarizeLiquidityTimerBucketAudit(input), report);
  assert.equal(report.verdict, "fail");
  assert.equal(report.timer.verdict, "pass");
  assert.deepEqual(report.timer.schedule, checkedSchedule(binding.principal));
  assert.deepEqual(report.custody, {
    gate: "custody-prefixes", verdict: "fail", refusals, verifiedCheckpoints: verified,
    bindingDigest: null, evidenceSetRef: null, controlSnapshotRef: null, controlSurplus: null,
  });
  assert.deepEqual(report.sealed, {
    gate: "sealed-program", verdict: badSeals.length ? "fail" : "pass",
    refusals: badSeals.map(i => refusal("program-refused", i)),
    sealedPrefixes: prefixes.length - badSeals.length, deployedSha256: badSeals.length ? null : binding.binaryHash,
  });
}

// Custody pins the stored timer words and prefix order.
// The audit derives its schedule from caller-selected offsets, including repeats.
test("a one-unit increase or decrease in stored timed principal refuses", () => {
  for (const delta of [-1n, 1n]) {
    const input = evidence(max64);
    const row = account(input.prefixes[1], state);
    const data = Buffer.from(row.data);
    data.writeBigUInt64LE(data.readBigUInt64LE(256) + delta, 256);
    row.data = data;
    refused(input, 1, [refusal("custody-refused", 1)]);
  }
});

test("swapped timer words refuse despite unchanged state length", () => {
  const input = evidence();
  const row = account(input.prefixes[2], state);
  const data = row.data;
  row.data = Buffer.concat([data.subarray(0, 256), data.subarray(264, 272), data.subarray(256, 264), data.subarray(272)]);
  refused(input, 2, [refusal("custody-refused", 2)]);
});

test("dropping or duplicating the stored timed amount refuses", () => {
  for (const copies of [0, 2]) {
    const input = evidence();
    const row = account(input.prefixes[0], state);
    const data = row.data;
    const timed = data.subarray(256, 264);
    const words = copies === 0 ? [] : [timed, timed];
    row.data = Buffer.concat([data.subarray(0, 256), ...words, data.subarray(264)]);
    refused(input, 0, [refusal("custody-refused", 0)]);
  }
});

test("understating principal refuses despite unchanged timed units and sufficient custody", () => {
  const input = evidence((1n << 53n) + 1n);
  input.binding.principal -= 1n;
  refused(input, 0, [refusal("custody-refused", 0)]);
});

test("truncated, extended, wrong and reordered digests refuse every seal", () => {
  const hash = digest(payload);
  for (const binaryHash of [hash.slice(0, -2), hash + "00", digest(Buffer.from("other")), hash.slice(2) + hash.slice(0, 2)]) {
    const input = evidence();
    input.binding.binaryHash = binaryHash;
    refused(input, 0, [refusal("custody-refused", 0)], [0, 1, 2]);
  }
});

test("truncating, appending or reversing deployed bytes invalidates just that seal", () => {
  for (const bytes of [payload.subarray(0, -1), Buffer.concat([payload, Buffer.of(0)]), Buffer.from(payload).reverse()]) {
    const input = evidence();
    const row = account(input.prefixes[1], programData);
    row.data = Buffer.concat([row.data.subarray(0, 45), bytes]);
    refused(input, 1, [refusal("custody-refused", 1)], [1]);
  }
});

test("a matching empty digest cannot seal header-only ProgramData", () => {
  const input = evidence(100n, Buffer.alloc(0));
  refused(input, 0, [refusal("custody-refused", 0)], [0, 1, 2]);
});

test("dropping the final prefix withholds the otherwise valid control snapshot", () => {
  const input = evidence();
  input.prefixes.pop();
  refused(input, 2, [refusal("checkpoint-count-mismatch")]);
});

test("a replay appended after the complete history still refuses", () => {
  const input = evidence();
  input.prefixes.push({ ...input.prefixes[2], index: 3 });
  refused(input, 3, [refusal("checkpoint-count-mismatch")]);
});

test("a duplicated middle snapshot cannot cover a missing replacement", () => {
  const input = evidence();
  input.prefixes[2] = { ...input.prefixes[1], index: 2 };
  refused(input, 2, [refusal("custody-refused", 2)]);
});

test("swapping matched checkpoint pairs still violates sealed prefix indices", () => {
  const input = evidence();
  input.expected.reverse();
  input.prefixes.reverse();
  refused(input, 0, [refusal("custody-refused", 0)]);
});

test("reindexing reordered same-slot prefixes cannot repair their checkpoint bindings", () => {
  const input = evidence();
  const [first, second, third] = input.prefixes;
  input.prefixes = [first, { ...third, index: 1 }, { ...second, index: 2 }];
  refused(input, 1, [refusal("custody-refused", 1)]);
});
