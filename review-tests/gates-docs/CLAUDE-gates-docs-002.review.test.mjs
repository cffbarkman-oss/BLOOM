// The secret scan must flag the standard Solana CLI keypair file format.
// The values are random bytes generated at run time; no key material is stored.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { scanText } from "../../scripts/secret-scan.mjs";

test("a 64-byte keypair JSON array is reported", () => {
  const text = JSON.stringify([...randomBytes(64)]) + "\n";
  assert.ok(scanText("payer.json", text).length > 0, "solana-keygen JSON array produced 0 findings");
});

test("a hex private key assignment is reported", () => {
  const text = ["PRIVATE", "KEY="].join("_") + randomBytes(32).toString("hex") + "\n";
  assert.ok(scanText("deploy.sh", text).length > 0, "hex private key assignment produced 0 findings");
});
