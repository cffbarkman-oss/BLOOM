#!/usr/bin/env node
/**
 * The write path, against a local validator.
 *
 * Builds a launch with @bark/txbuilder, checks the plan against the params it was built from,
 * compiles, signs and sends it, then asserts on chain what the plan claimed: the mint exists under
 * the SPL Token program, its supply is the total supply, its mint authority is None, and the
 * pool token account holds everything. The pool owner here is the payer, so that account is the
 * payer's associated token account; no curve or venue pool holds or prices the supply in this run.
 *
 * It signs with a payer key and sends, so it talks to a local test validator and nothing else.
 * Two things must hold before the key file is opened, and again just before the send:
 *
 *   1. --url is a literal loopback address;
 *   2. the validator's genesis hash equals --genesis, the hash the operator read from that
 *      validator's own startup output, and requireCluster admits it as localnet.
 *
 * Loopback alone proves nothing: a local proxy or forwarded port can relay to any cluster.
 * Mainnet, devnet and testnet are refused whatever the flags say. There is no devnet send here.
 */
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { keypairFromSeed, assembleTransaction } from "../packages/txbuilder/dist/src/signer.js";
import { buildLaunchPlan, assertPlanOrder } from "../packages/txbuilder/dist/src/launch-plan.js";
import { compileMessage } from "../packages/txbuilder/dist/src/message.js";
import { PublicKey, findAssociatedTokenAddress } from "../packages/solana/dist/src/index.js";

const args = process.argv.slice(2);
const URL = args.includes("--url") ? args[args.indexOf("--url") + 1] : "http://127.0.0.1:8899";
const PAYER_FILE = args.includes("--payer") ? args[args.indexOf("--payer") + 1] : "/tmp/bark-payer.json";
const GENESIS = args.includes("--genesis") ? args[args.indexOf("--genesis") + 1] : undefined;

// Exactly this shape: plain http, a literal loopback address, an optional port. No host names
// (the machine resolves those, not this script), no credentials, no path.
const LOOPBACK = /^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/?$/;

function refuse(reason) {
  console.error("refused: " + reason);
  console.error("usage: node scripts/validator-send.mjs --genesis <hash> [--url http://127.0.0.1:8899] [--payer <file>]");
  process.exit(2);
}

async function rpc(method, params) {
  const response = await fetch(URL, {
    method: "POST",
    // A redirect would carry the request, and later the signed transaction, to another host.
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await response.json();
  if (body.error) throw new Error(method + ': ' + JSON.stringify(body.error));
  return body.result;
}

// The pin is the operator's, from the validator's bootstrap; the RPC only has to match it. Any
// failure refuses: no answer, a public cluster, another local cluster, or a profile that does
// not admit localnet.
async function requireLocalnet() {
  try {
    const { requireCluster } = await import("@bark/frontier-gates/cluster");
    await requireCluster({ getGenesisHash: () => rpc("getGenesisHash", []) }, "localnet", GENESIS);
  } catch {
    refuse("the validator at --url did not prove it is the local cluster pinned by --genesis");
  }
}

if (typeof URL !== "string" || !LOOPBACK.test(URL)) {
  refuse("--url must be a literal loopback address, such as http://127.0.0.1:8899");
}
if (typeof GENESIS !== "string") {
  refuse("--genesis is required: the genesis hash solana-test-validator printed when it started");
}
await requireLocalnet();

const payerSecret = Uint8Array.from(JSON.parse(readFileSync(PAYER_FILE, "utf8")));
const payer = keypairFromSeed(payerSecret.slice(0, 32));
const payerAddress = new PublicKey(payer.publicKey).toBase58();

const mint = keypairFromSeed(randomBytes(32));
const mintAddress = new PublicKey(mint.publicKey).toBase58();

const tokenProgram = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
// The payer stands in for the pool owner: no curve or venue program exists on this validator, so the
// whole supply lands in the payer's associated token account and nothing holds or prices it there.
// docs/write-path.md says the same. A launch that a curve will price needs that program's pool
// account here, and the plan and its review then name it.
const poolOwner = payerAddress;
const poolAta = findAssociatedTokenAddress(new PublicKey(poolOwner), new PublicKey(mintAddress), tokenProgram).address.toBase58();

const totalSupply = 1_000_000_000_000_000n;
const decimals = 6;
const mintRentLamports = 1_461_600n;

// The plan is checked against the params it was built from, never against itself.
const launchParams = { payer: payerAddress, mint: mintAddress, poolOwner, poolAta, totalSupply, decimals, mintRentLamports };
const plan = buildLaunchPlan(launchParams);
assertPlanOrder(plan, launchParams);
console.log("plan:", plan.map((step) => step.label).join(" -> "));
console.log("mint:", mintAddress);
console.log("pool ata:", poolAta);

const latest = await rpc("getLatestBlockhash", [{ commitment: "confirmed" }]);
const blockhash = new PublicKey(latest.value.blockhash).toBytes();

const message = compileMessage(plan.map((step) => step.instruction), payerAddress, blockhash);

const signatures = [];
for (let index = 0; index < message.numRequiredSignatures; index += 1) {
  const key = message.keys[index];
  if (key === payerAddress) signatures.push(payer.sign(message.bytes));
  else if (key === mintAddress) signatures.push(mint.sign(message.bytes));
  else throw new Error("unexpected signer in the message: " + key);
}

const transaction = assembleTransaction(message.bytes, signatures, message.numRequiredSignatures);

// Asked again at the last moment: the signed bytes go to whatever answers now, not a moment ago.
await requireLocalnet();
const signature = await rpc("sendTransaction", [Buffer.from(transaction).toString("base64"), {
    encoding: "base64",
    // The test validator's preflight rejects a valid blockhash with BlockhashNotFound (observed:
    // the identical transaction confirms when preflight is skipped). Skip it here and let the
    // status poll decide - the assertions below are what actually matter.
    skipPreflight: true,
  }]);
console.log("sent:", signature);

let confirmed = false;
for (let attempt = 0; attempt < 30; attempt += 1) {
  const status = await rpc("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]);
  const value = status.value[0];
  if (value !== null && value.confirmationStatus !== null) {
    confirmed = value.err === null;
    console.log('status:', value.confirmationStatus, value.err === null ? 'ok' : JSON.stringify(value.err));
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
}
if (!confirmed) throw new Error("transaction did not confirm");

// a confirmed transaction can still be a moment ahead of the account read at finalised commitment
async function accountInfo(address, attempts = 20) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const info = await rpc("getAccountInfo", [address, { encoding: "base64", commitment: "confirmed" }]);
    if (info !== null && info.value !== null) return info;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}

const mintInfo = await accountInfo(mintAddress);
if (mintInfo === null || mintInfo.value === null) throw new Error("mint account does not exist");
console.log("mint owner:", mintInfo.value.owner);
if (mintInfo.value.owner !== "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA") throw new Error("mint is not owned by the token program");

const data = Uint8Array.from(Buffer.from(mintInfo.value.data[0], "base64"));
const hasAuthority = data[0] === 1;
const supplyBytes = data.slice(36, 44);
let decodedSupply = 0n;
for (let index = 7; index >= 0; index -= 1) decodedSupply = (decodedSupply << 8n) | BigInt(supplyBytes[index]);
console.log("mint authority present:", hasAuthority, "| supply:", decodedSupply.toString(), "| decimals:", data[44]);
if (hasAuthority) throw new Error("mint authority was not revoked");
if (decodedSupply !== totalSupply) throw new Error("supply mismatch");

const tokenBalance = await rpc("getTokenAccountBalance", [poolAta, { commitment: "confirmed" }]);
console.log("pool token balance:", tokenBalance.value.amount);
if (tokenBalance.value.amount !== totalSupply.toString()) throw new Error("pool does not hold the supply");

console.log("verified on chain: mint exists, supply matches, authority revoked, pool funded");
