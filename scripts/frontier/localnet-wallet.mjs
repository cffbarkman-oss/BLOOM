// Launch a private loopback validator, seed its genesis mint with the test
// wallet's public address, and run exact signed simulations. No send method.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { encodeBase58, decodeBase58 } from "@bark/solana";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { profile } from "@bark/frontier-gates/profile";
import { rehearse } from "../../packages/frontier-wallet/dist/src/gate.js";
import { scenario, transferCandidate } from "../../packages/frontier-wallet/dist/test/scenario.synthetic.js";

if (profile !== "test") throw Error("Isolated test profile required");
const pair = generateKeyPairSync("ed25519");
const payer = encodeBase58(Buffer.from(pair.publicKey.export({ format: "jwk" }).x, "base64url"));
const dir = mkdtempSync(join(tmpdir(), "bark-f9-validator-"));
const ledger = join(dir, "ledger");
const initialLamports = 5000000000n;
const funding = join(dir, "funding.synthetic.json");
writeFileSync(funding, JSON.stringify({ synthetic: true, pubkey: payer, account: {
  lamports: Number(initialLamports), data: ["", "base64"], owner: "11111111111111111111111111111111",
  executable: false, rentEpoch: 0,
} }));
const validator = spawn(process.argv[2] ?? "solana-test-validator", ["--quiet", "--ledger", ledger,
  "--bind-address", "127.0.0.1", "--rpc-port", "20781", "--faucet-port", "20785", "--gossip-port", "20784",
  "--dynamic-port-range", "20800-20860", "--mint", "11111111111111111111111111111112", "--account", payer, funding], { cwd: dir, stdio: "ignore" });
const closed = new Promise(resolve => {
  validator.once("error", resolve);
  validator.once("close", resolve);
});
async function rpc(method, params = []) {
  const response = await fetch("http://127.0.0.1:20781", { method: "POST", redirect: "error",
    headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(2000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  if (!response.ok) throw Error("Local validator unavailable");
  const reply = await response.json();
  if (reply.error || reply.jsonrpc !== "2.0" || reply.id !== 1) throw Error("Local evidence unavailable for " + method + " (" + (reply.error?.code ?? "malformed") + ")");
  return reply.result;
}

try {
  let ready = false;
  for (let i = 0; i < 80 && validator.exitCode === null; i++) {
    try { ready = await rpc("getHealth") === "ok"; } catch { /* still booting */ }
    if (ready) break;
    await delay(250);
  }
  if (!ready) throw Error("Local validator did not start");
  const genesisPin = encodeBase58(createHash("sha256").update(readFileSync(join(ledger, "genesis.bin"))).digest());
  const genesis = { getGenesisHash: () => rpc("getGenesisHash") };
  await requireCluster(genesis, "localnet", genesisPin);
  // The genesis bank has no slot hashes sysvar for v0 fee evaluation.
  let height = await rpc("getBlockHeight", [{ commitment: "finalized" }]);
  for (let i = 0; height < 2 && i < 160; i++) {
    await delay(250);
    height = await rpc("getBlockHeight", [{ commitment: "finalized" }]);
  }
  if (!Number.isSafeInteger(height) || height < 2) throw Error("Finalized local bank unavailable");
  for (const version of ["legacy", 0]) {
    const { blockhash, lastValidBlockHeight } = (await rpc("getLatestBlockhash")).value;
    assert.ok(Number.isSafeInteger(lastValidBlockHeight));
    const amount = 2000000n;
    const c = { lastValidHeight: BigInt(lastValidBlockHeight) };
    const blockhashHex = Buffer.from(decodeBase58(blockhash)).toString("hex");
    const plan = transferCandidate(version, decodeBase58(payer), blockhashHex, amount);
    const fee = (await rpc("getFeeForMessage", [plan.message.toString("base64")])).value;
    if (!Number.isSafeInteger(fee) || fee < 0) throw Error("Unknown fee");
    const f = scenario(version, c, pair, { genesis: genesisPin, blockhashHex, amount, fee: BigInt(fee) });
    try {
      assert.equal((await rpc("getFeeForMessage", [f.unsigned.subarray(65).toString("base64")])).value, Number(f.c.fee));
      assert.equal((await rpc("getAccountInfo", [f.c.recipient, { encoding: "base64" }])).value, null);
      f.host.genesis = genesis;
      f.host.local = { genesisPin, async validBlockhash(hex) {
        const height = await rpc("getBlockHeight");
        if (!Number.isSafeInteger(height)) return false;
        f.state.height = BigInt(height);
        return (await rpc("isBlockhashValid", [encodeBase58(Buffer.from(hex, "hex"))])).value;
      } };
      const simulateExact = async (wire, sigVerify) => {
        const result = await rpc("simulateTransaction", [Buffer.from(wire).toString("base64"), {
          encoding: "base64", sigVerify, replaceRecentBlockhash: false,
          accounts: { encoding: "base64", addresses: [payer, f.c.recipient] },
        }]);
        const [source, destination] = result.value.accounts ?? [];
        return result.value.err === null && Number.isSafeInteger(source?.lamports) && Number.isSafeInteger(destination?.lamports)
          && initialLamports - BigInt(source.lamports) === f.c.maxDebit && BigInt(destination.lamports) === amount;
      };
      assert.ok(await simulateExact(f.unsigned, false));
      f.host.simulate = wire => simulateExact(wire, true);
      await rehearse(f.host, f.store, f.unsigned);
      assert.equal(f.state.dispatches, 1);
      assert.equal((await rpc("getAccountInfo", [f.c.recipient, { encoding: "base64" }])).value, null);
      await assert.rejects(rehearse(f.host, f.store, f.unsigned));
      console.log("Pinned localnet", version, "exact signed simulation and recipient check passed. Dispatch intent consumed in fixture.");
    } finally { f.clean(); }
  }
} finally {
  validator.kill("SIGKILL");
  await closed;
  rmSync(dir, { recursive: true, force: true });
}
