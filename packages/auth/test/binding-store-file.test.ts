import assert from "node:assert/strict";
import { lstatSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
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
  // CLAUDE-wallet-authority-008: written through a fresh random temp name, so a symlink planted at
  // the old fixed temp path is never followed and never renamed over the binding file.
  const victim = join(dir, "unrelated.txt");
  writeFileSync(victim, "untouched");
  symlinkSync(victim, path + ".tmp");
  assert.equal(reloaded.unbind("chat-1"), true);
  assert.equal(readFileSync(victim, "utf8"), "untouched");
  assert.equal(lstatSync(path).isFile(), true);
  assert.deepEqual(readdirSync(dir).sort(), ["bindings.json", "bindings.json.tmp", "unrelated.txt"]);
  assert.equal(new FileTelegramBindingStore(path, { now: () => 1_700_000_000 }).walletFor("chat-1"), null);

  // Review of CLAUDE-wallet-authority-006/007: a write copies the in-memory store, whose entries were
  // checked on load or issue, instead of re-running the curve check on every stored entry (each write
  // cost as much as a full load). Every binding is still written, and a lapsed challenge says so.
  let clock = 1_700_000_000;
  const many = join(dir, "many.json");
  writeFileSync(many, JSON.stringify({ pending: [], bound: Array.from({ length: 1500 }, (_, i) => ({ chatId: "chat-" + i, wallet })) }));
  let started = process.hrtime.bigint();
  const large = new FileTelegramBindingStore(many, { now: () => clock, nonce: () => "abcdefghijklmnop", ttlSeconds: 60 });
  const load = process.hrtime.bigint() - started;
  let fastest = load;
  for (const chat of ["new-1", "new-2", "new-3"]) {
    started = process.hrtime.bigint();
    assert.ok(large.issue(chat, wallet).challenge !== null);
    const elapsed = process.hrtime.bigint() - started;
    if (elapsed < fastest) fastest = elapsed;
  }
  assert.ok(fastest * 5n < load, "a write must not re-check every stored binding");
  const saved = JSON.parse(readFileSync(many, "utf8"));
  assert.deepEqual([saved.bound.length, saved.pending.length], [1500, 3]);
  const lapsed = large.issue("late", wallet).challenge!;
  clock += 61;
  // A write between the expiry and the confirm: the staged copy must carry the lapsed entry over.
  assert.ok(large.issue("other", wallet).challenge !== null);
  const lateSignature = sign(null, Buffer.from(bindingMessage(lapsed), "utf8"), pair.privateKey).toString("base64");
  assert.deepEqual(large.confirm("late", lateSignature), { ok: false, reason: "expired" });
});

test("a corrupt file refuses startup and is left for the operator", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-bind-"));
  const path = join(dir, "bindings.json");
  writeFileSync(path, "{not json");
  // CLAUDE-wallet-authority-008: never read as an empty store, which the next write would persist.
  assert.throws(() => new FileTelegramBindingStore(path, { now: () => 1, nonce: () => "abcdefghijklmnop" }), /corrupt/);
  assert.equal(readFileSync(path, "utf8"), "{not json");
  for (const foreign of ["null", "[]", "{}", "{\"bound\":[],\"pending\":{}}"]) {
    writeFileSync(path, foreign);
    assert.throws(() => new FileTelegramBindingStore(path, { now: () => 1 }), /corrupt/);
  }
  // A torn write of a real file (a crash or a partial restore) is refused, not emptied.
  writeFileSync(path, JSON.stringify({ pending: [], bound: [{ chatId: "chat-1", wallet }] }).slice(0, 40));
  assert.throws(() => new FileTelegramBindingStore(path, { now: () => 1 }), /corrupt/);
  writeFileSync(path, JSON.stringify({ pending: [], bound: [{ chatId: "chat-1", wallet }] }));
  assert.equal(new FileTelegramBindingStore(path, { now: () => 1 }).walletFor("chat-1"), wallet);
});