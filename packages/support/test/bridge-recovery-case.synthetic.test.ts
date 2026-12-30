/** SYNTHETIC transfers only. No bridge was asked for this file. Offline: no wallet, key or network. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { FrontierPendingError } from "@bark/frontier";
import { bridgeTransferTimeline } from "@bark/lifecycle";
import type {
  BridgeAmount, BridgeCommitment, BridgeNetwork, BridgeObservations, BridgeProvider, BridgeStatus, BridgeTransfer,
} from "@bark/lifecycle";
import {
  approvePayment, assertNoSecrets, executePayment, inMemoryCaseRepository, summarizeBridgeRecovery,
} from "../src/index.js";
import type {
  BridgeRecovery, BridgeRecoveryCase, BridgeRecoveryRecord, BridgeRecoveryRefusal, BridgeRecoverySummary,
} from "../src/index.js";
import * as recoveryCase from "../src/bridge-recovery-case.js";
import { baseEntry, clock, opening } from "./fixtures/case.synthetic.js";
import { paymentFixture } from "./fixtures/payment.synthetic.js";

const inTransit: BridgeRecoveryRecord = {
  bridge: "mayan-swift", sourceNetwork: "solana:devnet", destinationNetwork: "eip155:84532",
  status: "in-transit", recipient: "user", escrow: "user-recoverable",
};

/** Written by hand. Paid without a delivery is recoverable, and only a confirmed end is an end. */
const EXPECTED = {
  "awaiting-source": "unknown",
  "in-transit": "recoverable",
  "delivering": "unknown",
  "completed": "delivered",
  "expired": "recoverable",
  "refunding": "recoverable",
  "refunded": "recovered",
  "unknown": "unknown",
} as const satisfies Readonly<Record<BridgeStatus, BridgeRecovery>>;
const STATUSES = Object.keys(EXPECTED) as BridgeStatus[];
const PROVIDERS: readonly BridgeProvider[] = ["mayan-swift", "debridge-dln"];
const NETWORKS = Object.keys({
  "solana:devnet": 0, "solana:testnet": 0, "solana:localnet": 0, "eip155:11155111": 0, "eip155:97": 0,
  "eip155:421614": 0, "eip155:84532": 0, "eip155:998": 0,
} satisfies Record<BridgeNetwork, 0>) as BridgeNetwork[];

/** The answer sentence of each recovery. A text holds its own and none of the others. */
const ANSWERS: Readonly<Record<BridgeRecovery, string>> = {
  recoverable: "The user can still recover the funds.",
  recovered: "The user has recovered the funds.",
  delivered: "Nothing is left to recover.",
  unknown: "It is unknown whether the user can recover the funds. Outcome unknown. Don't retry.",
};

/** Hostile and untyped input goes through here. */
const summarize = (value: unknown): BridgeRecoveryCase => summarizeBridgeRecovery(value as BridgeRecoveryRecord);
function summaryOf(value: unknown): BridgeRecoverySummary {
  const result = summarize(value);
  assert.ok(result.status === "summarized", JSON.stringify(result));
  return result.summary;
}
function assertRefused(value: unknown, reason: BridgeRecoveryRefusal, message?: string): void {
  // deepEqual on the whole result: a refusal holds its status and reason only.
  assert.deepEqual(summarize(value), { status: "refused", reason }, message);
}
function without(field: keyof BridgeRecoveryRecord): Partial<BridgeRecoveryRecord> {
  const { [field]: _dropped, ...rest } = inTransit;
  return rest;
}
function assertAnswer({ recovery, text }: BridgeRecoverySummary, expected: BridgeRecovery, message: string): void {
  assert.equal(recovery, expected, message);
  for (const [answer, sentence] of Object.entries(ANSWERS)) {
    assert.equal(text.includes(sentence), answer === expected, `${message}: ${answer}`);
  }
}

test("a paid and undelivered Mayan transfer is still recoverable", () => {
  assert.deepEqual(summarizeBridgeRecovery(inTransit), {
    status: "summarized",
    summary: {
      label: "Test networks only. Not real funds.", bridge: "mayan-swift", bridgeChoice: 1,
      sourceNetwork: "solana:devnet", destinationNetwork: "eip155:84532", status: "in-transit",
      recovery: "recoverable", barkHoldsEscrow: false,
      text: "Test networks only. Not real funds. Bridge: Mayan Swift, Bark's first choice. " +
        "From Solana devnet to Base Sepolia. The user can still recover the funds. Don't send it again. " +
        "The payment is confirmed and no delivery was seen yet. " +
        "Mayan Swift refunds an undelivered order after its time limit. " +
        "Bark does not hold the escrow. This summary cancels, signs and sends nothing.",
    },
  });
});

test("an unknown outcome stays unknown, neither recovered nor lost", () => {
  for (const bridge of PROVIDERS) {
    const summary = summaryOf({ ...inTransit, bridge, status: "unknown" });
    assert.equal(summary.status, "unknown");
    assertAnswer(summary, "unknown", bridge);
    assert.ok(summary.text.includes("Outcome unknown. Don't retry. The evidence does not show where the funds are."));
    assert.doesNotMatch(summary.text, /recovered|refund|delivered|lost|gone|failed|still/i);
  }
});

test("each status has one answer, on both bridges", () => {
  const facts: Readonly<Record<BridgeStatus, string>> = {
    "awaiting-source": "The payment to the bridge is not confirmed yet.",
    "in-transit": "The payment is confirmed and no delivery was seen yet.",
    "delivering": "A delivery was seen but is not confirmed yet.",
    "completed": "The delivery to the user is confirmed.",
    "expired": "The time limit has passed and no delivery was seen.",
    "refunding": "A refund was seen but is not confirmed yet.",
    "refunded": "The refund is confirmed. It can be less than was sent.",
    "unknown": "The evidence does not show where the funds are.",
  };
  // With Mayan the user waits. With DLN the user has to act. So neither rule may show for the other.
  const refundRules: Readonly<Record<BridgeProvider, string>> = {
    "mayan-swift": "Mayan Swift refunds an undelivered order after its time limit.",
    "debridge-dln": "deBridge DLN does not refund by itself. The user has to cancel the order there first.",
  };
  for (const bridge of PROVIDERS) for (const status of STATUSES) {
    const summary = summaryOf({ ...inTransit, bridge, status });
    const label = `${bridge} ${status}`;
    assert.equal(summary.status, status, label);
    assertAnswer(summary, EXPECTED[status], label);
    for (const [other, fact] of Object.entries(facts)) assert.equal(summary.text.includes(fact), other === status, label);
    const undelivered = status === "in-transit" || status === "expired";
    for (const [owner, rule] of Object.entries(refundRules)) {
      assert.equal(summary.text.includes(rule), undelivered && owner === bridge, `${label}: rule of ${owner}`);
    }
    if (bridge === "debridge-dln") assert.doesNotMatch(summary.text, /\bwait|after its time limit/, label);
    // Until the money is settled, the text warns against paying twice.
    const settled = status === "completed" || status === "refunded";
    assert.equal(/Don't (?:retry|send it again)\./.test(summary.text), !settled, label);
    assert.equal(summary.barkHoldsEscrow, false, label);
    assert.ok(summary.text.includes("Bark does not hold the escrow."), label);
  }
});

test("Mayan Swift is the first choice and deBridge DLN the second", () => {
  const shown = PROVIDERS.map(bridge => summaryOf({ ...inTransit, bridge }));
  assert.deepEqual(shown.map(({ bridge, bridgeChoice }) => [bridge, bridgeChoice]), [["mayan-swift", 1], ["debridge-dln", 2]]);
  assert.ok(shown[0].text.includes("Bridge: Mayan Swift, Bark's first choice."));
  assert.ok(shown[1].text.includes("Bridge: deBridge DLN, Bark's second choice."));
  assert.doesNotMatch(shown[0].text, /deBridge/);
  assert.doesNotMatch(shown[1].text, /Mayan/);
});

test("an unknown bridge is labelled unknown, never repeated, and never recoverable", () => {
  const names: readonly unknown[] = ["wormhole", "Mayan Swift", "mayan-swift ", "MAYAN-SWIFT", "debridge", "unknown", "",
    "toString", "__proto__", "x".repeat(100_000), null, undefined, 0, ["mayan-swift"], new String("mayan-swift")];
  for (const status of STATUSES) {
    const expected = { ...summaryOf({ ...inTransit, status, bridge: "unknown" }) };
    assert.deepEqual([expected.bridge, expected.bridgeChoice, expected.status], ["unknown", null, status]);
    assertAnswer(expected, "unknown", status);
    assert.ok(expected.text.includes("Bridge: unknown. "));
    assert.ok(expected.text.includes("Bark has no reviewed recovery path for this bridge."));
    assert.doesNotMatch(expected.text, /Mayan|deBridge|refunds|cancel the order/);
    // One summary for every name shows that no name comes back.
    for (const bridge of names) assert.deepEqual(summaryOf({ ...inTransit, status, bridge }), expected, String(bridge).slice(0, 40));
  }
  assert.equal(summaryOf(without("bridge")).bridge, "unknown");
});

test("a record with Bark as recipient or escrow holder is refused", () => {
  const controls = [{ recipient: "bark" }, { escrow: "bark" }, { recipient: "bark", escrow: "bark" },
    { recipient: "bark", escrow: "unknown" }, { recipient: "unknown", escrow: "bark" }];
  for (const control of controls) {
    for (const status of STATUSES) for (const bridge of [...PROVIDERS, "wormhole"]) {
      assertRefused({ ...inTransit, status, bridge, ...control }, "bark-controlled");
    }
    // Another problem in the record does not hide it.
    assertRefused({ ...inTransit, sourceNetwork: "eip155:1", status: "lost", ...control }, "bark-controlled");
  }
  // A second word about custody is not dropped silently.
  for (const extra of [{ escrowHolder: "bark" }, { refundAccount: "bark" }]) {
    assertRefused({ ...inTransit, ...extra }, "invalid-record");
  }
});

test("a recipient or escrow not recorded as the user's is refused", () => {
  const words = [undefined, null, "", "unknown", "User", "Bark", "bark ", "third-party", "constructor", true, ["user"], ["bark"]];
  for (const word of words) {
    assertRefused({ ...inTransit, recipient: word }, "recipient-not-user", String(word));
    assertRefused({ ...inTransit, escrow: word }, "escrow-not-user-recoverable", String(word));
  }
  assertRefused({ ...inTransit, escrow: "user" }, "escrow-not-user-recoverable");
  // BRIDGE1 leaves this kind open, so it is not recoverable yet.
  assertRefused({ ...inTransit, escrow: "validator-signatures" }, "escrow-not-user-recoverable");
  assertRefused(without("recipient"), "recipient-not-user");
  assertRefused(without("escrow"), "escrow-not-user-recoverable");
});

test("only two different test networks are accepted, never a mainnet", () => {
  for (const network of ["solana:mainnet", "solana:mainnet-beta", "eip155:1", "eip155:56", "eip155:8453", "eip155:42161",
    "eip155:999", "Solana:devnet", "solana:devnet ", "devnet", "", "toString", null, undefined, 97, ["eip155:97"]]) {
    assertRefused({ ...inTransit, sourceNetwork: network }, "not-test-network", `from ${String(network)}`);
    assertRefused({ ...inTransit, destinationNetwork: network }, "not-test-network", `to ${String(network)}`);
  }
  assertRefused(without("sourceNetwork"), "not-test-network");
  assertRefused(without("destinationNetwork"), "not-test-network");

  let summarized = 0;
  for (const sourceNetwork of NETWORKS) for (const destinationNetwork of NETWORKS) {
    const record = { ...inTransit, sourceNetwork, destinationNetwork };
    if (sourceNetwork === destinationNetwork) {
      assertRefused(record, "same-network", sourceNetwork);
      continue;
    }
    const summary = summaryOf(record);
    assert.deepEqual([summary.sourceNetwork, summary.destinationNetwork], [sourceNetwork, destinationNetwork]);
    // The journal refuses text that looks like a recovery phrase, so every wording has to pass.
    assert.doesNotThrow(() => assertNoSecrets(summary), summary.text);
    summarized++;
  }
  assert.equal(summarized, 56);
  assert.ok(summaryOf({ ...inTransit, sourceNetwork: "eip155:97", destinationNetwork: "eip155:998" }).text
    .includes("From BNB Smart Chain testnet to HyperEVM testnet."));
});

test("a missing or unfamiliar status is refused, not read as unknown", () => {
  assertRefused(without("status"), "unsupported-status");
  for (const status of [undefined, null, "", 0, false, "lost", "cancelled", "recovered", "recoverable", "Refunded", "unknown ",
    "toString", "__proto__", ["refunded"], new String("refunded")]) {
    assertRefused({ ...inTransit, status }, "unsupported-status", String(status));
  }
});

test("a record with an address, amount or key is refused and never repeated", () => {
  for (const extra of [
    { transferId: "synthetic-order-1" }, { sender: "synthetic-address" }, { units: 0n }, { signature: "synthetic-signature" },
    { privateKey: "synthetic-placeholder" }, { paymentInstruction: paymentFixture.proposed }, { note: undefined },
    { [Symbol("signature")]: "synthetic-signature" }, JSON.parse('{"__proto__":{"status":"refunded"}}'),
  ]) {
    // Assigning by descriptor keeps an own "__proto__" field an own field.
    assertRefused(Object.defineProperties({ ...inTransit }, Object.getOwnPropertyDescriptors(extra)), "invalid-record");
  }
  assertRefused(Object.defineProperty({ ...inTransit }, "holder", { value: "bark" }), "invalid-record");
});

test("anything but a plain data object is refused, and its code never runs", () => {
  const trap = (): never => assert.fail("input code ran");
  class Transfer { constructor() { Object.assign(this, inTransit); } }
  const revoked = Proxy.revocable({ ...inTransit }, {});
  revoked.revoke();
  for (const value of [undefined, null, "in-transit", 0, 1n, true, [], [inTransit], () => inTransit, new Transfer(),
    Object.create(inTransit),
    ...Object.keys(inTransit).map(key => Object.defineProperty({ ...inTransit }, key, { get: trap, enumerable: true })),
    new Proxy({ ...inTransit }, { get: trap, ownKeys: trap, getPrototypeOf: trap, getOwnPropertyDescriptor: trap }),
    revoked.proxy]) {
    assertRefused(value, "invalid-record");
  }
  // A field that is an object is compared, never converted.
  const word = { toString: trap, valueOf: trap, [Symbol.toPrimitive]: trap };
  assertRefused({ ...inTransit, status: word }, "unsupported-status");
  assertRefused({ ...inTransit, escrow: word }, "escrow-not-user-recoverable");
  assert.equal(summaryOf({ ...inTransit, bridge: word }).bridge, "unknown");
  // Data without a prototype is plain too.
  assert.deepEqual(summarize(Object.assign(Object.create(null), inTransit)), summarizeBridgeRecovery(inTransit));
});

test("a planted prototype field never fills in for a missing one", () => {
  const planted = { escrow: "user-recoverable", status: "refunded", value: "refunded" };
  // Built before the planting, because a planted `value` also breaks defineProperty with a getter.
  const withGetter = Object.defineProperty({ ...inTransit }, "status", { get: () => "refunded", enumerable: true });
  try {
    for (const [key, value] of Object.entries(planted)) Object.defineProperty(Object.prototype, key, { value, configurable: true });
    const results = [without("escrow"), without("status"), withGetter].map(summarize);
    assert.deepEqual(results.map(result => result.status === "refused" && result.reason),
      ["escrow-not-user-recoverable", "unsupported-status", "invalid-record"]);
  } finally {
    for (const key of Object.keys(planted)) Reflect.deleteProperty(Object.prototype, key);
  }
});

test("a result is frozen, and the record stays as it was", () => {
  const record = { ...inTransit };
  const result = summarizeBridgeRecovery(record);
  assert.deepEqual(record, inTransit);
  assert.ok(result.status === "summarized" && Object.isFrozen(result) && Object.isFrozen(result.summary));
  Object.assign(record, { status: "refunded" });
  assert.equal(result.summary.recovery, "recoverable");
  assert.ok(Object.isFrozen(summarize(null)));
});

const SENDER = "S".repeat(44);
const RECIPIENT = "0x" + "ab".repeat(20);
const SENT: BridgeAmount = {
  asset: { kind: "chainAsset", assetId: "M".repeat(44), chain: "solana:devnet", decimals: 6 }, units: 5_000_001n,
};
const LEAST: BridgeAmount = {
  asset: { kind: "chainAsset", assetId: "0x" + "cd".repeat(20), chain: "eip155:84532", decimals: 6 }, units: 4_900_001n,
};
const DEADLINE = 1_798_000_000n;

/** A real timeline from four readings. A payment left out here was looked for and not seen. */
function timeline(provider: BridgeProvider, seen: {
  readonly source?: BridgeCommitment; readonly destination?: BridgeCommitment; readonly refund?: BridgeCommitment;
  readonly late?: boolean; readonly refundAsset?: BridgeAmount["asset"];
}) {
  const own: BridgeTransfer = { provider, transferId: "synthetic-order-1", sender: SENDER, recipient: RECIPIENT, sent: SENT,
    minimumReceived: LEAST, deadline: DEADLINE };
  const transfer = { provider, transferId: own.transferId, sender: SENDER, recipient: RECIPIENT,
    sourceAsset: SENT.asset, destinationAsset: LEAST.asset };
  const reading = <T>(id: string, value: T) =>
    ({ status: "observed", value, evidence: { id, source: "synthetic reader", observedAt: "2026-12-30T00:00:00Z" } }) as const;
  const payment = (id: string, commitment: BridgeCommitment | undefined, receiptId: string, accountId: string, amount: BridgeAmount) =>
    reading(id, { transfer, payment: commitment === undefined ? null : { receiptId, accountId, amount, commitment } });
  const observations: BridgeObservations = {
    source: payment("source", seen.source, "P".repeat(88), SENDER, SENT),
    destination: payment("destination", seen.destination, "0x" + "d1".repeat(32), RECIPIENT, LEAST),
    expiry: reading("expiry", { transfer, deadline: DEADLINE, chainTime: DEADLINE + (seen.late ? 1n : 0n), commitment: "confirmed" }),
    refund: payment("refund", seen.refund, "R".repeat(88), SENDER, { ...SENT, asset: seen.refundAsset ?? SENT.asset }),
  };
  return bridgeTransferTimeline(own, observations);
}

/** What a host does with a timeline. It passes the words on and adds who controls both accounts. */
const recordOf = ({ transfer, status }: ReturnType<typeof timeline>): BridgeRecoveryRecord => ({
  bridge: transfer.provider, status, sourceNetwork: transfer.sent.asset.chain,
  destinationNetwork: transfer.minimumReceived.asset.chain, recipient: "user", escrow: "user-recoverable",
});

test("a real bridge timeline gives each answer without a translation step", () => {
  const story: readonly (readonly [BridgeStatus, Parameters<typeof timeline>[1]])[] = [
    ["awaiting-source", {}],
    ["in-transit", { source: "confirmed" }],
    ["delivering", { source: "finalized", destination: "processed" }],
    ["completed", { source: "finalized", destination: "confirmed" }],
    ["expired", { source: "finalized", late: true }],
    ["refunding", { source: "finalized", refund: "processed", late: true }],
    ["refunded", { source: "finalized", refund: "confirmed", late: true }],
    // Delivered and refunded cannot both be true.
    ["unknown", { source: "finalized", destination: "confirmed", refund: "confirmed", late: true }],
    // BRIDGE1 leaves a refund in another token open. It is not reported as recovered.
    ["unknown", { source: "finalized", refund: "finalized", late: true, refundAsset: { ...SENT.asset, assetId: "N".repeat(44) } }],
  ];
  assert.deepEqual([...new Set(story.map(([status]) => status))].sort(), [...STATUSES].sort());
  for (const provider of PROVIDERS) for (const [status, seen] of story) {
    const view = timeline(provider, seen);
    assert.equal(view.status, status);
    const summary = summaryOf(recordOf(view));
    assert.deepEqual([summary.bridge, summary.status], [provider, status]);
    assertAnswer(summary, EXPECTED[status], `${provider} ${status}`);
    // No account, amount or order id of the transfer reaches support.
    for (const part of [SENDER, RECIPIENT, "synthetic-order-1", "5000001"]) assert.ok(!JSON.stringify(summary).includes(part));
  }
});

test("the support journal takes every summary, and the case stays open and unpaid", () => {
  for (const bridge of [...PROVIDERS, "wormhole"]) for (const status of STATUSES) {
    const { text } = summaryOf({ ...inTransit, bridge, status });
    const repository = inMemoryCaseRepository(clock);
    repository.append({ ...opening, summary: text }, 0);
    const record = repository.append({ ...baseEntry, id: "entry-note", type: "note", text }, 1);
    assert.equal(record.summary, text);
    assert.equal(record.status, "open");
    assert.deepEqual([record.paymentInstructions, record.compensations, record.intendedNotifications], [[], [], []]);
  }
});

test("the summary has no way to cancel, sign, send or pay", () => {
  assert.equal(summarizeBridgeRecovery({ ...inTransit, status: "expired" }).status, "summarized");
  const { proposed, approved, executed } = paymentFixture;
  assert.throws(() => approvePayment(proposed, approved.approval), FrontierPendingError);
  assert.throws(() => executePayment(approved, executed.execution), FrontierPendingError);

  // The module offers one function and one label. It loads no bridge, wallet, network, file or key code.
  assert.deepEqual(Object.keys(recoveryCase).sort(), ["BRIDGE_TEST_LABEL", "summarizeBridgeRecovery"]);
  const built = readFileSync(new URL("../src/bridge-recovery-case.js", import.meta.url), "utf8");
  assert.deepEqual(ts.preProcessFile(built).importedFiles.map(file => file.fileName), ["node:util/types", "./b2-states.js"]);
  assert.doesNotMatch(built, /\bfetch\b|process\.|\bimport\(/);
});
