import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PublicKey, SPL_TOKEN_PROGRAM, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import { timerBuckets, type Binding } from "../src/controller.synthetic.js";
import {
  auditTimer, summarizeLiquidityTimerBucketAudit, type LiquidityAuditRefusalCode,
  type LiquidityTimerBucketAuditInput, type LiquidityTimerSplit, type TimerSplitter,
} from "../src/timer-bucket-audit.js";

const cliff = 90_000n;
// Narrowing this duration to a machine word would put it before the cliff.
const far = (1n << 1024n) + cliff - 1n;
const refusal = (code: LiquidityAuditRefusalCode, index: number | null) => ({ code, index });
const row = (basis: bigint, secondsFromMigration: bigint, timed: bigint): LiquidityTimerSplit =>
  ({ secondsFromMigration, timed, controllerOnly: basis - timed, restricted: basis });

test("opposite one-unit errors cannot cancel across queries", () => {
  const lots = 1n << 120n;
  const basis = 100n * lots + 9n;
  const offsets = Object.freeze([0n, 1n, 2n, cliff]);
  // Either the shares disagree with restricted, or both misstate the basis.
  for (const changeRestricted of [false, true]) {
    const splitter: TimerSplitter = (units, seconds) => {
      const split = timerBuckets(units, seconds);
      const delta = seconds === 1n ? -1n : seconds === 2n ? 1n : 0n;
      return { ...split, controllerOnly: split.controllerOnly + delta,
        restricted: changeRestricted ? units + delta : units };
    };
    assert.deepEqual(auditTimer(basis, offsets, splitter), {
      gate: "timer-buckets", verdict: "fail", basis,
      refusals: [refusal("split-mismatch", 1), refusal("split-mismatch", 2)],
      schedule: [row(basis, 0n, 11n * lots), row(basis, cliff, 0n)],
    }, changeRestricted ? "forged total" : "incorrect sum");
  }
});

test("negative shares refuse even when the total balances", () => {
  const splitter: TimerSplitter = (units, seconds) => {
    if (seconds === 1n) return { timed: units + 1n, controllerOnly: -1n, restricted: units };
    if (seconds === cliff) return { timed: -1n, controllerOnly: units + 1n, restricted: units };
    return timerBuckets(units, seconds);
  };
  const offsets = Object.freeze([1n, cliff - 1n, cliff, far]);
  assert.deepEqual(auditTimer(10n, offsets, splitter), {
    gate: "timer-buckets", verdict: "fail", basis: 10n,
    refusals: [refusal("split-mismatch", 0), refusal("split-mismatch", 2)],
    schedule: [row(10n, cliff - 1n, 1n), row(10n, far, 0n)],
  });
});

test("a balanced timer cannot dip early or restart after release", () => {
  const offsets = Object.freeze([0n, 1n, cliff - 1n, cliff, cliff + 1n, far, far + 1n]);
  const splitter: TimerSplitter = (units, seconds) => {
    const split = timerBuckets(units, seconds);
    if (seconds === 1n) return { ...split, timed: 10n, controllerOnly: 90n };
    if (seconds === far) return { ...split, timed: 1n, controllerOnly: 99n };
    return split;
  };
  assert.deepEqual(auditTimer(100n, offsets, splitter), {
    gate: "timer-buckets", verdict: "fail", basis: 100n,
    refusals: [refusal("split-mismatch", 1), refusal("split-mismatch", 5)],
    schedule: [row(100n, 0n, 11n), row(100n, cliff - 1n, 11n), row(100n, cliff, 0n),
      row(100n, cliff + 1n, 0n), row(100n, far + 1n, 0n)],
  });
});

test("the basis probe cannot vouch for later zero queries", () => {
  const offsets = Object.freeze([0n, cliff, 0n, 0n]);
  let zeros = 0;
  const splitter: TimerSplitter = (units, seconds) => {
    if (seconds === 0n) {
      zeros++;
      if (zeros === 2) throw Error("synthetic offset failure");
      if (zeros === 3) return { timed: 0n, controllerOnly: units, restricted: units };
    }
    return timerBuckets(units, seconds);
  };
  assert.deepEqual(auditTimer(100n, offsets, splitter), {
    gate: "timer-buckets", verdict: "fail", basis: 100n,
    refusals: [refusal("offset-refused", 0), refusal("split-mismatch", 2)],
    schedule: [row(100n, cliff, 0n), row(100n, 0n, 11n)],
  });
});

test("timerBuckets conserves dust and moves timed units only at the cliff", () => {
  const offsets = Object.freeze([0n, cliff - 1n, cliff, cliff + 1n, far, far + 1n]);
  // Nine extra units leave 99 hundredths. The tenth adds exactly one timed unit.
  for (const lots of [0n, 1n << 57n, 1n << 121n]) {
    for (const extra of [9n, 10n]) {
      const basis = 100n * lots + extra;
      const timed = 11n * lots + (extra === 10n ? 1n : 0n);
      const timer = auditTimer(basis, offsets, timerBuckets);
      assert.deepEqual(timer, {
        gate: "timer-buckets", verdict: "pass", basis, refusals: [],
        schedule: [row(basis, 0n, timed), row(basis, cliff - 1n, timed), row(basis, cliff, 0n),
          row(basis, cliff + 1n, 0n), row(basis, far, 0n), row(basis, far + 1n, 0n)],
      });
      for (const split of timer.schedule) assert.equal(split.timed + split.controllerOnly, basis);
    }
  }
});

// One sealed SPL checkpoint keeps the summary's other gates independently verifiable.
const sealedBasis = 100n * (1n << 57n) + 9n;
const sealedTimed = 11n * (1n << 57n);

function evidence(secondsFromMigration: readonly bigint[]): LiquidityTimerBucketAuditInput {
  const labels = { synthetic: true, profile: "test", cluster: "localnet" } as const;
  const address = (tag: number) => encodeBase58(Buffer.alloc(32, tag));
  const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
  const token = SPL_TOKEN_PROGRAM.toString();
  const program = address(1), state = address(2), position = address(3);
  const programData = findProgramAddress([decodeBase58(program)], new PublicKey(loader)).address.toString();
  const custody = findProgramAddress([decodeBase58(state)], new PublicKey(program));
  const receiver = findProgramAddress([Buffer.from("intake"), decodeBase58(state)], new PublicKey(program)).address.toString();
  const payload = Buffer.from("synthetic timer refusal fixture");
  const binding: Binding = {
    ...labels, program, state, binaryHash: createHash("sha256").update(payload).digest("hex"), genesis: address(4),
    principalMint: address(5), feeMint: address(6), fees: address(7), intake: address(8), source: address(9),
    principal: sealedBasis, accrued: 0n, initialFeeBalance: 0n,
  };
  const deployed = Buffer.concat([Buffer.alloc(45), payload]);
  deployed.writeUInt32LE(3);
  const data = Buffer.alloc(288);
  data.writeBigUInt64LE(1n);
  data.writeBigUInt64LE(sealedBasis, 16);
  [position, binding.principalMint, binding.fees, binding.feeMint, binding.intake, receiver]
    .forEach((key, index) => data.set(decodeBase58(key), 24 + 32 * index));
  data.set([custody.bump, 1, 1, 1], 216);
  data.set(decodeBase58(binding.source), 220);
  data.writeBigUInt64LE(sealedTimed, 256);
  data.writeBigUInt64LE(cliff, 264);
  data.writeBigInt64LE(1n, 272);
  const mint = Buffer.alloc(82);
  mint.writeBigUInt64LE(sealedBasis, 36);
  mint[45] = 1;
  function balance(asset: string, owner: string, units: bigint) {
    const bytes = Buffer.alloc(165);
    bytes.set(decodeBase58(asset));
    bytes.set(decodeBase58(owner), 32);
    bytes.writeBigUInt64LE(units, 64);
    bytes[108] = 1;
    return bytes;
  }
  const owner = custody.address.toString();
  const rows: [string, string, Buffer][] = [
    [program, loader, Buffer.concat([Buffer.from([2, 0, 0, 0]), decodeBase58(programData)])],
    [programData, loader, deployed], [state, program, data],
    [binding.principalMint, token, mint], [binding.feeMint, token, mint],
    [position, token, balance(binding.principalMint, owner, sealedBasis)],
    [binding.fees, token, balance(binding.feeMint, owner, 0n)],
    [binding.intake, token, balance(binding.feeMint, receiver, 0n)],
  ];
  const accounts = Object.freeze(rows.map(([address, owner, data]) => ({ address, owner, data, executable: address === program })));
  return { binding, secondsFromMigration, expected: Object.freeze([{ position, claimed: 0n }]),
    prefixes: Object.freeze([{ ...labels, genesis: binding.genesis, slot: 1, index: 0, accounts }]) };
}

test("invalid principals refuse once before any offset is evaluated", () => {
  const offsets = Object.freeze([-far, 0n, cliff, far, -far]);
  const input = evidence(offsets);
  for (const principal of [-1n, 0n, 1n << 128n]) {
    const calls: bigint[] = [];
    const probe: TimerSplitter = (units, seconds) => {
      calls.push(seconds);
      return timerBuckets(units, seconds);
    };
    const expected = { gate: "timer-buckets", verdict: "fail", basis: principal,
      refusals: [refusal("basis-refused", null)], schedule: [] };
    assert.deepEqual(auditTimer(principal, offsets, probe), expected);
    assert.deepEqual(calls, [0n]);
    const invalid = { ...input, binding: { ...input.binding, principal } };
    const report = summarizeLiquidityTimerBucketAudit(invalid);
    assert.deepEqual(summarizeLiquidityTimerBucketAudit(invalid), report);
    assert.equal(report.verdict, "fail");
    assert.equal(report.sealed.verdict, "pass");
    assert.deepEqual(report.custody.refusals, [refusal("custody-refused", 0)]);
    assert.deepEqual(report.timer, expected);
  }
});

test("the summary preserves repeated queries and indexes extreme negatives", () => {
  const basis = sealedBasis;
  const valid = Object.freeze([far + 1n, cliff, cliff - 1n, far, 0n, cliff, 0n]);
  const mixed = Object.freeze([far + 1n, -far, cliff, cliff - 1n, far, -far, 0n, cliff, 0n, -1n]);
  const schedule = [row(basis, far + 1n, 0n), row(basis, cliff, 0n), row(basis, cliff - 1n, sealedTimed),
    row(basis, far, 0n), row(basis, 0n, sealedTimed), row(basis, cliff, 0n), row(basis, 0n, sealedTimed)];
  for (const [offsets, verdict, refused] of [[valid, "pass", []], [mixed, "fail", [1, 5, 9]]] as const) {
    const input = evidence(offsets);
    const report = summarizeLiquidityTimerBucketAudit(input);
    assert.deepEqual(summarizeLiquidityTimerBucketAudit(input), report);
    assert.equal(report.sealed.verdict, "pass");
    assert.equal(report.custody.verdict, "pass");
    const refusals = refused.map(index => refusal("offset-refused", index));
    assert.equal(report.verdict, verdict);
    assert.deepEqual(report.timer, { gate: "timer-buckets", verdict, basis, refusals, schedule });
    assert.deepEqual(auditTimer(basis, offsets, timerBuckets), report.timer);
  }
});

test("caller evidence cannot override the summary splitter", () => {
  // Only auditTimer accepts a splitter. The summary always uses timerBuckets.
  const offsets = Object.freeze([cliff, -1n, 0n]);
  const calls: bigint[] = [];
  const splitter: TimerSplitter = (units, seconds) => {
    calls.push(seconds);
    return timerBuckets(units, seconds < 0n ? 0n : seconds);
  };
  const input = { ...evidence(offsets), splitter };
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.deepEqual(calls, []);
  assert.equal(report.verdict, "fail");
  assert.deepEqual(report.timer, {
    gate: "timer-buckets", verdict: "fail", basis: sealedBasis,
    refusals: [refusal("offset-refused", 1)],
    schedule: [row(sealedBasis, cliff, 0n), row(sealedBasis, 0n, sealedTimed)],
  });
});
