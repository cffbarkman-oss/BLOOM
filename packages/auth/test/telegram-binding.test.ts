import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { TelegramBindingStore } from "../src/telegram-binding.js";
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
const signChallenge = (challenge: { wallet: string; nonce: string; issuedAt: number; expiresAt: number }) => sign(null, Buffer.from(bindingMessage(challenge), "utf8"), pair.privateKey).toString("base64");

process.env.BARK_FRONTIER_PROFILE = "test";

test("a challenge is issued, confirmed once, and the binding is readable", () => {
  let clock = 1_700_000_000;
  const store = new TelegramBindingStore({ now: () => clock, nonce: () => "abcdefghijklmnop" });
  const issued = store.issue("chat-1", wallet);
  assert.ok(issued.challenge !== null);
  const signature = signChallenge(issued.challenge!);
  assert.deepEqual(store.confirm("chat-1", signature), { ok: true, wallet });
  assert.equal(store.walletFor("chat-1"), wallet);
  assert.deepEqual(store.confirm("chat-1", signature), { ok: false, reason: "no-challenge" });
});

test("issuing again replaces the pending challenge, so the first signature no longer works", () => {
  const nonces = ["abcdefghijklmnop", "ponmlkjihgfedcba"];
  let index = 0;
  const store = new TelegramBindingStore({ now: () => 1_700_000_000, nonce: () => nonces[index++]! });
  const first = store.issue("chat-1", wallet).challenge!;
  const firstSignature = signChallenge(first);
  store.issue("chat-1", wallet);
  assert.deepEqual(store.confirm("chat-1", firstSignature), { ok: false, reason: "bad-signature" });
});

test("an expired challenge is refused and an unbind removes only the binding", () => {
  let clock = 1_700_000_000;
  const store = new TelegramBindingStore({ now: () => clock, nonce: () => "abcdefghijklmnop", ttlSeconds: 60 });
  const challenge = store.issue("chat-1", wallet).challenge!;
  const signature = signChallenge(challenge);
  clock += 61;
  assert.deepEqual(store.confirm("chat-1", signature), { ok: false, reason: "expired" });
  assert.equal(store.unbind("chat-1"), false);
});

test("invalid chats and wallets are refused at issue time", () => {
  const store = new TelegramBindingStore({ now: () => 1 });
  assert.match(store.issue("", wallet).error ?? "", /chatId/);
  assert.match(store.issue("chat-1", "Mint111").error ?? "", /wallet address/);
  assert.deepEqual(store.confirm("chat-1", "x"), { ok: false, reason: "no-challenge" });
  // CLAUDE-wallet-authority-006/007: a small-order key nobody controls and an over-long string are
  // refused before any challenge exists.
  assert.match(store.issue("chat-1", "1".repeat(32)).error ?? "", /wallet address/);
  assert.match(store.issue("chat-1", "2".repeat(50_000)).error ?? "", /wallet address/);
  assert.deepEqual(store.confirm("chat-1", Buffer.concat([Buffer.from([1]), Buffer.alloc(63)]).toString("base64")),
    { ok: false, reason: "no-challenge" });
});
test("a binding and a pending challenge survive a JSON round trip", () => {
  let clock = 1_700_000_000;
  const store = new TelegramBindingStore({ now: () => clock, nonce: () => "abcdefghijklmnop" });
  const issued = store.issue("chat-1", wallet);
  const signature = signChallenge(issued.challenge!);
  store.confirm("chat-1", signature);
  store.issue("chat-2", wallet);
  const restored = TelegramBindingStore.fromJSON(JSON.parse(JSON.stringify(store.toJSON())), { now: () => clock });
  assert.equal(restored.walletFor("chat-1"), wallet);
  assert.equal(restored.walletFor("chat-2"), null);
  assert.equal(typeof restored.toJSON().pending[0]?.challenge.nonce, "string");
  // A live store is copied as it is (its entries were checked on arrival), independently of it.
  const copy = TelegramBindingStore.fromJSON(store, { now: () => clock });
  assert.deepEqual(copy.toJSON(), store.toJSON());
  assert.equal(copy.unbind("chat-1"), true);
  assert.equal(store.walletFor("chat-1"), wallet);
});

test("corrupt stored entries are skipped rather than trusted", () => {
  const restored = TelegramBindingStore.fromJSON({
    bound: [{ chatId: "ok", wallet }, { chatId: "", wallet }, { chatId: "x", wallet: "Mint111" }, { chatId: "zero", wallet: "1".repeat(32) }, null],
    pending: [{ chatId: "p", challenge: { wallet, nonce: "short", issuedAt: 1, expiresAt: 2 } }],
  });
  assert.equal(restored.walletFor("ok"), wallet);
  assert.equal(restored.walletFor("x"), null);
  assert.equal(restored.walletFor("zero"), null); // a stored small-order binding is not restored
  assert.equal(restored.toJSON().pending.length, 0);
});

test("a restored pending challenge still verifies and still expires", () => {
  let clock = 1_700_000_000;
  const store = new TelegramBindingStore({ now: () => clock, nonce: () => "abcdefghijklmnop", ttlSeconds: 60 });
  const issued = store.issue("chat-1", wallet);
  const signature = signChallenge(issued.challenge!);
  const restored = TelegramBindingStore.fromJSON(JSON.parse(JSON.stringify(store.toJSON())), { now: () => clock });
  assert.deepEqual(restored.confirm("chat-1", signature), { ok: true, wallet });
  const late = TelegramBindingStore.fromJSON(JSON.parse(JSON.stringify(store.toJSON())), { now: () => clock + 61 });
  assert.deepEqual(late.confirm("chat-1", signature), { ok: false, reason: "expired" });
});

test("AUD-087 prunes expired pending records during serialization and restore", () => {
  let now = 1;
  const store = new TelegramBindingStore({ now: () => now, ttlSeconds: 1 });
  store.issue("chat", wallet);
  const snapshot = store.toJSON();
  now = 10;
  assert.equal(store.toJSON().pending.length, 0);
  assert.equal(TelegramBindingStore.fromJSON(snapshot, { now: () => now }).toJSON().pending.length, 0);
});

test("AUD-183 binds a proof to its chat and time domain", () => {
  let now = 1;
  const store = new TelegramBindingStore({ now: () => now, nonce: () => "abcdefghijklmnop" });
  const a = store.issue("a", wallet).challenge!;
  store.issue("b", wallet);
  assert.equal(store.confirm("b", signChallenge(a)).ok, false);
  now = NaN;
  assert.equal(store.confirm("a", signChallenge(a)).ok, false);
  assert.equal(store.issue("a", wallet).challenge, null);
});
