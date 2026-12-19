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

const commitment = {commitment:"confirmed"};
const signers = [payer, stranger, ...Object.values(launches).map(l => l.state)];
let previousHash, tip = 0;
// Every transaction is simulated, sent and confirmed, the refused ones too. A fresh
// blockhash makes a repeated instruction a distinct transaction, so a replay reaches the program.
async function submit(ixs, expected=null, errorIndex=0) {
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
  const wire = Buffer.concat([Uint8Array.of(signatures.length),...signatures,m.bytes]).toString("base64");
  const want = expected === null ? null : {InstructionError:[errorIndex,{Custom:expected}]};
  const sim = await rpc("simulateTransaction",[wire,{...commitment,encoding:"base64",sigVerify:true}]);
  assert.deepEqual(sim.value.err,want,JSON.stringify(sim.value.logs));
  const sig = await rpc("sendTransaction",[wire,{encoding:"base64",skipPreflight:true}]);
  for (let attempt=0; attempt<100; attempt++) {
    const status = (await rpc("getSignatureStatuses",[[sig]])).value[0];
    if (["confirmed","finalized"].includes(status?.confirmationStatus)) {
      assert.deepEqual(status.err,want);
      tip = Math.max(tip,status.slot);
      return;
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
// A refused transaction is confirmed as failed and leaves every watched account as it was.
async function refused(ixs, error, index=0) {
  const before = await snapshot();
  await submit(ixs,error,index);
  assert.deepEqual(await snapshot(),before);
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
    recoveredBySigner:String(2n*principal+1n),relaunchedPrincipal:String(principal),strayUnitsLeftInVaults:"2"}));
}
try {
  await exercise();
} finally {
  await session.stop();
}
