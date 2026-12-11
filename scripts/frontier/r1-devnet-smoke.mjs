// Explicit read-only smoke. This script never opens a wallet or accepts an RPC override.
import assert from "node:assert/strict";
import { BarkApiClient } from "@bark/api-client";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";

if (process.env.NODE_ENV === "production" || profile !== "devnet" || !flagEnabled("F12")) requireDecision(requireAssumption("ASSUME-Q13-NIGHT-ORCHARD-DARK").question);
requireAssumption("ASSUME-Q13-NIGHT-ORCHARD-DARK");
requireAssumption("ASSUME-Q05-DENY-EFFECTFUL");
await requireCluster({async getGenesisHash() {
  const response = await fetch("https://api.devnet.solana.com", {method:"POST", redirect:"error",
    signal:AbortSignal.timeout(10000), headers:{"content-type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getGenesisHash"})});
  if (!response.ok) throw new Error("RPC unavailable");
  const reply = await response.json();
  if (reply.id !== 1 || reply.jsonrpc !== "2.0" || reply.error) throw new Error("Invalid response");
  return reply.result;
}}, "devnet");
const client = new BarkApiClient("http://fixture.invalid", () => { throw Error("Unexpected effect dispatch"); });
const consent = await client.request("POST /launchpad/projects/:projectId/consent", {
  params:{projectId:"synthetic-curve-intent"}, query:{mode:"demo"},
});
assert.equal(consent.status,501);
assert.equal(consent.error.code,"frontier-pending");
console.log("Devnet genesis verified. Buy unavailable pending F3 consent and F4 reconciliation.");
