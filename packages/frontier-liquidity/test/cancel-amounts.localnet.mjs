// Test-only amounts check for the creator's cancel of a sealed, unfunded launch and for the
// deposit of a sealed launch that holds stray units (owner decision N8: an independently
// authored, test-only money check). A separate session from the implementer wrote it from the
// specification in section 4.6 of docs/frontier/liquidity-controller-and-lp-locks.md, and not
// from the program source. This revision was made by a separate session from the implementer of
// queue item prot-12-controller-deposit-dust, from the revised section 4.6 (the deposit rule for
// stray units, finding rev12-w-004), and also not from the program source.
// Synthetic localnet only: every signer is an ephemeral in-memory handle and every unit is a
// genesis fixture. This is a same-model check. It is not an audit.
//
// The check keeps its own ledger: a map from every token account to the balance the
// specification gives it, and the amount words of every launch state. It applies each step to
// that ledger first, sends the transaction, and then reads every tracked account in one call
// and compares. A refused transaction is sent and finalized as failed, must change nothing, and
// prints one JSON evidence row (refusal below).
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { start, signer as testSigner, mint, token, settlementFixtureId } from "@bark/frontier-localnet/test";
import { PublicKey, encodeBase58, decodeBase58, findProgramAddress } from "@bark/solana";
import { compileMessage, u64, TOKEN_PROGRAM, SYSTEM_PROGRAM } from "@bark/txbuilder";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-FUNDED-LAUNCH").question);
requireAssumption("DECISION-Q01-FUNDED-LAUNCH");

const argument = process.argv[2];
if (process.argv.length > 3 || (argument !== undefined && argument !== "paired"))
  throw Error("Unknown argument: run with no argument or with \"paired\"");
const build = argument === "paired" ? "paired" : "standalone";

// Amounts. They differ per launch and per account, so a unit that lands in the wrong place, a
// swapped launch or a 32-bit truncation shows up as a wrong number.
const PRINCIPAL_1 = 1009n, FEE_CAP_1 = 41n, STRAY_INTO_FEE_RESERVE_1 = 3n;
const PRINCIPAL_2 = 777n, FEE_CAP_2 = 29n, STRAY_INTO_VAULT_2 = 7n, STRAY_INTO_SOURCE_2 = 5n;
const FEE_CAP_3 = 13n;
const PRINCIPAL_4 = (1n << 32n) + 57n, FEE_CAP_4 = (1n << 33n) + 1n;
const PRINCIPAL_5 = 613n, FEE_CAP_5 = 23n;
const STRAY_INTO_FEE_RESERVE_5 = 4n, STRAY_INTO_VAULT_5 = 9n, STRAY_INTO_INTAKE_5 = 8n, STRAY_INTO_SOURCE_5 = 6n;
// Launches 6 and 7 are twins with the same principal and fee cap. Only launch 6 gets stray units.
const PRINCIPAL_TWIN = 271n, FEE_CAP_TWIN = 19n;
const STRAY_INTO_FEE_RESERVE_6 = 2n, STRAY_INTO_VAULT_6 = 3n, STRAY_INTO_INTAKE_6 = 5n, STRAY_INTO_SOURCE_6 = 1n;
const STRAY_PRINCIPAL_AT_GENESIS = 43n, STRAY_FEE_AT_GENESIS = 29n, CREATOR_AT_GENESIS = 11n;
const FIXTURE_LAMPORTS = 1_000_000_000;

const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const program = build === "paired" ? settlementFixtureId("controller") : encodeBase58(randomBytes(32));
const fresh = () => encodeBase58(randomBytes(32));
function derive(seeds, id = program) {
  const { address, bump } = findProgramAddress(seeds, new PublicKey(id));
  return { address: address.toString(), bump };
}
const programData = derive([decodeBase58(program)], loader).address;

// The payer pays the transaction fees and stands for the creator's wallet. The stray sender is
// a third party with its own token accounts. Each launch has its own state signer: the
// creator's key for that launch.
const payer = testSigner(), stray = testSigner();
function launch(name, feeCap) {
  const state = testSigner(), seed = decodeBase58(state.publicKey);
  return { name, state, feeCap, custody: derive([seed]), intakeOwner: derive(["intake", seed]),
    vault: fresh(), fees: fresh(), intake: fresh(), source: fresh() };
}
const one = launch("launch1", FEE_CAP_1), two = launch("launch2", FEE_CAP_2);
const three = launch("launch3", FEE_CAP_3), four = launch("launch4", FEE_CAP_4);
const five = launch("launch5", FEE_CAP_5), six = launch("launch6", FEE_CAP_TWIN), seven = launch("launch7", FEE_CAP_TWIN);
const launches = [one, two, three, four, five, six, seven];
const principalMint = fresh(), feeMint = fresh();
const strayPrincipal = fresh(), strayFee = fresh(), creatorAccount = fresh();
// Another empty token account of the principal mint, owned by the custody authority of launch 2.
// It is never sealed, so a deposit into it must refuse.
const otherVault = fresh();

const tokens = [];
function track(label, address, mintAddress, owner, genesis) {
  tokens.push({ kind: "token", label, address, mint: mintAddress, owner, genesis,
    image: token(address, mintAddress, owner, genesis).data });
}
for (const [l, sourceUnits] of [[one, PRINCIPAL_1], [two, PRINCIPAL_2], [three, 0n], [four, PRINCIPAL_4],
  [five, PRINCIPAL_5], [six, PRINCIPAL_TWIN], [seven, PRINCIPAL_TWIN]]) {
  track(l.name + ".positionVault", l.vault, principalMint, l.custody.address, 0n);
  track(l.name + ".feeReserve", l.fees, feeMint, l.custody.address, 0n);
  track(l.name + ".intake", l.intake, feeMint, l.intakeOwner.address, 0n);
  track(l.name + ".source", l.source, principalMint, l.state.publicKey, sourceUnits);
}
track("launch2.otherVault", otherVault, principalMint, two.custody.address, 0n);
track("stray.principal", strayPrincipal, principalMint, stray.publicKey, STRAY_PRINCIPAL_AT_GENESIS);
track("stray.fee", strayFee, feeMint, stray.publicKey, STRAY_FEE_AT_GENESIS);
track("creator.principal", creatorAccount, principalMint, payer.publicKey, CREATOR_AT_GENESIS);

// A mint's genesis supply is the sum of its genesis balances, so conservation is exact.
const mints = [["principalMint", principalMint], ["feeMint", feeMint]].map(([label, address]) => {
  const supply = tokens.filter(t => t.mint === address).reduce((sum, t) => sum + t.genesis, 0n);
  return { kind: "mint", label, address, supply, image: mint(address, supply).data };
});
assert.equal(mints[0].supply, 4294970348n);
assert.equal(mints[1].supply, 29n);
const states = launches.map(l => ({ kind: "state", label: l.name + ".state", address: l.state.publicKey }));
const watched = [...states, ...tokens, ...mints];
const mintOf = new Map(tokens.map(t => [t.address, t.mint]));

// ---- The independent ledger model, written from the specification. ----
// The seven launch accounts of the seal and the deposit, in instruction order. A substitute
// replaces one of them by name.
function accountsOf(l, substitute = {}) {
  const named = { vault: l.vault, fees: l.fees, intake: l.intake, source: l.source, principalMint, feeMint,
    intakeOwner: l.intakeOwner.address };
  for (const [slot, address] of Object.entries(substitute)) {
    assert.ok(slot in named, "unknown launch account: " + slot);
    named[slot] = address;
  }
  return [named.vault, named.fees, named.intake, named.source, named.principalMint, named.feeMint, named.intakeOwner];
}
let model = {
  upgradeAuthority: true,
  balance: new Map(tokens.map(t => [t.address, t.genesis])),
  state: new Map(states.map(s => [s.address, { phase: 0n, remaining: 0n, floor: 0n, timed: 0n, feeCap: 0n }])),
  sealed: new Map(), // state address -> the seven accounts named at its seal
};
const copy = m => ({ upgradeAuthority: m.upgradeAuthority, balance: new Map(m.balance),
  state: new Map([...m.state].map(([address, words]) => [address, { ...words }])), sealed: new Map(m.sealed) });
function move(m, from, to, units) {
  assert.equal(mintOf.get(from), mintOf.get(to), "one mint per transfer");
  assert.ok(units > 0n && m.balance.get(from) >= units, "the scenario never overdraws");
  m.balance.set(from, m.balance.get(from) - units);
  m.balance.set(to, m.balance.get(to) + units);
}
// Each rule returns the custom error the specification gives, or null after applying its effect.
const rule = {
  removeUpgradeAuthority: () => m => { m.upgradeAuthority = false; return null; },
  transfer: (from, to, units) => m => { move(m, from, to, units); return null; },
  seal: l => m => {
    if (m.upgradeAuthority) return 4;
    const s = m.state.get(l.state.publicKey), units = m.balance.get(l.source);
    if (s.phase !== 0n) return 5;
    // The seal admits only an empty position vault, fee reserve and intake (7 otherwise). The
    // scenario seals only well-formed launches; the seal's refusals are outside this check.
    assert.ok(m.balance.get(l.vault) === 0n && m.balance.get(l.fees) === 0n && m.balance.get(l.intake) === 0n &&
      units > 0n, "the scenario seals only well-formed launches");
    Object.assign(s, { phase: 2n, floor: units, remaining: l.feeCap, feeCap: l.feeCap, timed: units * 11n / 100n });
    m.sealed.set(l.state.publicKey, accountsOf(l).join());
    return null;
  },
  // Section 4.6: the deposit refuses with 5 unless the launch is sealed and unfunded, and with 7
  // when one of the seven accounts is not the sealed one or the source holds less than the
  // sealed floor. It reads no balance of the position vault, the fee reserve or the intake, so a
  // stray unit there neither blocks it nor changes it. It moves exactly the floor from the source to
  // the position vault, so any units beside the floor stay in the source. Of the amount words it
  // writes only the phase (funded).
  deposit: (l, substitute) => m => {
    if (m.upgradeAuthority) return 4;
    const s = m.state.get(l.state.publicKey);
    if (s.phase !== 2n) return 5;
    if (accountsOf(l, substitute).join() !== m.sealed.get(l.state.publicKey)) return 7;
    if (m.balance.get(l.source) < s.floor) return 7;
    move(m, l.source, l.vault, s.floor);
    s.phase = 1n;
    return null;
  },
  cancel: (l, signed) => m => {
    if (m.upgradeAuthority) return 4;
    const s = m.state.get(l.state.publicKey);
    if (!signed || s.phase !== 2n) return 5;
    s.phase = 3n; // One word. No balance and no other amount word changes.
    return null;
  },
};

// ---- Instructions. ----
const ro = pubkey => ({ pubkey, isWritable: false, isSigner: false });
const rw = pubkey => ({ pubkey, isWritable: true, isSigner: false });
const signs = (pubkey, isWritable) => ({ pubkey, isWritable, isSigner: true });
const common = (l, signed) => [signed ? signs(l.state.publicKey, true) : rw(l.state.publicKey),
  ro(program), ro(programData), ro(l.custody.address), ro(TOKEN_PROGRAM)];
const launchAccounts = (l, substitute) => {
  const [vault, fees, intake, source, principal, fee, intakeOwner] = accountsOf(l, substitute);
  return [rw(vault), ro(fees), ro(intake), rw(source), ro(principal), ro(fee), ro(intakeOwner)];
};
const action = {
  removeUpgradeAuthority: () => ({ rule: rule.removeUpgradeAuthority(),
    ix: { programId: loader, keys: [rw(programData), signs(payer.publicKey, true)], data: Uint8Array.of(4, 0, 0, 0) } }),
  seal: l => ({ launch: l, rule: rule.seal(l), ix: { programId: program, keys: [...common(l, true), ...launchAccounts(l)],
    data: Uint8Array.of(0, l.custody.bump, l.intakeOwner.bump, ...u64(l.feeCap)) } }),
  deposit: (l, substitute) => ({ launch: l, rule: rule.deposit(l, substitute), ix: { programId: program,
    keys: [...common(l, true), ...launchAccounts(l, substitute)], data: Uint8Array.of(4) } }),
  cancel: (l, signed = true) => ({ launch: l, cancels: true, rule: rule.cancel(l, signed), ix: { programId: program,
    keys: [...common(l, signed), ro(l.vault), ro(l.fees)], data: Uint8Array.of(6) } }),
  // An ordinary SPL Token transfer, signed by the owner of the paying account.
  transfer: (from, to, owner, units) => ({ rule: rule.transfer(from, to, units), ix: { programId: TOKEN_PROGRAM,
    keys: [rw(from), rw(to), signs(owner, false)], data: Uint8Array.of(3, ...u64(units)) } }),
};

const fixtures = [
  ...mints.map(m => mint(m.address, m.supply)),
  { address: payer.publicKey, owner: SYSTEM_PROGRAM, data: Buffer.alloc(0) },
  ...states.map(s => ({ address: s.address, owner: program, data: Buffer.alloc(288) })),
  ...tokens.map(t => token(t.address, t.mint, t.owner, t.genesis)),
];
// The attribution, checked before the validator starts: a token error that the controller only passes on from a CPI
// shows SPL Token failing first, so it fails the check, and so does a log that names no failing program.
const passedOn = ["Program " + program + " invoke [1]", "Program " + TOKEN_PROGRAM + " invoke [2]",
  "Program " + TOKEN_PROGRAM + " failed: custom program error: 0xe", "Program " + program + " failed: custom program error: 0xe"];
assert.equal(failingProgram("attribution", [passedOn[0], passedOn[3]], 14, program), program);
assert.throws(() => failingProgram("attribution", passedOn, 14, program), /another program/);
assert.throws(() => failingProgram("attribution", passedOn.slice(0, 2), 14, program), /no failing program/);
const controller = { program, authority: payer.publicKey };
const session = await start(build === "paired" ? { settlement: true, controller, accounts: fixtures }
  : { controller, accounts: fixtures });
const { rpc, evidence } = session;
const commitment = { commitment: "confirmed" }, finalized = { commitment: "finalized" };
const signers = [payer, stray, ...launches.map(l => l.state)];
const sent = new Set();
// tip is the slot of the latest transaction this check landed.
let previousHash, last, tip = 0, checkedSteps = 0, refusedTransactions = 0, refusalRows = 0;

async function submit(title, instructions, expected) {
  // A new blockhash makes a repeated instruction a distinct transaction.
  let hash;
  for (let attempt = 0; attempt < 100; attempt++) {
    hash = (await rpc("getLatestBlockhash", [commitment])).value.blockhash;
    if (hash !== previousHash) break;
    await delay(50);
  }
  assert.notEqual(hash, previousHash, title);
  previousHash = hash;
  const message = compileMessage(instructions, payer.publicKey, decodeBase58(hash));
  const signatures = message.keys.slice(0, message.numRequiredSignatures).map(key => {
    const handle = signers.find(s => s.publicKey === key);
    assert.ok(handle, title + ": no signer handle");
    return handle.sign(message.bytes);
  });
  const wire = Buffer.concat([Uint8Array.of(signatures.length), ...signatures, message.bytes]).toString("base64");
  let fee = null;
  if (expected !== null) {
    const simulated = await rpc("simulateTransaction", [wire, { ...commitment, encoding: "base64", sigVerify: true }]);
    assert.deepEqual(simulated.value.err, expected, title + ": " + JSON.stringify(simulated.value.logs));
    // The fee this message costs, quoted before it is sent.
    const quoted = (await rpc("getFeeForMessage", [Buffer.from(message.bytes).toString("base64"), commitment])).value;
    assert.ok(Number.isSafeInteger(quoted) && quoted >= 0, title + ": no fee quote");
    fee = BigInt(quoted);
  }
  // Sent without preflight, so an expected refusal is committed as a failed transaction.
  const signature = await rpc("sendTransaction", [wire, { encoding: "base64", skipPreflight: true }]);
  assert.equal(signature, encodeBase58(signatures[0]), title);
  assert.ok(!sent.has(signature), title + ": replayed transaction");
  sent.add(signature);
  // A success counts once confirmed; a refusal only once finalized (R3-G7b-001).
  for (let attempt = 0; attempt < 600; attempt++) {
    const row = (await rpc("getSignatureStatuses", [[signature]])).value[0];
    if (row && (row.confirmationStatus === "finalized" || (expected === null && row.confirmationStatus === "confirmed"))) {
      if (expected === null && row.err) {
        const failed = await rpc("getTransaction", [signature, { ...commitment, maxSupportedTransactionVersion: 0 }]);
        throw Error(title + ": " + JSON.stringify(row.err) + " " + JSON.stringify(failed?.meta?.logMessages));
      }
      assert.deepEqual(row.err, expected, title);
      tip = Math.max(tip, row.slot);
      return { signature, slot: row.slot, fee };
    }
    await delay(100);
  }
  throw Error(title + ": local confirmation timed out");
}

// ---- Refusal evidence (R3-G7b-001). ----
// A refused step is read back at finalized. The tracked accounts and the fee payer are read in the finalized bank
// before it (from the latest landed slot on) and after it (from its own slot on). Every tracked account is unchanged;
// the payer differs only in lamports, by exactly the quoted fee, which the transaction's own balances show too. The
// logs must show the instruction's own program as the one that failed first, so a refusal that another program
// raised, for example SPL Token through a CPI, fails the check. Each refused step prints one JSON evidence row.
async function refusal(title, instructions, expected) {
  const top = instructions[expected.InstructionError[0]].programId;
  const tracked = [...watched, { label: "payer", address: payer.publicKey }], at = watched.length;
  const before = await finalBank(tracked, tip);
  const { signature, slot, fee } = await submit(title, instructions, expected);
  const landed = await rpc("getTransaction", [signature, { ...finalized, encoding: "json", maxSupportedTransactionVersion: 0 }]);
  assert.ok(landed, title + ": no finalized transaction");
  assert.deepEqual([landed.slot, landed.transaction.signatures[0], landed.transaction.message.accountKeys[0]],
    [slot, signature, payer.publicKey], title);
  assert.deepEqual(landed.meta.err, expected, title);
  const program = failingProgram(title, landed.meta.logMessages, expected.InstructionError[1].Custom, top);
  const after = await finalBank(tracked, slot);
  assert.ok(before.slot < slot && after.slot >= slot, title + ": finalized reads out of order");
  for (let i = 0; i < at; i++) assert.deepEqual(after.value[i], before.value[i], title + ": " + tracked[i].label + " changed");
  const [was, is] = [before.value[at], after.value[at]];
  assert.deepEqual([is.owner, is.executable, is.data], [was.owner, was.executable, was.data], title + ": payer");
  const { fee: charged, preBalances, postBalances } = landed.meta;
  assert.deepEqual(postBalances.slice(1), preBalances.slice(1), title + ": balances other than the fee payer's");
  assert.deepEqual([BigInt(charged), BigInt(was.lamports) - BigInt(is.lamports), BigInt(preBalances[0]), BigInt(postBalances[0])],
    [fee, fee, BigInt(was.lamports), BigInt(is.lamports)], title + ": fee payer debit");
  console.log(JSON.stringify({ ...evidence, check: "cancel-amounts", build, refusal: ++refusalRows, step: title,
    signature: signature.slice(0, 8) + "..." + signature.slice(-8), slot, commitment: "finalized", beforeSlot: before.slot,
    afterSlot: after.slot, err: expected, program, instructionProgram: top, feeLamports: String(fee), payer: payer.publicKey,
    accounts: tracked.map((t, i) => ({ label: t.label, address: t.address,
      before: digest(t.address, before.value[i]), after: digest(t.address, after.value[i]) })) }));
  return slot;
}
// One read of the tracked accounts in the finalized bank, once the finalized slot has reached `slot`.
async function finalBank(tracked, slot) {
  for (let poll = 0; await rpc("getSlot", [finalized]) < slot; poll++) {
    if (poll === 300) throw Error("local finalization timed out");
    await delay(200);
  }
  const { context, value } = await rpc("getMultipleAccounts",
    [tracked.map(t => t.address), { ...finalized, encoding: "base64", minContextSlot: slot }]);
  assert.ok(context.slot >= slot);
  return { slot: context.slot, value };
}
// The programs that the logs show failing, innermost first. The first is where the error started. It must be the
// instruction's own program, which also fails last; each reports this custom error.
function failingProgram(title, logs, error, top) {
  const failed = (logs ?? []).map(entry => /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) failed: (.+)$/.exec(entry)).filter(Boolean);
  assert.ok(failed.length > 0, title + ": no failing program in the logs");
  for (const [, , reason] of failed) assert.equal(reason, "custom program error: 0x" + error.toString(16), title);
  assert.equal(failed.at(-1)[1], top, title + ": the instruction's own program did not fail");
  assert.equal(failed[0][1], top, title + ": the refusal came from another program");
  return failed[0][1];
}
// The SHA-256 of one account as read: its address, owner, lamports (u64 little-endian), executable flag and data. An
// absent account is recorded as absent, never as a digest.
function digest(address, account) {
  if (account === null) return "absent";
  return createHash("sha256").update(decodeBase58(address)).update(decodeBase58(account.owner))
    .update(u64(BigInt(account.lamports))).update(Uint8Array.of(account.executable ? 1 : 0))
    .update(Buffer.from(account.data[0], "base64")).digest("hex");
}

// One read of every tracked account, compared with the model and with the genesis images.
async function check(title, minContextSlot = 0, level = commitment) {
  const { context, value } = await rpc("getMultipleAccounts",
    [watched.map(w => w.address), { ...level, encoding: "base64", minContextSlot }]);
  assert.ok(context.slot >= minContextSlot, title);
  assert.equal(value.length, watched.length, title);
  const rows = value.map((row, i) => {
    assert.ok(row, title + ": " + watched[i].label + " is missing");
    return { owner: row.owner, lamports: row.lamports, executable: row.executable, data: Buffer.from(row.data[0], "base64") };
  });
  const totals = new Map(mints.map(m => [m.address, 0n]));
  for (const [i, w] of watched.entries()) {
    const row = rows[i], where = title + ": " + w.label;
    assert.equal(row.executable, false, where);
    assert.equal(row.lamports, FIXTURE_LAMPORTS, where + " lamports");
    if (w.kind === "token") {
      assert.equal(row.owner, TOKEN_PROGRAM, where);
      assert.equal(row.data.length, 165, where);
      const units = row.data.readBigUInt64LE(64);
      assert.equal(units, model.balance.get(w.address), where + " balance");
      // Only the balance word may differ from the genesis image: same mint, owner and no delegate.
      const rest = Buffer.from(row.data);
      rest.writeBigUInt64LE(w.genesis, 64);
      assert.deepEqual(rest, w.image, where + " changed outside its balance word");
      totals.set(w.mint, totals.get(w.mint) + units);
    } else if (w.kind === "mint") {
      assert.equal(row.owner, TOKEN_PROGRAM, where);
      assert.equal(row.data.length, 82, where);
      assert.equal(row.data.readBigUInt64LE(36), w.supply, where + " supply");
      assert.deepEqual(row.data, w.image, where + " changed");
    } else {
      assert.equal(row.owner, program, where);
      assert.equal(row.data.length, 288, where);
      const words = model.state.get(w.address);
      assert.deepEqual({ phase: row.data.readBigUInt64LE(0), remaining: row.data.readBigUInt64LE(8),
        floor: row.data.readBigUInt64LE(16), timed: row.data.readBigUInt64LE(256),
        feeCap: row.data.readBigUInt64LE(280) }, words, where + " amount words");
      if (words.phase === 0n) assert.ok(row.data.every(byte => byte === 0), where + " was never sealed");
    }
  }
  // Conservation: no unit created, destroyed or moved to an account this check does not track.
  for (const m of mints) assert.equal(totals.get(m.address), m.supply, title + ": " + m.label + " conservation");
  checkedSteps++;
  last = rows;
  return rows;
}

// expected is null for a transaction that succeeds, or [instruction index, custom error].
async function step(title, actions, expected) {
  const trial = copy(model);
  let predicted = null;
  for (const [index, a] of actions.entries()) {
    const code = a.rule(trial);
    if (code !== null) { predicted = [index, code]; break; }
  }
  assert.deepEqual(predicted, expected, title + ": the model and the scenario disagree");
  const before = last;
  const instructions = actions.map(a => a.ix);
  const slot = expected === null ? (await submit(title, instructions, null)).slot
    : await refusal(title, instructions, { InstructionError: [expected[0], { Custom: expected[1] }] });
  if (expected === null) model = trial; // A refused transaction leaves the model as it was.
  const after = await check(title, slot, expected === null ? commitment : finalized);
  if (expected !== null) {
    refusedTransactions++;
    assert.deepEqual(after, before, title + ": a refused transaction changed a tracked account");
    return;
  }
  for (const [i, w] of watched.entries()) {
    if (w.kind !== "state") continue;
    const acting = actions.filter(a => a.launch?.state.publicKey === w.address);
    if (acting.length === 0) {
      assert.deepEqual(after[i], before[i], title + ": " + w.label + " is not part of this transaction");
    } else if (acting.some(a => a.cancels)) {
      // The cancel writes the phase word and nothing else in the 288 bytes.
      assert.equal(acting.length, 1, title);
      assert.equal(before[i].data.readBigUInt64LE(0), 2n, title + ": " + w.label + " was sealed and unfunded");
      assert.equal(after[i].data.readBigUInt64LE(0), 3n, title + ": " + w.label + " is cancelled");
      assert.deepEqual(after[i].data.subarray(8), before[i].data.subarray(8), title + ": " + w.label + " bytes 8..287");
      assert.deepEqual({ ...after[i], data: null }, { ...before[i], data: null }, title + ": " + w.label);
    }
  }
}
// Literal expectations beside the model, read from the latest snapshot.
const index = label => {
  const i = watched.findIndex(w => w.label === label);
  assert.ok(i >= 0, label);
  return i;
};
const units = label => last[index(label)].data.readBigUInt64LE(64);
const word = (label, offset) => last[index(label)].data.readBigUInt64LE(offset);
// The amount words of a state: phase, remaining fee allowance, floor, timed tranche and fee cap.
const amountWords = label => [0, 8, 16, 256, 280].map(offset => word(label, offset));
function expectUnits(title, table) {
  for (const [label, expected] of Object.entries(table)) assert.equal(units(label), expected, title + ": " + label);
}

async function exercise() {
  for (let attempt = 0; attempt < 80 && await rpc("getSlot", [commitment]) < 3; attempt++) await delay(250);
  const programSha256 = createHash("sha256").update(readFileSync(session.elf)).digest("hex");
  await check("genesis");

  await step("seal launch 1 while the program can still be upgraded", [action.seal(one)], [0, 4]);
  await step("remove the upgrade authority", [action.removeUpgradeAuthority()], null);

  // A. Launch 1: sealed alone; then a stray unit lands in its fee reserve. It does not block the
  // deposit, so the cancel is the creator's own choice. The principal is recovered.
  await step("A seal launch 1", [action.seal(one)], null);
  assert.deepEqual(amountWords("launch1.state"), [2n, 41n, 1009n, 110n, 41n]);
  expectUnits("A seal moves no unit", { "launch1.source": 1009n, "launch1.positionVault": 0n });
  await step("A stray units into launch 1's fee reserve",
    [action.transfer(strayFee, one.fees, stray.publicKey, STRAY_INTO_FEE_RESERVE_1)], null);
  // An empty source refuses with 7 whatever the fee reserve holds.
  await step("A creator empties launch 1's source, then deposits, in one transaction", [
    action.transfer(one.source, creatorAccount, one.state.publicKey, PRINCIPAL_1),
    action.deposit(one),
  ], [1, 7]);
  await step("A cancel launch 1 without the state signature", [action.cancel(one, false)], [0, 5]);
  await step("A cancel launch 1", [action.cancel(one)], null);
  expectUnits("A cancel moves no unit", { "launch1.source": 1009n, "launch1.positionVault": 0n,
    "launch1.feeReserve": 3n, "launch1.intake": 0n, "creator.principal": 11n, "stray.fee": 26n });
  await step("A second cancel of launch 1", [action.cancel(one)], [0, 5]);
  // The source holds the floor and the stray unit does not count, so only the cancel makes it refuse.
  await step("A deposit into cancelled launch 1, which would otherwise fund it", [action.deposit(one)], [0, 5]);
  await step("A seal of cancelled launch 1", [action.seal(one)], [0, 5]);
  await step("A creator recovers the principal of launch 1",
    [action.transfer(one.source, creatorAccount, one.state.publicKey, PRINCIPAL_1)], null);
  expectUnits("A recovery", { "launch1.source": 0n, "creator.principal": 1020n, "launch1.feeReserve": 3n,
    "launch1.positionVault": 0n });
  assert.equal(word("launch1.state", 0), 3n);
  assert.equal(word("launch1.state", 16), 1009n);

  // B. Launch 2: sealed alone, dusted in the position vault and in the source. The deposit reads
  // no balance, so the account binding alone keeps the principal out of any vault but the sealed
  // one: a deposit into another empty vault of its own mint and custody authority refuses. The
  // creator then cancels by choice and launches again, as launch 3, in a single transaction.
  await step("B seal launch 2", [action.seal(two)], null);
  assert.deepEqual(amountWords("launch2.state"), [2n, 29n, 777n, 85n, 29n]);
  await step("B stray units into launch 2's position vault",
    [action.transfer(strayPrincipal, two.vault, stray.publicKey, STRAY_INTO_VAULT_2)], null);
  await step("B stray units into launch 2's source",
    [action.transfer(strayPrincipal, two.source, stray.publicKey, STRAY_INTO_SOURCE_2)], null);
  expectUnits("B dusted", { "launch2.positionVault": 7n, "launch2.source": 782n, "stray.principal": 31n });
  await step("B deposit launch 2 into another empty vault owned by its custody authority",
    [action.deposit(two, { vault: otherVault })], [0, 7]);
  expectUnits("B refused deposit", { "launch2.otherVault": 0n, "launch2.positionVault": 7n, "launch2.source": 782n });
  await step("B cancel launch 2, move its principal, seal and deposit launch 3 in one transaction", [
    action.cancel(two),
    action.transfer(two.source, three.source, two.state.publicKey, PRINCIPAL_2),
    action.seal(three),
    action.deposit(three),
  ], null);
  expectUnits("B relaunch", { "launch3.positionVault": 777n, "launch3.source": 0n, "launch2.source": 5n,
    "launch2.positionVault": 7n, "launch2.feeReserve": 0n, "launch3.feeReserve": 0n, "launch2.otherVault": 0n });
  assert.deepEqual([word("launch2.state", 0), word("launch2.state", 16)], [3n, 777n]);
  assert.deepEqual(amountWords("launch3.state"), [1n, 13n, 777n, 85n, 13n]);
  await step("B second cancel of launch 2", [action.cancel(two)], [0, 5]);
  await step("B creator moves the stray units beside the principal out of launch 2's source",
    [action.transfer(two.source, creatorAccount, two.state.publicKey, STRAY_INTO_SOURCE_2)], null);
  expectUnits("B sweep", { "launch2.source": 0n, "creator.principal": 1025n, "launch2.positionVault": 7n });

  // C. Launch 4: sealed and funded in one transaction. A funded launch cannot be cancelled.
  await step("C seal and deposit launch 4 in one transaction", [action.seal(four), action.deposit(four)], null);
  expectUnits("C funded", { "launch4.positionVault": 4294967353n, "launch4.source": 0n });
  assert.deepEqual(amountWords("launch4.state"), [1n, 8589934593n, 4294967353n, 472446408n, 8589934593n]);
  await step("C cancel funded launch 4", [action.cancel(four)], [0, 5]);
  expectUnits("C refused cancel", { "launch4.positionVault": 4294967353n, "launch4.source": 0n });

  // D. Launch 5: sealed alone. The third party then sends stray units into its sealed fee
  // reserve, sealed position vault, sealed intake and its source, a different amount into each.
  // They neither block nor change the deposit: a source one unit short of the floor still
  // refuses, and the deposit alone then moves exactly the floor and leaves every stray unit
  // where it landed.
  await step("D seal launch 5", [action.seal(five)], null);
  assert.deepEqual(amountWords("launch5.state"), [2n, 23n, 613n, 67n, 23n]);
  expectUnits("D seal moves no unit", { "launch5.source": 613n, "launch5.positionVault": 0n,
    "launch5.feeReserve": 0n, "launch5.intake": 0n });
  await step("D stray units into launch 5's fee reserve",
    [action.transfer(strayFee, five.fees, stray.publicKey, STRAY_INTO_FEE_RESERVE_5)], null);
  await step("D stray units into launch 5's position vault",
    [action.transfer(strayPrincipal, five.vault, stray.publicKey, STRAY_INTO_VAULT_5)], null);
  await step("D stray units into launch 5's intake",
    [action.transfer(strayFee, five.intake, stray.publicKey, STRAY_INTO_INTAKE_5)], null);
  await step("D stray units into launch 5's source",
    [action.transfer(strayPrincipal, five.source, stray.publicKey, STRAY_INTO_SOURCE_5)], null);
  const dusted = { "launch5.feeReserve": 4n, "launch5.positionVault": 9n, "launch5.intake": 8n,
    "launch5.source": 619n, "stray.principal": 16n, "stray.fee": 14n, "creator.principal": 1025n };
  expectUnits("D dusted", dusted);
  assert.deepEqual(amountWords("launch5.state"), [2n, 23n, 613n, 67n, 23n]);
  // 619 - 7 = 612, one unit short of the floor of 613. The stray units in the vault do not count.
  await step("D creator leaves launch 5's source one unit short of the floor, then deposits", [
    action.transfer(five.source, creatorAccount, five.state.publicKey, STRAY_INTO_SOURCE_5 + 1n),
    action.deposit(five),
  ], [1, 7]);
  expectUnits("D refused deposit", dusted);
  const beforeDeposit = last;
  await step("D deposit launch 5 alone", [action.deposit(five)], null);
  const moved = label => units(label) - beforeDeposit[index(label)].data.readBigUInt64LE(64);
  assert.deepEqual([moved("launch5.source"), moved("launch5.positionVault")], [-613n, 613n],
    "D: exactly the floor of 613 moved from the source to the position vault");
  for (const label of ["launch5.feeReserve", "launch5.intake", "stray.principal", "stray.fee", "creator.principal"])
    assert.equal(moved(label), 0n, "D: the deposit moved a unit of " + label);
  // 622 = the 9 stray units + the floor of 613; the 6 stray units beside the floor stay in the source.
  expectUnits("D funded", { "launch5.positionVault": 622n, "launch5.source": 6n, "launch5.feeReserve": 4n,
    "launch5.intake": 8n, "stray.principal": 16n, "stray.fee": 14n, "creator.principal": 1025n });
  assert.deepEqual(amountWords("launch5.state"), [1n, 23n, 613n, 67n, 23n]);
  await step("D creator moves the units beside the floor out of launch 5's source",
    [action.transfer(five.source, creatorAccount, five.state.publicKey, STRAY_INTO_SOURCE_5)], null);
  expectUnits("D sweep", { "launch5.source": 0n, "creator.principal": 1031n, "launch5.positionVault": 622n });

  // E. Twin launches 6 and 7, sealed together with the same principal and fee cap. Only launch 6
  // gets stray units, in all four accounts. One transaction deposits both, so both deposits see
  // the same clock. The specification says no state word depends on a stray unit, so each
  // deposit must change the same bytes of its state to the same values, in all 288 bytes and
  // not only in the amount words.
  await step("E seal twin launches 6 and 7 in one transaction", [action.seal(six), action.seal(seven)], null);
  await step("E stray units into every sealed account of launch 6 and its source", [
    action.transfer(strayFee, six.fees, stray.publicKey, STRAY_INTO_FEE_RESERVE_6),
    action.transfer(strayPrincipal, six.vault, stray.publicKey, STRAY_INTO_VAULT_6),
    action.transfer(strayFee, six.intake, stray.publicKey, STRAY_INTO_INTAKE_6),
    action.transfer(strayPrincipal, six.source, stray.publicKey, STRAY_INTO_SOURCE_6),
  ], null);
  const sealedTwins = last;
  await step("E deposit twin launches 6 and 7 in one transaction", [action.deposit(six), action.deposit(seven)], null);
  // Every byte that the deposit changed in a state, with its new value.
  const written = label => {
    const i = index(label), changes = [];
    for (let at = 0; at < 288; at++) if (last[i].data[at] !== sealedTwins[i].data[at]) changes.push([at, last[i].data[at]]);
    return changes;
  };
  assert.deepEqual(written("launch6.state"), written("launch7.state"),
    "E: the deposit with stray units (launch 6) wrote its state unlike the deposit without (launch 7)");
  assert.deepEqual(written("launch7.state").filter(([at]) => at < 8), [[0, 1]], "E: the phase word went from 2 to 1");
  for (const label of ["launch6.state", "launch7.state"]) assert.deepEqual(amountWords(label), [1n, 19n, 271n, 29n, 19n]);
  expectUnits("E funded twins", { "launch6.positionVault": 274n, "launch6.source": 1n, "launch6.feeReserve": 2n,
    "launch6.intake": 5n, "launch7.positionVault": 271n, "launch7.source": 0n, "launch7.feeReserve": 0n,
    "launch7.intake": 0n, "stray.principal": 12n, "stray.fee": 7n });

  // Closing table, in literal numbers, for every tracked token account.
  const closing = {
    "launch1.positionVault": 0n, "launch1.feeReserve": 3n, "launch1.intake": 0n, "launch1.source": 0n,
    "launch2.positionVault": 7n, "launch2.feeReserve": 0n, "launch2.intake": 0n, "launch2.source": 0n,
    "launch2.otherVault": 0n,
    "launch3.positionVault": 777n, "launch3.feeReserve": 0n, "launch3.intake": 0n, "launch3.source": 0n,
    "launch4.positionVault": 4294967353n, "launch4.feeReserve": 0n, "launch4.intake": 0n, "launch4.source": 0n,
    "launch5.positionVault": 622n, "launch5.feeReserve": 4n, "launch5.intake": 8n, "launch5.source": 0n,
    "launch6.positionVault": 274n, "launch6.feeReserve": 2n, "launch6.intake": 5n, "launch6.source": 1n,
    "launch7.positionVault": 271n, "launch7.feeReserve": 0n, "launch7.intake": 0n, "launch7.source": 0n,
    "stray.principal": 12n, "stray.fee": 7n, "creator.principal": 1031n,
  };
  assert.deepEqual(Object.keys(closing).sort(), tokens.map(t => t.label).sort());
  expectUnits("closing", closing);
  assert.deepEqual(launches.map(l => word(l.name + ".state", 0)), [3n, 3n, 1n, 1n, 1n, 1n, 1n]);
  const totals = Object.fromEntries(mints.map(m => [m.label,
    String(tokens.filter(t => t.mint === m.address).reduce((sum, t) => sum + units(t.label), 0n))]));
  assert.deepEqual(totals, { principalMint: "4294970348", feeMint: "29" });
  console.log(JSON.stringify({ ...evidence, check: "cancel-amounts", build, programSha256, checkedSteps,
    refusedTransactions, refusalRows, totals,
    supplies: Object.fromEntries(mints.map(m => [m.label, String(word(m.label, 36))])),
    phases: Object.fromEntries(launches.map(l => [l.name, String(word(l.name + ".state", 0))])),
    balances: Object.fromEntries(tokens.map(t => [t.label, String(units(t.label))])),
    review: "same-model test-only check (owner N8), not an audit" }));
}
try {
  await exercise();
} finally {
  await session.stop();
}
