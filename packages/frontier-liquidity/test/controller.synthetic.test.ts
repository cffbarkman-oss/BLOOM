import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { PublicKey, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import { timerBuckets, verifyPrefixes, type Account, type Binding, type Checkpoint, type Prefix } from "../src/controller.synthetic.js";

test("SDK cliff partition keeps the full synthetic basis restricted through maturity", async t => {
  const basis = (1n << 128n) - 1n;
  const offsets = [86399n,86400n,89999n,90000n,90001n];
  assert.deepEqual(offsets.map(t => {
    const b = timerBuckets(basis,t);
    assert.equal(b.profile,"test");
    assert.equal(b.synthetic,true);
    assert.equal(b.timed+b.controllerOnly,b.restricted);
    assert.equal(b.restricted,basis);
    return 10000n*b.timed/basis;
  }),[1099n,1099n,1099n,0n,0n]);
  assert.throws(()=>timerBuckets(basis+1n,0n));
  assert.throws(()=>timerBuckets(100n,-1n));
  await t.test("sealed controller preserves custody through refusals and timer maturity",exerciseController);
  await t.test("prefix verifier accepts a synthetic custody history and refuses each changed field",checkPrefixes);
  await t.test("0% configuration: prefix verifier accepts a zero fee lot and refuses any fee claim",checkZeroFeePrefixes);
});

test("non-test verifier exports require the pending owner decision", () => {
  for (const profile of ["localnet","devnet"]) {
    const result = spawnSync(process.execPath,["--input-type=module","-e",'import "@bark/frontier-liquidity"'],
      {encoding:"utf8",env:{BARK_FRONTIER_PROFILE:profile}});
    assert.equal(result.status,1);
    assert.match(result.stderr,/OwnerDecisionPending/);
  }
});

function exerciseController() {
  const dir = mkdtempSync(join(tmpdir(),"bark-controller-"));
  try {
    const binary = join(dir,"properties");
    const source = fileURLToPath(new URL("../../../../programs/bark-liquidity-controller/properties.synthetic.c",import.meta.url));
    execFileSync("cc",["-std=c11","-O2",source,"-o",binary]);
    const evidence = JSON.parse(execFileSync(binary,{encoding:"utf8"}));
    assert.deepEqual(evidence,{synthetic:true,profile:"test",sequences:10000,prefixes:240000});
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
}

// CLAUDE-programs-005 (offline part): verifyPrefixes on account bytes built here, with no validator.
// The history follows controller.localnet.mjs: deposit, a claim of 3, replacement into the
// successor vault, a claim of 7 and recovery into the original vault. Each refusal case changes
// one checked field of a fresh copy; the unchanged copy passes, so that field is the reason.
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const tokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const syntheticKey = (label: string) => encodeBase58(createHash("sha256").update("bark.synthetic.prefix-test/"+label).digest());
const elf = Buffer.from("synthetic controller ELF bytes, never deployed");
const labels = {synthetic:true, profile:"test", cluster:"localnet"} as const;
const binding: Binding = {...labels, genesis:syntheticKey("genesis"), program:syntheticKey("program"), binaryHash:sha256(elf),
  state:syntheticKey("state"), principalMint:syntheticKey("principal-mint"), feeMint:syntheticKey("fee-mint"),
  fees:syntheticKey("fees"), intake:syntheticKey("intake"), source:syntheticKey("source"),
  principal:100n, accrued:10n, initialFeeBalance:15n};
const vault = syntheticKey("vault"), successor = syntheticKey("successor");
const programId = new PublicKey(binding.program);
const custody = findProgramAddress([decodeBase58(binding.state)], programId);
const receiver = findProgramAddress([Buffer.from("intake"), decodeBase58(binding.state)], programId).address.toString();
const programData = findProgramAddress([decodeBase58(binding.program)], new PublicKey(loader)).address.toString();
const migrationTime = 1_700_000_000n;
const history: Checkpoint[] = [{position:vault, claimed:0n}, {position:vault, claimed:3n}, {position:successor, claimed:3n},
  {position:successor, claimed:10n}, {position:vault, claimed:10n}];

function tokenAccount(mint: string, owner: string, amount: bigint) {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(mint));
  data.set(decodeBase58(owner), 32);
  data.writeBigUInt64LE(amount, 64);
  data[108] = 1;
  return data;
}
// One bank read: the accounts controller.localnet.mjs observes, for the binding `b` at `step`.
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
  [step.position, b.principalMint, b.fees, b.feeMint, b.intake, receiver]
    .forEach((key, k) => state.set(decodeBase58(key), 24+32*k));
  state[216] = custody.bump;
  state[217] = state[218] = state[219] = 1;
  state.set(decodeBase58(b.source), 220);
  state.writeBigUInt64LE(b.principal*11n/100n, 256);
  state.writeBigUInt64LE(90_000n, 264);
  state.writeBigInt64LE(migrationTime, 272);
  state.writeBigUInt64LE(b.accrued, 280);
  const mint = (supply: bigint) => { const data = Buffer.alloc(82); data.writeBigUInt64LE(supply, 36); data[45] = 1; return data; };
  const owner = custody.address.toString();
  const rows: [string, string, Buffer][] = [
    [b.program, loader, executable], [programData, loader, pd], [b.state, b.program, state],
    [b.principalMint, tokenProgram, mint(b.principal + 5n)], [b.feeMint, tokenProgram, mint(b.initialFeeBalance + 7n)],
    [vault, tokenProgram, tokenAccount(b.principalMint, owner, step.position === vault ? b.principal : 0n)],
    [successor, tokenProgram, tokenAccount(b.principalMint, owner, step.position === successor ? b.principal : 0n)],
    [b.fees, tokenProgram, tokenAccount(b.feeMint, owner, b.initialFeeBalance-step.claimed)],
    [b.intake, tokenProgram, tokenAccount(b.feeMint, receiver, step.claimed)]];
  // One row per address: a binding whose two mints are the same account has one mint row.
  return rows.filter(([address], i) => rows.findIndex(row => row[0] === address) === i)
    .map(([address, owner, data]) => ({address, owner, executable: address === b.program, data}));
}
// A consistent history for the binding with `changes` applied and the given checkpoints.
function bankHistory(changes: Partial<Binding> = {}, checkpoints = history) {
  const b = {...binding, ...changes};
  const steps = checkpoints.map(step => ({...step}));
  const prefixes: Prefix[] = steps.map((step, index) => ({...labels, index, genesis:b.genesis, slot:10+index, accounts:bankAt(b, step)}));
  // The bytes of one account in one prefix, shared with that prefix, so a test can change them.
  const bytes = (index: number, address: string) => {
    const account = prefixes[index].accounts.find(a => a.address === address);
    assert.ok(account, address);
    return Buffer.from(account.data.buffer, account.data.byteOffset, account.data.byteLength);
  };
  return {b, steps, prefixes, bytes};
}
type Bank = ReturnType<typeof bankHistory>;

function checkPrefixes() {
  const clean = bankHistory();
  const proof = verifyPrefixes(clean.b, clean.steps, clean.prefixes);
  assert.equal(proof.synthetic, true);
  assert.equal(proof.profile, "test");
  assert.equal(proof.cluster, "localnet");
  assert.equal(proof.coverage, "partial");
  assert.equal(proof.policyVersion, "f7-localnet-v2");
  assert.deepEqual(proof.lots, {principal:"synthetic-principal", fees:"synthetic-fee-lot"});
  assert.deepEqual(proof.pool, {chain:"synthetic-localnet", address:binding.state});
  assert.deepEqual(proof.positionsOrLpRefs, history.map(step => step.position));
  assert.deepEqual(proof.permittedFeeOnlyRightsRefs, [binding.fees, binding.intake]);
  assert.deepEqual(proof.authorityAndRestrictionsRefs, [binding.binaryHash, programData, custody.address.toString()]);
  assert.deepEqual(proof.quarantinedSurplus, history.map(() => ({position:0n, feeReserve:0n, intake:0n, retired:0n})));
  assert.equal(proof.principalCustodyRefs.length, history.length);
  assert.equal(new Set(proof.principalCustodyRefs).size, history.length);
  assert.equal(proof.controlSnapshotRef, proof.principalCustodyRefs.at(-1));
  assert.equal(proof.evidenceSetRef, sha256(proof.principalCustodyRefs.join("")));
  // The same history read again verifies to the same references.
  const again = bankHistory();
  assert.deepEqual(verifyPrefixes(again.b, again.steps, again.prefixes), proof);

  // Units anyone sent into custody are reported as quarantined surplus, never as principal or
  // fees, and never fail the history: the position, the fee reserve, the intake and a retired vault.
  const surplus = bankHistory();
  const add = (index: number, address: string, units: bigint) => {
    const data = surplus.bytes(index, address);
    data.writeBigUInt64LE(data.readBigUInt64LE(64)+units, 64);
  };
  add(0, vault, 1n); add(1, binding.fees, 2n); add(2, binding.intake, 3n); add(3, vault, 4n); add(4, successor, 5n);
  assert.deepEqual(verifyPrefixes(surplus.b, surplus.steps, surplus.prefixes).quarantinedSurplus, [
    {position:1n, feeReserve:0n, intake:0n, retired:0n}, {position:0n, feeReserve:2n, intake:0n, retired:0n},
    {position:0n, feeReserve:0n, intake:3n, retired:0n}, {position:0n, feeReserve:0n, intake:0n, retired:4n},
    {position:0n, feeReserve:0n, intake:0n, retired:5n}]);

  const state = (bank: Bank, index: number) => bank.bytes(index, binding.state);
  const other = syntheticKey("other");
  const resize = (bank: Bank, address: string, size: number) => {
    bank.prefixes[2].accounts = bank.prefixes[2].accounts.map(a => a.address === address ? {...a, data:Buffer.concat([a.data, Buffer.alloc(1)]).subarray(0, size)} : a);
  };
  // Histories that are consistent in every account and break only one binding or checkpoint rule.
  const step = (position: string, claimed: bigint): Checkpoint => ({position, claimed});
  const histories: [string, Bank][] = [
    ["empty history", bankHistory({}, [])],
    ["zero principal", bankHistory({principal:0n})],
    ["one mint for principal and fees", bankHistory({feeMint:binding.principalMint})],
    ["short genesis", bankHistory({genesis:encodeBase58(Buffer.alloc(31, 7))})],
    ["first checkpoint already claimed", bankHistory({}, [step(vault, 1n), ...history.slice(1)])],
    ["claim going back", bankHistory({}, [...history.slice(0, 2), step(successor, 2n), ...history.slice(3)])],
  ];
  for (const [name, bank] of histories)
    assert.throws(() => verifyPrefixes(bank.b, bank.steps, bank.prefixes), /Incomplete synthetic principal evidence/, name);
  const refusals: [string, (bank: Bank) => void][] = [
    // Prefix fields.
    ["prefix synthetic label", bank => { (bank.prefixes[2] as {synthetic: unknown}).synthetic = false; }],
    ["prefix profile", bank => { (bank.prefixes[2] as {profile: unknown}).profile = "devnet"; }],
    ["prefix cluster", bank => { (bank.prefixes[2] as {cluster: unknown}).cluster = "devnet"; }],
    ["prefix index", bank => { bank.prefixes[2].index = 3; }],
    ["prefix genesis", bank => { bank.prefixes[2].genesis = other; }],
    ["negative slot", bank => { bank.prefixes[0].slot = -1; }],
    ["fractional slot", bank => { bank.prefixes[2].slot = 12.5; }],
    ["slot going back", bank => { bank.prefixes[2].slot = 10; }],
    ["missing account", bank => { bank.prefixes[2].accounts = bank.prefixes[2].accounts.filter(a => a.address !== binding.state); }],
    ["duplicated account", bank => { bank.prefixes[2].accounts = [...bank.prefixes[2].accounts, bank.prefixes[2].accounts[5]]; }],
    ["account owner", bank => { bank.prefixes[2].accounts = bank.prefixes[2].accounts.map(a => a.address === binding.fees ? {...a, owner:binding.program} : a); }],
    ["executable flag", bank => { bank.prefixes[2].accounts = bank.prefixes[2].accounts.map(a => a.address === binding.program ? {...a, executable:false} : a); }],
    // Binding and checkpoints.
    ["one checkpoint short", bank => { bank.steps.pop(); }],
    ["first checkpoint claim", bank => { bank.steps[0].claimed = 1n; }],
    ["checkpoint claim going back", bank => { bank.steps[2].claimed = 2n; }],
    ["claim over the accrued lot", bank => { bank.steps[3].claimed = bank.steps[4].claimed = binding.accrued+1n; }],
    ["fee lot over the opening fee balance", bank => { bank.b.initialFeeBalance = binding.accrued-1n; }],
    ["shared mint", bank => { bank.b.feeMint = binding.principalMint; }],
    ["binding label", bank => { (bank.b as {cluster: unknown}).cluster = "devnet"; }],
    // The sealed program.
    ["program account length", bank => { resize(bank, binding.program, 37); }],
    ["program account tag", bank => { bank.bytes(2, binding.program).writeUInt32LE(3); }],
    ["ProgramData tag", bank => { bank.bytes(2, programData).writeUInt32LE(2); }],
    ["upgrade authority", bank => { bank.bytes(2, programData)[12] = 1; }],
    ["deployed binary", bank => { bank.bytes(2, programData)[45] ^= 1; }],
    ["program to ProgramData link", bank => { bank.bytes(2, binding.program).set(decodeBase58(other), 4); }],
    // Controller state.
    ["state length", bank => { bank.prefixes[2].accounts = bank.prefixes[2].accounts.map(a => a.address === binding.state ? {...a, data:a.data.subarray(0, 287)} : a); }],
    ["funded phase", bank => { state(bank, 2).writeBigUInt64LE(2n); }],
    ["remaining fee allowance", bank => { state(bank, 2).writeBigUInt64LE(binding.accrued-3n+1n, 8); }],
    ["principal floor", bank => { state(bank, 2).writeBigUInt64LE(binding.principal+1n, 16); }],
    ...["position", "principal mint", "fee reserve", "fee mint", "intake", "intake owner"].map((name, k) =>
      ["state " + name + " key", (bank: Bank) => { state(bank, 2).set(decodeBase58(other), 24+32*k); }] as [string, (bank: Bank) => void]),
    ["custody bump", bank => { state(bank, 2)[216] ^= 1; }],
    ...["synthetic", "profile", "cluster"].map((name, k) =>
      ["state " + name + " byte", (bank: Bank) => { state(bank, 2)[217+k] = 0; }] as [string, (bank: Bank) => void]),
    ["source key", bank => { state(bank, 2).set(decodeBase58(other), 220); }],
    ["refreshed flag over 1", bank => { state(bank, 4)[252] = 2; }],
    ["refreshed flag going back", bank => { state(bank, 1)[252] = 1; }],
    ["timed units", bank => { state(bank, 2).writeBigUInt64LE(binding.principal*11n/100n+1n, 256); }],
    ["cliff", bank => { state(bank, 2).writeBigUInt64LE(89_999n, 264); }],
    ["no migration time", bank => { for (let i=0; i<history.length; i++) state(bank, i).writeBigInt64LE(0n, 272); }],
    ["migration time moved", bank => { state(bank, 2).writeBigInt64LE(migrationTime+1n, 272); }],
    ["fee cap", bank => { state(bank, 2).writeBigUInt64LE(binding.accrued+1n, 280); }],
    // Mints.
    ["mint length", bank => { resize(bank, binding.feeMint, 83); }],
    ["principal mint authority", bank => { bank.bytes(2, binding.principalMint)[0] = 1; }],
    ["fee mint freeze authority", bank => { bank.bytes(2, binding.feeMint)[46] = 1; }],
    ["uninitialized mint", bank => { bank.bytes(2, binding.principalMint)[45] = 0; }],
    // Custody token accounts.
    ["token account length", bank => { resize(bank, binding.intake, 166); }],
    ["position shortfall", bank => { bank.bytes(2, successor).writeBigUInt64LE(binding.principal-1n, 64); }],
    ["fee reserve shortfall", bank => { bank.bytes(2, binding.fees).writeBigUInt64LE(binding.initialFeeBalance-3n-1n, 64); }],
    ["intake shortfall", bank => { bank.bytes(2, binding.intake).writeBigUInt64LE(2n, 64); }],
    ["position custody owner", bank => { bank.bytes(2, successor).set(decodeBase58(other), 32); }],
    ["intake owner", bank => { bank.bytes(2, binding.intake).set(decodeBase58(custody.address.toString()), 32); }],
    ["fee reserve mint", bank => { bank.bytes(2, binding.fees).set(decodeBase58(binding.principalMint)); }],
    ["delegate", bank => { bank.bytes(2, binding.fees)[72] = 1; }],
    ["native account", bank => { bank.bytes(2, binding.intake)[109] = 1; }],
    ["close authority", bank => { bank.bytes(2, successor)[129] = 1; }],
    ["frozen account", bank => { bank.bytes(2, binding.fees)[108] = 2; }],
    ["retired vault mint", bank => { bank.bytes(2, vault).set(decodeBase58(binding.feeMint)); }],
  ];
  assert.equal(new Set([...histories, ...refusals].map(([name]) => name)).size, histories.length+refusals.length);
  for (const [name, change] of refusals) {
    const bank = bankHistory();
    change(bank);
    assert.throws(() => verifyPrefixes(bank.b, bank.steps, bank.prefixes), /Incomplete synthetic principal evidence/, name);
  }
}


// localnet-03 (research-09 F12; owner decisions Q13 (a) of 7 Dec 2026, F1 (B) and R5 of 8 Dec, O5 of 9 Dec): the
// same custody history under a 0% configuration, configuration only. The launch admits a fee lot of 0 and opens with
// an empty fee reserve, so every checkpoint claims 0: the zero-amount claim drill reads "nothing to claim" and sends
// nothing. controller.localnet.mjs runs the same launch on the loopback validator. The verifier divides only by the
// constant 100 (the timed share of the principal), so a zero fee lot cannot reach a BigInt division by zero.
function checkZeroFeePrefixes() {
  const zero = {accrued:0n, initialFeeBalance:0n};
  const drill: Checkpoint[] = history.map(({position}) => ({position, claimed:0n}));
  // Z47 in docs/bark/engineering/zero-fee/SPEC.md: a fee lot of 0 with an opening fee balance of 0 verifies, and
  // nothing in custody is left over.
  const clean = bankHistory(zero, drill);
  assert.deepEqual(verifyPrefixes(clean.b, clean.steps, clean.prefixes).quarantinedSurplus,
    drill.map(() => ({position:0n, feeReserve:0n, intake:0n, retired:0n})));

  // No unit in custody goes unaccounted for (O5): units anyone sends into the fee reserve or the intake of a 0% launch
  // are never earned and never claimable. Each is reported as quarantined surplus, and the history still verifies.
  const stray = bankHistory(zero, drill);
  const add = (index: number, address: string, units: bigint) => {
    const data = stray.bytes(index, address);
    data.writeBigUInt64LE(data.readBigUInt64LE(64)+units, 64);
  };
  add(1, binding.fees, 1n); add(2, binding.intake, 2n); add(3, binding.fees, 3n); add(3, binding.intake, 4n);
  assert.deepEqual(verifyPrefixes(stray.b, stray.steps, stray.prefixes).quarantinedSurplus, [
    {position:0n, feeReserve:0n, intake:0n, retired:0n}, {position:0n, feeReserve:1n, intake:0n, retired:0n},
    {position:0n, feeReserve:0n, intake:2n, retired:0n}, {position:0n, feeReserve:3n, intake:4n, retired:0n},
    {position:0n, feeReserve:0n, intake:0n, retired:0n}]);

  // A state that carries a fee allowance or a fee cap is not the zero configuration, and neither is a checkpoint that
  // claims a unit, even with that unit sitting in the intake. Each refuses.
  const refusals: [string, (bank: Bank) => void][] = [
    ["remaining fee allowance on a zero lot", bank => { bank.bytes(2, binding.state).writeBigUInt64LE(1n, 8); }],
    ["fee cap on a zero lot", bank => { bank.bytes(2, binding.state).writeBigUInt64LE(1n, 280); }],
    ["claim of one unit from a zero lot", bank => {
      for (const step of bank.steps.slice(1)) step.claimed = 1n;
      for (let i = 1; i < bank.prefixes.length; i++) bank.bytes(i, binding.intake).writeBigUInt64LE(1n, 64);
    }],
  ];
  for (const [name, change] of refusals) {
    const bank = bankHistory(zero, drill);
    change(bank);
    assert.throws(() => verifyPrefixes(bank.b, bank.steps, bank.prefixes), /Incomplete synthetic principal evidence/, name);
  }
}
