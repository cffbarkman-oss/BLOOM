// Isolated Agave fixture for the creator-signed cancel of a sealed, unfunded launch
// (owner pick O3, finding rev12d-w-003). All signing keys are ephemeral KeyObjects.
// Without an argument the standalone controller build runs; `paired` runs the controller
// build that is paired with the settlement fixture.
import { verifyPrefixes } from "../dist/src/controller.synthetic.js";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { start, signer as localSigner, mint, token, settlementFixtureId } from "@bark/frontier-localnet/test";
import { PublicKey, encodeBase58, decodeBase58, findProgramAddress } from "@bark/solana";
import { compileMessage, u64, TOKEN_PROGRAM, SYSTEM_PROGRAM } from "@bark/txbuilder";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-FUNDED-LAUNCH").question);
requireAssumption("DECISION-Q01-FUNDED-LAUNCH");
const paired = process.argv[2] === "paired";
if (process.argv.length > 3 || (process.argv.length === 3 && !paired)) throw Error("Usage: cancel.localnet.mjs [paired]");
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const key = () => encodeBase58(randomBytes(32));
const pair = () => {
  const handle = localSigner();
  return { address:handle.publicKey, sign:handle.sign };
};
const program = paired ? settlementFixtureId("controller") : key();
// The stranger holds a few units of both mints and no right in any launch.
const payer = pair(), stranger = pair();
const [lp, asset, strayLp, strayAsset, refund] = Array.from({length:5},key);
function derive(id, seeds) {
  const {address,bump} = findProgramAddress(seeds,new PublicKey(id));
  return [address.toString(),bump];
}
const [programData] = derive(loader,[decodeBase58(program)]);
const principal = 100n, cap = 10n;
// One launch: its own state signer (the creator's key for it), custody vaults and source.
function launch(funds = principal) {
  const state = pair(), bytes = decodeBase58(state.address);
  const [authority,bump] = derive(program,[bytes]);
  const [intakeOwner,intakeBump] = derive(program,["intake",bytes]);
  const [vault, fees, intake, source] = Array.from({length:4},key);
  return {state, authority, bump, intakeOwner, intakeBump, vault, fees, intake, source,
    accounts:[{address:state.address,owner:program,data:Buffer.alloc(288)},
      token(vault,lp,authority,0n), token(fees,asset,authority,0n),
      token(intake,asset,intakeOwner,0n), token(source,lp,state.address,funds)]};
}
const launches = {abandoned:launch(), vaulted:launch(), next:launch(0n), funded:launch(), plain:launch(), blank:launch(),
  dusted:launch()};
const {abandoned, vaulted, next, funded, plain, blank, dusted} = launches;
const tokens = [...Object.values(launches).flatMap(l => l.accounts.slice(1)),
  token(strayLp,lp,stranger.address,5n), token(strayAsset,asset,stranger.address,5n), token(refund,lp,payer.address,0n)];
const supply = of => tokens.filter(t => encodeBase58(t.data.subarray(0,32)) === of)
  .reduce((sum,t) => sum + t.data.readBigUInt64LE(64),0n);
// R3-G7b-001 (F4): the attribution below, checked before the validator starts. The cancel's code 14 and SPL Token's
// Overflow share a number. A token error that the controller only passes on from a CPI shows SPL Token failing first,
// so naming the controller as the origin fails, and so does a log that names no failing program.
const passedOn = ["Program "+program+" invoke [1]", "Program "+TOKEN_PROGRAM+" invoke [2]",
  "Program "+TOKEN_PROGRAM+" failed: custom program error: 0xe", "Program "+program+" failed: custom program error: 0xe"];
assert.equal(failingProgram(passedOn,14,program,TOKEN_PROGRAM),TOKEN_PROGRAM);
assert.equal(failingProgram([passedOn[0],passedOn[3]],14,program,program),program);
assert.throws(() => failingProgram(passedOn,14,program,program),/another program/);
assert.throws(() => failingProgram(passedOn.slice(0,2),14,program,program),/no failing program/);
const session = await start({...(paired ? {settlement:true} : {}), controller:{program, authority:payer.address}, accounts:[
  mint(lp,supply(lp)), mint(asset,supply(asset)),
  {address:payer.address,owner:SYSTEM_PROGRAM,data:Buffer.alloc(0)},
  ...Object.values(launches).map(l => l.accounts[0]), ...tokens,
]});
const {rpc,evidence:label} = session;
const ro = pubkey => ({pubkey,isWritable:false,isSigner:false});
const rw = pubkey => ({...ro(pubkey),isWritable:true});
const signed = pubkey => ({...rw(pubkey),isSigner:true});
// Common accounts: state, executable, ProgramData, custody authority, SPL Token.
function controller(l, op, keys, data=[], stateSigner=true) {
  return {programId:program,keys:[(stateSigner?signed:rw)(l.state.address),ro(program),ro(programData),
    ro(l.authority),ro(TOKEN_PROGRAM),...keys],data:Uint8Array.of(op,...data)};
}
const rights = l => [rw(l.vault),ro(l.fees),ro(l.intake),rw(l.source),ro(lp),ro(asset),ro(l.intakeOwner)];
const seal = (l, feeCap=cap) => controller(l,0,rights(l),[l.bump,l.intakeBump,...u64(feeCap)]);
const deposit = l => controller(l,4,rights(l));
const cancel = (l, stateSigner=true) => controller(l,6,[ro(l.vault),ro(l.fees)],[],stateSigner);
const spl = (from, to, owner, amount) => ({programId:TOKEN_PROGRAM,
  keys:[rw(from),rw(to),{...ro(owner),isSigner:true}],data:Uint8Array.of(3,...u64(amount))});
const replaced = (ix, index, meta) => ({...ix,keys:ix.keys.map((k,i) => i === index ? meta : k)});

const commitment = {commitment:"confirmed"}, finalized = {commitment:"finalized"};
const signers = [payer, stranger, ...Object.values(launches).map(l => l.state)];
// The latest slot in which this run landed a transaction, and the refusal rows printed so far.
let previousHash, tip = 0, refusals = 0;
// A fresh blockhash makes a repeated instruction a distinct transaction, so a replay reaches the program.
async function sign(ixs) {
  let hash;
  for (let attempt=0; attempt<100; attempt++) {
    hash = (await rpc("getLatestBlockhash",[commitment])).value.blockhash;
    if (hash !== previousHash) break;
    await delay(50);
  }
  assert.notEqual(hash,previousHash);
  previousHash = hash;
  const m = compileMessage(ixs,payer.address,decodeBase58(hash));
  const signatures = m.keys.slice(0,m.numRequiredSignatures).map(k => {
    const holder = signers.find(p => p.address === k);
    assert.ok(holder);
    return holder.sign(m.bytes);
  });
  return {signature:encodeBase58(signatures[0]), message:Buffer.from(m.bytes).toString("base64"),
    wire:Buffer.concat([Uint8Array.of(signatures.length),...signatures,m.bytes]).toString("base64")};
}
// Every transaction is simulated, sent without preflight and waited for, the refused ones too (refused below). A
// success counts once confirmed, a refusal only once finalized.
async function submit(ixs, want=null) {
  const {signature, message, wire} = await sign(ixs);
  const sim = await rpc("simulateTransaction",[wire,{...commitment,encoding:"base64",sigVerify:true}]);
  assert.deepEqual(sim.value.err,want,JSON.stringify(sim.value.logs));
  let fee = null;
  if (want !== null) {
    // The fee this message costs, quoted before it is sent.
    const quoted = (await rpc("getFeeForMessage",[message,commitment])).value;
    assert.ok(Number.isSafeInteger(quoted) && quoted >= 0,"no fee quote");
    fee = BigInt(quoted);
  }
  assert.equal(await rpc("sendTransaction",[wire,{encoding:"base64",skipPreflight:true}]),signature);
  for (let attempt=0; attempt<600; attempt++) {
    const status = (await rpc("getSignatureStatuses",[[signature]])).value[0];
    if (status?.confirmationStatus === "finalized" || (want === null && status?.confirmationStatus === "confirmed")) {
      assert.deepEqual(status.err,want);
      tip = Math.max(tip,status.slot);
      return {signature, slot:status.slot, fee};
    }
    await delay(100);
  }
  throw Error("Local confirmation timeout");
}
const watched = [...Object.values(launches).flatMap(l => [l.state.address,l.vault,l.fees,l.intake,l.source]),
  strayLp, strayAsset, refund, lp, asset, program, programData];
const snapshot = async () => (await rpc("getMultipleAccounts",
  [watched,{...commitment,encoding:"base64",minContextSlot:tip}])).value;
const except = (rows, address) => rows.filter((_,i) => watched[i] !== address);
// R3-G7b-001: a refused transaction lands as a failed transaction and is waited for until it is finalized. The watched
// accounts and the fee payer are read in the finalized bank before it (from the latest landed slot on) and after it
// (from its own slot on). Every watched account is unchanged; the payer differs only in lamports, by exactly the
// quoted fee, which the transaction's own balances show too. `origin` is the program that the logs must show failing
// first (failingProgram below). Each refusal prints one JSON evidence row.
async function refused(ixs, error, index=0, origin=ixs[index].programId) {
  const line = site(), want = {InstructionError:[index,{Custom:error}]}, top = ixs[index].programId;
  const addresses = [...watched, payer.address], at = watched.length;
  const before = await finalBank(addresses,tip);
  const {signature, slot, fee} = await submit(ixs,want);
  const landed = await rpc("getTransaction",[signature,{...finalized,encoding:"json",maxSupportedTransactionVersion:0}]);
  assert.ok(landed,"no finalized transaction");
  assert.deepEqual([landed.slot,landed.transaction.signatures[0],landed.transaction.message.accountKeys[0]],
    [slot,signature,payer.address]);
  assert.deepEqual(landed.meta.err,want);
  const program = failingProgram(landed.meta.logMessages,error,top,origin);
  const after = await finalBank(addresses,slot);
  assert.ok(before.slot < slot && after.slot >= slot);
  for (let i=0; i<at; i++) assert.deepEqual(after.value[i],before.value[i],"refusal changed "+addresses[i]);
  const [was, is] = [before.value[at], after.value[at]];
  assert.deepEqual([is.owner,is.executable,is.data],[was.owner,was.executable,was.data]);
  const {fee:charged, preBalances, postBalances} = landed.meta;
  assert.deepEqual(postBalances.slice(1),preBalances.slice(1));
  assert.deepEqual([BigInt(charged),BigInt(was.lamports)-BigInt(is.lamports),BigInt(preBalances[0]),BigInt(postBalances[0])],
    [fee,fee,BigInt(was.lamports),BigInt(is.lamports)]);
  console.log(JSON.stringify({...label,build:paired ? "paired" : "standalone",refusal:++refusals,site:line,
    signature:signature.slice(0,8)+"..."+signature.slice(-8),slot,commitment:"finalized",beforeSlot:before.slot,
    afterSlot:after.slot,err:want,program,instructionProgram:top,feeLamports:String(fee),payer:payer.address,
    accounts:addresses.map((address,i) => ({address,before:digest(address,before.value[i]),after:digest(address,after.value[i])}))}));
}
// One read of `addresses` in the finalized bank, made once the finalized slot has reached `slot`.
async function finalBank(addresses, slot) {
  for (let poll=0; await rpc("getSlot",[finalized]) < slot; poll++) {
    if (poll === 300) throw Error("Local finalization timeout");
    await delay(200);
  }
  const {context,value} = await rpc("getMultipleAccounts",[addresses,{...finalized,encoding:"base64",minContextSlot:slot}]);
  assert.ok(context.slot >= slot);
  return {slot:context.slot, value};
}
// The programs that the logs show failing, innermost first: the first is where the error started, and the last is the
// instruction's own program, which passes it on. Each must report this custom error. Returns the first, the origin.
function failingProgram(logs, error, top, origin) {
  const failed = (logs ?? []).map(entry => /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) failed: (.+)$/.exec(entry)).filter(Boolean);
  assert.ok(failed.length > 0,"no failing program in the logs");
  for (const [,,reason] of failed) assert.equal(reason,"custom program error: 0x"+error.toString(16));
  assert.equal(failed.at(-1)[1],top,"the instruction's own program did not fail");
  assert.equal(failed[0][1],origin,"the refusal came from another program");
  return failed[0][1];
}
// The SHA-256 of one account as read: its address, owner, lamports (u64 little-endian), executable flag and data. An
// absent account is recorded as absent, never as a digest.
function digest(address, account) {
  if (account === null) return "absent";
  return createHash("sha256").update(decodeBase58(address)).update(decodeBase58(account.owner))
    .update(u64(BigInt(account.lamports))).update(Uint8Array.of(account.executable ? 1 : 0))
    .update(Buffer.from(account.data[0],"base64")).digest("hex");
}
// The line of this file that asked for a refusal, read from the call stack, so that its row names the case.
function site() {
  const frame = new Error().stack.split("\n").find(entry => entry.includes(import.meta.url+":") &&
    !/ at (?:async )?(?:site|refused) /.test(entry));
  return frame?.match(/([^/]+\.mjs:\d+):\d+\)?$/)?.[1] ?? "unknown";
}
async function read(address) {
  const value = (await rpc("getAccountInfo",[address,{...commitment,encoding:"base64",minContextSlot:tip}])).value;
  return Buffer.from(value.data[0],"base64");
}
const balance = async address => (await read(address)).readBigUInt64LE(64);
const phase = async l => (await read(l.state.address)).readBigUInt64LE();
const UNSEALED = 0n, FUNDED = 1n, SEALED = 2n, CANCELLED = 3n;
// Seal, deposit, claim, replace, refresh and a second cancel: a cancelled launch refuses all with 5.
async function terminal(l) {
  await refused([cancel(l)],5);
  await refused([deposit(l)],5);
  await refused([seal(l)],5);
  await refused([controller(l,1,[rw(l.fees),rw(l.intake)],u64(1n),false)],5);
  await refused([controller(l,2,[rw(l.vault),rw(blank.vault)])],5);
  await refused([controller(l,5,[ro(l.vault),ro(lp)],[],false)],5);
  assert.equal(await phase(l),CANCELLED);
}

async function exercise() {
  for (let i=0; i<80 && await rpc("getSlot",[commitment])<3; i++) await delay(250);
  const binaryHash = createHash("sha256").update(readFileSync(session.elf)).digest("hex");
  // While the program is upgradeable every instruction refuses, the cancel included.
  await refused([cancel(blank)],4);
  await submit([{programId:loader,keys:[rw(programData),signed(payer.address)],data:Uint8Array.of(4,0,0,0)}]);
  assert.equal((await read(programData))[12],0);
  await refused([cancel(blank)],5); // never sealed
  assert.equal(await phase(blank),UNSEALED);

  // 0. The review's case (rev12-w-004): a separate seal, then one stray fee unit in the sealed fee reserve. The
  // deposit still funds the launch and moves exactly the principal; the stray unit stays in the fee reserve, and the
  // funded launch can no longer be cancelled.
  await submit([seal(dusted)]);
  await submit([spl(strayAsset,dusted.fees,stranger.address,1n)]);
  await submit([deposit(dusted)]);
  assert.equal(await phase(dusted),FUNDED);
  assert.equal(await balance(dusted.vault),principal);
  assert.equal(await balance(dusted.source),0n);
  assert.equal(await balance(dusted.fees),1n);
  await refused([cancel(dusted)],5);

  // 1. A separate seal, then one stray fee unit lands in the fee reserve. The deposit would still fund this launch, but its
  // creator leaves it instead: the cancel is the exit from a sealed, unfunded launch, whatever its vaults hold.
  await submit([seal(abandoned)]);
  await submit([seal(vaulted)]);
  assert.equal(await phase(abandoned),SEALED);
  await submit([spl(strayAsset,abandoned.fees,stranger.address,1n)]);

  // Nobody but the state signer cancels: not the fee payer alone, not the stranger, and not the
  // creator of another sealed launch (who can only name the vaults of his own).
  await refused([cancel(abandoned,false)],5);
  await refused([spl(strayAsset,strayAsset,stranger.address,0n),cancel(abandoned,false)],5,1);
  await refused([controller(vaulted,6,[ro(abandoned.vault),ro(abandoned.fees)])],14);
  // The creator's own cancel still needs exactly its accounts and its one data byte.
  const good = cancel(abandoned);
  await refused([controller(abandoned,6,[ro(abandoned.fees),ro(abandoned.vault)])],14);
  await refused([controller(abandoned,6,[ro(vaulted.vault),ro(abandoned.fees)])],14);
  await refused([controller(abandoned,6,[ro(abandoned.vault),ro(vaulted.fees)])],14);
  await refused([{...good,keys:[...good.keys,ro(abandoned.intake)]}],5);
  await refused([{...good,data:Uint8Array.of(6,0)}],5);
  await refused([replaced(good,3,ro(vaulted.authority))],6);
  await refused([replaced(good,2,ro(abandoned.intake))],4);
  await refused([replaced(good,0,{...ro(abandoned.state.address),isSigner:true})],4);
  await refused([replaced(good,4,ro(SYSTEM_PROGRAM))],4);
  await refused([replaced(good,6,ro(abandoned.vault))],2); // the same account twice
  assert.equal(await phase(abandoned),SEALED);

  // The creator's cancel: the phase word changes, and nothing else in any watched account.
  const sealedState = await read(abandoned.state.address);
  const before = await snapshot();
  await submit([good]);
  const cancelledState = await read(abandoned.state.address);
  assert.equal(cancelledState.readBigUInt64LE(),CANCELLED);
  assert.deepEqual(cancelledState.subarray(8),sealedState.subarray(8));
  assert.deepEqual(except(await snapshot(),abandoned.state.address),except(before,abandoned.state.address));
  assert.equal(await balance(abandoned.source),principal);
  assert.equal(await balance(abandoned.vault),0n);
  assert.equal(await balance(abandoned.fees),1n);
  await terminal(abandoned);
  // The principal never left the source, which the state signer owns: an ordinary SPL
  // transfer signed by that key recovers it. The stray fee unit stays in the fee reserve.
  await refused([spl(abandoned.source,refund,payer.address,principal)],4); // SPL: owner does not match
  await submit([spl(abandoned.source,refund,abandoned.state.address,principal)]);
  assert.equal(await balance(refund),principal);
  assert.equal(await balance(abandoned.source),0n);
  assert.equal(await balance(abandoned.fees),1n);

  // 2. One stray principal unit lands in the position vault, and the creator leaves this launch too. One
  // transaction leaves it and funds a fresh one with the same principal.
  await submit([spl(strayLp,vaulted.vault,stranger.address,1n)]);
  await submit([cancel(vaulted),spl(vaulted.source,next.source,vaulted.state.address,principal),seal(next),deposit(next)]);
  assert.equal(await phase(vaulted),CANCELLED);
  assert.equal(await phase(next),FUNDED);
  assert.equal(await balance(next.vault),principal);
  assert.equal(await balance(next.source),0n);
  assert.equal(await balance(vaulted.source),0n);
  assert.equal(await balance(vaulted.vault),1n);
  await terminal(vaulted);

  // 3. Seal and deposit in one transaction (still recommended): a funded launch cannot be
  // cancelled, with or without stray units, and stays funded.
  await submit([seal(funded,0n),deposit(funded)]);
  assert.equal(await phase(funded),FUNDED);
  await refused([cancel(funded)],5);
  await submit([spl(strayAsset,funded.fees,stranger.address,1n),spl(strayLp,funded.vault,stranger.address,1n)]);
  await refused([cancel(funded)],5);
  await refused([cancel(next)],5);
  assert.equal(await phase(funded),FUNDED);
  assert.equal(await balance(funded.vault),principal+1n);
  // The prefix verifier accepts this funded launch and refuses the same observation once its
  // phase word reads cancelled, so a cancelled state never counts as protected principal.
  const addresses = [funded.state.address,program,programData,lp,asset,funded.vault,funded.fees,funded.intake];
  const {context,value} = await rpc("getMultipleAccounts",[addresses,{...commitment,encoding:"base64",minContextSlot:tip}]);
  const binding = {...label,genesis:await rpc("getGenesisHash"),program,binaryHash,state:funded.state.address,
    principalMint:lp,feeMint:asset,fees:funded.fees,intake:funded.intake,source:funded.source,
    principal,accrued:0n,initialFeeBalance:0n};
  const prefix = {...label,genesis:binding.genesis,slot:context.slot,index:0,accounts:value.map((a,i) => ({
    address:addresses[i],owner:a.owner,executable:a.executable,data:Buffer.from(a.data[0],"base64")}))};
  const step = [{position:funded.vault,claimed:0n}];
  assert.deepEqual(verifyPrefixes(binding,step,[prefix]).quarantinedSurplus,[{position:1n,feeReserve:1n,intake:0n,retired:0n}]);
  prefix.accounts[0].data.writeBigUInt64LE(CANCELLED);
  assert.throws(() => verifyPrefixes(binding,step,[prefix]),/Incomplete synthetic principal evidence/);

  // 4. The creator may also cancel a sealed launch that holds no stray unit anywhere. A stray unit
  // that lands in the source afterwards leaves with the principal, under the same signer.
  await submit([seal(plain)]);
  await submit([cancel(plain)]);
  assert.equal(await phase(plain),CANCELLED);
  await terminal(plain);
  await submit([spl(strayLp,plain.source,stranger.address,1n)]);
  await submit([spl(plain.source,refund,plain.state.address,principal+1n)]);
  assert.equal(await balance(refund),2n*principal+1n);
  assert.equal(await balance(plain.source),0n);
  assert.equal(await balance(plain.vault),0n);
  assert.equal(await balance(plain.fees),0n);
  assert.equal(await phase(blank),UNSEALED);

  console.log(JSON.stringify({...label,build:paired ? "paired" : "standalone",programSha256:binaryHash,
    depositAfterStrayFeeUnit:"funded",cancelByOthers:"refused",cancelAfterFunding:"refused-5",replayedCancel:"refused-5",
    cancelled:["fee-reserve-stray","position-vault-stray","no-stray"],unitsMovedByCancel:"0",
    recoveredBySigner:String(2n*principal+1n),relaunchedPrincipal:String(principal),strayUnitsLeftInVaults:"2",
    refusalRows:refusals}));
}
try {
  await exercise();
} finally {
  await session.stop();
}
