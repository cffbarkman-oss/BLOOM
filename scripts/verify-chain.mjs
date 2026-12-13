#!/usr/bin/env node
/**
 * Re-run the on-chain write-path check and record what happened.
 *
 * scripts/validator-send.mjs throws on the first failed assertion, which is right for a person
 * watching and wrong for a regression check: the interesting part is the whole file of results.
 * This wrapper runs it, parses the output, writes docs/evidence/write-path-latest.json, and exits
 * non-zero if anything failed.
 *
 * Usage: node scripts/verify-chain.mjs --genesis <hash> [--url http://127.0.0.1:8899] [--payer <file>]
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

// This wrapper creates a payer, asks for an airdrop, then signs and sends. It is held to the same
// rule as the send script, before any of that: a literal loopback endpoint, and a validator whose
// genesis hash is the one the operator read from its startup output (--genesis). Loopback alone
// proves nothing, because a local proxy can relay to any cluster.
const GENESIS = process.argv.includes("--genesis") ? process.argv[process.argv.indexOf("--genesis") + 1] : undefined;
const LOOPBACK = /^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/?$/;

function refuse(reason) {
  console.error("refused: " + reason);
  console.error("usage: node scripts/verify-chain.mjs --genesis <hash> [--url http://127.0.0.1:8899] [--payer <file>]");
  process.exit(2);
}

if (typeof URL !== "string" || !LOOPBACK.test(URL)) {
  refuse("--url must be a literal loopback address, such as http://127.0.0.1:8899");
}
if (typeof GENESIS !== "string") {
  refuse("--genesis is required: the genesis hash solana-test-validator printed when it started");
}

const started = Date.now();

// a validator that is not running is the common failure, and it should read as one
const version = run("solana", ["-u", URL, "cluster-version"]);
if (version.status !== 0) {
  console.error("no validator at " + URL + ": " + (version.stderr.trim() || version.stdout.trim()));
  console.error("start one with: solana-test-validator --reset");
  process.exit(2);
}

// Nothing below may run against a cluster that has not identified itself: no key is created, no
// airdrop is requested and nothing is signed. Mainnet, devnet and testnet are refused outright.
try {
  const { requireCluster } = await import("@bark/frontier-gates/cluster");
  await requireCluster({
    async getGenesisHash() {
      const hash = run("solana", ["-u", URL, "genesis-hash"]);
      if (hash.status !== 0) throw new Error("genesis hash unavailable");
      return hash.stdout.trim();
    },
  }, "localnet", GENESIS);
} catch {
  refuse("the validator at --url did not prove it is the local cluster pinned by --genesis");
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

const send = run("node", ["scripts/validator-send.mjs", "--url", URL, "--payer", PAYER, "--genesis", GENESIS]);
const output = (send.stdout + send.stderr).trim();
console.log(output);

// validator-send.mjs prints one "label: value" line per step. These are the lines the evidence is
// made of, listed explicitly. Each must appear exactly once with a value: a line that is missing,
// empty or repeated fails the run, because a field nobody read proves nothing (missing evidence is
// never a pass). Only these lines are persisted; anything else the send printed (errors, stack
// traces, RPC diagnostics) goes to the terminal above and never into the tracked evidence file.
const EXPECTED_FIELDS = ["plan", "mint", "pool ata", "sent", "status", "mint owner", "mint authority present", "pool token balance", "verified on chain"];
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const VERIFIED = "mint exists, supply matches, authority revoked, pool funded";
const lines = output.split(/\r?\n/);
const fields = {};
const missingFields = [];
for (const label of EXPECTED_FIELDS) {
  const found = lines.filter((line) => line.startsWith(label + ":"));
  const value = found.length === 1 ? found[0].slice(label.length + 1).trim() : "";
  if (value === "") missingFields.push(found.length > 1 ? label + " (repeated)" : label);
  else fields[label] = value;
}
const field = (label) => fields[label] ?? null;

const assertions = {
  confirmed: /^(?:confirmed|finalized) ok$/.test(field("status") ?? ""),
  tokenProgramOwner: field("mint owner") === TOKEN_PROGRAM,
  authorityRevoked: (field("mint authority present") ?? "").split("|")[0].trim() === "false",
  verified: field("verified on chain") === VERIFIED,
};
const failedAssertions = Object.keys(assertions).filter((name) => assertions[name] !== true);

const evidence = {
  id: "write-path-latest",
  capturedAt: new Date().toISOString(),
  cluster: "localnet",
  genesis: GENESIS,
  endpoint: URL,
  durationMs: Date.now() - started,
  sendExitCode: send.status,
  ok: send.status === 0 && missingFields.length === 0 && failedAssertions.length === 0,
  mint: field("mint"),
  poolAta: field("pool ata"),
  signature: field("sent"),
  mintOwner: field("mint owner"),
  assertions,
  missingFields,
  failedAssertions,
  output: EXPECTED_FIELDS.filter((label) => label in fields).map((label) => label + ": " + fields[label]).join(String.fromCharCode(10)),
};

writeFileSync(join(ROOT, "docs/evidence/write-path-latest.json"), JSON.stringify(evidence, null, 2) + String.fromCharCode(10));

if (!evidence.ok) {
  if (send.status !== 0) console.error("validator-send.mjs exited with " + send.status);
  if (missingFields.length > 0) console.error("missing evidence fields: " + missingFields.join(", "));
  if (failedAssertions.length > 0) console.error("assertions that did not hold: " + failedAssertions.join(", "));
  console.error("write path FAILED; evidence in docs/evidence/write-path-latest.json");
  process.exit(1);
}
console.log("write path ok in " + evidence.durationMs + "ms; evidence written");
