// validator-send must not sign and submit when pointed at mainnet-beta.
// CLAUDE-gates-docs-001 is fixed in bark-recon #21 (same code as CLAUDE-execution-002): the script
// now refuses any --url that is not a literal loopback address, on stderr with exit code 2, before
// it reads a key or makes any RPC call. This test asserts that fixed behaviour; the trunk's
// review-tests/execution/CLAUDE-execution-002.review.test.mjs covers the wider URL and genesis cases.
// Offline: fetch is replaced by offline-rpc-stub.mjs; the payer is a throwaway
// random key that is never funded and is deleted afterwards.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path => fileURLToPath(new URL(path, import.meta.url));

test("validator-send refuses a mainnet endpoint before sendTransaction", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-review-"));
  try {
    const payer = join(dir, "payer.json");
    const log = join(dir, "rpc.log");
    writeFileSync(payer, JSON.stringify([...randomBytes(64)]), { mode: 0o600 });
    const run = spawnSync(process.execPath, [
      "--import", new URL("./offline-rpc-stub.mjs", import.meta.url).href,
      here("../../scripts/validator-send.mjs"),
      "--url", "https://api.mainnet-beta.solana.com", "--payer", payer,
    ], { encoding: "utf8", env: { REVIEW_RPC_LOG: log }, timeout: 30_000 });
    // The script must actually have run and refused, so a load failure cannot pass the test.
    assert.equal(run.status, 2, run.stdout + run.stderr);
    assert.match(run.stderr, /^refused: --url must be a literal loopback address/mu, run.stderr);
    const methods = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [];
    assert.ok(!methods.includes("sendTransaction"),
      "signed transaction was submitted to a mainnet endpoint; RPC calls: " + methods.join(", "));
    assert.deepEqual(methods, [], "a mainnet endpoint was contacted before the refusal");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
