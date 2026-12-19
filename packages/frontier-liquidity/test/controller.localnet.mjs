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
// SPL's checked destination addition at the processor boundary. Its extra fee unit starts
// in a separate account and reaches the intake only after the deposit, because seal and
// deposit refuse an intake that already holds a unit (programs-007).
const intakeDust = boundary === "overflow" ? 1n : 0n;
const dust = key();
// prot-10b (programs-007): the default run also tries a third launch whose intake already holds a unit (see
// prefundedIntake below). Own mints, so both genesis supplies stay exact: one fee unit is in that intake, the
// other with a stray sender.
const pre = {state:pair(), lp:key(), asset:key(), vault:key(), fees:key(), intake:key(), empty:key(), source:key(), stray:key()};
const [preAuthority,preBump] = derive(program,[decodeBase58(pre.state.address)]);
const [preIntakeOwner,preIntakeBump] = derive(program,["intake",decodeBase58(pre.state.address)]);
const preGenesis = boundary ? [] : [mint(pre.lp,100n), mint(pre.asset,2n),
  {address:pre.state.address,owner:program,data:Buffer.alloc(288)},
  token(pre.vault,pre.lp,preAuthority,0n), token(pre.fees,pre.asset,preAuthority,0n),
  token(pre.intake,pre.asset,preIntakeOwner,1n), token(pre.empty,pre.asset,preIntakeOwner,0n),
  token(pre.source,pre.lp,pre.state.address,100n), token(pre.stray,pre.asset,payer.address,1n)];
// localnet-03: the default run also seals a second launch with a 0% configuration (zeroFeeLaunch below). Its own
// mints keep both genesis supplies exact; the fee mint's one unit belongs to a stray sender, not to the launch.
const zero = {state:pair(), lp:key(), asset:key(), vault:key(), successor:key(), fees:key(), intake:key(), source:key(), stray:key()};
const [zeroAuthority,zeroBump] = derive(program,[decodeBase58(zero.state.address)]);
const [zeroIntakeOwner,zeroIntakeBump] = derive(program,["intake",decodeBase58(zero.state.address)]);
const zeroGenesis = boundary ? [] : [mint(zero.lp,100n), mint(zero.asset,1n),
  {address:zero.state.address,owner:program,data:Buffer.alloc(288)},
  token(zero.vault,zero.lp,zeroAuthority,0n), token(zero.successor,zero.lp,zeroAuthority,0n),
  token(zero.fees,zero.asset,zeroAuthority,0n), token(zero.intake,zero.asset,zeroIntakeOwner,0n),
  token(zero.source,zero.lp,zero.state.address,100n), token(zero.stray,zero.asset,payer.address,1n)];
// prot-12 (rev12-w-004): the default run also seals a launch whose sealed accounts a stranger dusts before the deposit
// (dustedDeposit below). Own mints keep both genesis supplies exact: 100 principal units in the source and 5 with the
// stranger; a fee lot of 4 units with the payer and 3 fee units with the stranger.
const dusted = {state:pair(), stranger:pair(), lp:key(), asset:key(), vault:key(), successor:key(), fees:key(),
  intake:key(), source:key(), lot:key(), strayLp:key(), strayAsset:key()};
const [dustedAuthority,dustedBump] = derive(program,[decodeBase58(dusted.state.address)]);
const [dustedIntakeOwner,dustedIntakeBump] = derive(program,["intake",decodeBase58(dusted.state.address)]);
const dustedGenesis = boundary ? [] : [mint(dusted.lp,105n), mint(dusted.asset,7n),
  {address:dusted.state.address,owner:program,data:Buffer.alloc(288)},
  token(dusted.vault,dusted.lp,dustedAuthority,0n), token(dusted.successor,dusted.lp,dustedAuthority,0n),
  token(dusted.fees,dusted.asset,dustedAuthority,0n), token(dusted.intake,dusted.asset,dustedIntakeOwner,0n),
  token(dusted.source,dusted.lp,dusted.state.address,100n), token(dusted.lot,dusted.asset,payer.address,4n),
  token(dusted.strayLp,dusted.lp,dusted.stranger.address,5n), token(dusted.strayAsset,dusted.asset,dusted.stranger.address,3n)];
const session = await start({controller:{program, authority:payer.address}, accounts:[
  mint(lp,units), mint(asset,feeUnits),
  {address:payer.address,owner:SYSTEM_PROGRAM,data:Buffer.alloc(0)},
  {address:state.address,owner:program,data:Buffer.alloc(288)},
  token(successor,lp,authority,0n), token(fees,asset,authority,0n),
  token(intake,asset,intakeOwner,0n), token(source,lp,state.address,units), token(feeSource,asset,payer.address,feeUnits),
  ...(intakeDust ? [token(dust,asset,payer.address,intakeDust)] : []),
  ...zeroGenesis, ...preGenesis, ...dustedGenesis,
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
    const signer=[payer,state,vaultKey,zero.state,pre.state,dusted.state,dusted.stranger].find(p=>p.address===k);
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
    if (intakeDust) {
      await submit([{programId:TOKEN_PROGRAM,keys:[rw(dust),rw(intake),signer(payer.address)],
        data:Uint8Array.of(3,...u64(intakeDust))}]);
      assert.equal(await balance(intake),intakeDust);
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
// localnet-03 (research-09 F12; owner decisions Q13 (a) of 7 Dec 2026, F1 (B) and R5 of 8 Dec, O3 and O5 of 9 Dec):
// the same program, opcodes and account checks with a 0% configuration. Configuration only: the launch seals a fee
// lot of 0 and receives no fee funding. It runs after exercise(), so the program is already sealed.
async function zeroFeeLaunch() {
  const zix = (op, keys, data=[], stateSigner=false) => ({programId:program,keys:[(stateSigner?signer:rw)(zero.state.address),
    ro(program),ro(programData),ro(zeroAuthority),ro(TOKEN_PROGRAM),...keys],data:Uint8Array.of(op,...data)});
  const launch = [rw(zero.vault),ro(zero.fees),ro(zero.intake),rw(zero.source),ro(zero.lp),ro(zero.asset),ro(zeroIntakeOwner)];
  const claim = amount => zix(1,[rw(zero.fees),rw(zero.intake)],u64(amount));
  const watched = [zero.state.address,zero.vault,zero.successor,zero.fees,zero.intake,zero.source,zero.stray];
  const snapshot = async (minContextSlot = 0) => (await rpc("getMultipleAccounts",
    [watched,{...commitment,encoding:"base64",minContextSlot}])).value;
  async function refused(ixs,error) {
    const before = await snapshot();
    const slot = await submit(ixs,error,0,true);
    assert.deepEqual(await snapshot(slot),before);
  }
  const binding = {...label,genesis:await rpc("getGenesisHash"),program,
    binaryHash:createHash("sha256").update(readFileSync(session.elf)).digest("hex"),state:zero.state.address,
    principalMint:zero.lp,feeMint:zero.asset,fees:zero.fees,intake:zero.intake,source:zero.source,
    principal:100n,accrued:0n,initialFeeBalance:0n};
  const steps=[], prefixes=[];
  // One bank read per checkpoint, verified with every earlier one; returns this checkpoint's quarantined surplus.
  async function observe(position) {
    const addresses=[zero.state.address,program,programData,zero.lp,zero.asset,zero.vault,zero.fees,zero.intake,zero.successor];
    const {context,value}=await rpc("getMultipleAccounts",[addresses,{...commitment,encoding:"base64"}]);
    prefixes.push({...label,genesis:binding.genesis,slot:context.slot,index:prefixes.length,accounts:value.map((a,i)=>({
      address:addresses[i],owner:a.owner,executable:a.executable,data:Buffer.from(a.data[0],"base64")}))});
    steps.push({position,claimed:0n});
    return verifyPrefixes(binding,steps,prefixes).quarantinedSurplus.at(-1);
  }
  const words = async (...offsets) => { const data = await read(zero.state.address); return offsets.map(at => data.readBigUInt64LE(at)); };
  const balances = (...addresses) => Promise.all(addresses.map(balance));
  // Z51: seal a fee lot of 0 and fund the position in one transaction (owner pick O3).
  await submit([zix(0,launch,[zeroBump,zeroIntakeBump,...u64(0n)],true),zix(4,launch,[],true)]);
  // Phase (funded), remaining fee allowance, floor, timed units, fee cap.
  assert.deepEqual(await words(0,8,16,256,280),[1n,0n,100n,11n,0n]);
  assert.deepEqual(await balances(zero.vault,zero.source,zero.fees,zero.intake),[100n,0n,0n,0n]);
  assert.deepEqual(await observe(zero.vault),{position:0n,feeReserve:0n,intake:0n,retired:0n});
  // Zero-amount claim drill (R5): the remaining allowance reads 0, so there is nothing to claim and nothing is
  // sent. Z52: a claim attempt refuses with 8 and changes nothing, whatever its size.
  await refused([claim(0n)],8);
  await refused([claim(max)],8);
  // A unit anyone sends into the fee reserve is not earned. It cannot be claimed, stays in custody and is reported
  // as quarantined surplus, so no unit is unaccounted for (O5).
  await submit([{programId:TOKEN_PROGRAM,keys:[rw(zero.stray),rw(zero.fees),signer(payer.address)],data:Uint8Array.of(3,...u64(1n))}]);
  await refused([claim(1n)],8);
  assert.deepEqual(await observe(zero.vault),{position:0n,feeReserve:1n,intake:0n,retired:0n});
  // Custody still moves between equivalent vaults, and the allowance and the cap stay 0.
  await submit([zix(2,[rw(zero.vault),rw(zero.successor)],[],true)]);
  assert.deepEqual(await observe(zero.successor),{position:0n,feeReserve:1n,intake:0n,retired:0n});
  assert.deepEqual(await words(8,280),[0n,0n]);
  assert.deepEqual(await balances(zero.successor,zero.vault,zero.fees,zero.intake,zero.stray),[100n,0n,1n,0n,0n]);
  console.log(JSON.stringify({...label,zeroFee:{feeCap:"0",claim:"nothing to claim",refusedClaims:["0","max","1"],
    claimedUnits:"0",quarantinedUnits:"1",positionUnits:"100"}}));
}
// prot-10b (CLAUDE-programs-007): the seal refuses an intake that already holds a unit, with 7, and changes nothing. A
// unit already in the intake would read as a collected fee, and the off-chain witness could not start. A unit that lands
// in the intake after the seal no longer blocks the deposit (prot-12, rev12-w-004): only a credit can reach the sealed
// intake before funding, so it stays there as quarantined surplus. It runs after exercise(), so the program is sealed.
async function prefundedIntake() {
  const pix = (op, keys, data=[]) => ({programId:program,keys:[signer(pre.state.address),
    ro(program),ro(programData),ro(preAuthority),ro(TOKEN_PROGRAM),...keys],data:Uint8Array.of(op,...data)});
  const launch = into => [rw(pre.vault),ro(pre.fees),ro(into),rw(pre.source),ro(pre.lp),ro(pre.asset),ro(preIntakeOwner)];
  const seal = into => pix(0,launch(into),[preBump,preIntakeBump,...u64(10n)]);
  const deposit = into => pix(4,launch(into));
  const watched = [pre.state.address,pre.vault,pre.fees,pre.intake,pre.empty,pre.source,pre.stray];
  const snapshot = async (minContextSlot = 0) => (await rpc("getMultipleAccounts",
    [watched,{...commitment,encoding:"base64",minContextSlot}])).value;
  async function refused(ixs,error) {
    const before = await snapshot();
    const slot = await submit(ixs,error,0,true);
    assert.deepEqual(await snapshot(slot),before);
  }
  const phase = async () => (await read(pre.state.address)).readBigUInt64LE(0);
  const balances = () => Promise.all([pre.vault,pre.fees,pre.intake,pre.empty,pre.source,pre.stray].map(balance));
  // The review's scenario: a seal with the pre-funded intake. Also seal and deposit in one transaction (owner pick O3).
  await refused([seal(pre.intake)],7);
  await refused([seal(pre.intake),deposit(pre.intake)],7);
  assert.equal(await phase(),0n);
  // The same launch with an empty intake of the same owner seals, so the intake balance was the only reason.
  await submit([seal(pre.empty)]);
  assert.equal(await phase(),2n);
  // A unit sent into the sealed intake before the deposit: the deposit still funds the launch with exactly the sealed
  // floor, and the unit stays in the intake. Funded, the launch can no longer be cancelled.
  await submit([{programId:TOKEN_PROGRAM,keys:[rw(pre.stray),rw(pre.empty),signer(payer.address)],data:Uint8Array.of(3,...u64(1n))}]);
  assert.deepEqual(await balances(),[0n,0n,1n,1n,100n,0n]);
  await submit([deposit(pre.empty)]);
  assert.equal(await phase(),1n);
  assert.deepEqual(await balances(),[100n,0n,1n,1n,0n,0n]);
  await refused([pix(6,[ro(pre.vault),ro(pre.fees)])],5);
  console.log(JSON.stringify({...label,prefundedIntake:{seal:"refused 7",depositAfterStrayIntakeUnit:"funded",
    cancelAfterFunding:"refused 5",vaultUnits:"100",intakeUnits:"1"}}));
}
// prot-12 (rev12-w-004, rev12d-w-003): between a separate seal and the deposit, a stranger with no right in the launch
// sends units into the sealed fee reserve (the review's case), the sealed position vault, the sealed intake and the
// source. None of them blocks or skews the deposit: it moves exactly the sealed floor and writes only the phase and the
// migration time. The stray units stay where they landed, claims stop at the sealed allowance, and the prefix verifier
// reports exactly the stray units as quarantined surplus. A source below the floor still refuses. Runs after exercise().
async function dustedDeposit() {
  const dix = (op, keys, data=[], stateSigner=false) => ({programId:program,keys:[(stateSigner?signer:rw)(dusted.state.address),
    ro(program),ro(programData),ro(dustedAuthority),ro(TOKEN_PROGRAM),...keys],data:Uint8Array.of(op,...data)});
  const launch = [rw(dusted.vault),ro(dusted.fees),ro(dusted.intake),rw(dusted.source),ro(dusted.lp),ro(dusted.asset),
    ro(dustedIntakeOwner)];
  const deposit = dix(4,launch,[],true);
  const claim = amount => dix(1,[rw(dusted.fees),rw(dusted.intake)],u64(amount));
  // An ordinary SPL transfer signed by the owner of the paying account (the stranger unless named).
  const send = (from, to, amount, owner=dusted.stranger.address) => ({programId:TOKEN_PROGRAM,
    keys:[rw(from),rw(to),{...ro(owner),isSigner:true}],data:Uint8Array.of(3,...u64(amount))});
  const watched = [dusted.state.address,dusted.vault,dusted.successor,dusted.fees,dusted.intake,dusted.source,dusted.lot,
    dusted.strayLp,dusted.strayAsset];
  const snapshot = async (minContextSlot = 0) => (await rpc("getMultipleAccounts",
    [watched,{...commitment,encoding:"base64",minContextSlot}])).value;
  async function refused(ixs,error,index=0) {
    const before = await snapshot();
    const slot = await submit(ixs,error,index,true);
    assert.deepEqual(await snapshot(slot),before);
  }
  const balances = (...addresses) => Promise.all(addresses.map(balance));
  const binding = {...label,genesis:await rpc("getGenesisHash"),program,
    binaryHash:createHash("sha256").update(readFileSync(session.elf)).digest("hex"),state:dusted.state.address,
    principalMint:dusted.lp,feeMint:dusted.asset,fees:dusted.fees,intake:dusted.intake,source:dusted.source,
    principal:100n,accrued:4n,initialFeeBalance:4n};
  const steps=[], prefixes=[];
  // One bank read per checkpoint, verified with every earlier one; returns this checkpoint's quarantined surplus.
  async function observe(position,claimed) {
    const addresses=[dusted.state.address,program,programData,dusted.lp,dusted.asset,dusted.vault,dusted.fees,dusted.intake,
      dusted.successor];
    const {context,value}=await rpc("getMultipleAccounts",[addresses,{...commitment,encoding:"base64"}]);
    prefixes.push({...label,genesis:binding.genesis,slot:context.slot,index:prefixes.length,accounts:value.map((a,i)=>({
      address:addresses[i],owner:a.owner,executable:a.executable,data:Buffer.from(a.data[0],"base64")}))});
    steps.push({position,claimed});
    return verifyPrefixes(binding,steps,prefixes).quarantinedSurplus.at(-1);
  }
  // Seal alone, with a fee allowance of 4. Phase (sealed), remaining allowance, floor, timed units, fee cap.
  await submit([dix(0,launch,[dustedBump,dustedIntakeBump,...u64(4n)],true)]);
  const sealed = await read(dusted.state.address);
  assert.deepEqual([0,8,16,256,280].map(at=>sealed.readBigUInt64LE(at)),[2n,4n,100n,11n,4n]);
  // The review's case first: one stray fee unit in the sealed fee reserve. Then three principal units in the sealed position
  // vault, two fee units in the sealed intake and two principal units beside the floor in the source.
  await submit([send(dusted.strayAsset,dusted.fees,1n)]);
  await submit([send(dusted.strayLp,dusted.vault,3n),send(dusted.strayAsset,dusted.intake,2n),send(dusted.strayLp,dusted.source,2n)]);
  assert.deepEqual(await balances(dusted.vault,dusted.fees,dusted.intake,dusted.source),[3n,1n,2n,102n]);
  // The binding to the floor stays: the creator moves 3 units out of the source, leaving 99, and the deposit after it in
  // the same transaction refuses with 7. The whole transaction rolls back.
  await refused([send(dusted.source,dusted.strayLp,3n,dusted.state.address),deposit],7,1);
  // The deposit alone funds the launch. Exactly the floor moves; the state is the sealed state with the phase set to
  // funded and the migration time written, nothing else.
  await submit([deposit]);
  const funded = await read(dusted.state.address);
  assert.equal(funded.readBigUInt64LE(0),1n);
  assert.ok(funded.readBigInt64LE(272)>0n);
  assert.deepEqual(funded.subarray(8,272),sealed.subarray(8,272));
  assert.deepEqual(funded.subarray(280),sealed.subarray(280));
  assert.deepEqual(await balances(dusted.vault,dusted.source,dusted.fees,dusted.intake,dusted.strayLp,dusted.strayAsset),
    [103n,2n,1n,2n,0n,0n]);
  // The fee lot arrives. Every stray unit is reported as quarantined surplus, never as principal or earned fees.
  await submit([send(dusted.lot,dusted.fees,4n,payer.address)]);
  assert.deepEqual(await observe(dusted.vault,0n),{position:3n,feeReserve:1n,intake:2n,retired:0n});
  // Claims stop at the sealed allowance of 4 although the fee reserve holds 5 units, and the stray unit stays in it.
  await submit([claim(3n)]);
  await refused([claim(2n)],8);
  await submit([claim(1n)]);
  await refused([claim(1n)],8);
  assert.deepEqual(await balances(dusted.fees,dusted.intake),[1n,6n]);
  const claimed = await read(dusted.state.address);
  assert.deepEqual([8,280].map(at=>claimed.readBigUInt64LE(at)),[0n,4n]); // remaining allowance, fee cap
  assert.deepEqual(await observe(dusted.vault,4n),{position:3n,feeReserve:1n,intake:2n,retired:0n});
  // The stray units of the position move with it to an equivalent vault and stay quarantined there.
  await submit([dix(2,[rw(dusted.vault),rw(dusted.successor)],[],true)]);
  assert.deepEqual(await balances(dusted.vault,dusted.successor),[0n,103n]);
  assert.deepEqual(await observe(dusted.successor,4n),{position:3n,feeReserve:1n,intake:2n,retired:0n});
  console.log(JSON.stringify({...label,strayUnitsBeforeDeposit:{deposit:"funded",movedUnits:"100",
    strayUnits:{feeReserve:"1",positionVault:"3",intake:"2",source:"2"},shortSourceDeposit:"refused 7",claimedUnits:"4",
    refusedClaims:["2","1"],quarantinedUnits:{position:"3",feeReserve:"1",intake:"2"}}}));
}
try {
  await exercise();
  if (boundary) console.log(JSON.stringify({...label,boundary}));
  else {
    await zeroFeeLaunch();
    await prefundedIntake();
    await dustedDeposit();
  }
} finally {
  await session.stop();
}
