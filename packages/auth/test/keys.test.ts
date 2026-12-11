import assert from "node:assert/strict";
import { test } from "node:test";
import { hashKey, issueKey, KeyStore, parseAuthorization, KEY_PREFIX } from "../src/keys.js";

const NOW = 1_700_000_000;

test("an issued key is returned once and stored only as a hash", () => {
  const { key, record } = issueKey({ scopes: ["read"], label: "test", now: NOW });
  assert.match(key, new RegExp("^" + KEY_PREFIX));
  assert.equal(record.hash, hashKey(key));
  assert.notEqual(record.hash, key);
  assert.equal(JSON.stringify(record).includes(key), false, "the plaintext must not survive in the record");
});

test("a valid key verifies and reports its scopes", () => {
  const { key, record } = issueKey({ scopes: ["read", "trade"], label: "bot", now: NOW });
  const store = new KeyStore([record]);
  const result = store.verify(key, { now: NOW, requiredScope: "trade" });
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.key.scopes, ["read", "trade"]);
});

test("an unknown key is refused, and a one-character change is still unknown", () => {
  const { key, record } = issueKey({ scopes: ["read"], label: "x", now: NOW });
  const store = new KeyStore([record]);
  assert.equal(store.verify("bk_" + "a".repeat(32), { now: NOW }).ok, false);
  const tampered = key.slice(0, -1) + (key.endsWith("A") ? "B" : "A");
  const outcome = store.verify(tampered, { now: NOW });
  assert.equal(outcome.ok, false);
  // CLAUDE-wallet-authority-009: a revoked key answers "unknown", by id or by stored hash.
  const other = issueKey({ scopes: ["trade"], label: "y", now: NOW });
  store.add(other.record);
  assert.equal(store.verify(key, { now: NOW }).ok, true);
  assert.equal(store.revoke("no-such-key"), false);
  assert.equal(store.revoke(record.id), true);
  assert.deepEqual(store.verify(key, { now: NOW }), { ok: false, reason: "unknown" });
  assert.equal(store.revoke(record.id), false);
  assert.equal(store.verify(other.key, { now: NOW, requiredScope: "trade" }).ok, true);
  assert.equal(store.revoke(hashKey(other.key)), true);
  assert.deepEqual(store.verify(other.key, { now: NOW }), { ok: false, reason: "unknown" });
  assert.equal(store.size(), 0);
});

test("an expired key is expired, not unknown", () => {
  const { key, record } = issueKey({ scopes: ["read"], label: "x", now: NOW, expiresAt: NOW + 10 });
  const store = new KeyStore([record]);
  assert.deepEqual(store.verify(key, { now: NOW + 11 }), { ok: false, reason: "expired" });
  assert.equal(store.verify(key, { now: NOW + 9 }).ok, true);
});

test("a key without the required scope is refused with a distinct reason", () => {
  const { key, record } = issueKey({ scopes: ["read"], label: "x", now: NOW });
  const store = new KeyStore([record]);
  assert.deepEqual(store.verify(key, { now: NOW, requiredScope: "trade" }), {
    ok: false,
    reason: "insufficient-scope",
  });
});

test("bearer parsing is strict", () => {
  assert.deepEqual(parseAuthorization(undefined), { ok: false, reason: "missing" });
  assert.deepEqual(parseAuthorization("Bearer"), { ok: false, reason: "malformed" });
  assert.deepEqual(parseAuthorization("bearer bk_" + "a".repeat(24)), { ok: false, reason: "malformed" });
  assert.deepEqual(parseAuthorization("Bearer key extra"), { ok: false, reason: "malformed" });
  assert.deepEqual(parseAuthorization("Bearer nope_" + "a".repeat(24)), { ok: false, reason: "malformed" });
  const { key } = issueKey({ scopes: ["read"], label: "x", now: NOW });
  assert.deepEqual(parseAuthorization("Bearer " + key), { ok: true, key });
});

test("keys are unique and a store reports its size", () => {
  const a = issueKey({ scopes: ["read"], label: "a", now: NOW });
  const b = issueKey({ scopes: ["read"], label: "b", now: NOW });
  assert.notEqual(a.key, b.key);
  assert.equal(new KeyStore([a.record, b.record]).size(), 2);
});

test("issuing without a scope is refused", () => {
  assert.throws(() => issueKey({ scopes: [], label: "x", now: NOW }), /at least one scope/);
});

test("duplicate scopes collapse", () => {
  const { record } = issueKey({ scopes: ["read", "read", "trade"], label: "x", now: NOW });
  assert.deepEqual(record.scopes, ["read", "trade"]);
});

test("AUD-086 validates key metadata and isolates stored scopes", () => {
  const { key, record } = issueKey({ scopes: ["read"], label: "synthetic", now: NOW });
  assert.throws(() => new KeyStore([{ ...record, expiresAt: NaN }]), /metadata/);
  const unprivileged = new KeyStore([{ ...record, scopes: [] }]);
  assert.deepEqual(unprivileged.verify(key, { now: NOW, requiredScope: "read" }), { ok: false, reason: "insufficient-scope" });
  const store = new KeyStore([record]);
  record.scopes.push("admin");
  assert.equal(store.verify(key, { now: NOW, requiredScope: "admin" }).ok, false);
  assert.equal(store.verify(key, { now: NaN }).ok, false);
  // CLAUDE-wallet-authority-009: issueKey refuses what add refuses, so no unusable key is handed out.
  assert.throws(() => issueKey({ scopes: ["root" as "read"], label: "x", now: NOW }), /metadata/);
  assert.throws(() => issueKey({ scopes: ["read"], label: "x", now: NOW, expiresAt: NOW - 5 }), /metadata/);
  assert.throws(() => issueKey({ scopes: ["read"], label: "x", now: NOW, expiresAt: NOW }), /metadata/);
  assert.throws(() => issueKey({ scopes: ["read"], label: "x", now: -1 }), /metadata/);
  assert.throws(() => issueKey({ scopes: ["read"], label: "x", now: 1.5 }), /metadata/);
  assert.doesNotThrow(() => new KeyStore([issueKey({ scopes: ["admin"], label: "x", now: NOW, expiresAt: NOW + 1 }).record]));
});
