// Isolated F8/F7 integration. The relay lives only for this A23c session.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { start, signer, mint, token } from "@bark/frontier-localnet/test";
import { PublicKey, encodeBase58, decodeBase58, findProgramAddress } from "@bark/solana";
import { compileMessage, createAccount, initializeMint, mintTo, setAuthority, u64, TOKEN_PROGRAM } from "@bark/txbuilder";
import { verifyPrefixes } from "../../frontier-liquidity/dist/src/controller.synthetic.js";
import { preferred } from "../../frontier-curve/dist/test/fixtures/f1.synthetic.js";
import { createTestEngine } from "../../frontier-curve/dist/src/engine.js";
import { ExactRationalPolicy } from "../../frontier-curve/dist/src/policy.js";

const signers = new Map();
function address() {
  const handle = signer();
  signers.set(handle.publicKey,handle);
  return handle.publicKey;
}
const [payer,state,program,lp,base,quote,vault,source,fees,intake,successor,seller,buyer,
  buyerQuote,escrow,baseDeposit,quoteDeposit] = Array.from({length:17},address);
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const derive = (id,...seeds) => findProgramAddress(seeds,new PublicKey(id));
const custody = derive(program,decodeBase58(state));
const authority = custody.address.toString();
const receiver = derive(program,"intake",decodeBase58(state));
const programData = derive(loader,decodeBase58(program)).address.toString();
const p = preferred.params;
const engine = createTestEngine(p,ExactRationalPolicy,"exact-out");
const trade = engine.quote(engine.opening,"buy","exact-out",p.saleInventory);
assert.equal(trade.amountIn,p.netQuoteTarget);
function curveMint(key,supply,decimals) {
  const account = mint(key,supply);
  account.data[44] = decimals;
  return account;
}
const session = await start({controller:{program,authority:payer},accounts:[
  {address:state,owner:program,data:Buffer.alloc(288)},
  curveMint(base,p.maxSupply,p.tokenDecimals),curveMint(quote,p.netQuoteTarget,p.quoteAsset.decimals),
  token(seller,base,payer,p.maxSupply),token(buyer,base,payer,0n),
  token(buyerQuote,quote,payer,p.netQuoteTarget),token(escrow,quote,payer,0n),
  token(baseDeposit,base,authority,0n),token(quoteDeposit,quote,authority,0n),
  token(fees,quote,authority,0n),token(intake,quote,receiver.address.toString(),0n),
  token(successor,lp,authority,0n)
]});
const {rpc,evidence} = session;
const elfSha256 = createHash("sha256").update(readFileSync(session.elf)).digest("hex");
const trace = {...evidence,elfSha256,program,state,programData,payer,lp,base,quote,vault,successor,
  lots:{principal:"synthetic-principal",fees:"synthetic-fee-lot"},
  deposits:{base:baseDeposit,quote:quoteDeposit},
  curve:"simulated-curve",transactions:[],restarts:[]};
const ro = pubkey => ({pubkey,isWritable:false,isSigner:false});
const rw = pubkey => ({...ro(pubkey),isWritable:true});
const sig = pubkey => ({...rw(pubkey),isSigner:true});
const controller = (keys,data) => ({programId:program,keys:[sig(state),ro(program),ro(programData),
  ro(authority),ro(TOKEN_PROGRAM),...keys],data:Uint8Array.from(data)});
const transfer = (from,to,owner,units) => ({programId:TOKEN_PROGRAM,keys:[rw(from),rw(to),sig(owner)],
  data:Uint8Array.of(3,...u64(units))});
const newToken = (account,mintKey,owner) => [createAccount(payer,account,3000000n,165n,TOKEN_PROGRAM),
  {programId:TOKEN_PROGRAM,keys:[rw(account),ro(mintKey)],data:Uint8Array.of(18,...decodeBase58(owner))}];
const seal = {programId:loader,keys:[rw(programData),sig(payer)],data:Uint8Array.of(4,0,0,0)};
const handoff = [controller([rw(vault),rw(successor)],[2]),transfer(seller,baseDeposit,payer,p.netPoolTokens),
  transfer(escrow,quoteDeposit,payer,p.netQuoteTarget)];
const confirmed = {commitment:"confirmed"};
async function envelope(ixs) {
  const hash = (await rpc("getLatestBlockhash",[confirmed])).value.blockhash;
  const message = compileMessage(ixs,payer,decodeBase58(hash));
  const signatures = message.keys.slice(0,message.numRequiredSignatures).map(k=>signers.get(k).sign(message.bytes));
  return {signature:encodeBase58(signatures[0]),
    programIds:ixs.map(ix=>ix.programId),
    wire:Buffer.concat([Uint8Array.of(signatures.length),...signatures,message.bytes]).toString("base64")};
}
async function status(signature,finalized=false) {
  for (let i=0;i<300;i++) {
    const row = (await rpc("getSignatureStatuses",[[signature]])).value[0];
    if (row?.confirmationStatus === "finalized" || (!finalized && row?.confirmationStatus === "confirmed")) return row;
    await delay(100);
  }
  throw Error("local transaction confirmation timed out");
}
async function submit(stage,tx,programError=null) {
  const signature = await rpc("sendTransaction",[tx.wire,{encoding:"base64",skipPreflight:programError !== null,
    preflightCommitment:"confirmed"}]);
  assert.equal(signature,tx.signature);
  const {slot,err} = await status(signature);
  assert.deepEqual(err,programError === null ? null : {InstructionError:[0,programError]},stage);
  trace.transactions.push({stage,signature,slot,err,programIds:tx.programIds});
  return slot;
}
async function accounts(addresses,minContextSlot,commitment="confirmed") {
  const {context,value} = await rpc("getMultipleAccounts",[addresses,{encoding:"base64",commitment,minContextSlot}]);
  return {...evidence,slot:context.slot,accounts:value.map((a,i)=>({address:addresses[i],owner:a.owner,
    executable:a.executable,data:Buffer.from(a.data[0],"base64")}))};
}
const custodyAccounts = [state,program,programData,lp,quote,vault,fees,intake,successor];
const balances = [source,seller,buyer,buyerQuote,escrow,baseDeposit,quoteDeposit];
const binding = {...evidence,program,binaryHash:elfSha256,state,principalMint:lp,feeMint:quote,
  fees,intake,source,principal:100n,accrued:0n,initialFeeBalance:0n};
function inspect(snapshot,position) {
  const proof = verifyPrefixes(binding,[{position,claimed:0n}],[{...snapshot,index:0}]);
  assert.equal(proof.coverage,"partial");
  for (const [key,mintKey,owner] of [[source,lp,state],[seller,base,payer],[buyer,base,payer],
    [buyerQuote,quote,payer],[escrow,quote,payer],[baseDeposit,base,authority],[quoteDeposit,quote,authority]]) {
    const account = snapshot.accounts.find(a=>a.address===key);
    assert.equal(account.owner,TOKEN_PROGRAM);
    assert.equal(account.data.length,165);
    assert.equal(encodeBase58(account.data.subarray(0,32)),mintKey);
    assert.equal(encodeBase58(account.data.subarray(32,64)),owner);
    assert.equal(account.data[108],1);
    for (const offset of [72,109,129]) assert.equal(account.data.readUInt32LE(offset),0);
  }
  const units = key=>snapshot.accounts.find(a=>a.address===key).data.readBigUInt64LE(64);
  assert.equal(units(source),0n);
  assert.equal(units(position===vault ? successor : vault),0n);
  return {units,proof};
}
async function runWorker(intent,bank,cut) {
  const child = new Worker(new URL("./coordinator-worker.localnet.mjs",import.meta.url),{workerData:{intent,bank,cut}});
  let result;
  child.on("message",value=>{result=value;});
  const code = await new Promise((resolve,reject)=>{child.once("exit",resolve);child.once("error",reject);});
  assert.equal(code,cut ? 23 : 0);
  if (cut) assert.deepEqual(result,{cut});
  return result;
}
try {
  const funding = await rpc("requestAirdrop",[payer,1000000000,confirmed]);
  const funded = await status(funding);
  assert.equal(funded.err,null);
  trace.transactions.push({stage:"airdrop",signature:funding,slot:funded.slot,err:null});
  await submit("seal",await envelope([seal]));
  const sealed = await accounts([programData],trace.transactions.at(-1).slot);
  assert.equal(sealed.accounts[0].data[12],0);
  await submit("create-principal",await envelope([createAccount(payer,lp,3000000n,82n,TOKEN_PROGRAM),
    initializeMint(lp,0,payer,null),...newToken(source,lp,state),mintTo(lp,source,payer,100n),
    setAuthority(lp,payer,"mintTokens",null)]));
  const launchAccounts = [rw(vault),ro(fees),ro(intake),rw(source),ro(lp),ro(quote),ro(receiver.address.toString())];
  await submit("seal launch",await envelope([...newToken(vault,lp,authority),
    controller(launchAccounts,[0,custody.bump,receiver.bump,...u64(0n)])]));
  const admission = await submit("intake",await envelope([controller(launchAccounts,[4])]));
  const addresses = [...custodyAccounts,...balances];
  const initial = await accounts(addresses,admission);
  const {units:opening,proof:intakeProof} = inspect(initial,vault);
  trace.intake = {slot:initial.slot,custodyRef:intakeProof.controlSnapshotRef,position:vault,principalUnits:opening(vault).toString()};
  const intent = {genesis:evidence.genesis,program,state,payer,vault,successor,base,quote,elfSha256};
  const held = await runWorker({...intent,signature:"pending"},{genesis:evidence.genesis,sold:opening(buyer),
    tradeReserve:opening(escrow),protected:true},null);
  assert.equal(held.phase,"ineligible");
  const thresholdTx = await envelope([transfer(seller,buyer,payer,trade.amountOut),transfer(buyerQuote,escrow,payer,trade.amountIn)]);
  await submit("simulated-curve-settlement",thresholdTx);
  const threshold = await status(thresholdTx.signature,true);
  assert.equal(threshold.err,null);
  const tx = await envelope(handoff);
  intent.signature = tx.signature;
  const observe = async () => {
    const row = (await rpc("getSignatureStatuses",[[tx.signature]])).value[0];
    if (row) { assert.equal(row.err,null); assert.equal(row.confirmationStatus,"finalized"); }
    const migrated = row !== null;
    const bank = await accounts(addresses,row?.slot ?? threshold.slot,"finalized");
    const position = migrated ? successor : vault;
    const {units} = inspect(bank,position);
    const history = verifyPrefixes(binding,[{position:vault,claimed:0n},{position,claimed:0n}],
      [{...initial,index:0},{...bank,index:1}]);
    assert.deepEqual([units(seller),units(buyer),units(buyerQuote),units(escrow),units(baseDeposit),units(quoteDeposit)],
      [migrated ? 0n : p.netPoolTokens,trade.amountOut,0n,migrated ? 0n : trade.amountIn,
        migrated ? p.netPoolTokens : 0n,migrated ? trade.amountIn : 0n]);
    let fee, blockTime;
    if (migrated) {
      const confirmedTx = await rpc("getTransaction",[tx.signature,{commitment:"finalized",encoding:"json",maxSupportedTransactionVersion:0}]);
      assert.equal(confirmedTx.slot,row.slot);
      assert.equal(confirmedTx.transaction.signatures[0],tx.signature);
      assert.equal(confirmedTx.meta.err,null);
      assert.ok(Number.isSafeInteger(confirmedTx.meta.fee));
      fee = BigInt(confirmedTx.meta.fee);
      assert.ok(Number.isSafeInteger(confirmedTx.blockTime));
      blockTime = confirmedTx.blockTime;
    }
    return {genesis:bank.genesis,migrated,protected:true,principal:units(position),proof:history.controlSnapshotRef,slot:bank.slot,
      sold:units(buyer),tradeReserve:units(escrow)+units(quoteDeposit),deposits:[units(baseDeposit),units(quoteDeposit)],
      effectSlot:row?.slot,blockTime,fee};
  };
  const sim = await rpc("simulateTransaction",[tx.wire,{...confirmed,encoding:"base64",sigVerify:true}]);
  assert.equal(sim.value.err,null);
  async function restart(cut) {
    const bank = await observe();
    const result = await runWorker(intent,bank,cut);
    trace.restarts.push({stage:cut ?? result.phase,slot:bank.slot,position:bank.migrated ? successor : vault,
      principalUnits:bank.principal.toString(),baseDepositUnits:bank.deposits[0].toString(),
      quoteDepositUnits:bank.deposits[1].toString(),feeLamports:bank.fee?.toString(),
      custodyRef:bank.proof,signatureObserved:bank.migrated});
    return result;
  }
  for (const cut of ["prepare","reserve","sign","simulation","send"]) await restart(cut);
  assert.deepEqual(await restart(null),{phase:"dispatch",signature:tx.signature});
  await submit("handoff",tx);
  // Drop the dispatch acknowledgement. Subsequent isolated workers receive
  // only the pinned public intent and freshly fetched finalized observations.
  await status(tx.signature,true);
  for (const cut of ["receipt","close","completion","graduate"]) await restart(cut);
  assert.deepEqual(await restart(null),{phase:"graduated",occurrence:tx.signature});

  const baseline = (await accounts(addresses,trace.transactions.at(-1).slot)).accounts;
  for (const [stage,ixs,error] of [
    ["principal-withdrawal",[transfer(successor,source,payer,1n)],{Custom:4}],
    ["authority-change",[setAuthority(successor,payer,"accountOwner",payer)],{Custom:4}],
    ["re-seal",[seal],"Immutable"],
    ["double-migration",handoff,{Custom:9}]
  ]) {
    const attempt = await envelope(ixs);
    assert.ok(!trace.transactions.some(row=>row.signature===attempt.signature));
    const slot = await submit(stage,attempt,error);
    assert.deepEqual((await accounts(addresses,slot)).accounts,baseline);
  }
  trace.trade = {sold:trade.amountOut.toString(),quoteUnits:trade.amountIn.toString(),
    poolBase:p.netPoolTokens.toString(),policy:ExactRationalPolicy.name};
  trace.principalUnits = "100";
  trace.coverage = "partial";
  if (process.argv.includes("--record")) {
    const dir = join(mkdtempSync(join(tmpdir(),"bark-a34-evidence-")),"fixtures","localnet");
    mkdirSync(dir,{recursive:true});
    const artifact = join(dir,"f7-f8.localnet.json");
    writeFileSync(artifact,JSON.stringify(trace,null,2)+"\n",{flag:"wx",mode:0o600});
    // Repository signature admission requires per-line scan approvals. Keep the
    // canonical signed-transaction locators in the external evidence artifact.
    const committed = {...trace,transactions:trace.transactions.map(({signature,...row})=>({...row,
      signatureDigest:"sha256-"+createHash("sha256").update(decodeBase58(signature)).digest("base64")}))};
    const json = JSON.stringify(committed,(key,value)=>key === "custodyRef"
      ? "sha256-"+Buffer.from(value,"hex").toString("base64") : value,2);
    writeFileSync(new URL("./fixtures/localnet/f7-f8.localnet.json",import.meta.url),json+"\n");
    console.log("Full localnet evidence:",artifact);
  }
  console.log(JSON.stringify({...evidence,elfSha256,stages:trace.transactions.length,restarts:trace.restarts.length,coverage:trace.coverage}));
} finally {
  await session.stop();
}
