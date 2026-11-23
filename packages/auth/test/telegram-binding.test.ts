import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { TelegramBindingStore } from "../src/telegram-binding.js";
import { bindingMessage } from "../src/wallet-proof.js";

function walletFromPublicKey(publicKey: Buffer): string {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = BigInt("0x" + publicKey.toString("hex"));
  let out = "";
  while (n > 0n) { const rem = Number(n % 58n); out = ALPHABET[rem] + out; n /= 58n; }
  return out;
}

const pair = generateKeyPairSync("ed25519");
const rawPublic = Buffer.from(pair.publicKey.export({ format: "der", type: "spki" })).subarray(12);
const wallet = walletFromPublicKey(rawPublic);
const signChallenge = (challenge: { wallet: string; nonce: string; issuedAt: number; expiresAt: number }) => sign(null, Buffer.from(bindingMessage(challenge), "utf8"), pair.privateKey).toString("base64");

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
});
