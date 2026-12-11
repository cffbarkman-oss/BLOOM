// CLAUDE-wallet-authority-008 (low): the file-backed Telegram binding store
// writes chat-to-wallet bindings with default permissions through a
// predictable, symlink-following temp name, and silently discards every
// binding when the file is torn.
//
// Run: node --test review-tests/wallet-authority/CLAUDE-wallet-authority-008.review.test.mjs
// Expected on 74c3c9a5: FAIL (three subtests).
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileTelegramBindingStore, bindingMessage } from "../../packages/auth/dist/src/index.js";
import { encodeBase58 } from "../../packages/solana/dist/src/index.js";

process.env.BARK_FRONTIER_PROFILE = "test"; // the store refuses to construct otherwise (Q02 fence)

const pair = generateKeyPairSync("ed25519");
const wallet = encodeBase58(Buffer.from(pair.publicKey.export({ format: "jwk" }).x, "base64url"));
const proof = challenge => sign(null, Buffer.from(bindingMessage(challenge), "utf8"), pair.privateKey).toString("base64");
const options = { now: () => 1_700_000_000, nonce: () => "abcdefghijklmnop" };

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "claude-review-binding-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("binding file is not readable by other local users", t => {
  const path = join(scratch(t), "bindings.json");
  const store = new FileTelegramBindingStore(path, options);
  assert.ok(store.issue("chat-1", wallet).challenge);
  const mode = statSync(path).mode & 0o777;
  assert.equal(mode & 0o077, 0, "bindings.json mode is 0" + mode.toString(8) + " (umask 0" + process.umask().toString(8) + ")");
});

test("a torn binding file is reported, not replaced by an empty store", t => {
  const path = join(scratch(t), "bindings.json");
  const first = new FileTelegramBindingStore(path, options);
  const challenge = first.issue("chat-1", wallet).challenge;
  assert.equal(first.confirm("chat-1", proof(challenge)).ok, true);
  writeFileSync(path, readFileSync(path, "utf8").slice(0, 40)); // crash mid-write / partial restore
  let reopened;
  try { reopened = new FileTelegramBindingStore(path, options); } catch { return; } // refusing to start is acceptable
  assert.equal(reopened.walletFor("chat-1"), wallet, "binding for chat-1 was silently dropped");
});

test("persisting does not follow a pre-placed symlink at the temp path", t => {
  const dir = scratch(t);
  const path = join(dir, "bindings.json");
  const victim = join(dir, "unrelated.txt");
  writeFileSync(victim, "untouched");
  symlinkSync(victim, path + ".tmp");
  const store = new FileTelegramBindingStore(path, options);
  try { store.issue("chat-1", wallet); } catch { /* refusing is acceptable */ }
  assert.equal(readFileSync(victim, "utf8"), "untouched", "write followed the symlink and overwrote another file");
  assert.equal(lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false, false,
    "bindings.json was replaced by the attacker's symlink");
});
