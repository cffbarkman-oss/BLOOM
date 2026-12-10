// Offline review by default. --capture reads only the finalized A09b locators.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { decodeBase58 } from "@bark/solana";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { profile } from "@bark/frontier-gates/profile";
import { decodeRaydiumInstruction, launchLab } from "../../packages/frontier-solana/dist/src/instruction-data.js";
import { sha256 } from "../check-recorded-fixtures.mjs";

const directory = new URL("../../packages/frontier-solana/test/fixtures/recorded/devnet/", import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, directory), "utf8"));
const labels = { recorded: true, synthetic: false, cluster: "devnet", profile: "devnet", commitment: "finalized" };
const records = readdirSync(directory).filter(name => /^raydium-.*\.json$/.test(name)).sort()
  .map(read).filter(record => record.programId === launchLab);
assert(records.length > 0);
for (const record of records) {
  for (const [key, value] of Object.entries(labels)) assert.equal(record[key], value);
  assert.equal(record.status, "succeeded");
}
assert.equal(new Set(records.map(record => record.transactionSha256)).size, records.length);

async function rpc(method, params) {
  const response = await fetch("https://api.devnet.solana.com/", {
    method: "POST", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  assert(response.ok, "Public RPC HTTP failure");
  const reply = await response.json();
  assert(reply.jsonrpc === "2.0" && reply.id === 1 && !reply.error && reply.result, "Finalized RPC read failed");
  return reply.result;
}

async function capture() {
  await requireCluster({ getGenesisHash: () => rpc("getGenesisHash", []) }, "devnet");
  const options = { commitment: "finalized", maxSupportedTransactionVersion: 0 };
  const ids = new Map(); // Only ordinal equality labels leave this process.
  const transactions = [];
  for (const record of records) {
    const block = await rpc("getBlock", [Number(record.slot), { ...options, transactionDetails: "signatures", rewards: false }]);
    const signature = block.signatures[record.transactionIndex];
    assert.equal(typeof signature, "string");
    const get = encoding => rpc("getTransaction", [signature, { ...options, encoding }]);
    const parsed = await get("jsonParsed");
    const raw = await get("base64");
    assert.equal(String(parsed.slot), record.slot);
    assert.equal(raw.slot, parsed.slot);
    assert.equal(raw.transaction[1], "base64");
    assert.equal(sha256(Buffer.from(raw.transaction[0], "base64")), record.transactionSha256);
    assert(parsed.transaction.signatures[0] === signature, "Parsed signature mismatch");
    assert.equal(parsed.meta.err, null);
    assert.equal(raw.meta.err, null);
    const message = parsed.transaction.message;
    const owners = new Map();
    for (const field of ["preTokenBalances", "postTokenBalances"]) {
      assert.deepEqual(parsed.meta[field], raw.meta[field]);
      for (const balance of parsed.meta[field] ?? []) {
        assert(Number.isInteger(balance.accountIndex) && message.accountKeys[balance.accountIndex]);
        assert.equal(typeof balance.programId, "string");
        if (owners.has(balance.accountIndex)) assert.equal(owners.get(balance.accountIndex), balance.programId);
        owners.set(balance.accountIndex, balance.programId);
      }
    }
    for (const ix of record.instructions) {
      const actual = ix.innerIndex === null ? message.instructions[ix.outerIndex] :
        parsed.meta.innerInstructions.find(group => group.index === ix.outerIndex)?.instructions[ix.innerIndex];
      assert(actual?.programId === launchLab);
      assert(Buffer.from(decodeBase58(actual.data)).toString("base64") === ix.dataBase64);
      assert.deepEqual(actual.accounts, ix.accountIndices.map(index => message.accountKeys[index].pubkey));
    }
    const accounts = message.accountKeys.map(({ pubkey, signer, writable }, index) => {
      assert.equal(typeof signer, "boolean");
      assert.equal(typeof writable, "boolean");
      if (!ids.has(pubkey)) ids.set(pubkey, ids.size);
      return { identity: ids.get(pubkey), signer, writable, ownerProgram: owners.get(index) ?? null };
    });
    transactions.push({ transactionSha256: record.transactionSha256, accounts });
  }
  return { ...labels, sourceHost: "api.devnet.solana.com", transactions };
}

function tabulate(evidence) {
  for (const [key, value] of Object.entries(labels)) assert.equal(evidence[key], value);
  assert.equal(evidence.sourceHost, "api.devnet.solana.com");
  assert.equal(evidence.transactions.length, records.length);
  const rows = [];
  const identities = new Map();
  const samples = new Map();
  for (const record of records) {
    const snapshot = evidence.transactions.find(tx => tx.transactionSha256 === record.transactionSha256);
    assert(snapshot, "Missing transaction privilege evidence");
    for (const ix of record.instructions) {
      const trade = decodeRaydiumInstruction(launchLab, Buffer.from(ix.dataBase64, "base64"), ix.accountIndices);
      assert.equal(trade.status, "decoded");
      assert.equal(trade.action, ix.action);
      if (!samples.has(ix.action)) samples.set(ix.action, new Set());
      samples.get(ix.action).add(record.transactionSha256);
      for (const [position, index] of ix.accountIndices.entries()) {
        const { identity, signer, writable, ownerProgram } = snapshot.accounts[index];
        assert(Number.isSafeInteger(identity) && identity >= 0);
        assert.equal(typeof signer, "boolean");
        assert.equal(typeof writable, "boolean");
        assert(ownerProgram === null || typeof ownerProgram === "string");
        if (!identities.has(position)) identities.set(position, new Set());
        identities.get(position).add(identity);
        rows.push({ slot: record.slot, transactionIndex: record.transactionIndex, outerIndex: ix.outerIndex,
          innerIndex: ix.innerIndex, action: ix.action, position, index, identity, signer, writable, ownerProgram });
      }
    }
  }
  return { ...labels, qualification: "unqualified", samples: Object.fromEntries([...samples].map(([k, v]) => [k, v.size])),
    rows: rows.map(row => ({ ...row, sampleStability: identities.get(row.position).size === 1 ? "same-in-sample" : "varies-in-sample" })) };
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--capture") {
  assert.equal(profile, "devnet");
  console.log(JSON.stringify(await capture(), null, 2));
} else {
  assert.equal(args.length, 0);
  assert.equal(profile, "test");
  console.log(JSON.stringify(tabulate(read("launchlab-accounts.recorded.json")), null, 2));
}
