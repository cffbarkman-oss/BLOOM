import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import dns, { lookup } from "node:dns/promises";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { test } from "node:test";
import { checkDevnetRehearsalPreflight, type RehearsalAudience, type RehearsalReceipt } from "../src/devnet-rehearsal-preflight.js";
import { WebhookInputError, WebhookService } from "../src/service.js";
import type { WebhookEvent } from "../src/types.js";

// Invented fixtures. No rehearsal has been run: `recorded: true` here only shows the shape of a real record.
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const receipt = {
  recorded: true, synthetic: false, cluster: "devnet", genesis: DEVNET_GENESIS,
  runId: "devnet-e2e-20261229T0930Z", receiptId: "D6-buy", observedAt: "2026-12-29T09:41:07.250Z", outcome: "succeeded",
} as const satisfies RehearsalReceipt;
const audience: RehearsalAudience = {
  synthetic: true, runId: receipt.runId, receiptId: receipt.receiptId, recipientIds: ["user-b", "user-a"],
};

/** Runs the check on untyped input, as a host that reads JSON would. An explicit undefined audience stays undefined. */
const check = (from: unknown, ...to: [unknown?]) =>
  checkDevnetRehearsalPreflight(from as RehearsalReceipt, (to.length === 0 ? audience : to[0]) as RehearsalAudience);
const without = (value: object, field: string): object =>
  Object.fromEntries(Object.entries(value).filter(([key]) => key !== field));

/** The whole result of a refusal, so an extra field or a leftover intent fails too. */
function refuses(result: unknown, reasons: readonly string[], outcome: string, note: string): void {
  assert.deepEqual(result, { decision: "refused", reasons, outcome, intent: null }, note);
}

test("a recorded devnet receipt with its authorized audience is eligible", () => {
  const result = check(receipt);
  assert.deepEqual(result, {
    decision: "eligible",
    reasons: ["recorded-devnet-receipt"],
    outcome: "succeeded",
    intent: {
      id: "devnet-rehearsal:" + createHash("sha256").update("devnet-e2e-20261229T0930Z\nD6-buy").digest("hex"),
      cluster: "devnet",
      label: "devnet rehearsal: not production, not qualification evidence",
      runId: "devnet-e2e-20261229T0930Z",
      observedAt: "2026-12-29T09:41:07.250Z",
      outcome: "succeeded",
      recipientIds: ["user-a", "user-b"],
    },
  });
  for (const part of [result, result.reasons, result.intent, result.intent?.recipientIds]) assert.ok(Object.isFrozen(part));
  // The caller's own list is neither sorted nor frozen.
  assert.deepEqual(audience.recipientIds, ["user-b", "user-a"]);
  assert.equal(Object.isFrozen(audience.recipientIds), false);
});

test("a failed operation stays failed in the result and the intent", () => {
  const result = check({ ...receipt, outcome: "failed" });
  assert.equal(result.decision, "eligible");
  assert.equal(result.outcome, "failed");
  assert.equal(result.intent?.outcome, "failed");
});

test("the intent ID is stable for one receipt and differs for every other", () => {
  const idOf = (runId: string, receiptId: string) =>
    check({ ...receipt, runId, receiptId }, { ...audience, runId, receiptId }).intent?.id;
  const first = idOf(receipt.runId, receipt.receiptId);
  assert.match(first ?? "", /^devnet-rehearsal:[0-9a-f]{64}$/);
  assert.equal(check({ ...receipt, outcome: "failed" }, { ...audience, recipientIds: ["user-c"] }).intent?.id, first);
  assert.notEqual(idOf(receipt.runId, "D7-sell"), first);
  assert.notEqual(idOf("devnet-e2e-20261229T0931Z", receipt.receiptId), first);
});

test("a mainnet label, another cluster or a missing cluster is refused", () => {
  for (const cluster of ["mainnet", "mainnet-beta", "testnet", "localnet", "unknown", "Devnet", " devnet", "", null, undefined, true, ["devnet"]])
    refuses(check({ ...receipt, cluster }), ["not-devnet"], "succeeded", String(cluster));
  refuses(check(without(receipt, "cluster")), ["not-devnet"], "succeeded", "missing");
});

test("a devnet label over another genesis hash is refused", () => {
  for (const genesis of [MAINNET_GENESIS, "unknown", DEVNET_GENESIS.toLowerCase(), DEVNET_GENESIS + " ", "", null])
    refuses(check({ ...receipt, genesis }), ["not-devnet"], "succeeded", String(genesis));
  refuses(check(without(receipt, "genesis")), ["not-devnet"], "succeeded", "missing");
});

test("a receipt without the recorded marker is refused", () => {
  refuses(check(without(receipt, "recorded")), ["not-recorded"], "succeeded", "missing");
  for (const recorded of [false, "true", 1, null, undefined])
    refuses(check({ ...receipt, recorded }), ["not-recorded"], "succeeded", String(recorded));
  // A synthetic fixture is never a recording, even when it claims to be one.
  for (const synthetic of [true, undefined, null, 0])
    refuses(check({ ...receipt, synthetic }), ["not-recorded"], "succeeded", "synthetic " + String(synthetic));
  refuses(check(without(receipt, "synthetic")), ["not-recorded"], "succeeded", "no synthetic marker");
});

test("a missing or unknown outcome stays unknown and gives no intent", () => {
  refuses(check(without(receipt, "outcome")), ["outcome-unknown"], "unknown", "missing");
  for (const outcome of ["unknown", null, undefined, "", "delivered", "success", "Succeeded", "matched", "pending", true, 0, ["succeeded"], { toString: () => "succeeded" }])
    refuses(check({ ...receipt, outcome }), ["outcome-unknown"], "unknown", JSON.stringify(outcome) ?? "undefined");
});

test("an empty audience gives no delivery intent", () => {
  refuses(check(receipt, { ...audience, recipientIds: [] }), ["no-recipients"], "succeeded", "empty");
});

test("only the synthetic audience authorized for this receipt gives an intent", () => {
  const sparse = ["user-a", "user-b", "user-c"];
  delete sparse[1];
  const changed: Record<string, unknown> = {
    "a bare list": ["user-a"],
    "no audience": undefined,
    "null audience": null,
    "no synthetic marker": without(audience, "synthetic"),
    "a production audience": { ...audience, synthetic: false },
    "another receipt": { ...audience, receiptId: "D7-sell" },
    "another run": { ...audience, runId: "devnet-e2e-20261228T0930Z" },
    "no receipt binding": without(audience, "receiptId"),
    "no run binding": without(audience, "runId"),
    "no recipients": without(audience, "recipientIds"),
    "a filter nobody reads": { ...audience, except: ["user-a"] },
    "text instead of a list": { ...audience, recipientIds: "user-a" },
    "an array-like object": { ...audience, recipientIds: { 0: "user-a", length: 1 } },
    "a hole": { ...audience, recipientIds: sparse },
    "one blank recipient": { ...audience, recipientIds: ["user-a", " "] },
    "one numeric recipient": { ...audience, recipientIds: ["user-a", 7] },
    "a line break": { ...audience, recipientIds: ["user-a\n"] },
    "a prototype name": { ...audience, recipientIds: ["constructor"] },
    "another prototype name": { ...audience, recipientIds: ["prototype"] },
    "an ID that is too long": { ...audience, recipientIds: ["u".repeat(201)] },
  };
  for (const [note, to] of Object.entries(changed)) refuses(check(receipt, to), ["audience-not-authorized"], "succeeded", note);
  // An unauthorized empty list is reported as unauthorized.
  refuses(check(receipt, { ...audience, synthetic: false, recipientIds: [] }), ["audience-not-authorized"], "succeeded", "both");
});

test("repeated recipients count once, and an overridden iterator is never used", () => {
  assert.deepEqual(check(receipt, { ...audience, recipientIds: ["user-b", "user-a", "user-b", "u".repeat(200)] }).intent?.recipientIds,
    ["u".repeat(200), "user-a", "user-b"].sort());
  const smuggled = Object.defineProperty(["user-a"], Symbol.iterator, { value: () => ["user-z"][Symbol.iterator]() });
  assert.deepEqual(check(receipt, { ...audience, recipientIds: smuggled }).intent?.recipientIds, ["user-a"]);
});

test("a malformed run ID, receipt ID or time refuses the receipt", () => {
  for (const [field, values] of Object.entries({
    runId: ["", "mainnet-e2e-20261229T0930Z", "devnet-e2e-20261229T0930Z\n", "devnet-e2e-2026", null, 20261229],
    receiptId: ["", " D6", "D6\nD7", "__proto__", "constructor", "r".repeat(201), null, 6],
    observedAt: ["", "2026-12-29", "2026-12-29T09:41:07Z", "2026-02-30T09:41:07.250Z", "2026-12-29T10:41:07.250+01:00", "unknown", null, 1_798_537_267_250],
  })) {
    for (const value of values) {
      // The audience repeats the same value, so only the receipt itself is at fault.
      const to = field in audience ? { ...audience, [field]: value } : audience;
      refuses(check({ ...receipt, [field]: value }, to), ["invalid-receipt"], "succeeded", field + " " + String(value));
    }
    const missing = check(without(receipt, field));
    assert.equal(missing.reasons[0], "invalid-receipt", "missing " + field);
    assert.equal(missing.intent, null);
  }
});

test("an unlisted field refuses the whole receipt and none of its text comes back", () => {
  for (const extra of [{ delivered: true }, { network: "mainnet-beta" }, { signature: "private-marker" }, { lamports: 5n }, { [Symbol("hidden")]: 1 }]) {
    const result = check({ ...receipt, ...extra });
    refuses(result, ["invalid-receipt"], "unknown", String(Object.keys(extra)));
    assert.doesNotMatch(JSON.stringify(result), /private-marker|mainnet/);
  }
  refuses(check(JSON.parse('{"__proto__":{"recorded":true}}')), ["invalid-receipt"], "unknown", "own __proto__ key");
});

test("every reason that applies is listed in a fixed order", () => {
  refuses(check({ cluster: "mainnet-beta" }, { ...audience, synthetic: false }),
    ["invalid-receipt", "not-recorded", "not-devnet", "outcome-unknown", "audience-not-authorized"], "unknown", "all");
  refuses(check({ ...receipt, recorded: false, cluster: "mainnet-beta", outcome: null }, { ...audience, recipientIds: [] }),
    ["not-recorded", "not-devnet", "outcome-unknown", "no-recipients"], "unknown", "well-formed");
});

test("unreadable input is refused and never throws", () => {
  const hostile = new Proxy({}, { ownKeys() { throw new Error("private-marker"); } });
  const throwing = Object.defineProperty({ ...receipt }, "cluster", { enumerable: true, get() { throw new Error("private-marker"); } });
  for (const [note, value] of Object.entries({ undefined, null: null, text: "devnet", number: 7, list: [receipt], hostile, throwing }))
    refuses(check(value), ["invalid-receipt"], "unknown", note);
  for (const value of [hostile, { ...audience, recipientIds: new Proxy(["user-a"], { get() { throw new Error("private-marker"); } }) }])
    refuses(check(receipt, value), ["audience-not-authorized"], "succeeded", "hostile audience");
  const { proxy, revoke } = Proxy.revocable([], {});
  revoke();
  refuses(check(receipt, { ...audience, recipientIds: proxy }), ["audience-not-authorized"], "succeeded", "revoked list");
});

test("inherited values never fill in for missing fields", () => {
  refuses(check(Object.create(receipt)),
    ["invalid-receipt", "not-recorded", "not-devnet", "outcome-unknown", "audience-not-authorized"], "unknown", "inherited receipt");
  refuses(check(receipt, Object.create(audience)), ["audience-not-authorized"], "succeeded", "inherited audience");
  const base = Object.prototype as unknown as Record<string, unknown>;
  try {
    base.recorded = true;
    refuses(check(without(receipt, "recorded")), ["not-recorded"], "succeeded", "polluted prototype");
  } finally { delete base.recorded; }
});

test("a field that changes between reads is read once", () => {
  let reads = 0;
  const flipping = Object.defineProperty({ ...receipt }, "cluster", { enumerable: true, get: () => ++reads === 1 ? "mainnet-beta" : "devnet" });
  refuses(check(flipping), ["not-devnet"], "succeeded", "flipping");
  assert.equal(reads, 1);
});

test("across all combinations only the fully proven receipt is eligible", () => {
  let eligible = 0, total = 0;
  for (const cluster of ["devnet", "mainnet-beta", undefined])
    for (const recorded of [true, false, undefined])
      for (const outcome of ["succeeded", "failed", "unknown", "delivered", undefined])
        for (const to of [audience, { ...audience, recipientIds: [] }, { ...audience, synthetic: false }]) {
          const result = check({ ...receipt, cluster, recorded, outcome }, to);
          const proven = cluster === "devnet" && recorded === true && (outcome === "succeeded" || outcome === "failed") && to === audience;
          total++;
          if (proven) eligible++;
          assert.equal(result.decision, proven ? "eligible" : "refused");
          assert.equal(result.intent !== null, proven);
          assert.ok(result.reasons.length > 0);
          assert.equal(result.outcome, outcome === "succeeded" || outcome === "failed" ? outcome : "unknown");
          assert.doesNotMatch(JSON.stringify(result), /delivered|sent/);
        }
  assert.deepEqual([eligible, total], [2, 135]);
});

test("the preflight opens no connection and starts no timer", t => {
  const calls: string[] = [];
  const block = (target: object, method: string): void => {
    t.mock.method(target as Record<string, () => never>, method, () => { calls.push(method); throw new Error("blocked call"); });
  };
  block(dns, "lookup"); block(http, "request"); block(https, "request"); block(net.Socket.prototype, "connect");
  block(globalThis, "fetch"); block(globalThis, "setTimeout"); block(globalThis, "setInterval");
  syncBuiltinESMExports();
  try {
    assert.equal(check(receipt).decision, "eligible");
    assert.equal(check({ ...receipt, cluster: "mainnet-beta" }).decision, "refused");
    assert.deepEqual(calls, []);
    // Control: the block does catch a real attempt.
    assert.throws(() => lookup("receiver.example.com"), /blocked call/);
    assert.deepEqual(calls, ["lookup"]);
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  // The module can reach nothing but the hash function.
  const code = readFileSync(new URL("../src/devnet-rehearsal-preflight.js", import.meta.url), "utf8");
  assert.deepEqual([...code.matchAll(/\bfrom\s*"([^"]+)"/g)].map(match => match[1]), ["node:crypto"]);
  assert.doesNotMatch(code, /\bimport\s*\(|\brequire\s*\(|\bfetch\b|\bprocess\b|\bglobalThis\b/);
});

test("the webhook service refuses the intent and sends nothing", async () => {
  let sent = 0;
  const service = new WebhookService({ synthetic: true, allows: () => true, transport: async () => { sent++; return 204; } });
  service.create("user-a", { url: "https://receiver.example/hook", scopes: ["project.observed"] });
  const { intent } = check(receipt);
  assert.notEqual(intent, null);
  const now = 1_900_000_000;
  assert.throws(() => service.enqueue(intent as unknown as WebhookEvent, now), WebhookInputError);
  assert.equal(await service.runDue(now), 0);
  assert.equal(sent, 0);
  // Control: the same service does send an ordinary synthetic event.
  assert.equal(service.enqueue({ synthetic: true, id: "event-1", kind: "project.observed", subjectId: "project-1",
    observedAt: now, recipientIds: ["user-a"] }, now), 1);
  assert.equal(await service.runDue(now), 1);
  assert.equal(sent, 1);
});
