#!/usr/bin/env node
/**
 * Re-run the on-chain write-path check and record what happened.
 *
 * scripts/validator-send.mjs throws on the first failed assertion, which is right for a person
 * watching and wrong for a regression check: the interesting part is the whole file of results.
 * This wrapper runs it, parses the output, writes docs/evidence/write-path-latest.json, and exits
 * non-zero if anything failed.
 *
 * Usage: node scripts/verify-chain.mjs [--url http://127.0.0.1:8899] [--payer /tmp/bark-payer.json]
 */
import { spawnSync } from "node:child_process";
import { writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const ROOT = process.cwd();
const BIN = join(homedir(), ".local/share/solana/install/active_release/bin");
const URL = process.argv.includes("--url") ? process.argv[process.argv.indexOf("--url") + 1] : "http://127.0.0.1:8899";
const PAYER = process.argv.includes("--payer") ? process.argv[process.argv.indexOf("--payer") + 1] : "/tmp/bark-payer.json";

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, PATH: BIN + ":" + process.env.PATH },
    timeout: 180_000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

const started = Date.now();

// a validator that is not running is the common failure, and it should read as one
const version = run("solana", ["-u", URL, "cluster-version"]);
if (version.status !== 0) {
  console.error("no validator at " + URL + ": " + (version.stderr.trim() || version.stdout.trim()));
  console.error("start one with: solana-test-validator --reset");
  process.exit(2);
}

if (!existsSync(PAYER)) {
  const made = run("solana-keygen", ["new", "--no-passphrase", "--silent", "-o", PAYER]);
  if (made.status !== 0) {
    console.error("could not create a payer: " + made.stderr.trim());
    process.exit(2);
  }
}

const funded = run("solana", ["-u", URL, "airdrop", "5", PAYER]);
if (funded.status !== 0) {
  console.error("airdrop failed: " + (funded.stderr.trim() || funded.stdout.trim()));
  process.exit(2);
}

const send = run("node", ["scripts/validator-send.mjs", "--url", URL, "--payer", PAYER]);
const output = (send.stdout + send.stderr).trim();
console.log(output);

const field = (label) => {
  const line = output.split(
).find((entry) => entry.startsWith(label + ":"));
  return line === undefined ? null : line.slice(label.length + 1).trim();
};

const evidence = {
  id: "write-path-latest",
  capturedAt: new Date().toISOString(),
  endpoint: URL,
  durationMs: Date.now() - started,
  ok: send.status === 0,
  mint: field("mint"),
  poolAta: field("pool ata"),
  signature: field("sent"),
  assertions: {
    confirmed: field("status") !== null && output.includes("confirmed ok"),
    mintOwner: field("mint owner"),
    authorityRevoked: output.includes("mint authority present: false"),
    verified: output.includes("verified on chain"),
  },
  output,
};

writeFileSync(join(ROOT, "docs/evidence/write-path-latest.json"), JSON.stringify(evidence, null, 2) + String.fromCharCode(10));

if (!evidence.ok) {
  console.error("write path FAILED; evidence in docs/evidence/write-path-latest.json");
  process.exit(1);
}
console.log("write path ok in " + evidence.durationMs + "ms; evidence written");
