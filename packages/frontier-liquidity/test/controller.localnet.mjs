// Isolated Agave fixture. All signing keys are ephemeral KeyObjects.
import { verifyPrefixes } from "../dist/src/controller.synthetic.js";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign, randomBytes } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { PublicKey, encodeBase58, decodeBase58, findProgramAddress } from "@bark/solana";
import { compileMessage, createAccount, u64, TOKEN_PROGRAM, SYSTEM_PROGRAM } from "@bark/txbuilder";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test") requireDecision("Q01");
requireAssumption("ASSUME-Q01-CANDIDATE-A-PROTECTION");
const label = { synthetic: true, profile, cluster: "localnet" };
const dir = mkdtempSync(join(tmpdir(), "bark-f7-"));
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const key = () => encodeBase58(randomBytes(32));
const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { address: encodeBase58(Buffer.from(publicKey.export({format:"jwk"}).x, "base64url")), privateKey };
};
const payer = pair(), state = pair(), program = key();
const vaultKey=pair(), vault=vaultKey.address;
const [fees, intake, source, successor, lp, asset, feeSource] = Array.from({length:7},key);
function derive(id, seeds) {
  const {address,bump} = findProgramAddress(seeds,new PublicKey(id));
  return [address.toString(),bump];
}
const [authority,bump] = derive(program,[decodeBase58(state.address)]);
const [intakeOwner,intakeBump] = derive(program,["intake",decodeBase58(state.address)]);
const [programData] = derive(loader,[decodeBase58(program)]);
const args = ["--quiet","--ledger",join(dir,"ledger"),"--bind-address","127.0.0.1",
  "--rpc-port","20881","--faucet-port","20885","--gossip-port","20884","--dynamic-port-range","20900-20960",
  "--mint",key(),"--upgradeable-program",program,join(dir,"controller.localnet.so"),payer.address];
function account(address, owner, data) {
  const path = join(dir,address+".localnet.json");
  writeFileSync(path,JSON.stringify({...label,pubkey:address,account:{owner,lamports:1000000000,
    data:[data.toString("base64"),"base64"],executable:false,rentEpoch:0}}));
  args.push("--account",address,path);
}
function mint(address,supply) {
  const data = Buffer.alloc(82);
  data.writeBigUInt64LE(supply,36); data[45]=1;
  account(address,TOKEN_PROGRAM,data);
}
function token(address,mint,owner,balance) {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(mint)); data.set(decodeBase58(owner),32);
  data.writeBigUInt64LE(balance,64); data[108]=1;
  account(address,TOKEN_PROGRAM,data);
}
async function rpc(method,params=[]) {
  const r = await fetch("http://127.0.0.1:20881",{method:"POST",redirect:"error",signal:AbortSignal.timeout(3000),
    headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
  const reply=await r.json();
  if (!r.ok || reply.error) throw Error(method+" failed: "+JSON.stringify(reply.error?.data?.err ?? reply.error?.code));
  return reply.result;
}
const ro = pubkey => ({pubkey,isWritable:false,isSigner:false});
const rw = pubkey => ({...ro(pubkey),isWritable:true});
const signer = pubkey => ({...rw(pubkey),isSigner:true});
function instruction(op, keys, data=[], stateSigner=false) {
  return {programId:program,keys:[(stateSigner?signer:rw)(state.address),ro(program),ro(programData),
    ro(authority),ro(TOKEN_PROGRAM),...keys],data:Uint8Array.of(op,...data)};
}
const commitment={commitment:"confirmed"};
async function submit(ixs,expected=null,errorIndex=0) {
  const hash=(await rpc("getLatestBlockhash",[commitment])).value.blockhash;
  const m=compileMessage(ixs,payer.address,decodeBase58(hash));
  const signatures=m.keys.slice(0,m.numRequiredSignatures).map(k=>{
    const signer=[payer,state,vaultKey].find(p=>p.address===k);
    assert.ok(signer);
    return sign(null,m.bytes,signer.privateKey);
  });
  const wire=Buffer.concat([Uint8Array.of(signatures.length),...signatures,m.bytes]).toString("base64");
  if (expected !== null) {
    const sim=await rpc("simulateTransaction",[wire,{...commitment,encoding:"base64",sigVerify:true}]);
    assert.deepEqual(sim.value.err,{InstructionError:[errorIndex,{Custom:expected}]},JSON.stringify(sim.value.logs));
    return;
  }
  const sig=await rpc("sendTransaction",[wire,{encoding:"base64",preflightCommitment:"confirmed"}]);
  for(let i=0;i<100;i++){
    const s=(await rpc("getSignatureStatuses",[[sig]])).value[0];
    if(s?.err) throw Error("local transaction failed: "+JSON.stringify(s.err));
    if(["confirmed","finalized"].includes(s?.confirmationStatus)) return;
    await delay(100);
  }
  throw Error("local confirmation timeout");
}
async function read(address){
  const value=(await rpc("getAccountInfo",[address,{...commitment,encoding:"base64"}])).value;
  return Buffer.from(value.data[0],"base64");
}
const balance=async address=>(await read(address)).readBigUInt64LE(64);
let validator,closed;
try {
  execFileSync("bash",["programs/bark-liquidity-controller/build.localnet.sh",dir]);
  mint(lp,100n); mint(asset,15n);
  account(payer.address,SYSTEM_PROGRAM,Buffer.alloc(0));
  account(state.address,program,Buffer.alloc(224));
  token(successor,lp,authority,0n);
  token(fees,asset,authority,0n); token(intake,asset,intakeOwner,0n);
  token(source,lp,state.address,100n); token(feeSource,asset,payer.address,15n);
  validator=spawn(process.argv[2]??"solana-test-validator",args,{cwd:dir,stdio:"ignore"});
  closed=new Promise(resolve=>{validator.once("close",resolve);validator.once("error",resolve)});
  let ready=false;
  for(let i=0;i<120 && validator.exitCode===null;i++){
    try { if(await rpc("getHealth")==="ok"){ready=true;break;} } catch {}
    await delay(250);
  }
  assert.ok(ready,"loopback validator unavailable");
  await requireCluster({getGenesisHash:()=>rpc("getGenesisHash")},"localnet",
    encodeBase58(createHash("sha256").update(readFileSync(join(dir,"ledger/genesis.bin"))).digest()));
  for(let i=0;i<80 && await rpc("getSlot",[commitment])<3;i++) await delay(250);
  const binding = {...label,genesis:await rpc("getGenesisHash"),program,binaryHash:createHash("sha256").update(readFileSync(join(dir,"controller.localnet.so"))).digest("hex"),
    state:state.address,principalMint:lp,feeMint:asset,fees,intake,principal:100n,accrued:10n,initialFeeBalance:15n};
  const prefixes=[], steps=[];
  async function observe(position,claimed){
    const addresses=[state.address,program,programData,lp,asset,vault,fees,intake,successor];
    const {context,value}=await rpc("getMultipleAccounts",[addresses,{...commitment,encoding:"base64"}]);
    prefixes.push({...label,genesis:binding.genesis,slot:context.slot,index:prefixes.length,accounts:value.map((a,i)=>({
      address:addresses[i],owner:a.owner,executable:a.executable,data:Buffer.from(a.data[0],"base64")}))});
    steps.push({position,claimed});
    assert.equal(verifyPrefixes(binding,steps,prefixes).coverage,"partial");
  }
  const initialize=instruction(0,[rw(vault),ro(fees),ro(intake),rw(source),ro(lp),ro(asset),ro(intakeOwner)],
    [bump,intakeBump,...u64(10n)],true);
  assert.equal((await read(programData))[12],1);
  const admission=[
    createAccount(payer.address,vault,3000000n,165n,TOKEN_PROGRAM),
    {programId:TOKEN_PROGRAM,keys:[rw(vault),ro(lp)],data:Uint8Array.of(18,...decodeBase58(authority))},
    initialize];
  await submit(admission,4,2);
  assert.equal((await rpc("getAccountInfo",[vault,commitment])).value,null);
  await submit([{programId:loader,keys:[rw(programData),signer(payer.address)],data:Uint8Array.of(4,0,0,0)}]);
  assert.equal((await read(programData))[12],0);
  await submit([...admission,{programId:TOKEN_PROGRAM,keys:[rw(feeSource),rw(fees),signer(payer.address)],data:Uint8Array.of(3,...u64(15n))}]);
  assert.equal(await balance(source),0n);
  assert.equal(await balance(vault),100n);
  await observe(vault,0n);
  const claim=(amount,to=intake)=>instruction(1,[rw(fees),rw(to)],u64(amount));
  await submit([claim(3n,feeSource)],8);
  await submit([claim(3n)]);
  await observe(vault,3n);
  await submit([instruction(2,[rw(vault),rw(source)],[],true)],9);
  await submit([instruction(2,[rw(vault),rw(successor)],[],true)]);
  assert.equal(await balance(vault),0n);
  assert.equal(await balance(successor),100n);
  await observe(successor,3n);
  await submit([claim(8n)],8);
  await submit([claim(7n)]);
  await observe(successor,10n);
  const pd=prefixes[1].accounts.find(a=>a.address===programData).data;
  pd[12]=1;
  assert.throws(()=>verifyPrefixes(binding,steps,prefixes));
  pd[12]=0;
  assert.throws(()=>verifyPrefixes(binding,steps,prefixes.slice(1)));
  await submit([claim(1n)],8);
  assert.equal(await balance(intake),10n);
  assert.equal(await balance(fees),5n);
  console.log(JSON.stringify({...label,programSha256:createHash("sha256").update(readFileSync(join(dir,"controller.localnet.so"))).digest("hex"),
    mutableAdmission:"denied",sealed:true,successorUnits:"100",claimedUnits:"10",quarantinedUnits:"5"}));
} finally {
  if(validator){validator.kill("SIGKILL");await closed;}
  rmSync(dir,{recursive:true,force:true});
}
