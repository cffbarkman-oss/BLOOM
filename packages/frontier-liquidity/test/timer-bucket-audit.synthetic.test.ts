import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PublicKey, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import { verifyPrefixes, type Account, type Binding, type Checkpoint, type Prefix } from "../src/controller.synthetic.js";
import { summarizeLiquidityTimerBucketAudit, type LiquidityTimerBucketAudit } from "../src/timer-bucket-audit.js";

// Synthetic bank reads built here, with no validator. The layout and the history (deposit, a claim of 3,
// replacement into the successor vault, a claim of 7, recovery into the original vault) follow
// controller.synthetic.test.ts, which pins each byte the verifier reads.
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const tokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const syntheticKey = (label: string) => encodeBase58(createHash("sha256").update("bark.synthetic.timer-audit/"+label).digest());
const elf = Buffer.from("synthetic controller ELF bytes for the timer audit, never deployed");
const labels = {synthetic:true, profile:"test", cluster:"localnet"} as const;
const binding: Binding = {...labels, genesis:syntheticKey("genesis"), program:syntheticKey("program"), binaryHash:sha256(elf),
  state:syntheticKey("state"), principalMint:syntheticKey("principal-mint"), feeMint:syntheticKey("fee-mint"),
  fees:syntheticKey("fees"), intake:syntheticKey("intake"), source:syntheticKey("source"),
  principal:100n, accrued:10n, initialFeeBalance:15n};
const vault = syntheticKey("vault"), successor = syntheticKey("successor"), other = syntheticKey("other");
const programId = new PublicKey(binding.program);
const custody = findProgramAddress([decodeBase58(binding.state)], programId);
const receiver = findProgramAddress([Buffer.from("intake"), decodeBase58(binding.state)], programId).address.toString();
const programData = findProgramAddress([decodeBase58(binding.program)], new PublicKey(loader)).address.toString();
const history: Checkpoint[] = [{position:vault, claimed:0n}, {position:vault, claimed:3n}, {position:successor, claimed:3n},
  {position:successor, claimed:10n}, {position:vault, claimed:10n}];
// Both sides of the 90,000 s cliff, as the existing timerBuckets test reads them.
const offsets = [0n, 89_999n, 90_000n, 90_001n];

function tokenAccount(mint: string, owner: string, amount: bigint) {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(mint));
  data.set(decodeBase58(owner), 32);
  data.writeBigUInt64LE(amount, 64);
  data[108] = 1;
  return data;
}
function bankAt(b: Binding, step: Checkpoint): Account[] {
  const executable = Buffer.alloc(36);
  executable.writeUInt32LE(2);
  executable.set(decodeBase58(programData), 4);
  const pd = Buffer.concat([Buffer.alloc(45), elf]);
  pd.writeUInt32LE(3); // Byte 12 stays 0: no upgrade authority.
  const state = Buffer.alloc(288);
  state.writeBigUInt64LE(1n);
  state.writeBigUInt64LE(b.accrued-step.claimed, 8);
  state.writeBigUInt64LE(b.principal, 16);
  [step.position, b.principalMint, b.fees, b.feeMint, b.intake, receiver].forEach((key, k) => state.set(decodeBase58(key), 24+32*k));
  state[216] = custody.bump;
  state[217] = state[218] = state[219] = 1;
  state.set(decodeBase58(b.source), 220);
  state.writeBigUInt64LE(b.principal*11n/100n, 256);
  state.writeBigUInt64LE(90_000n, 264);
  state.writeBigInt64LE(1_700_000_000n, 272);
  state.writeBigUInt64LE(b.accrued, 280);
  const mint = (supply: bigint) => { const data = Buffer.alloc(82); data.writeBigUInt64LE(supply, 36); data[45] = 1; return data; };
  const owner = custody.address.toString();
  const accounts: [string, string, Buffer][] = [
    [b.program, loader, executable], [programData, loader, pd], [b.state, b.program, state],
    [b.principalMint, tokenProgram, mint(b.principal + 3n)], [b.feeMint, tokenProgram, mint(b.initialFeeBalance + 7n)],
    [vault, tokenProgram, tokenAccount(b.principalMint, owner, step.position === vault ? b.principal : 0n)],
    [successor, tokenProgram, tokenAccount(b.principalMint, owner, step.position === successor ? b.principal : 0n)],
    [b.fees, tokenProgram, tokenAccount(b.feeMint, owner, b.initialFeeBalance-step.claimed)],
    [b.intake, tokenProgram, tokenAccount(b.feeMint, receiver, step.claimed)]];
  return accounts.map(([address, owner, data]) => ({address, owner, executable: address === b.program, data}));
}
// The audit input, with arrays a test may change.
type Evidence = {binding: Binding; expected: Checkpoint[]; prefixes: Prefix[]; secondsFromMigration: bigint[]};
// A consistent evidence set for the binding with `changes` applied. `bytes` shares one account's data
// with its prefix, so a test can change exactly one field.
function evidence(changes: Partial<Binding> = {}, checkpoints = history, secondsFromMigration = offsets) {
  const b = {...binding, ...changes};
  const expected = checkpoints.map(step => ({...step}));
  const prefixes: Prefix[] = expected.map((step, index) => ({...labels, index, genesis:b.genesis, slot:10+index, accounts:bankAt(b, step)}));
  const bytes = (index: number, address: string) => {
    const account = prefixes[index].accounts.find(a => a.address === address);
    assert.ok(account, address);
    return Buffer.from(account.data.buffer, account.data.byteOffset, account.data.byteLength);
  };
  const input: Evidence = {binding:b, expected, prefixes, secondsFromMigration:[...secondsFromMigration]};
  return {input, bytes};
}
const refusalsOf = (report: LiquidityTimerBucketAudit) =>
  ({sealed:report.sealed.refusals, custody:report.custody.refusals, timer:report.timer.refusals});
const at = (code: string, index: number | null = null) => ({code, index});
const verdictsOf = (report: LiquidityTimerBucketAudit) =>
  [report.verdict, report.sealed.verdict, report.custody.verdict, report.timer.verdict];

test("clean sealed evidence passes all three gates with the verifier references", () => {
  const {input} = evidence();
  const proof = verifyPrefixes(input.binding, input.expected, input.prefixes);
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.match(proof.evidenceSetRef, /^[0-9a-f]{64}$/);
  assert.deepEqual(report, {
    synthetic:true, profile:"test", cluster:"localnet", coverage:"partial", verdict:"pass",
    sealed:{gate:"sealed-program", verdict:"pass", refusals:[], sealedPrefixes:5, deployedSha256:binding.binaryHash},
    custody:{gate:"custody-prefixes", verdict:"pass", refusals:[], verifiedCheckpoints:5, bindingDigest:proof.bindingDigest,
      evidenceSetRef:proof.evidenceSetRef, controlSnapshotRef:proof.controlSnapshotRef,
      controlSurplus:{position:0n, feeReserve:0n, intake:0n, retired:0n}},
    timer:{gate:"timer-buckets", verdict:"pass", refusals:[], basis:100n, schedule:[
      {secondsFromMigration:0n, timed:11n, controllerOnly:89n, restricted:100n},
      {secondsFromMigration:89_999n, timed:11n, controllerOnly:89n, restricted:100n},
      {secondsFromMigration:90_000n, timed:0n, controllerOnly:100n, restricted:100n},
      {secondsFromMigration:90_001n, timed:0n, controllerOnly:100n, restricted:100n}]},
  });
});

test("the audit is deterministic and leaves its input unchanged", () => {
  const {input} = evidence({}, history, [90_001n, 0n, 90_000n, 0n]);
  // A digest of every input field and account byte (Buffer.toJSON lists the bytes).
  const fingerprint = () => sha256(JSON.stringify(input, (_, value) => typeof value === "bigint" ? value.toString()+"n" : value));
  const before = fingerprint();
  const first = summarizeLiquidityTimerBucketAudit(input);
  assert.deepEqual(summarizeLiquidityTimerBucketAudit(input), first);
  assert.equal(fingerprint(), before);
  // The schedule keeps the caller's order and repeats, so each row maps back to its input position.
  assert.deepEqual(first.timer.schedule.map(split => [split.secondsFromMigration, split.timed]),
    [[90_001n, 0n], [0n, 11n], [90_000n, 0n], [0n, 11n]]);
});

test("a binding for another program refuses the seal in every prefix", () => {
  const {input} = evidence();
  const report = summarizeLiquidityTimerBucketAudit({...input, binding:{...input.binding, program:other}});
  assert.deepEqual(verdictsOf(report), ["fail", "fail", "fail", "pass"]);
  assert.deepEqual(refusalsOf(report), {sealed:[0, 1, 2, 3, 4].map(i => at("program-refused", i)),
    custody:[at("custody-refused", 0)], timer:[]});
  assert.equal(report.sealed.sealedPrefixes, 0);
  assert.equal(report.sealed.deployedSha256, null);
  assert.equal(report.custody.verifiedCheckpoints, 0);
});

test("a changed binary or an upgrade authority in one prefix names that prefix", () => {
  const changes: [string, number, (bytes: ReturnType<typeof evidence>["bytes"], index: number) => void][] = [
    ["deployed binary", 2, (bytes, index) => { bytes(index, programData)[45] ^= 1; }],
    ["upgrade authority", 3, (bytes, index) => { bytes(index, programData)[12] = 1; }],
    ["program to ProgramData link", 4, (bytes, index) => { bytes(index, binding.program).set(decodeBase58(other), 4); }],
  ];
  for (const [name, index, change] of changes) {
    const {input, bytes} = evidence();
    change(bytes, index);
    const report = summarizeLiquidityTimerBucketAudit(input);
    assert.deepEqual(refusalsOf(report), {sealed:[at("program-refused", index)], custody:[at("custody-refused", index)], timer:[]}, name);
    assert.equal(report.sealed.sealedPrefixes, 4, name);
    assert.equal(report.sealed.deployedSha256, null, name);
    assert.equal(report.custody.verifiedCheckpoints, index, name);
    assert.equal(report.custody.evidenceSetRef, null, name);
    assert.equal(report.verdict, "fail", name);
  }
  // A binding expecting another digest refuses every prefix, though each deployed binary is intact.
  const {input} = evidence();
  const report = summarizeLiquidityTimerBucketAudit({...input, binding:{...input.binding, binaryHash:sha256("other ELF")}});
  assert.deepEqual(report.sealed.refusals.map(r => r.index), [0, 1, 2, 3, 4]);
});

test("a custody failure with an intact seal fails only the custody prefix gate", () => {
  const changes: [string, number, (input: Evidence, bytes: ReturnType<typeof evidence>["bytes"]) => void][] = [
    ["first checkpoint already claimed", 0, input => { input.expected[0] = {...input.expected[0], claimed:1n}; }],
    ["position shortfall", 1, (_, bytes) => { bytes(1, vault).writeBigUInt64LE(binding.principal-1n, 64); }],
    ["claim going back", 2, input => { input.expected[2] = {...input.expected[2], claimed:2n}; }],
    ["timed units in state", 3, (_, bytes) => { bytes(3, binding.state).writeBigUInt64LE(binding.principal*11n/100n+1n, 256); }],
    ["prefix genesis", 4, input => { input.prefixes[4].genesis = other; }],
  ];
  for (const [name, index, change] of changes) {
    const {input, bytes} = evidence();
    change(input, bytes);
    const report = summarizeLiquidityTimerBucketAudit(input);
    assert.deepEqual(verdictsOf(report), ["fail", "pass", "fail", "pass"], name);
    assert.deepEqual(report.custody.refusals, [at("custody-refused", index)], name);
    assert.equal(report.custody.verifiedCheckpoints, index, name);
    assert.deepEqual([report.custody.bindingDigest, report.custody.controlSnapshotRef, report.custody.controlSurplus], [null, null, null], name);
    assert.equal(report.sealed.deployedSha256, binding.binaryHash, name);
  }
});

test("bisection reports the first refused checkpoint when several refuse", () => {
  const breaks = (input: Evidence, index: number) => { input.prefixes[index].slot = -1; };
  for (const refused of [[0, 4], [1, 2], [1, 3], [2, 3, 4], [3, 4], [0, 1, 2, 3, 4]]) {
    const {input} = evidence();
    for (const index of refused) breaks(input, index);
    const report = summarizeLiquidityTimerBucketAudit(input);
    assert.deepEqual(report.custody.refusals, [at("custody-refused", refused[0])], refused.join());
    assert.equal(report.custody.verifiedCheckpoints, refused[0], refused.join());
  }
});

test("checkpoint and prefix counts that differ refuse while the shared part still verifies", () => {
  const short = evidence();
  short.input.expected.pop();
  const missing = summarizeLiquidityTimerBucketAudit(short.input);
  assert.deepEqual(missing.custody.refusals, [at("checkpoint-count-mismatch")]);
  assert.equal(missing.custody.verifiedCheckpoints, 4);
  assert.equal(missing.custody.evidenceSetRef, null);
  assert.equal(missing.sealed.verdict, "pass");
  assert.equal(missing.verdict, "fail");

  const extra = evidence();
  extra.input.prefixes.pop();
  extra.bytes(1, vault).writeBigUInt64LE(0n, 64);
  assert.deepEqual(summarizeLiquidityTimerBucketAudit(extra.input).custody.refusals,
    [at("checkpoint-count-mismatch"), at("custody-refused", 1)]);

  const none = evidence();
  const report = summarizeLiquidityTimerBucketAudit({...none.input, expected:[]});
  assert.deepEqual(report.custody.refusals, [at("no-checkpoints"), at("checkpoint-count-mismatch")]);
  assert.equal(report.custody.verifiedCheckpoints, 0);
});

test("missing evidence never passes: empty prefixes, checkpoints and offsets each refuse", () => {
  const report = summarizeLiquidityTimerBucketAudit({binding, expected:[], prefixes:[], secondsFromMigration:[]});
  assert.deepEqual(verdictsOf(report), ["fail", "fail", "fail", "fail"]);
  assert.deepEqual(refusalsOf(report), {sealed:[at("no-prefixes")], custody:[at("no-checkpoints")], timer:[at("no-offsets")]});
  assert.equal(report.sealed.deployedSha256, null);
  assert.deepEqual(report.timer.schedule, []);
  assert.equal(report.coverage, "partial");

  // Clean custody with no audited offset still fails, on the timer gate alone.
  const {input} = evidence({}, history, []);
  const timerOnly = summarizeLiquidityTimerBucketAudit(input);
  assert.deepEqual(verdictsOf(timerOnly), ["fail", "pass", "pass", "fail"]);
  assert.deepEqual(timerOnly.timer.refusals, [at("no-offsets")]);
});

test("out-of-range offsets refuse by position and keep the valid ones", () => {
  const {input} = evidence({}, history, [-1n, 0n, 90_000n, -90_000n, 5 as unknown as bigint, 1n << 64n]);
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.deepEqual(verdictsOf(report), ["fail", "pass", "pass", "fail"]);
  assert.deepEqual(report.timer.refusals, [at("offset-refused", 0), at("offset-refused", 3), at("offset-refused", 4)]);
  assert.deepEqual(report.timer.schedule, [
    {secondsFromMigration:0n, timed:11n, controllerOnly:89n, restricted:100n},
    {secondsFromMigration:90_000n, timed:0n, controllerOnly:100n, restricted:100n},
    {secondsFromMigration:1n << 64n, timed:0n, controllerOnly:100n, restricted:100n}]);
});

test("an out-of-range basis refuses once and audits no offset", () => {
  const {input} = evidence();
  for (const principal of [0n, -1n, 1n << 128n]) {
    const report = summarizeLiquidityTimerBucketAudit({...input, binding:{...input.binding, principal}});
    assert.deepEqual(report.timer.refusals, [at("basis-refused")], String(principal));
    assert.deepEqual(report.timer.schedule, [], String(principal));
    assert.equal(report.timer.basis, principal, String(principal));
    assert.deepEqual(report.custody.refusals, [at("custody-refused", 0)], String(principal));
  }
  // The largest basis the timer admits passes its gate exactly, while custody refuses a principal over u64.
  const top = (1n << 128n) - 1n;
  const report = summarizeLiquidityTimerBucketAudit({...input, binding:{...input.binding, principal:top}, secondsFromMigration:[0n]});
  assert.deepEqual(report.timer.schedule, [{secondsFromMigration:0n, timed:top*11n/100n, controllerOnly:top-top*11n/100n, restricted:top}]);
  assert.equal(report.timer.schedule[0].timed, 37431060361303230980971206817494503260n);
  assert.deepEqual(verdictsOf(report), ["fail", "pass", "fail", "pass"]);
});

test("floor rounding leaves the dust in the controller-only compartment", () => {
  for (const [principal, timed] of [[1n, 0n], [9n, 0n], [10n, 1n], [101n, 11n], [999n, 109n]] as const) {
    const report = summarizeLiquidityTimerBucketAudit(evidence({principal}, history, [89_999n, 90_000n]).input);
    assert.equal(report.verdict, "pass", String(principal));
    assert.deepEqual(report.timer.schedule, [
      {secondsFromMigration:89_999n, timed, controllerOnly:principal-timed, restricted:principal},
      {secondsFromMigration:90_000n, timed:0n, controllerOnly:principal, restricted:principal}], String(principal));
  }
});

test("a binding label other than synthetic localnet test refuses the seal and custody", () => {
  const {input} = evidence();
  for (const [field, value] of [["synthetic", false], ["profile", "devnet"], ["cluster", "mainnet-beta"]] as const) {
    const report = summarizeLiquidityTimerBucketAudit({...input, binding:{...input.binding, [field]:value} as unknown as Binding});
    assert.equal(report.verdict, "fail", field);
    assert.equal(report.sealed.refusals.length, 5, field);
    assert.deepEqual(report.custody.refusals, [at("custody-refused", 0)], field);
  }
});

test("quarantined units show in the control snapshot and never fail", () => {
  const {input, bytes} = evidence();
  const add = (index: number, address: string, units: bigint) => {
    const data = bytes(index, address);
    data.writeBigUInt64LE(data.readBigUInt64LE(64)+units, 64);
  };
  add(1, binding.intake, 7n);
  add(4, binding.fees, 2n);
  add(4, successor, 3n);
  const report = summarizeLiquidityTimerBucketAudit(input);
  assert.equal(report.verdict, "pass");
  // Only the last checkpoint is the control snapshot, so the intake surplus at checkpoint 1 stays out.
  assert.deepEqual(report.custody.controlSurplus, {position:0n, feeReserve:2n, intake:0n, retired:3n});
  assert.equal(report.custody.controlSnapshotRef, verifyPrefixes(input.binding, input.expected, input.prefixes).controlSnapshotRef);
});

test("0% configuration: a zero fee lot with zero claims passes all three gates", () => {
  const drill = history.map(({position}) => ({position, claimed:0n}));
  const report = summarizeLiquidityTimerBucketAudit(evidence({accrued:0n, initialFeeBalance:0n}, drill).input);
  assert.deepEqual(verdictsOf(report), ["pass", "pass", "pass", "pass"]);
  assert.equal(report.custody.verifiedCheckpoints, 5);
  assert.deepEqual(report.custody.controlSurplus, {position:0n, feeReserve:0n, intake:0n, retired:0n});
  assert.deepEqual(report.timer.schedule.map(split => split.timed), [11n, 11n, 0n, 0n]);
});
