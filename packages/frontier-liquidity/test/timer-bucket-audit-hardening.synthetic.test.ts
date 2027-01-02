import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PublicKey, SPL_TOKEN_PROGRAM, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import { timerBuckets, verifyPrefixes, type Account, type Binding, type Checkpoint, type Prefix } from "../src/controller.synthetic.js";
import {
  auditTimer, summarizeLiquidityTimerBucketAudit, type LiquidityAuditRefusalCode, type LiquidityTimerBucketAudit,
  type LiquidityTimerBucketAuditInput, type LiquidityTimerSplit, type TimerSplitter,
} from "../src/timer-bucket-audit.js";

// Parsed JSON or a cast can carry malformed evidence. These tests cast on purpose.
// The bank reads are synthetic. Each checkpoint keeps one vault and only the claim moves.
const labels = { synthetic: true, profile: "test", cluster: "localnet" } as const;
const address = (tag: number) => encodeBase58(Buffer.alloc(32, tag));
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const token = SPL_TOKEN_PROGRAM.toString();
const program = address(21), state = address(22), vault = address(29);
const programData = findProgramAddress([decodeBase58(program)], new PublicKey(loader)).address.toString();
const custody = findProgramAddress([decodeBase58(state)], new PublicKey(program));
const receiver = findProgramAddress([Buffer.from("intake"), decodeBase58(state)], new PublicKey(program)).address.toString();
const payload = Buffer.from("synthetic hardening controller");
const cliff = 90_000n;
const max64 = (1n << 64n) - 1n, max128 = (1n << 128n) - 1n;
const at = (code: LiquidityAuditRefusalCode, index: number | null = null) => ({ code, index });

type Evidence = { binding: Binding; expected: Checkpoint[]; prefixes: Prefix[]; secondsFromMigration: bigint[] };

function balance(mint: string, owner: string, units: bigint) {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(mint));
  data.set(decodeBase58(owner), 32);
  data.writeBigUInt64LE(units, 64);
  data[108] = 1;
  return data;
}

function evidence(claims = [0n, 3n, 7n], principal = 100n): Evidence {
  const binding: Binding = {
    ...labels, program, state, binaryHash: createHash("sha256").update(payload).digest("hex"), genesis: address(23),
    principalMint: address(24), feeMint: address(25), fees: address(26), intake: address(27), source: address(28),
    principal, accrued: 10n, initialFeeBalance: 15n,
  };
  const owner = custody.address.toString();
  const prefixes = claims.map((claimed, index): Prefix => {
    const deployed = Buffer.concat([Buffer.alloc(45), payload]);
    deployed.writeUInt32LE(3);
    const data = Buffer.alloc(288);
    data.writeBigUInt64LE(1n);
    data.writeBigUInt64LE(binding.accrued - claimed, 8);
    data.writeBigUInt64LE(principal, 16);
    [vault, binding.principalMint, binding.fees, binding.feeMint, binding.intake, receiver]
      .forEach((key, i) => data.set(decodeBase58(key), 24 + 32 * i));
    data.set([custody.bump, 1, 1, 1], 216);
    data.set(decodeBase58(binding.source), 220);
    data.writeBigUInt64LE(principal * 11n / 100n, 256);
    data.writeBigUInt64LE(cliff, 264);
    data.writeBigInt64LE(1_700_000_000n, 272);
    data.writeBigUInt64LE(binding.accrued, 280);
    const mint = Buffer.alloc(82);
    mint.writeBigUInt64LE(max64, 36);
    mint[45] = 1;
    const rows: [string, string, Buffer][] = [
      [program, loader, Buffer.concat([Buffer.from([2, 0, 0, 0]), decodeBase58(programData)])],
      [programData, loader, deployed], [state, program, data],
      [binding.principalMint, token, mint], [binding.feeMint, token, mint],
      [vault, token, balance(binding.principalMint, owner, principal)],
      [binding.fees, token, balance(binding.feeMint, owner, binding.initialFeeBalance - claimed)],
      [binding.intake, token, balance(binding.feeMint, receiver, claimed)],
    ];
    const accounts = rows.map(([address, owner, data]): Account => ({ address, owner, data, executable: address === program }));
    return { ...labels, genesis: binding.genesis, slot: 40 + index, index, accounts };
  });
  return { binding, expected: claims.map(claimed => ({ position: vault, claimed })), prefixes, secondsFromMigration: [0n, cliff] };
}

const stateData = (input: Evidence, index: number) => {
  const row = input.prefixes[index].accounts.find(a => a.address === state);
  assert.ok(row);
  return Buffer.from(row.data.buffer, row.data.byteOffset, row.data.byteLength);
};
const refusalsOf = ({ sealed, custody, timer }: LiquidityTimerBucketAudit) =>
  ({ sealed: sealed.refusals, custody: custody.refusals, timer: timer.refusals });

// Runs the audit twice: the same evidence must give the same report, refusal order included.
function audit(input: LiquidityTimerBucketAuditInput) {
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.deepEqual(summarizeLiquidityTimerBucketAudit(input), report);
  const gates = [report.sealed, report.custody, report.timer];
  for (const gate of gates) assert.equal(gate.verdict, gate.refusals.length === 0 ? "pass" : "fail", gate.gate);
  assert.equal(report.verdict, gates.some(gate => gate.refusals.length > 0) ? "fail" : "pass");
  return report;
}

test("the unchanged fixture passes, so each refusal below has one cause", () => {
  const report = audit(evidence());
  assert.equal(report.verdict, "pass");
  assert.deepEqual(refusalsOf(report), { sealed: [], custody: [], timer: [] });
  assert.equal(report.custody.verifiedCheckpoints, 3);
});

test("a hole in the offset list refuses at its own position", () => {
  const input = evidence();
  input.secondsFromMigration = [0n, 1n, cliff, -1n, 2n];
  delete input.secondsFromMigration[1];
  const report = audit(input);
  assert.deepEqual(refusalsOf(report), { sealed: [], custody: [], timer: [at("offset-refused", 1), at("offset-refused", 3)] });
  assert.deepEqual(report.timer.schedule.map(split => split.secondsFromMigration), [0n, cliff, 2n]);

  // A list made only of holes audits nothing, and no hole may read as a pass.
  input.secondsFromMigration = new Array<bigint>(3);
  const empty = audit(input);
  assert.deepEqual(empty.timer.refusals, [0, 1, 2].map(index => at("offset-refused", index)));
  assert.deepEqual(empty.timer.schedule, []);
});

test("negative and malformed durations refuse without hiding their neighbours", () => {
  const malformed: unknown[] = [-1n, -cliff, -(1n << 127n), -1, 0, 0.5, 90_000, NaN, Infinity, "5", "", null, undefined, true, {},
    [5n], Object(5n), { valueOf: () => 5n }];
  for (const [i, bad] of malformed.entries()) {
    const input = evidence([0n]);
    input.secondsFromMigration = [cliff, bad as bigint, 0n];
    const report = audit(input);
    assert.deepEqual(refusalsOf(report), { sealed: [], custody: [], timer: [at("offset-refused", 1)] }, "case " + i);
    assert.deepEqual(report.timer.schedule, [
      { secondsFromMigration: cliff, timed: 0n, controllerOnly: 100n, restricted: 100n },
      { secondsFromMigration: 0n, timed: 11n, controllerOnly: 89n, restricted: 100n },
    ], "case " + i);
  }
});

test("a missing bank read fails the seal gate and custody", () => {
  const input = evidence();
  delete input.prefixes[1];
  const report = audit(input);
  assert.deepEqual(refusalsOf(report), { sealed: [at("program-refused", 1)], custody: [at("custody-refused", 1)], timer: [] });
  assert.equal(report.sealed.sealedPrefixes, 2);
  assert.equal(report.sealed.deployedSha256, null);

  const holes = evidence();
  holes.prefixes = new Array<Prefix>(3);
  assert.deepEqual(audit(holes).sealed.refusals, [0, 1, 2].map(index => at("program-refused", index)));

  const checkpoints = evidence();
  delete checkpoints.expected[2];
  const partial = audit(checkpoints);
  assert.deepEqual(partial.custody.refusals, [at("custody-refused", 2)]);
  assert.equal(partial.custody.verifiedCheckpoints, 2);
});

test("negative amounts refuse at the binding or at their checkpoint", () => {
  const changes: [string, number, (input: Evidence) => void][] = [
    ["accrued", 0, input => { input.binding.accrued = -1n; }],
    ["initial fee balance", 0, input => { input.binding.initialFeeBalance = -1n; }],
    ["first claim", 0, input => { input.expected[0].claimed = -1n; }],
    ["later claim", 1, input => { input.expected[1].claimed = -3n; }],
    ["last claim", 2, input => { input.expected[2].claimed = -(1n << 64n); }],
  ];
  for (const [name, index, change] of changes) {
    const input = evidence();
    change(input);
    const report = audit(input);
    assert.deepEqual(refusalsOf(report), { sealed: [], custody: [at("custody-refused", index)], timer: [] }, name);
    assert.equal(report.custody.verifiedCheckpoints, index, name);
    assert.equal(report.custody.controlSurplus, null, name);
  }
  const input = evidence();
  input.binding.principal = -100n;
  assert.deepEqual(refusalsOf(audit(input)), { sealed: [], custody: [at("custody-refused", 0)], timer: [at("basis-refused")] });
});

test("an amount that only converts to a bigint is malformed", () => {
  // Boxed bigints subtract and compare like units, so the verifier alone accepts these two.
  for (const wrap of [(units: bigint) => Object(units) as bigint, (units: bigint) => ({ valueOf: () => units }) as unknown as bigint]) {
    const claim = evidence();
    claim.expected[1].claimed = wrap(3n);
    assert.doesNotThrow(() => verifyPrefixes(claim.binding, claim.expected, claim.prefixes));
    assert.deepEqual(refusalsOf(audit(claim)), { sealed: [], custody: [at("custody-refused", 1)], timer: [] });

    const reserve = evidence();
    reserve.binding.initialFeeBalance = wrap(15n);
    assert.doesNotThrow(() => verifyPrefixes(reserve.binding, reserve.expected, reserve.prefixes));
    assert.deepEqual(refusalsOf(audit(reserve)), { sealed: [], custody: [at("custody-refused", 0)], timer: [] });
  }
  for (const field of ["accrued", "initialFeeBalance"] as const) {
    for (const value of [10, 15, "15", NaN, null, undefined]) {
      const input = evidence();
      input.binding[field] = value as unknown as bigint;
      assert.deepEqual(audit(input).custody.refusals, [at("custody-refused", 0)], field + " " + String(value));
    }
  }
});

test("a malformed principal reports no basis instead of echoing it", () => {
  for (const principal of [100, 100.5, NaN, "100", null, undefined, Object(100n)]) {
    const input = evidence();
    input.binding.principal = principal as bigint;
    const report = audit(input);
    assert.deepEqual(refusalsOf(report), { sealed: [], custody: [at("custody-refused", 0)], timer: [at("basis-refused")] });
    assert.equal(report.timer.basis, null);
    assert.deepEqual(report.timer.schedule, []);
  }
  // An out-of-range bigint stays in the report.
  const input = evidence();
  input.binding.principal = max128 + 1n;
  assert.equal(audit(input).timer.basis, max128 + 1n);
});

test("timestamps that go back, move or are invalid refuse by checkpoint", () => {
  const changes: [string, number, (input: Evidence) => void][] = [
    ["slot goes back", 1, input => { input.prefixes[1].slot = 39; }],
    ["last slot goes back", 2, input => { input.prefixes[2].slot = 40; }],
    ["negative slot", 0, input => { input.prefixes[0].slot = -1; }],
    ["fractional slot", 1, input => { input.prefixes[1].slot = 40.5; }],
    ["slot past the safe integers", 2, input => { input.prefixes[2].slot = 2 ** 53; }],
    ["migration time goes back", 1, input => { stateData(input, 1).writeBigInt64LE(1_699_999_999n, 272); }],
    ["migration time goes forward", 2, input => { stateData(input, 2).writeBigInt64LE(1_700_000_001n, 272); }],
    ["zero migration time", 0, input => { stateData(input, 0).writeBigInt64LE(0n, 272); }],
    ["negative migration time", 0, input => { stateData(input, 0).writeBigInt64LE(-1n, 272); }],
  ];
  for (const [name, index, change] of changes) {
    const input = evidence();
    change(input);
    const report = audit(input);
    assert.deepEqual(refusalsOf(report), { sealed: [], custody: [at("custody-refused", index)], timer: [] }, name);
    assert.equal(report.custody.verifiedCheckpoints, index, name);
  }
});

test("offsets are query points: order and repeats change only the row order", () => {
  const input = evidence([0n]);
  input.secondsFromMigration = [cliff + 1n, cliff - 1n, 0n, cliff, 0n];
  const report = audit(input);
  assert.equal(report.verdict, "pass");
  assert.deepEqual(report.timer.schedule.map(split => [split.secondsFromMigration, split.timed]),
    [[cliff + 1n, 0n], [cliff - 1n, 11n], [0n, 11n], [cliff, 0n], [0n, 11n]]);
});

test("a list that is not an array refuses as missing evidence", () => {
  // A BigInt64Array wraps out-of-range offsets when it is filled, so its values prove nothing.
  for (const list of [null, undefined, "12", 3, {}, { length: 1, 0: 0n }, new Set([0n]), BigInt64Array.of(0n)]) {
    const offsets = audit({ ...evidence([0n]), secondsFromMigration: list as unknown as bigint[] });
    assert.deepEqual(refusalsOf(offsets), { sealed: [], custody: [], timer: [at("no-offsets")] });
    const prefixes = audit({ ...evidence([0n]), prefixes: list as unknown as Prefix[] });
    assert.deepEqual(refusalsOf(prefixes), { sealed: [at("no-prefixes")], custody: [at("checkpoint-count-mismatch")], timer: [] });
    const expected = audit({ ...evidence([0n]), expected: list as unknown as Checkpoint[] });
    assert.deepEqual(refusalsOf(expected), { sealed: [], custody: [at("no-checkpoints"), at("checkpoint-count-mismatch")], timer: [] });
  }
  const unbound = audit({ ...evidence([0n]), binding: null as unknown as Binding });
  assert.deepEqual(refusalsOf(unbound), { sealed: [at("program-refused", 0)], custody: [at("custody-refused", 0)], timer: [at("basis-refused")] });
});

test("refusals come out as list, then position, whatever else fails", () => {
  const input = evidence();
  input.prefixes[2].accounts = [];
  delete input.prefixes[0];
  input.expected.push({ position: vault, claimed: 7n });
  input.secondsFromMigration = [-1n, 0n, 5 as unknown as bigint, cliff, -2n];
  const report = audit(input);
  assert.deepEqual(refusalsOf(report), {
    sealed: [at("program-refused", 0), at("program-refused", 2)],
    custody: [at("checkpoint-count-mismatch"), at("custody-refused", 0)],
    timer: [at("offset-refused", 0), at("offset-refused", 2), at("offset-refused", 4)],
  });
  assert.equal(report.sealed.sealedPrefixes + report.sealed.refusals.length, input.prefixes.length);
  assert.equal(report.timer.schedule.length + report.timer.refusals.length, input.secondsFromMigration.length);

  input.binding.principal = 0n;
  input.secondsFromMigration = [];
  assert.deepEqual(audit(input).timer.refusals, [at("no-offsets"), at("basis-refused")]);
});

test("the custody search names the same checkpoint as a linear scan", () => {
  // The search halves checkpoint counts. A rounding slip there would blame a neighbour.
  for (let count = 1; count <= 6; count++) {
    for (let broken = 0; broken < count; broken++) {
      const input = evidence(Array.from({ length: count }, (_, i) => BigInt(i)));
      stateData(input, broken).writeBigUInt64LE(12n, 256);
      const verifies = (length: number) => {
        try {
          return Boolean(verifyPrefixes(input.binding, input.expected.slice(0, length), input.prefixes.slice(0, length)));
        } catch {
          return false;
        }
      };
      let scanned = 0;
      while (scanned < count && verifies(scanned + 1)) scanned++;
      assert.equal(scanned, broken);
      const { custody } = summarizeLiquidityTimerBucketAudit(input);
      assert.deepEqual([custody.refusals, custody.verifiedCheckpoints], [[at("custody-refused", broken)], broken], `${broken} of ${count}`);
    }
  }
});

// Timed units before the cliff, worked out outside this code base with Python integers.
const reference: [bigint, bigint][] = [
  [1n, 0n], [9n, 0n], [10n, 1n], [100n, 11n],
  [9007199254740991n, 990791918021509n], [9007199254740993n, 990791918021509n], [9007199254741001n, 990791918021510n],
  [9223372036854775807n, 1014570924054025338n], [18446744073709551615n, 2029141848108050677n],
  [170141183460469231731687303715884105729n, 18715530180651615490485603408747251630n],
  [340282366920938463463374607431768211455n, 37431060361303230980971206817494503260n],
];

test("splits match outside reference values and conserve every boundary unit", () => {
  for (const [principal, timed] of reference) {
    // A principal past u64 cannot sit in an SPL account, so custody refuses it while the timer stays exact.
    const input = evidence([0n], principal > max64 ? max64 : principal);
    input.binding.principal = principal;
    input.secondsFromMigration = [0n, cliff - 1n, cliff, 1n << 128n];
    const report = audit(input);
    assert.equal(report.custody.verdict, principal > max64 ? "fail" : "pass", String(principal));
    assert.deepEqual(report.timer, {
      gate: "timer-buckets", verdict: "pass", refusals: [], basis: principal,
      schedule: input.secondsFromMigration.map((secondsFromMigration, i) =>
        ({ secondsFromMigration, timed: i < 2 ? timed : 0n, controllerOnly: i < 2 ? principal - timed : principal, restricted: principal })),
    });
    for (const split of report.timer.schedule) assert.equal(split.timed + split.controllerOnly, principal);
  }
});

test("a float split that still adds up refuses wherever it drifts", () => {
  // The complement hides the error: these two compartments always sum to the principal.
  const float: TimerSplitter = (units, seconds) => {
    const timed = seconds < cliff ? BigInt(Math.floor(Number(units) * 11 / 100)) : 0n;
    return { timed, controllerOnly: units - timed, restricted: units };
  };
  let drifted = 0;
  for (const [principal, timed] of reference) {
    const split = float(principal, 0n);
    assert.equal(split.timed + split.controllerOnly, principal);
    const exact = split.timed === timed;
    if (!exact) drifted++;
    const report = auditTimer(principal, [0n, cliff], float);
    assert.deepEqual(report.refusals, exact ? [] : [at("split-mismatch", 0)], String(principal));
    assert.equal(report.schedule.length, exact ? 2 : 1, String(principal));
  }
  assert.equal(drifted, 4);
});

test("rounding up refuses for every residue except an exact share", () => {
  const ceiling: TimerSplitter = (units, seconds) => {
    const timed = seconds < cliff ? (units * 11n + 99n) / 100n : 0n;
    return { timed, controllerOnly: units - timed, restricted: units };
  };
  for (const base of [100n, 1n << 53n, max64 - 99n, max128 - 99n]) {
    for (let units = base; units < base + 100n; units++) {
      assert.deepEqual(auditTimer(units, [cliff - 1n], ceiling).refusals, units % 100n === 0n ? [] : [at("split-mismatch", 0)], String(units));
      assert.deepEqual(auditTimer(units, [cliff - 1n, cliff]).refusals, [], String(units));
    }
  }
});

test("a split that loses, invents or moves one unit refuses by its position", () => {
  type Split = ReturnType<TimerSplitter>;
  const mutations: [string, (split: Split) => unknown][] = [
    ["controller unit lost", s => ({ ...s, controllerOnly: s.controllerOnly - 1n })],
    ["controller unit invented", s => ({ ...s, controllerOnly: s.controllerOnly + 1n })],
    ["timed unit lost", s => ({ ...s, timed: s.timed - 1n })],
    ["timed unit invented", s => ({ ...s, timed: s.timed + 1n })],
    ["restricted unit lost", s => ({ ...s, restricted: s.restricted - 1n })],
    ["restricted counted as a third share", s => ({ ...s, controllerOnly: 0n, timed: 0n })],
    ["unit moved to the timer", s => ({ ...s, timed: s.timed + 1n, controllerOnly: s.controllerOnly - 1n })],
    ["unit moved off the timer", s => ({ ...s, timed: s.timed - 1n, controllerOnly: s.controllerOnly + 1n })],
    ["every total short by one", s => ({ ...s, controllerOnly: s.controllerOnly - 1n, restricted: s.restricted - 1n })],
    ["negative controller share", s => ({ ...s, timed: s.restricted + 1n, controllerOnly: -1n })],
    ["negative timed share", s => ({ ...s, timed: -1n, controllerOnly: s.restricted + 1n })],
    ["number amounts", s => ({ timed: Number(s.timed), controllerOnly: Number(s.controllerOnly), restricted: Number(s.restricted) })],
    ["boxed timed amount", s => ({ ...s, timed: Object(s.timed) as bigint })],
    ["boxed controller amount", s => ({ ...s, controllerOnly: Object(s.controllerOnly) as bigint })],
    ["missing amount", ({ timed, controllerOnly }) => ({ timed, controllerOnly })],
  ];
  // A basis of 100 leaves no remainder, so one unit off lands exactly on the edge of the check.
  const cases = mutations.flatMap(mutation => [100n, 109n].map(principal => [...mutation, principal] as const));
  for (const [name, mutate, principal] of cases) {
    for (const bad of [0n, cliff - 1n, cliff]) {
      // Only the split at `bad` changes. The basis probe at offset 0 still returns a split.
      const splitter: TimerSplitter = (units, seconds) => {
        const split = timerBuckets(units, seconds);
        return seconds === bad ? mutate(split) as Split : split;
      };
      const offsets = [1n, bad, cliff + 1n, -1n, bad];
      const report = auditTimer(principal, offsets, splitter);
      assert.deepEqual(report.refusals, [at("split-mismatch", 1), at("offset-refused", 3), at("split-mismatch", 4)], `${name} at ${bad} of ${principal}`);
      assert.equal(report.verdict, "fail");
      // A refused split never reaches the schedule.
      const kept: LiquidityTimerSplit[] = [
        { secondsFromMigration: 1n, timed: 11n, controllerOnly: principal - 11n, restricted: principal },
        { secondsFromMigration: cliff + 1n, timed: 0n, controllerOnly: principal, restricted: principal },
      ];
      assert.deepEqual(report.schedule, kept, `${name} at ${bad}`);
    }
  }
});

test("a cliff that drifts by one second refuses on that second", () => {
  const drifting = (shift: bigint): TimerSplitter => (units, seconds) => timerBuckets(units, seconds + shift >= 0n ? seconds + shift : 0n);
  const offsets = [0n, cliff - 1n, cliff, cliff + 1n];
  assert.deepEqual(auditTimer(100n, offsets, drifting(1n)).refusals, [at("split-mismatch", 1)]);
  assert.deepEqual(auditTimer(100n, offsets, drifting(-1n)).refusals, [at("split-mismatch", 2)]);
  assert.deepEqual(auditTimer(100n, offsets, drifting(0n)).refusals, []);
});
