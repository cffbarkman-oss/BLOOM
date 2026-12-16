// Isolated Agave fixture. All signing keys are ephemeral KeyObjects.
import { verifyPrefixes } from "../dist/src/controller.synthetic.js";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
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
const max = (1n << 64n) - 1n;
const boundary = process.argv[2];
const units = {zero:0n, one:1n, max, overflow:max}[boundary] ?? 100n;
const feeUnits = boundary ? units : 15n;
// The overflow bank intentionally has inconsistent synthetic supply, to exercise
// SPL's checked destination addition at the processor boundary.
const openingIntake = boundary === "overflow" ? 1n : 0n;
const session = await start({controller:{program, authority:payer.address}, accounts:[
  mint(lp,units), mint(asset,feeUnits),
  {address:payer.address,owner:SYSTEM_PROGRAM,data:Buffer.alloc(0)},
  {address:state.address,owner:program,data:Buffer.alloc(288)},
  token(successor,lp,authority,0n), token(fees,asset,authority,0n),
  token(intake,asset,intakeOwner,openingIntake), token(source,lp,state.address,units), token(feeSource,asset,payer.address,feeUnits),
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
async function exercise() {
  for(let i=0;i<80 && await rpc("getSlot",[commitment])<3;i++) await delay(250);
  const binding = {...label,genesis:await rpc("getGenesisHash"),program,binaryHash:createHash("sha256").update(readFileSync(session.elf)).digest("hex"),
    state:state.address,principalMint:lp,feeMint:asset,fees,intake,source,principal:100n,accrued:10n,initialFeeBalance:15n};
  const prefixes=[], steps=[];
  async function observe(position,claimed){
    const addresses=[state.address,program,programData,lp,asset,vault,fees,intake,successor];
    const {context,value}=await rpc("getMultipleAccounts",[addresses,{...commitment,encoding:"base64"}]);
    prefixes.push({...label,genesis:binding.genesis,slot:context.slot,index:prefixes.length,accounts:value.map((a,i)=>({
      address:addresses[i],owner:a.owner,executable:a.executable,data:Buffer.from(a.data[0],"base64")}))});
    steps.push({position,claimed});
    const proof = verifyPrefixes(binding,steps,prefixes);
    assert.equal(proof.coverage,"partial");
    assert.equal(proof.lots?.principal,"synthetic-principal");
    assert.equal(proof.lots?.fees,"synthetic-fee-lot");
  }
  const launchAccounts=[rw(vault),ro(fees),ro(intake),rw(source),ro(lp),ro(asset),ro(intakeOwner)];
  const deposit=instruction(4,launchAccounts,[],true);
  const initialize=instruction(0,launchAccounts,
    [bump,intakeBump,...u64(boundary ? units : 10n)],true);
  assert.equal((await read(programData))[12],1);
  const admission=[
    createAccount(payer.address,vault,3000000n,165n,TOKEN_PROGRAM),
    {programId:TOKEN_PROGRAM,keys:[rw(vault),ro(lp)],data:Uint8Array.of(18,...decodeBase58(authority))},
    initialize,deposit];

  assert.equal((await rpc("getAccountInfo",[vault,commitment])).value,null);

  const claim=(amount,to=intake)=>instruction(1,[rw(fees),rw(to)],u64(amount));
  // The empty fee reserve rejects this one-unit SPL transfer. Confirm that
  // the failed transaction also rolls back the preceding vault admission.
  const rollbackAccounts = [state.address,vault,source,fees,intake,successor,programData,lp,asset,program,feeSource];
  const snapshot = async (minContextSlot = 0) => (await rpc("getMultipleAccounts",
    [rollbackAccounts,{...commitment,encoding:"base64",minContextSlot}])).value;
  async function refused(ixs,error,index=0) {
    const before = await snapshot();
    const slot = await submit(ixs,error,index,true);
    assert.deepEqual(await snapshot(slot),before);
  }
  if (!boundary) await refused(admission,4,2);
  await submit([{programId:loader,keys:[rw(programData),signer(payer.address)],data:Uint8Array.of(4,0,0,0)}]);
  assert.equal((await read(programData))[12],0);
  if (boundary) {
    await submit(admission.slice(0,2));
    if (units === 0n) {
      await refused([initialize],7);
      return;
    }
    await submit([initialize,deposit]);
    const funded=await read(state.address);
    assert.equal(funded.readBigUInt64LE(16),units);
    assert.equal(funded.readBigUInt64LE(256),units*11n/100n);
    await submit([instruction(2,[rw(vault),rw(successor)],[],true)]);
    assert.equal(await balance(successor),units);
    await submit([{programId:TOKEN_PROGRAM,keys:[rw(feeSource),rw(fees),signer(payer.address)],
      data:Uint8Array.of(3,...u64(units))}]);
    if (openingIntake) {
      await refused([claim(units)],14); // SPL Token Overflow
      await submit([claim(units-1n)]);
      assert.equal(await balance(fees),1n);
      assert.equal((await read(state.address)).readBigUInt64LE(8),1n);
    } else {
      await submit([claim(units)]);
      assert.equal(await balance(fees),0n);
      assert.equal((await read(state.address)).readBigUInt64LE(8),0n);
    }
    assert.equal(await balance(intake),units);
    return;
  }
  const beforeAdmission = await snapshot();
  const failedSlot = await submit([...admission,claim(1n)],1,4,true);
  assert.ok(Number.isSafeInteger(failedSlot));
  assert.deepEqual(await snapshot(failedSlot),beforeAdmission);
  await refused([...admission.slice(0,2),deposit],5,2);
  await submit(admission.slice(0,2));
  await refused([instruction(0,launchAccounts,[bump,intakeBump,...u64(10n)])],5);
  await refused([instruction(0,launchAccounts,[bump ^ 1,intakeBump,...u64(10n)],true)],6);
  await refused([instruction(0,launchAccounts,[bump,intakeBump ^ 1,...u64(10n)],true)],7);
  const wrongProgramData = {...initialize,keys:[...initialize.keys]};
  wrongProgramData.keys[2]=ro(successor);
  await refused([wrongProgramData],4);
  const readonlyState = {...initialize,keys:[...initialize.keys]};
  readonlyState.keys[0]={...ro(state.address),isSigner:true};
  await refused([readonlyState],4);
  const wrongOwner=[...launchAccounts];
  wrongOwner[0]=rw(feeSource);
  await refused([instruction(0,wrongOwner,[bump,intakeBump,...u64(10n)],true)],7);
  await submit([initialize]);
  const sealed = await read(state.address);
  assert.equal(sealed.readBigUInt64LE(),2n);
  assert.equal(sealed.readBigUInt64LE(256),11n);
  assert.equal(sealed.readBigUInt64LE(264),90000n);
  assert.equal(await balance(source),100n);
  assert.equal(await balance(vault),0n);
  await refused([instruction(0,launchAccounts,[bump,intakeBump,...u64(11n)],true)],5);
  await refused([claim(1n)],5);
  await refused([instruction(4,launchAccounts)],5);
  // rev12d-w-001: a deposit into another empty vault of the same mint and custody
  // authority is not the sealed position, so it refuses with 7 and rolls back.
  const substituted=[...launchAccounts];
  substituted[0]=rw(successor);
  await refused([instruction(4,substituted,[],true)],7);
  await submit([deposit,{programId:TOKEN_PROGRAM,keys:[rw(feeSource),rw(fees),signer(payer.address)],data:Uint8Array.of(3,...u64(15n))}]);
  assert.equal(await balance(source),0n);
  assert.equal(await balance(vault),100n);
  await observe(vault,0n);

  await refused([deposit],5);
  await refused([instruction(5,[ro(vault),ro(lp)])],13);
  await refused([claim(0n)],8);
  await refused([instruction(1,[rw(fees),rw(intake)],[...u64(0n),1])],10);
  await refused([claim((1n<<64n)-1n)],8);
  await refused([claim(3n,feeSource)],8);
  await submit([claim(3n)]);
  await observe(vault,3n);
  await refused([instruction(2,[rw(vault),rw(source)],[],true)],9);
  await refused([instruction(2,[rw(vault),rw(successor)])],10);
  await submit([instruction(2,[rw(vault),rw(successor)],[],true)]);
  assert.equal(await balance(vault),0n);
  assert.equal(await balance(successor),100n);
  await observe(successor,3n);
  await refused([claim(8n)],8);
  await submit([claim(7n)]);
  await observe(successor,10n);
  // Recover the protected position to its original equivalent vault.
  await submit([instruction(2,[rw(successor),rw(vault)],[],true)]);
  await observe(vault,10n);
  const pd=prefixes[1].accounts.find(a=>a.address===programData).data;
  pd[12]=1;
  assert.throws(()=>verifyPrefixes(binding,steps,prefixes));
  pd[12]=0;
  assert.throws(()=>verifyPrefixes(binding,steps,prefixes.slice(1)));
  await refused([claim(1n)],8);
  assert.equal((await read(state.address)).readBigUInt64LE(280),10n);
  assert.equal(await balance(intake),10n);
  assert.equal(await balance(fees),5n);
  const recovered=await read(state.address);
  assert.deepEqual(recovered.subarray(220,272),sealed.subarray(220,272));
  assert.ok(recovered.readBigUInt64LE(272)>0n);
  const elfBytes = statSync(session.elf).size;
  // CLAUDE-programs-010: rent comes from Solana's default rent formula, not an unpinned `solana`
  // CLI outside the session: 3,480 lamports per byte-year over the two-year exemption threshold,
  // on the data plus 128 bytes of account overhead. The genesis-loaded program and ProgramData
  // accounts, read through the session, are held at exactly that minimum.
  const rent = bytes => (BigInt(bytes) + 128n) * 3480n * 2n;
  const lamports = async address => BigInt((await rpc("getAccountInfo",[address,{...commitment,encoding:"base64"}])).value.lamports);
  assert.equal(await lamports(programData),rent(elfBytes+45));
  assert.equal(await lamports(program),rent(36));
  console.log(JSON.stringify({...label,programSha256:binding.binaryHash,elfBytes,
    programDataRentEstimate:String(rent(elfBytes+45)),programAccountRentEstimate:String(rent(36)),
    failedFeeTransferRollback:"confirmed",mutableAdmission:"denied",sealed:true,recoveredUnits:"100",principalLot:"synthetic-principal",feeLot:"synthetic-fee-lot",claimedUnits:"10",quarantinedUnits:"5"}));
}
try {
  await exercise();
  if (boundary) console.log(JSON.stringify({...label,boundary}));
} finally {
  await session.stop();
}
