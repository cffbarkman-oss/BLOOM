// Rehearse genesis installation and attest the immutable fixture before any admission.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { ClusterNotAllowed } from "@bark/frontier-gates/cluster";
import { setTimeout as delay } from "node:timers/promises";
import { compileMessage, SYSTEM_PROGRAM } from "@bark/txbuilder";
import { signer, start } from "@bark/frontier-localnet/test";
import { PublicKey, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import { verifySealedProgram } from "../dist/src/controller.synthetic.js";

if (process.argv.length !== 3 || process.argv[2] !== "localnet") {
  throw new ClusterNotAllowed("The F7 deployment rehearsal requires an explicit localnet target");
}
const program = encodeBase58(randomBytes(32));
const loader = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const programData = findProgramAddress([decodeBase58(program)], loader).address.toString();
const addresses = [program, programData];
const bootstrap = signer();
const session = await start({controller: {program, authority: bootstrap.publicKey}, accounts: [
  {address: bootstrap.publicKey, owner: SYSTEM_PROGRAM, data: Buffer.alloc(0)},
]});
try {
  const binaryHash = createHash("sha256").update(readFileSync(session.elf)).digest("hex");
  const seal = {programId: loader.toString(), keys: [
    {pubkey: programData, isWritable: true, isSigner: false},
    {pubkey: bootstrap.publicKey, isWritable: false, isSigner: true},
  ], data: Uint8Array.of(4, 0, 0, 0)};
  const {value} = await session.rpc("getLatestBlockhash", [{commitment: "confirmed"}]);
  const message = compileMessage([seal], bootstrap.publicKey, decodeBase58(value.blockhash));
  const wire = Buffer.concat([Uint8Array.of(1), bootstrap.sign(message.bytes), message.bytes]);
  const signature = await session.rpc("sendTransaction", [wire.toString("base64"), {encoding: "base64", preflightCommitment: "confirmed"}]);
  await session.confirm(signature, bootstrap.publicKey);
  let sealSlot;
  for (let attempt = 0; attempt < 120; attempt++) {
    const status = (await session.rpc("getSignatureStatuses", [[signature]])).value[0];
    if (status?.err) throw Error("Local controller seal failed");
    if (status?.confirmationStatus === "finalized") { sealSlot = status.slot; break; }
    await delay(250);
  }
  if (!Number.isSafeInteger(sealSlot)) throw Error("Local controller seal did not finalize");
  // The session checks the ledger-derived genesis pin before each loopback read.
  const snapshot = await session.rpc("getMultipleAccounts", [addresses, {encoding: "base64", commitment: "finalized", minContextSlot: sealSlot}]);
  const accounts = snapshot.value.map((row, i) => {
    if (!row || row.data[1] !== "base64") throw Error("Missing local loader account");
    return {address: addresses[i], owner: row.owner, executable: row.executable, data: Buffer.from(row.data[0], "base64")};
  });
  const deployedSha256 = verifySealedProgram({...session.evidence, program, binaryHash}, accounts);
  console.log(JSON.stringify({...session.evidence, program, programData, slot: snapshot.context.slot,
    authority: null, builtSha256: binaryHash, deployedSha256}));
} finally {
  await session.stop();
}
