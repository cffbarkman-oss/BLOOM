/** SYNTHETIC trades only. No devnet trade ran for this file. Offline: no wallet, key or network. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { FrontierPendingError } from "@bark/frontier";
import { approvePayment, assertNoSecrets, executePayment, inMemoryCaseRepository } from "../src/index.js";
import * as tradeCase from "../src/devnet-trade-case.js";
import type { DevnetTradeCase, DevnetTradeRecord, DevnetTradeRefusal } from "../src/devnet-trade-case.js";
import { baseEntry, clock, opening } from "./fixtures/case.synthetic.js";
import { paymentFixture } from "./fixtures/payment.synthetic.js";

const { summarizeDevnetTrade } = tradeCase;
const failedBuy: DevnetTradeRecord = { origin: "marketplace", cluster: "devnet", side: "buy", outcome: "failed" };
const unknownSell: DevnetTradeRecord = { origin: "rehearsal", cluster: "devnet", side: "sell", outcome: "unknown" };

/** Hostile and untyped input goes through here. */
const summarize = (value: unknown): DevnetTradeCase => summarizeDevnetTrade(value as DevnetTradeRecord);
function assertRefused(value: unknown, reason: DevnetTradeRefusal, message?: string): void {
  assert.deepEqual(summarize(value), { status: "refused", reason }, message);
}
function without(field: keyof DevnetTradeRecord): Partial<DevnetTradeRecord> {
  const { [field]: _dropped, ...rest } = failedBuy;
  return rest;
}

test("a failed devnet trade shows its origin, side, label and outcome", () => {
  assert.deepEqual(summarizeDevnetTrade(failedBuy), {
    status: "summarized",
    summary: {
      label: "Devnet test. Not real funds.", cluster: "devnet", origin: "marketplace", side: "buy", outcome: "failed",
      text: "Devnet test. Not real funds. Trade: marketplace buy. Outcome failed. This summary is no approval, payment or refund.",
    },
  });
});

test("an unknown outcome stays unknown and warns against a retry", () => {
  assert.deepEqual(summarizeDevnetTrade(unknownSell), {
    status: "summarized",
    summary: {
      label: "Devnet test. Not real funds.", cluster: "devnet", origin: "rehearsal", side: "sell", outcome: "unknown",
      text: "Devnet test. Not real funds. Trade: rehearsal sell. Outcome unknown. Don't retry. This summary is no approval, payment or refund.",
    },
  });
});

test("only the exact label devnet is accepted, never mainnet", () => {
  for (const cluster of ["mainnet", "mainnet-beta", "Mainnet", "testnet", "localnet", "Devnet", "devnet ", "", null,
    undefined, 0, ["devnet"], new String("devnet")]) {
    assertRefused({ ...failedBuy, cluster }, "not-devnet", String(cluster));
  }
  assertRefused(without("cluster"), "not-devnet");
  // The label decides first, so a full mainnet record is refused for being mainnet.
  assertRefused({ cluster: "mainnet-beta", signature: "synthetic-signature" }, "not-devnet");
  // A second, conflicting label is not dropped silently.
  assertRefused({ ...failedBuy, network: "mainnet-beta" }, "invalid-record");
});

test("a missing or unfamiliar side is refused", () => {
  assertRefused(without("side"), "no-side");
  for (const side of [undefined, null, "", "Buy", "hold", "toString", "0", 0, ["buy"]]) {
    assertRefused({ ...failedBuy, side }, "no-side", String(side));
  }
});

test("a missing or unfamiliar origin is refused", () => {
  assertRefused(without("origin"), "no-origin");
  for (const origin of [undefined, null, "", "Marketplace", "launch", "constructor"]) {
    assertRefused({ ...failedBuy, origin }, "no-origin", String(origin));
  }
});

test("a missing or other outcome is refused, not read as failed or unknown", () => {
  assertRefused(without("outcome"), "unsupported-outcome");
  for (const outcome of [undefined, null, "", 0, 0n, false, "filled", "passed", "landed", "confirmed", "expired", "not-run",
    "Failed", "unknown ", "unknown-pending-reconciliation"]) {
    assertRefused({ ...failedBuy, outcome }, "unsupported-outcome", String(outcome));
  }
});

test("each accepted record keeps its own words, and any wrong word is refused", () => {
  let summarized = 0;
  for (const origin of ["marketplace", "rehearsal", "other"]) for (const cluster of ["devnet", "mainnet-beta"])
    for (const side of ["buy", "sell", "other"]) for (const outcome of ["failed", "unknown", "filled"]) {
      const record = { origin, cluster, side, outcome };
      const result = summarize(record);
      const wrong = origin === "other" || cluster !== "devnet" || side === "other" || outcome === "filled";
      assert.equal(result.status, wrong ? "refused" : "summarized", JSON.stringify(record));
      if (result.status === "refused") continue;
      summarized++;
      const { label: _label, text, ...words } = result.summary;
      assert.deepEqual(words, record);
      assert.ok(text.includes(`Trade: ${origin} ${side}. Outcome ${outcome}.`), text);
      // The other side and the other outcome appear nowhere.
      assert.doesNotMatch(text, side === "buy" ? /sell/i : /buy/i);
      assert.doesNotMatch(text, outcome === "unknown" ? /fail|fill|zero|\d/i : /unknown|fill|zero|\d/i);
    }
  assert.equal(summarized, 8);
});

test("a record with a signature, key or payment detail is refused, and none of it comes back", () => {
  for (const extra of [
    { signature: "synthetic-signature" }, { privateKey: "synthetic-placeholder" }, { paymentInstruction: paymentFixture.proposed },
    { amount: 0n }, { note: undefined }, { [Symbol("signature")]: "synthetic-signature" }, JSON.parse('{"__proto__":{"side":"sell"}}'),
  ]) {
    // Assigning by descriptor keeps an own "__proto__" field an own field.
    const record = Object.defineProperties({ ...failedBuy }, Object.getOwnPropertyDescriptors(extra));
    // deepEqual on the whole result: a refusal holds its status and reason only.
    assertRefused(record, "invalid-record");
  }
  assertRefused(Object.defineProperty({ ...failedBuy }, "network", { value: "mainnet-beta" }), "invalid-record");
});

test("anything but a plain data object is refused, and its code never runs", () => {
  const trap = (): never => assert.fail("input code ran");
  class Trade { origin = "marketplace"; cluster = "devnet"; side = "buy"; outcome = "failed"; }
  const revoked = Proxy.revocable({ ...failedBuy }, {});
  revoked.revoke();
  for (const value of [undefined, null, "devnet", 0, true, [], [failedBuy], () => failedBuy, new Trade(), Object.create(failedBuy),
    Object.defineProperty({ ...failedBuy }, "side", { get: trap, enumerable: true }),
    new Proxy({ ...failedBuy }, { get: trap, ownKeys: trap, getPrototypeOf: trap, getOwnPropertyDescriptor: trap }),
    revoked.proxy]) {
    assertRefused(value, "invalid-record");
  }
  // Data without a prototype is plain too.
  assert.deepEqual(summarize(Object.assign(Object.create(null), unknownSell)), summarizeDevnetTrade(unknownSell));
});

test("a planted prototype field never fills in for a missing one", () => {
  const planted = { side: "buy", value: "buy" };
  // Built before the planting, because a planted `value` also breaks defineProperty with a getter.
  const withGetter = Object.defineProperty({ ...failedBuy }, "side", { get: () => "sell", enumerable: true });
  try {
    for (const [key, value] of Object.entries(planted)) Object.defineProperty(Object.prototype, key, { value, configurable: true });
    const missing = summarize(without("side"));
    const accessor = summarize(withGetter);
    assert.deepEqual([missing, accessor], [{ status: "refused", reason: "no-side" }, { status: "refused", reason: "invalid-record" }]);
  } finally {
    for (const key of Object.keys(planted)) Reflect.deleteProperty(Object.prototype, key);
  }
});

test("a result is frozen, and the record stays as it was", () => {
  const record = { ...unknownSell };
  const result = summarizeDevnetTrade(record);
  assert.deepEqual(record, unknownSell);
  assert.ok(result.status === "summarized" && Object.isFrozen(result) && Object.isFrozen(result.summary));
  Object.assign(record, { outcome: "failed" });
  assert.equal(result.summary.outcome, "unknown");
  assert.ok(Object.isFrozen(summarize(null)));
});

test("the support journal takes every summary, and the case stays open and unpaid", () => {
  for (const origin of ["marketplace", "rehearsal"] as const) for (const side of ["buy", "sell"] as const)
    for (const outcome of ["failed", "unknown"] as const) {
      const result = summarizeDevnetTrade({ origin, cluster: "devnet", side, outcome });
      assert.ok(result.status === "summarized");
      assert.doesNotThrow(() => assertNoSecrets(result));
      const { text } = result.summary;
      const repository = inMemoryCaseRepository(clock);
      repository.append({ ...opening, summary: text }, 0);
      const record = repository.append({ ...baseEntry, id: "entry-note", type: "note", text }, 1);
      assert.equal(record.summary, text);
      assert.equal(record.status, "open");
      assert.deepEqual([record.paymentInstructions, record.compensations, record.intendedNotifications], [[], [], []]);
    }
});

test("payment approval and execution stay unimplemented and out of reach", () => {
  assert.equal(summarizeDevnetTrade(failedBuy).status, "summarized");
  const { proposed, approved, executed } = paymentFixture;
  assert.throws(() => approvePayment(proposed, approved.approval), FrontierPendingError);
  assert.throws(() => executePayment(approved, executed.execution), FrontierPendingError);

  // The module offers one function and one label, and loads no payment, network, file or key code.
  assert.deepEqual(Object.keys(tradeCase).sort(), ["DEVNET_TRADE_LABEL", "summarizeDevnetTrade"]);
  const loads = (name: string) =>
    ts.preProcessFile(readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8")).importedFiles.map(file => file.fileName);
  assert.deepEqual(loads("devnet-trade-case.js"), ["node:util/types", "./b2-states.js"]);
  assert.deepEqual(loads("b2-states.js"), []);
});
