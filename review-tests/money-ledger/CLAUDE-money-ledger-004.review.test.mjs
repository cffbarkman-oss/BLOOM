// Review test for CLAUDE-money-ledger-004 (medium).
// The projection RPC adapter accepts the mainnet-beta endpoint (and any other HTTPS host)
// when only its own tool-specific flag BARK_RPC_ALLOW_MAINNET=1 is set. The canonical
// runner permission for mainnet reads, BARK_MAINNET_READ=1, is never consulted. This is
// the same defect class as R3-RECON-005 (fixed for scripts/program-drift.mjs only).
//
// Construction performs no I/O (docs/env.md: "Constructing or reading its snapshot does
// not start I/O"); a throwing fetch double is injected as well, so this test cannot
// touch the network.
//
// Run from the repository root after `npm run build`:
//   node --test review-tests/money-ledger/CLAUDE-money-ledger-004.review.test.mjs
// Expected on 74c3c9a5: FAIL.
import assert from "node:assert/strict";
import test from "node:test";
import { RpcEventSource } from "../../packages/projection/dist/src/sources/rpc.js";

const fetchImpl = async () => { throw new Error("network access is not permitted in this review test"); };
const address = "11111111111111111111111111111111";

test("control: mainnet is refused with no flags", () => {
  assert.throws(() => new RpcEventSource({ address, fetchImpl,
    env: { BARK_RPC_URL: "https://api.mainnet-beta.solana.com" } }), /BARK_RPC_ALLOW_MAINNET/);
});

test("mainnet reads require the canonical runner permission BARK_MAINNET_READ=1", () => {
  assert.throws(() => new RpcEventSource({ address, fetchImpl,
    env: { BARK_RPC_URL: "https://api.mainnet-beta.solana.com", BARK_RPC_ALLOW_MAINNET: "1" } }),
  "a mainnet RpcEventSource was constructed with BARK_MAINNET_READ unset");
});

test("an unverified non-default HTTPS host requires the canonical runner permission", () => {
  assert.throws(() => new RpcEventSource({ address, fetchImpl,
    env: { BARK_RPC_URL: "https://rpc.example.invalid/synthetic-path", BARK_RPC_ALLOW_MAINNET: "1" } }),
  "an unverified (possibly mainnet) RpcEventSource was constructed with BARK_MAINNET_READ unset");
});
