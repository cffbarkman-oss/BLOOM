// Read-only per-signature capture. stdout is a minimal, replayable projection.
import assert from "node:assert/strict";
import { decodeBase58 } from "@bark/solana";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { profile } from "@bark/frontier-gates/profile";
import { captureTransactionEvidence } from "../capture-tx.mjs";
import { sha256 } from "../check-recorded-fixtures.mjs";
import { cpmm, decodeRaydiumInstruction, launchLab } from "../../packages/frontier-solana/dist/src/instruction-data.js";

const endpoint = "https://api.devnet.solana.com";
const [venue, locator] = process.argv.slice(2);
assert(profile === "devnet" && ["launchlab", "cpmm"].includes(venue), "Expected devnet profile and launchlab or cpmm");
const programId = venue === "cpmm" ? cpmm : launchLab;
async function rpc(method, params) {
  const response = await fetch(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  assert(response.ok, "Public RPC HTTP failure");
  const reply = await response.json();
  assert(reply.jsonrpc === "2.0" && reply.id === 1 && !reply.error && reply.result, "Public RPC read failed");
  return reply.result;
}

await requireCluster({ getGenesisHash: () => rpc("getGenesisHash", []) }, "devnet");
if (!locator) {
  const rows = await rpc("getSignaturesForAddress", [programId, { commitment: "finalized", limit: 24 }]);
  console.log(JSON.stringify(rows.filter(row => row.err === null).map(row => row.signature)));
} else {
  // A finalized slot and block index locate the same public transaction on replay.
  async function signaturesAt(slot) {
    assert(Number.isSafeInteger(slot) && slot > 0);
    const block = await rpc("getBlock", [slot, { commitment: "finalized", transactionDetails: "signatures",
      maxSupportedTransactionVersion: 1, rewards: false }]);
    assert(Array.isArray(block.signatures));
    return block.signatures;
  }
  let signature = locator;
  if (locator.includes("/")) {
    assert(/^\d+\/\d+$/.test(locator), "Expected slot/index");
    const [slot, index] = locator.split("/").map(Number);
    signature = (await signaturesAt(slot))[index];
  }
  const env = { BARK_CAPTURE_ENABLED: "1", BARK_RPC_URL: endpoint };
  const { fixture, status, observations } = await captureTransactionEvidence({ cluster: "devnet", programId, signature }, { env });
  assert.equal(status, "succeeded");
  const raw = await rpc("getTransaction", [signature, { encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 1 }]);
  // The key resolution below (static keys plus loadedAddresses) is the legacy/v0 layout.
  // capture-tx already refuses v1; refuse any other format here too rather than mis-read it.
  assert(raw.version === undefined || raw.version === "legacy" || raw.version === 0, "Unsupported transaction version");
  assert.equal(raw.transaction.signatures[0], signature);
  assert.equal(String(raw.slot), fixture.slot);
  assert.equal(raw.meta.err, null);
  const message = raw.transaction.message;
  const keys = [...message.accountKeys, ...raw.meta.loadedAddresses?.writable ?? [], ...raw.meta.loadedAddresses?.readonly ?? []];
  const instructions = [];
  for (const { outerIndex, innerIndex } of observations) {
    const outer = innerIndex === null;
    const captured = outer ? fixture.outerInstructions[outerIndex] :
      fixture.innerInstructions.find(group => group.index === outerIndex).instructions[innerIndex];
    const ix = outer ? message.instructions[outerIndex] :
      raw.meta.innerInstructions.find(group => group.index === outerIndex).instructions[innerIndex];
    assert.equal(keys[ix.programIdIndex], programId);
    assert.deepEqual(ix.accounts.map(index => keys[index]), captured.accounts);
    assert.equal(sha256(ix.data), captured.dataSha256);
    const bytes = decodeBase58(ix.data);
    const decoded = decodeRaydiumInstruction(programId, bytes, ix.accounts);
    if (decoded.status === "unsupported") continue;
    instructions.push({ outerIndex, innerIndex, action: decoded.action, dataBase64: Buffer.from(bytes).toString("base64"),
      accountIndices: ix.accounts, remainingAccounts: decoded.remainingAccounts });
  }
  assert(instructions.length, "No supported trade in capture");
  const transactionIndex = (await signaturesAt(raw.slot)).indexOf(signature);
  assert(transactionIndex >= 0, "Transaction missing from finalized block");
  console.log(JSON.stringify({ recorded: true, synthetic: false, cluster: "devnet", profile, commitment: "finalized",
    sourceHost: fixture.sourceHost, capturedAt: fixture.capturedAt, programId, transactionIndex, slot: fixture.slot, status,
    transactionSha256: fixture.provenance.transactionSha256, instructions }, null, 2));
}
