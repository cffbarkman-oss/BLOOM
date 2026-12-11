import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ProductEvent,
  isProductAnalyticsHour,
  validateProductAnalyticsInput,
  validateProductAnalyticsRecord,
} from "../src/product-events.js";

const envelope = { schemaVersion: 1, synthetic: true, hour: "2026-12-05T12:00:00.000Z" } as const;
const walletHash = "wallet:v1:" + "f".repeat(64);
const address = "1".repeat(31) + "2";
const events: readonly ProductEvent[] = [
  { kind: "page_view", page: "home" },
  { kind: "page_view", page: "launch" },
  { kind: "page_view", page: "market" },
  { kind: "page_view", page: "claims" },
  { kind: "page_view", page: "support" },
  { kind: "screen_view", screen: "home" },
  { kind: "screen_view", screen: "launch" },
  { kind: "screen_view", screen: "market" },
  { kind: "screen_view", screen: "claims" },
  { kind: "screen_view", screen: "support" },
  { kind: "launch", step: "started" },
  { kind: "launch", step: "details_viewed" },
  { kind: "launch", step: "review_viewed" },
  { kind: "trade_intent", step: "started" },
  { kind: "trade_intent", step: "review_viewed" },
  { kind: "claim_view" },
  { kind: "support", step: "opened" },
  { kind: "support", step: "request_started" },
];

test("closed product event vocabulary round-trips all allowed variants with or without wallet association", () => {
  for (const event of events) {
    const input = { synthetic: true, ...event };
    const record = { ...envelope, ...event };
    assert.deepEqual(validateProductAnalyticsInput(input), input);
    assert.deepEqual(validateProductAnalyticsInput({ ...input, walletAddress: address }), { ...input, walletAddress: address });
    assert.deepEqual(validateProductAnalyticsRecord(record), record);
    assert.deepEqual(validateProductAnalyticsRecord({ ...record, walletHash }), { ...record, walletHash });
  }
});

test("product event schema rejects missing, unknown and cross-variant fields rather than guessing", () => {
  const rejects = [
    { kind: "launch" },
    { kind: "launch", step: "details" },
    { kind: "launch", step: "request_started" },
    { kind: "trade_intent", step: "details_viewed" },
    { kind: "support", step: "review_viewed" },
    { kind: "support", step: 0 },
    { kind: "claim_view", step: "opened" },
    { kind: "page_view", page: "home", step: "started" },
    { kind: "page_view", screen: "home" },
    { kind: "page_view", page: "/launch/123" },
    { kind: "screen_view", screen: "Home" },
    { kind: "screen_view", screen: ["home"] },
    { kind: "screen_view", screen: { name: "home" } },
    { kind: "unknown" },
    { kind: null },
    {},
  ];
  for (const value of rejects) {
    assert.equal(validateProductAnalyticsInput({ synthetic: true, ...value }), null);
    assert.equal(validateProductAnalyticsRecord({ ...envelope, ...value }), null);
  }
});

test("product event ingress and saved record envelopes are separate and synthetic-only", () => {
  const event = { kind: "claim_view" };
  assert.equal(validateProductAnalyticsInput(event), null);
  for (const synthetic of [false, "true", 1, null, undefined]) {
    assert.equal(validateProductAnalyticsInput({ ...event, synthetic }), null);
    assert.equal(validateProductAnalyticsRecord({ ...envelope, ...event, synthetic }), null);
  }
  assert.equal(validateProductAnalyticsInput({ synthetic: true, ...event, hour: envelope.hour }), null);
  assert.equal(validateProductAnalyticsInput({ synthetic: true, ...event, schemaVersion: 1 }), null);
  assert.equal(validateProductAnalyticsInput({ synthetic: true, ...event, walletHash }), null);
  assert.equal(validateProductAnalyticsRecord({ ...envelope, ...event, walletAddress: address }), null);
  assert.equal(validateProductAnalyticsRecord({ ...envelope, ...event, schemaVersion: 2 }), null);
  assert.equal(validateProductAnalyticsRecord({ ...envelope, ...event, schemaVersion: "1" }), null);
  assert.equal(validateProductAnalyticsRecord({ synthetic: true, ...event, hour: envelope.hour }), null);
  assert.equal(validateProductAnalyticsRecord({ synthetic: true, ...event, schemaVersion: 1 }), null);
});

test("product event schema rejects extras including free text, identifiers, amounts, and arbitrary keys", () => {
  const extraFields = [
    ["email", "example@example.invalid"],
    ["name", "Synthetic Example"],
    ["amount", 0n],
    ["volume", 0],
    ["revenue", "0"],
    ["userId", "synthetic-user"],
    ["url", "https://example.invalid/path"],
    ["message", "synthetic private message"],
    ["metadata", { synthetic: true }],
    ["synthetic@example.invalid", true],
    ["constructor", 1],
    ["__proto__", true],
  ] as const;
  for (const [key, value] of extraFields) {
    const extra = Object.fromEntries([[key, value]]);
    assert.equal(validateProductAnalyticsInput({ synthetic: true, kind: "claim_view", ...extra }), null);
    assert.equal(validateProductAnalyticsRecord({ ...envelope, kind: "claim_view", ...extra }), null);
  }
});

test("schema validators reject nonplain, accessor, proxy, hidden and cyclic data without executing it", () => {
  let executed = false;
  for (const base of [{ synthetic: true, kind: "claim_view" }, { ...envelope, kind: "claim_view" }]) {
    const validate = Object.hasOwn(base, "schemaVersion") ? validateProductAnalyticsRecord : validateProductAnalyticsInput;
    const accessor = Object.defineProperty({ ...base }, "kind", {
      enumerable: true,
      get() { executed = true; throw new Error("synthetic accessor"); },
    });
    const proxy = new Proxy(base, {
      ownKeys() { executed = true; throw new Error("synthetic proxy"); },
      getPrototypeOf() { executed = true; throw new Error("synthetic proxy"); },
    });
    const revoked = Proxy.revocable(base, {});
    revoked.revoke();
    const symbol = { ...base, [Symbol("synthetic private")]: "hidden" };
    const hidden = Object.defineProperty({ ...base }, "extra", { value: "hidden" });
    const cyclic = { ...base, kind: null as unknown };
    cyclic.kind = cyclic;
    for (const malformed of [
      accessor, proxy, revoked.proxy, symbol, hidden, cyclic,
      Object.create(base), Object.assign([], base), new Date(), null, undefined, "claim_view",
    ]) assert.equal(validate(malformed), null);
    const plainNullPrototype = Object.assign(Object.create(null), base);
    assert.deepEqual(validate(plainNullPrototype), base);
  }
  assert.equal(executed, false);
});

test("wallet association accepts only exact 32-byte base58 at ingress and canonical digest shape in records", () => {
  const input = { synthetic: true, kind: "claim_view" };
  const record = { ...envelope, kind: "claim_view" };
  for (const walletAddress of [address, "2".repeat(44), "z".repeat(43)]) {
    assert.deepEqual(validateProductAnalyticsInput({ ...input, walletAddress }), { ...input, walletAddress });
  }
  for (const walletAddress of [
    null, undefined, 123, "", "A".repeat(31), "A".repeat(32), "z".repeat(44),
    "1".repeat(33), address + "\n", "0".repeat(32), walletHash, "synthetic@example.invalid",
  ]) assert.equal(validateProductAnalyticsInput({ ...input, walletAddress }), null);
  for (const malformed of [
    null, undefined, 123, address, "wallet:v1:" + "A".repeat(64),
    "wallet:v2:" + "f".repeat(64), walletHash + "\n", walletHash.slice(0, -1),
  ]) assert.equal(validateProductAnalyticsRecord({ ...record, walletHash: malformed }), null);
});

test("record hours must be calendar-valid UTC whole hours with no input timestamp flexibility", () => {
  for (const hour of [
    "2024-02-29T23:00:00.000Z", "2026-01-01T00:00:00.000Z", "2026-12-05T12:00:00.000Z",
  ]) {
    assert.equal(isProductAnalyticsHour(hour), true);
    assert.ok(validateProductAnalyticsRecord({ ...envelope, kind: "claim_view", hour }));
  }
  for (const hour of [
    "2026-02-29T00:00:00.000Z", "2026-12-05T24:00:00.000Z", "2026-04-31T00:00:00.000Z",
    "2026-12-05T12:01:00.000Z", "2026-12-05T12:00:01.000Z", "2026-12-05T12:00:00.001Z",
    "2026-12-05T12:00:00Z", "2026-12-05T12:00:00.000+00:00", "2026-12-05T12:00:00.000Z\n",
    0, null, undefined, new Date(envelope.hour),
  ]) {
    assert.equal(isProductAnalyticsHour(hour), false);
    assert.equal(validateProductAnalyticsRecord({ ...envelope, kind: "claim_view", hour }), null);
  }
});

test("validated events are frozen reconstructed projections independent of subsequent source mutation", () => {
  const input = { synthetic: true, kind: "page_view", page: "home", walletAddress: address };
  const record = { ...envelope, kind: "page_view", page: "home", walletHash };
  const validatedInput = validateProductAnalyticsInput(input);
  const validatedRecord = validateProductAnalyticsRecord(record);
  assert.ok(validatedInput && validatedRecord);
  assert.notEqual(validatedInput, input);
  assert.notEqual(validatedRecord, record);
  assert.ok(Object.isFrozen(validatedInput));
  assert.ok(Object.isFrozen(validatedRecord));
  input.page = "Synthetic Example";
  input.walletAddress = "Synthetic Example";
  record.page = "Synthetic Example";
  record.walletHash = "Synthetic Example";
  assert.deepEqual(validatedInput, { synthetic: true, kind: "page_view", page: "home", walletAddress: address });
  assert.deepEqual(validatedRecord, { ...envelope, kind: "page_view", page: "home", walletHash });
});
