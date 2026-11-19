#!/usr/bin/env node
/**
 * Local validator preflight.
 *
 * The write path is encoded and signed, but none of it has been executed by a validator. This
 * script checks whether the toolchain needed to settle that claim exists on this machine, and if
 * not, says so instead of pretending the claim is verified.
 *
 * It deliberately does not fail the build when the toolchain is absent: a skip is not a pass, and
 * conflating them is how an unverified claim becomes a green checkmark.
 *
 * Usage: node scripts/validator.mjs
 */

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

function has(command) {
  try {
    execFileSync("sh", ["-c", "command -v " + command], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

const tools = ["solana", "solana-test-validator", "solana-keygen"];
const missing = tools.filter((tool) => !has(tool));

console.log("local validator preflight");
console.log("");

if (missing.length > 0) {
  console.log("  SKIPPED - missing toolchain: " + missing.join(", "));
  console.log("");
  console.log("  The write path is encoded, signed and unit-tested, but no validator has executed");
  console.log("  those bytes. To settle it on a machine with the Solana CLI:");
  console.log("");
  console.log("    1. solana-test-validator --reset");
  console.log("    2. solana config set --url http://127.0.0.1:8899");
  console.log("    3. solana-keygen new --outfile /tmp/bark-payer.json --no-passphrase");
  console.log("    4. solana airdrop 2 --keypair /tmp/bark-payer.json");
  console.log("    5. node scripts/validator-send.mjs   # not written yet - see below");
  console.log("");
  console.log("  Step 5 is the remaining work: build the plan with @bark/txbuilder, compile the");
  console.log("  message, sign with the payer key, send via RPC, then assert the mint exists and");
  console.log("  its mint authority is None. That assertion is what turns 'spec-derived' into");
  console.log("  'observed'.");

  // A skip that only exists in scrollback is a skip nobody reads. In CI it becomes an annotation
  // on the run and a line in the run summary, so a green pipeline visibly carries the caveat.
  const reason = "write path not verified on chain: missing " + missing.join(", ");
  console.log("");
  console.log("::warning title=Write path unverified::" + reason);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      const NL = String.fromCharCode(10);
      const summary = [
        "## Unverified in this run",
        "",
        "- **" + reason + "**",
        "- The write path is encoded, signed and unit-tested, but no validator has executed those bytes.",
      ].join(NL);
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + NL, "utf8");
    } catch {
      // a summary that cannot be written must not fail the preflight
    }
  }
  process.exitCode = 0;
} else {
  console.log("  toolchain present: " + tools.join(", "));
  console.log("");
  console.log("  Ready to run a validator. The send script is still unwritten; until it exists this");
  console.log("  preflight proves the tools are installed, not that the instructions work.");
  process.exitCode = 0;
}

console.log("");
console.log("status: not verified on chain");
