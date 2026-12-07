// validator-send must not sign and submit when pointed at mainnet-beta.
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
    // The script must actually have run, so a load failure cannot pass the test.
    assert.match(run.stdout, /^plan:|refus|mainnet|cluster/imu, run.stderr);
    const methods = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
    assert.ok(!methods.includes("sendTransaction"),
      "signed transaction was submitted to a mainnet endpoint; RPC calls: " + methods.join(", "));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
