// Isolated Agave fixture. All signing keys are ephemeral KeyObjects.
import { verifyPrefixes } from "../dist/src/controller.synthetic.js";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { start, signer as localSigner, mint, token } from "@bark/frontier-localnet/test";
import { setTimeout as delay } from "node:timers/promises";
import { PublicKey, encodeBase58, decodeBase58, findProgramAddress } from "@bark/solana";
import { compileMessage, createAccount, u64, TOKEN_PROGRAM, SYSTEM_PROGRAM } from "@bark/txbuilder";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-FUNDED-LAUNCH").question);
requireAssumption("DECISION-Q01-FUNDED-LAUNCH");
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const key = () => encodeBase58(randomBytes(32));
const pair = () => {
  const handle = localSigner();
  return { address:handle.publicKey, sign:handle.sign };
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
const session = await start({controller:{program, authority:payer.address}, accounts:[
  mint(lp,100n), mint(asset,15n),
  {address:payer.address,owner:SYSTEM_PROGRAM,data:Buffer.alloc(0)},
  {address:state.address,owner:program,data:Buffer.alloc(224)},
  token(successor,lp,authority,0n), token(fees,asset,authority,0n),
  token(intake,asset,intakeOwner,0n), token(source,lp,state.address,100n), token(feeSource,asset,payer.address,15n),
]});
const {rpc,evidence:label} = session;
const ro = pubkey => ({pubkey,isWritable:false,isSigner:false});
const rw = pubkey => ({...ro(pubkey),isWritable:true});
const signer = pubkey => ({...rw(pubkey),isSigner:true});
function instruction(op, keys, data=[], stateSigner=false) {
  return {programId:program,keys:[(stateSigner?signer:rw)(state.address),ro(program),ro(programData),
    ro(authority),ro(TOKEN_PROGRAM),...keys],data:Uint8Array.of(op,...data)};
}
const commitment={commitment:"confirmed"};
async function submit(ixs,expected=null,errorIndex=0,commitFailure=false) {
  const hash=(await rpc("getLatestBlockhash",[commitment])).value.blockhash;
  const m=compileMessage(ixs,payer.address,decodeBase58(hash));
  const signatures=m.keys.slice(0,m.numRequiredSignatures).map(k=>{
    const signer=[payer,state,vaultKey].find(p=>p.address===k);
    assert.ok(signer);
    return signer.sign(m.bytes);
  });
  const wire=Buffer.concat([Uint8Array.of(signatures.length),...signatures,m.bytes]).toString("base64");
  if (expected !== null) {
    const sim=await rpc("simulateTransaction",[wire,{...commitment,encoding:"base64",sigVerify:true}]);
    assert.deepEqual(sim.value.err,{InstructionError:[errorIndex,{Custom:expected}]},JSON.stringify(sim.value.logs));
    if (!commitFailure) return;
    const sig=await rpc("sendTransaction",[wire,{encoding:"base64",skipPreflight:true}]);
    for (let attempt=0;attempt<100;attempt++) {
      const status=(await rpc("getSignatureStatuses",[[sig]])).value[0];
      if (["confirmed","finalized"].includes(status?.confirmationStatus)) {
        assert.deepEqual(status.err,sim.value.err);
        return status.slot;
      }
      await delay(100);
    }
    throw Error("Local rollback confirmation timeout");
  }
  const sig=await rpc("sendTransaction",[wire,{encoding:"base64",preflightCommitment:"confirmed"}]);
  await session.confirm(sig, payer.address);
}
async function read(address){
  const value=(await rpc("getAccountInfo",[address,{...commitment,encoding:"base64"}])).value;
  return Buffer.from(value.data[0],"base64");
}
const balance=async address=>(await read(address)).readBigUInt64LE(64);
try {
  for(let i=0;i<80 && await rpc("getSlot",[commitment])<3;i++) await delay(250);
  const binding = {...label,genesis:await rpc("getGenesisHash"),program,binaryHash:createHash("sha256").update(readFileSync(session.elf)).digest("hex"),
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
  const claim=(amount,to=intake)=>instruction(1,[rw(fees),rw(to)],u64(amount));
  // The empty fee reserve rejects this one-unit SPL transfer. Confirm that
  // the failed transaction also rolls back the preceding vault admission.
  const rollbackAccounts = [state.address,vault,source,fees,intake,successor,programData];
  const snapshot = async (minContextSlot = 0) => (await rpc("getMultipleAccounts",
    [rollbackAccounts,{...commitment,encoding:"base64",minContextSlot}])).value;
  const beforeAdmission = await snapshot();
  const failedSlot = await submit([...admission,claim(1n)],1,3,true);
  assert.ok(Number.isSafeInteger(failedSlot));
  assert.deepEqual(await snapshot(failedSlot),beforeAdmission);
  await submit([...admission,{programId:TOKEN_PROGRAM,keys:[rw(feeSource),rw(fees),signer(payer.address)],data:Uint8Array.of(3,...u64(15n))}]);
  assert.equal(await balance(source),0n);
  assert.equal(await balance(vault),100n);
  await observe(vault,0n);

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
  const elfBytes = statSync(session.elf).size;
  const rent = bytes => execFileSync("solana", ["--url","http://127.0.0.1:"+session.port,
    "rent",String(bytes),"--lamports"], {encoding:"utf8"}).trim();
  console.log(JSON.stringify({...label,programSha256:binding.binaryHash,elfBytes,
    programDataRentEstimate:rent(elfBytes+45),programAccountRentEstimate:rent(36),
    failedFeeTransferRollback:"confirmed",mutableAdmission:"denied",sealed:true,successorUnits:"100",claimedUnits:"10",quarantinedUnits:"5"}));
} finally {
  await session.stop();
}
