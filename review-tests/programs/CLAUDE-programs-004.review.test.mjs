// CLAUDE-programs-004 (medium): the localnet harness passes `--bind-address 127.0.0.1`, but
// Agave 2.3.13's solana-test-validator still opens JSON-RPC, PubSub and the faucet on
// 0.0.0.0. The README and runbook describe the session as loopback.
//
// Opt-in, like every validator test in this repository:
//   BARK_LOCALNET=1 node --test review-tests/programs/CLAUDE-programs-004.review.test.mjs
// Expected on 74c3c9a5 with the cached Agave 2.3.13: FAILS, listing the 0.0.0.0 listeners.
// Without BARK_LOCALNET=1, a validator binary or `ss`, the test is skipped.
// It starts no fixture program, so nothing is built or written inside the repository.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

test("a localnet session listens on loopback only", async t => {
  if (process.env.BARK_LOCALNET !== "1") return t.skip("set BARK_LOCALNET=1 to start the loopback validator");
  const { start, ToolchainUnavailable } = await import("../../packages/frontier-localnet/dist/src/harness.localnet.js");
  let session;
  try { session = await start(); }
  catch (error) {
    if (error instanceof ToolchainUnavailable) return t.skip("validator unavailable: " + error.message);
    throw error;
  }
  try {
    let table;
    try { table = execFileSync("ss", ["-ltnH"], { encoding: "utf8" }); }
    catch { return t.skip("ss unavailable"); }
    // RPC, RPC PubSub (rpc + 1), gossip (rpc + 3) and faucet (rpc + 4), as passed by the harness.
    const ports = [0, 1, 3, 4].map(offset => String(session.port + offset));
    const local = table.split("\n").map(line => line.trim().split(/\s+/)[3]).filter(Boolean)
      .filter(address => ports.includes(address.slice(address.lastIndexOf(":") + 1)));
    assert.ok(local.some(address => address.endsWith(":" + session.port)), "RPC listener not found");
    const exposed = local.filter(address => !address.startsWith("127.") && !address.startsWith("[::1]"));
    assert.deepEqual(exposed, [], "listeners reachable beyond loopback: " + exposed.join(", "));
  } finally {
    await session.stop();
  }
});
