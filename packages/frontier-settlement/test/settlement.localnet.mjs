// MIT. Fixture-funded Option 3 mechanics on a fresh A23c loopback genesis.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { mint, signer, start, token, settlementFixtureId } from "@bark/frontier-localnet/test";
import { PublicKey, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import { TOKEN_PROGRAM, compileMessage, u64 } from "@bark/txbuilder";
import { localFeeDestination } from "@bark/frontier-settlement/localnet";
import * as fx from "../../frontier-ledger/dist/test/fixtures.synthetic.js";

const hash = (...parts) => {
  const digest = createHash("sha256");
  for (const part of parts) digest.update(part);
  return digest.digest();
};
const key = decodeBase58;
const controller = settlementFixtureId("controller"), settlement = settlementFixtureId("settlement");
const payer = signer(), project = signer();
const [lp,asset,position,principal,fees,intake,vault,destination,creator,feeLot] =
  Array.from({length:10},() => signer().publicKey);
const state = encodeBase58(hash(key(project.publicKey),"settlement",key(settlement)));
const derive = (program,...parts) => findProgramAddress(parts,new PublicKey(program));
const custody = derive(controller,key(project.publicKey));
const intakeOwner = derive(controller,"intake",key(project.publicKey));
const vaultOwner = derive(settlement,key(state));
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const programData = derive(loader,key(controller)).address.toString();
// localnet-03: a second project in the same session with a 0% configuration (zeroFeeProject below). Its own mints
// keep both genesis supplies exact; nothing ever funds its fee side.
const zero = {project:signer()};
[zero.lp,zero.asset,zero.position,zero.principal,zero.fees,zero.intake,zero.vault,zero.destination,zero.creator] =
  Array.from({length:9},() => signer().publicKey);
zero.state = encodeBase58(hash(key(zero.project.publicKey),"settlement",key(settlement)));
zero.custody = derive(controller,key(zero.project.publicKey));
zero.intakeOwner = derive(controller,"intake",key(zero.project.publicKey));
zero.vaultOwner = derive(settlement,key(zero.state));
const session = await start({settlement:true,controller:{program:controller,authority:payer.publicKey},accounts:[
  {address:project.publicKey,owner:controller,data:Buffer.alloc(288)},
  {address:state,owner:settlement,data:Buffer.alloc(200)},mint(lp,100n),mint(asset,10n),
  token(principal,lp,project.publicKey,100n),token(position,lp,custody.address.toString(),0n),
  token(feeLot,asset,payer.publicKey,10n),token(fees,asset,custody.address.toString(),0n),token(intake,asset,intakeOwner.address.toString(),0n),
  token(vault,asset,vaultOwner.address.toString(),0n),token(destination,asset,creator,0n),
  {address:zero.project.publicKey,owner:controller,data:Buffer.alloc(288)},
  {address:zero.state,owner:settlement,data:Buffer.alloc(200)},mint(zero.lp,100n),mint(zero.asset,0n),
  token(zero.principal,zero.lp,zero.project.publicKey,100n),token(zero.position,zero.lp,zero.custody.address.toString(),0n),
  token(zero.fees,zero.asset,zero.custody.address.toString(),0n),token(zero.intake,zero.asset,zero.intakeOwner.address.toString(),0n),
  token(zero.vault,zero.asset,zero.vaultOwner.address.toString(),0n),token(zero.destination,zero.asset,zero.creator,0n)
]});
const {rpc,evidence} = session;
const meta = (address,isWritable=false,isSigner=false) => ({pubkey:address.toString(),isWritable,isSigner});
const rw = address => meta(address,true);
const sig = address => meta(address,true,true);
const control = (accounts,data) => ({programId:controller,keys:[sig(project.publicKey),meta(controller),
  meta(programData),meta(custody.address),meta(TOKEN_PROGRAM),...accounts],data:Uint8Array.from(data)});
const settle = (accounts,data,seal=false) => ({programId:settlement,keys:[rw(state),
  meta(project.publicKey,false,seal),meta(vaultOwner.address),meta(TOKEN_PROGRAM),rw(vault),...accounts],
  data:Uint8Array.from(data)});
const stages = [];
let previousHash;
async function submit(stage,ix,expected=null) {
  // A new blockhash makes a replay attempt a distinct transaction.
  let hash;
  for (let attempt=0;attempt<100;attempt++) {
    hash = (await rpc("getLatestBlockhash",[{commitment:"confirmed"}])).value.blockhash;
    if (hash !== previousHash) break;
    await delay(50);
  }
  assert.notEqual(hash,previousHash);
  previousHash = hash;
  const msg = compileMessage([ix],payer.publicKey,key(hash));
  const signatures = msg.keys.slice(0,msg.numRequiredSignatures).map(k=>
    [payer,project,zero.project].find(h=>h.publicKey===k).sign(msg.bytes));
  const wire = Buffer.concat([Uint8Array.of(signatures.length),...signatures,msg.bytes]).toString("base64");
  const signature = await rpc("sendTransaction",[wire,{encoding:"base64",skipPreflight:true}]);
  assert.ok(!stages.some(s=>s.signature===signature));
  for (let attempt=0;attempt<220;attempt++) {
    const row = (await rpc("getSignatureStatuses",[[signature]])).value[0];
    if (row && ["confirmed","finalized"].includes(row.confirmationStatus)) {
      if (!expected && row.err) {
        const tx = await rpc("getTransaction",[signature,{commitment:"confirmed",maxSupportedTransactionVersion:0}]);
        throw Error(stage+": "+JSON.stringify(tx.meta.logMessages));
      }
      assert.deepEqual(row.err,expected ? {InstructionError:[0,{Custom:expected}]} : null,stage);
      stages.push({stage,signature,slot:row.slot,err:row.err});
      return;
    }
    await delay(100);
  }
  throw Error("local settlement confirmation timed out");
}
const deposit = (units, vaultAuthority=vaultOwner.address) => control([rw(fees),rw(intake),meta(intakeOwner.address),meta(settlement),
  rw(state),rw(vault),meta(vaultAuthority)],[3,intakeOwner.bump,...u64(units)]);
async function bank(commitment="confirmed",includeProject=false) {
  const addresses = [state,fees,intake,vault,destination,position,principal];
  if (includeProject) addresses.push(project.publicKey);
  const snapshot = await rpc("getMultipleAccounts",[addresses,{encoding:"base64",commitment,
    minContextSlot:stages.at(-1).slot}]);
  return snapshot.value.map((row,i)=>{
    assert.equal(row.owner,i===0 ? settlement : addresses[i]===project.publicKey ? controller : TOKEN_PROGRAM);
    return Buffer.from(row.data[0],"base64");
  });
}
// localnet-03 (research-09 F12; owner decisions Q13 (a) of 7 Dec 2026, F1 (B) and R5 of 8 Dec, O5 of 9 Dec): the same
// programs, F5 ledger and F10 port with a 0% configuration. Configuration only: the project seals a fee lot of 0 and
// nothing funds its fee side. It runs after the funded project, so the controller is already sealed.
async function zeroFeeProject() {
  const first = stages.length;
  const zeroControl = (accounts,data) => ({programId:controller,keys:[sig(zero.project.publicKey),meta(controller),
    meta(programData),meta(zero.custody.address),meta(TOKEN_PROGRAM),...accounts],data:Uint8Array.from(data)});
  const zeroSettle = (accounts,data,seal=false) => ({programId:settlement,keys:[rw(zero.state),
    meta(zero.project.publicKey,false,seal),meta(zero.vaultOwner.address),meta(TOKEN_PROGRAM),rw(zero.vault),...accounts],
    data:Uint8Array.from(data)});
  const launch = [rw(zero.position),meta(zero.fees),meta(zero.intake),rw(zero.principal),
    meta(zero.lp),meta(zero.asset),meta(zero.intakeOwner.address)];
  // Z51: seal a fee lot of 0, then admit the principal.
  await submit("seal zero-fee project",zeroControl(launch,[0,zero.custody.bump,zero.intakeOwner.bump,...u64(0n)]));
  await submit("admit zero-fee synthetic-principal",zeroControl(launch,[4]));
  // F5 under 0%: an earning and a collection of 0 add no lot and no journal row (Z44), and no claim can be planned
  // (Z45): a claim of 0 is invalid and a claim of 1 has no backing.
  const owed = {...fx.asset,assetId:zero.asset,decimals:0};
  const ledger = fx.openSimulation({...fx.policy(),project:zero.project.publicKey,asset:owed,vault:zero.vault,
    holderMint:zero.lp,instructions:[{id:"Alice",beneficiary:zero.creator,destination:zero.destination}]},()=>1n);
  const role = name => ledger.forActor(() => ({role:name,subject:"fixture-"+name,project:zero.project.publicKey,
    version:"v1",issued:0n,expires:2n}));
  const scope = {asset:owed,project:zero.project.publicKey};
  role("observer").accrue({...fx.earning(0n),...scope});
  role("observer").collect({...fx.collection(0n),...scope,vault:zero.vault});
  for (const [amount,reason] of [[0n,/invalid claim/],[1n,/insufficient backing/]]) {
    const request = {...fx.claim(amount),projectId:zero.project.publicKey,beneficiaryId:zero.creator,assetOwed:owed};
    const grant = {...fx.grant(request),destination:zero.destination}, price = {...fx.price,asset:owed};
    assert.equal(ledger.canClaim(request,price,grant),false);
    assert.throws(() => role("reservation").reserve(request,price,grant),reason);
  }
  const snapshot = ledger.snapshot();
  assert.deepEqual([snapshot.lots.length,snapshot.journal.length,snapshot.receipts.length],[0,0,0]);
  assert.deepEqual(role("creator").page(0,1).claims,[]);
  // The settlement seals the empty F5 snapshot with the funded project's commitment shape, for 0 units.
  const journal = Buffer.from(snapshot.sourceJournalHead,"hex");
  const proof = Buffer.concat([u64(0n),u64(0n),Buffer.alloc(32)]);
  const root = hash("bark-f10-localnet-v1",key(zero.state),journal,key(zero.destination),key(zero.creator),proof);
  await submit("seal zero-fee F5 commitment",zeroSettle([meta(zero.destination),meta(zero.creator)],
    [0,zero.vaultOwner.bump,...journal,...root],true));
  async function zeroBank() {
    const addresses = [zero.state,zero.fees,zero.intake,zero.vault,zero.destination,zero.position,zero.principal,
      zero.project.publicKey];
    const rows = await rpc("getMultipleAccounts",[addresses,{encoding:"base64",commitment:"confirmed",
      minContextSlot:stages.at(-1).slot}]);
    return rows.value.map((row,i)=>{
      assert.equal(row.owner,i===0 ? settlement : i===7 ? controller : TOKEN_PROGRAM);
      return Buffer.from(row.data[0],"base64");
    });
  }
  async function zeroRefused(stage,ix,error) {
    const before = await zeroBank();
    await submit(stage,ix,error);
    assert.deepEqual(await zeroBank(),before,stage);
  }
  // Z53: collect-and-forward of 0 or 1 unit refuses with 11 before any transfer, because the allowance is 0.
  const zeroDeposit = units => zeroControl([rw(zero.fees),rw(zero.intake),meta(zero.intakeOwner.address),meta(settlement),
    rw(zero.state),rw(zero.vault),meta(zero.vaultOwner.address)],[3,zero.intakeOwner.bump,...u64(units)]);
  await zeroRefused("zero-fee deposit of 0",zeroDeposit(0n),11);
  await zeroRefused("zero-fee deposit of 1",zeroDeposit(1n),11);
  // Zero-amount claim drill (R5): the committed claim is for 0 units and refuses with 10. A 1-unit claim is not
  // committed and refuses with 11. Nothing moves.
  await zeroRefused("zero-fee committed claim",zeroSettle([rw(zero.destination),meta(zero.creator)],[2,...proof]),10);
  await zeroRefused("zero-fee altered claim",zeroSettle([rw(zero.destination),meta(zero.creator)],
    [2,...u64(0n),...u64(1n),...Buffer.alloc(32)]),11);
  const final = await zeroBank();
  // Fee reserve, intake, vault, destination, position, principal.
  assert.deepEqual(final.slice(1,7).map(data=>data.readBigUInt64LE(64)),[0n,0n,0n,0n,100n,0n]);
  // Settlement sealed, cursor, available, paid; controller remaining fee allowance and fee cap.
  assert.deepEqual([0,8,16,24].map(at=>final[0].readBigUInt64LE(at)),[1n,0n,0n,0n]);
  assert.deepEqual([8,280].map(at=>final[7].readBigUInt64LE(at)),[0n,0n]);
  // O5: liabilities 0 = vault 0 + paid 0, so no earned unit is stranded, and F5 holds nothing available or reserved.
  assert.equal(ledger.balance("beneficiary-liabilities","available"),0n);
  assert.equal(ledger.balance("beneficiary-liabilities","reserved"),0n);
  // F10: nothing was collected or paid, so no occurrence exists to bind and the port denies by default.
  const receipt = {...evidence,collections:[],project:zero.project.publicKey,settlement,controller,source:zero.fees,
    collector:zero.intakeOwner.address.toString(),intake:zero.intake,vault:zero.vault,mint:zero.asset,
    tokenProgram:TOKEN_PROGRAM,decimals:0,journal:journal.toString("hex"),destination:zero.destination,
    checkpoint:String(stages.at(-1).slot),occurrence:"",liabilities:0n,vaultUnits:0n,recipientCredit:0n,paid:0n};
  assert.equal(localFeeDestination(receipt,"localnet").constructor.name,"DenyByDefaultFeeDestination");
  console.log(JSON.stringify({...evidence,zeroFee:{project:zero.project.publicKey,state:zero.state,feeMint:zero.asset,
    stages:stages.slice(first),journal:journal.toString("hex"),liabilities:"0",vault:"0",paid:"0",
    claim:"nothing to claim",destination:"denied",qualification:false}}));
}
try {
  await session.airdrop(payer.publicKey,1000000000n);
  await submit("seal controller",{programId:loader,keys:[rw(programData),sig(payer.publicKey)],data:Uint8Array.of(4,0,0,0)});
  const launchAccounts = [rw(position),meta(fees),meta(intake),rw(principal),
    meta(lp),meta(asset),meta(intakeOwner.address)];
  await submit("seal project",control(launchAccounts,[0,custody.bump,intakeOwner.bump,...u64(10n)]));
  await submit("admit synthetic-principal",control(launchAccounts,[4]));
  await submit("fund synthetic-fee-lot",{programId:TOKEN_PROGRAM,keys:[rw(feeLot),rw(fees),sig(payer.publicKey)],data:Uint8Array.of(3,...u64(10n))});
  const owed = {...fx.asset,assetId:asset,decimals:0};
  const policy = {...fx.policy(),project:project.publicKey,asset:owed,vault,holderMint:lp,
    instructions:[{id:"Alice",beneficiary:creator,destination}]};
  const ledger = fx.openSimulation(policy,()=>1n);
  const roleHandle = role => ledger.forActor(() => ({role, subject:"fixture-" + role,
    project:project.publicKey, version:"v1", issued:0n, expires:2n}));
  const observer = roleHandle("observer");
  const scope = {asset:owed,project:project.publicKey};
  observer.accrue({...fx.earning(10n),...scope});
  // Precompute the local fixture's reserved journal. Check its funding against the
  // bank before handoff. The fee lot itself was endowed at genesis.
  observer.collect({...fx.collection(10n),...scope,vault});
  const request = {...fx.claim(6n),projectId:project.publicKey,beneficiaryId:creator,assetOwed:owed};
  const grant = {...fx.grant(request),destination}, price = {...fx.price,asset:owed};
  roleHandle("reservation").reserve(request,price,grant);
  const snapshot = ledger.snapshot();
  const [lot] = snapshot.lots;
  assert.equal(lot.locked.denominator,1n);
  const units = lot.locked.numerator;
  const proof = Buffer.concat([u64(0n),u64(units),Buffer.alloc(32)]);
  const journal = Buffer.from(snapshot.sourceJournalHead,"hex");
  const root = hash("bark-f10-localnet-v1",key(state),journal,key(destination),key(creator),proof);
  const seal = settle([meta(destination),meta(creator)],[0,vaultOwner.bump,...journal,...root],true);
  const claim = settle([rw(destination),meta(creator)],[2,...proof]);
  function balances(rows) { return rows.slice(1).map(data=>data.readBigUInt64LE(64)); }
  function recordBank(rows) {
    const [feeReserve,intakeUnits,vaultUnits,creatorUnits,protectedUnits] = balances(rows);
    stages.at(-1).bank = Object.fromEntries(Object.entries({feeReserve,intakeUnits,vaultUnits,creatorUnits,
      protectedUnits,cursor:rows[0].readBigUInt64LE(8),available:rows[0].readBigUInt64LE(16),
      paid:rows[0].readBigUInt64LE(24)}).map(([field,value])=>[field,String(value)]));
  }
  async function refused(stage,ix,error) {
    const before = await bank("confirmed",true);
    await submit(stage,ix,error);
    const after = await bank("confirmed",true);
    assert.deepEqual(after,before,stage);
    recordBank(after);
  }
  await submit("seal F5 commitment",seal);
  await refused("settlement authority refusal rolls back fee collection",deposit(1n,destination),5);
  const failed = await rpc("getTransaction",[stages.at(-1).signature,
    {commitment:"confirmed",maxSupportedTransactionVersion:0}]);
  const logs = failed.meta.logMessages;
  const transferSucceeded = logs.indexOf("Program "+TOKEN_PROGRAM+" success");
  assert.ok(transferSucceeded >= 0);
  assert.ok(logs.findIndex(line=>line.startsWith("Program "+settlement+" failed:")) > transferSucceeded);
  await refused("double seal",seal,6);
  await refused("non-controller deposit",settle([rw(intake),sig(payer.publicKey)],[1,...u64(3n)]),8);
  await submit("deposit three",deposit(3n));
  const partial = await bank();
  assert.deepEqual(balances(partial),[7n,0n,3n,0n,100n,0n]);
  recordBank(partial);
  await refused("overdraw with valid claim",claim,12);
  await submit("deposit seven",deposit(7n));
  const funded = await bank();
  recordBank(funded);
  assert.deepEqual(balances(funded),[0n,0n,10n,0n,100n,0n]);
  await refused("altered claim",settle([rw(destination),meta(creator)],[2,...u64(0n),...u64(5n),...Buffer.alloc(32)]),11);
  roleHandle("dispatcher").handoff(request,price,grant);
  await submit("pay creator",claim);
  recordBank(await bank());
  const paidTx = stages.at(-1);
  await refused("claim replay",claim,10);
  for (let poll=0;poll<300;poll++) {
    const row = (await rpc("getSignatureStatuses",[[paidTx.signature]])).value[0];
    if (row?.confirmationStatus === "finalized" &&
        (await rpc("getSlot",[{commitment:"finalized"}])) >= stages.at(-1).slot) {
      assert.equal(row.slot,paidTx.slot);
      assert.equal(row.err,null);
      break;
    }
    assert.ok(poll<299,"settlement finalization timed out");
    await delay(200);
  }
  const final = await bank("finalized");
  const [,,vaultUnits,recipientCredit] = balances(final);
  assert.deepEqual(balances(final),[0n,0n,4n,6n,100n,0n]);
  const paid = final[0].readBigUInt64LE(24);
  assert.deepEqual([final[0].readBigUInt64LE(8),final[0].readBigUInt64LE(16),paid],[1n,vaultUnits,recipientCredit]);
  assert.equal(lot.earned.denominator,1n);
  assert.equal(lot.earned.numerator,vaultUnits+paid);
  roleHandle("reconciler").settle({...fx.delivery(recipientCredit),...fx.occurrence(paidTx.signature),...scope,source:vault,destination});
  assert.equal(ledger.balance("beneficiary-liabilities","available"),vaultUnits);
  assert.equal(ledger.balance("beneficiary-liabilities","reserved"),0n);
  assert.equal(roleHandle("operator").snapshot().reserved,0n);
  assert.equal(roleHandle("creator").page(0,1).claims[0].status,"delivery-observed");
  const closed = ledger.snapshot();
  assert.equal(closed.receipts.length,1);
  assert.deepEqual(closed.lots[0].remaining,{numerator:vaultUnits,denominator:1n});
  const checkpoint = String(paidTx.slot), journalHex = journal.toString("hex");
  const collections = stages.filter(s=>s.stage.startsWith("deposit ")).map(s=>s.signature);
  const receipt = {...evidence,collections,project:project.publicKey,settlement,controller,source:fees,collector:intakeOwner.address.toString(),
    intake,vault,mint:asset,tokenProgram:TOKEN_PROGRAM,decimals:0,journal:journalHex,destination,checkpoint,
    occurrence:paidTx.signature,liabilities:lot.earned.numerator,vaultUnits,recipientCredit,paid};
  const port = localFeeDestination(receipt,"localnet");
  const contract = {synthetic:true,profile:"test",mode:"simulation",genesis:evidence.genesis,project:project.publicKey,
    predecessor:controller,successor:controller,predecessorCheckpoint:checkpoint,successorCheckpoint:checkpoint,
    cutoverCheckpoint:checkpoint,migrationOccurrence:paidTx.signature,programRevision:settlement,providerRevision:controller,
    streams:[{pool:controller,earningInterval:checkpoint,mint:asset,tokenProgram:TOKEN_PROGRAM,decimals:0,
      rightAccount:project.publicKey,collector:receipt.collector,source:fees,intake,feeOnlyAuthorityProof:JSON.stringify(collections),
      backingVaultProof:vault,beneficiaryLot:journalHex,instructionRevision:journalHex,remainingRight:[vaultUnits,1n],
      authorizedDestination:destination,occurrenceAllocation:JSON.stringify(collections)}]};
  assert.equal(localFeeDestination(receipt).assess(contract),"denied");
  assert.equal(localFeeDestination(receipt,"devnet").assess(contract),"denied");
  assert.equal(port.assess(contract),"synthetic-bound");
  assert.equal(port.assess({...contract,successor:"other"}),"denied");
  console.log(JSON.stringify({...evidence,lots:{principal:"synthetic-principal",fees:"synthetic-fee-lot"},controller,settlement,project:project.publicKey,state,feeMint:asset,
    vaultAccount:vault,creatorAccount:destination,stages,journal:journalHex,liabilities:String(lot.earned.numerator),
    vault:String(vaultUnits),paid:String(paid),qualification:false}));
  await zeroFeeProject();
} finally {
  await session.stop();
}
