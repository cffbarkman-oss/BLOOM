// Devnet qualification rehearsal. The RPC only sees genesis and validity reads.
// Both wallet and delivery lane are synthetic. F3/F4/F6 and G8 are pending.
import assert from "node:assert/strict";
import { encodeBase58 } from "@bark/solana";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { profile } from "@bark/frontier-gates/profile";
import { rehearse } from "../../packages/frontier-wallet/dist/src/gate.js";
import { fixtureBlockhash } from "../../packages/frontier-wallet/dist/src/transaction.js";
import { scenario } from "../../packages/frontier-wallet/dist/test/scenario.synthetic.js";

if (profile !== "devnet") throw Error("Devnet profile required");
async function read(method, params) {
  const response = await fetch("https://api.devnet.solana.com", { method: "POST",
    headers: { "content-type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  if (!response.ok) throw Error("Devnet read unavailable");
  const reply = await response.json();
  if (reply.id !== 1 || reply.jsonrpc !== "2.0" || reply.error) throw Error("Devnet evidence unavailable");
  return reply.result;
}
const genesis = { getGenesisHash: () => read("getGenesisHash", []) };
await requireCluster(genesis, "devnet");
const validity = await read("isBlockhashValid", [encodeBase58(Buffer.from(fixtureBlockhash, "hex")), { commitment: "finalized" }]);
if (validity?.value !== false) throw Error("Synthetic blockhash isolation unknown");
const fixture = scenario();
try {
  fixture.host.genesis = genesis;
  await assert.rejects(rehearse(fixture.host, fixture.store, fixture.unsigned), { name: "OwnerDecisionPending", message: /Q05/ });
  assert.deepEqual([fixture.state.signs, fixture.state.simulations, fixture.state.dispatches], [0, 0, 0]);
  console.log("Devnet genesis verified. Q05 blocked the wallet rehearsal before signing.");
} finally { fixture.clean(); }
