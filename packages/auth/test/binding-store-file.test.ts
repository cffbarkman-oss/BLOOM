import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { FileTelegramBindingStore } from "../src/binding-store-file.js";
import { bindingMessage } from "../src/wallet-proof.js";

function walletFromPublicKey(publicKey: Buffer): string {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let zeros = 0;
  while (zeros < publicKey.length && publicKey[zeros] === 0) zeros += 1;
  let n = BigInt("0x" + (publicKey.subarray(zeros).toString("hex") || "0"));
  let out = "";
  while (n > 0n) { const rem = Number(n % 58n); out = ALPHABET[rem] + out; n /= 58n; }
  return "1".repeat(zeros) + out;
}

const pair = generateKeyPairSync("ed25519");
const rawPublic = Buffer.from(pair.publicKey.export({ format: "der", type: "spki" })).subarray(12);
const wallet = walletFromPublicKey(rawPublic);

process.env.BARK_FRONTIER_PROFILE = "test";

test("a binding is written to disk and read back by a new instance", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-bind-"));
  const path = join(dir, "bindings.json");
  const store = new FileTelegramBindingStore(path, { now: () => 1_700_000_000, nonce: () => "abcdefghijklmnop" });
  const issued = store.issue("chat-1", wallet);
  assert.ok(issued.challenge !== null);
  const signature = sign(null, Buffer.from(bindingMessage(issued.challenge!), "utf8"), pair.privateKey).toString("base64");
  assert.equal(store.confirm("chat-1", signature).ok, true);
  const reloaded = new FileTelegramBindingStore(path, { now: () => 1_700_000_000 });
  assert.equal(reloaded.walletFor("chat-1"), wallet);
});

test("a corrupt file is treated as empty and a later write repairs it", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-bind-"));
  const path = join(dir, "bindings.json");
  writeFileSync(path, "{not json");
  const store = new FileTelegramBindingStore(path, { now: () => 1, nonce: () => "abcdefghijklmnop" });
  assert.equal(store.walletFor("chat-1"), null);
  assert.ok(store.issue("chat-1", wallet).challenge !== null);
  const reloaded = new FileTelegramBindingStore(path, { now: () => 1 });
  assert.equal(reloaded.toJSON().pending.length, 1);
});