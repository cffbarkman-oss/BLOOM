/**
 * The user-facing bridge timeline: one status from four readings.
 *
 * Offline and synthetic. Expected statuses, counts and texts are written by hand from the invariants, not
 * derived from the module: completed needs a confirmed delivery, refunded needs a confirmed refund, and
 * missing or contradictory evidence is unknown.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";
import * as lifecycle from "../src/index.js";
import { REVIEW_ACTIONS, bridgeTransferTimeline } from "../src/index.js";
import type {
  BridgeAmount, BridgeCommitment, BridgeConflict, BridgeExpiryReading, BridgeMismatch, BridgeObservations,
  BridgePayment, BridgePaymentReading, BridgeReason, BridgeStatus, BridgeStep, BridgeTimeline,
  BridgeTimelineStep, BridgeTransfer, BridgeTransferIdentity,
} from "../src/index.js";

const BRIDGE_STEPS = ["source", "destination", "expiry", "refund"] as const;
const SENDER = "S".repeat(44);
const MINT = "M".repeat(44);
const RECIPIENT = "0x" + "ab".repeat(20);
const CONTRACT = "0x" + "cd".repeat(20);
const STRANGER = "0x" + "ef".repeat(20);
const PAID_IN = "P".repeat(88);
const REFUNDED_IN = "R".repeat(88);
const DELIVERED_IN = "0x" + "d1".repeat(32);
const DEADLINE = 1_798_000_000n;

const SENT: BridgeAmount = {
  asset: { kind: "chainAsset", assetId: MINT, chain: "solana:devnet", decimals: 6 },
  units: 9_007_199_254_740_993n, // 2^53 + 1, which a JavaScript number would round.
};
const LEAST: BridgeAmount = {
  asset: { kind: "chainAsset", assetId: CONTRACT, chain: "eip155:84532", decimals: 18 },
  units: 9_007_199_254_740_993_000_000_000_001n,
};
const TRANSFER: BridgeTransfer = {
  provider: "mayan-swift", transferId: "synthetic-order-1", sender: SENDER, recipient: RECIPIENT,
  sent: SENT, minimumReceived: LEAST, deadline: DEADLINE,
};
const IDENTITY: BridgeTransferIdentity = {
  provider: "mayan-swift", transferId: "synthetic-order-1", sender: SENDER, recipient: RECIPIENT,
  sourceAsset: SENT.asset, destinationAsset: LEAST.asset,
};

type PaymentStep = Exclude<BridgeStep, "expiry">;
type Level = "not-seen" | BridgeCommitment;
type Clock = "open" | "reached-unconfirmed" | "passed";

const PAYMENTS: Readonly<Record<PaymentStep, BridgePayment>> = {
  source: { receiptId: PAID_IN, accountId: SENDER, amount: SENT, commitment: "confirmed" },
  destination: { receiptId: DELIVERED_IN, accountId: RECIPIENT, amount: LEAST, commitment: "confirmed" },
  refund: { receiptId: REFUNDED_IN, accountId: SENDER, amount: SENT, commitment: "confirmed" },
};

const evidenceOf = (step: BridgeStep) =>
  ({ id: "synthetic-" + step, source: "synthetic reader", observedAt: "2026-12-30T00:00:00Z" });
const observed = <T>(step: BridgeStep, value: T) =>
  ({ status: "observed", value, evidence: evidenceOf(step) }) as const;

function payment(step: PaymentStep, level: Level, change: Partial<BridgePayment> = {}) {
  const value: BridgePaymentReading = {
    transfer: IDENTITY, payment: level === "not-seen" ? null : { ...PAYMENTS[step], commitment: level, ...change },
  };
  return observed(step, value);
}

function clock(state: Clock, change: Partial<BridgeExpiryReading> = {}) {
  const value: BridgeExpiryReading = {
    transfer: IDENTITY, deadline: DEADLINE,
    chainTime: state === "open" ? DEADLINE : DEADLINE + 1n,
    commitment: state === "reached-unconfirmed" ? "processed" : "confirmed",
    ...change,
  };
  return observed("expiry", value);
}

/** Four matching readings. A payment that is not named was not seen, and the time limit is open. */
function readings(
  levels: Partial<Record<PaymentStep, Level>> = {}, time: Clock = "open",
): BridgeObservations {
  return {
    source: payment("source", levels.source ?? "not-seen"),
    destination: payment("destination", levels.destination ?? "not-seen"),
    expiry: clock(time),
    refund: payment("refund", levels.refund ?? "not-seen"),
  };
}

const IN_TRANSIT = readings({ source: "confirmed" });
const DELIVERED = readings({ source: "finalized", destination: "finalized" });
const REFUNDED = readings({ source: "finalized", refund: "finalized" }, "passed");

const show = (observations: unknown, transfer: unknown = TRANSFER): BridgeTimeline =>
  bridgeTransferTimeline(transfer as BridgeTransfer, observations as BridgeObservations);
const stepOf = (view: BridgeTimeline, name: BridgeStep): BridgeTimelineStep => {
  const found = view.steps.find(({ step }) => step === name);
  assert.ok(found);
  return found;
};

/** Whatever went wrong, the user sees an unknown outcome and nothing that repeats the transfer. */
function assertUnknown(view: BridgeTimeline, reason: BridgeReason, label: string): void {
  assert.equal(view.status, "unknown", label);
  assert.equal(view.reason, reason, label);
  assert.ok(view.message.startsWith("Outcome unknown. Don't send it again."), label);
  assert.equal(view.final, false, label);
  assert.equal(view.retry, false, label);
  assert.equal(view.refundShortfall, null, label);
  assert.deepEqual(view.nextActions, ["inspect-evidence", "request-reconciliation"], label);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

test("each situation has one status and one text", () => {
  const story: readonly (readonly [BridgeObservations, BridgeStatus, BridgeReason, boolean, string])[] = [
    [readings(), "awaiting-source", "source-not-seen", false,
      "Your payment was not seen on Solana devnet yet. It may still arrive. Don't send it again."],
    [readings({ source: "processed" }), "awaiting-source", "source-unconfirmed", false,
      "Your payment was seen on Solana devnet, but it is not confirmed yet. Don't send it again."],
    [IN_TRANSIT, "in-transit", "in-transit", false,
      "Your payment is confirmed on Solana devnet. No delivery was seen on Base Sepolia yet. Don't send it again."],
    [readings({ source: "confirmed", destination: "processed" }), "delivering", "delivery-unconfirmed", false,
      "A delivery was seen on Base Sepolia, but it is not confirmed yet. Don't send it again."],
    [readings({ source: "finalized", destination: "confirmed" }), "completed", "delivered", false,
      "Completed. The delivery is confirmed on Base Sepolia. The transfer is not final yet. Don't send it again."],
    [DELIVERED, "completed", "delivered-final", true, "Completed. The delivery is final on Base Sepolia."],
    [readings({ source: "confirmed" }, "passed"), "expired", "time-limit-passed", false,
      "The time limit has passed. No delivery and no refund was seen yet. Don't send it again."],
    [readings({ source: "finalized", refund: "processed" }, "passed"), "refunding", "refund-unconfirmed", false,
      "A refund was seen on Solana devnet, but it is not confirmed yet. Don't send it again."],
    [readings({ source: "finalized", refund: "confirmed" }, "passed"), "refunded", "refunded", false,
      "Refunded. The refund is confirmed on Solana devnet. The transfer is not final yet. Don't send it again."],
    [REFUNDED, "refunded", "refunded-final", true, "Refunded. The refund is final on Solana devnet."],
  ];
  for (const [observations, status, reason, final, message] of story) {
    const view = show(observations);
    assert.deepEqual(
      { status: view.status, reason: view.reason, final: view.final, message: view.message },
      { status, reason, final, message },
    );
    assert.deepEqual(view.conflicts, [], reason);
  }
  assert.equal(show({}).message,
    "Outcome unknown. Don't send it again. Some of the evidence for this transfer is missing.");
  assert.equal(show(readings({ destination: "confirmed" })).message,
    "Outcome unknown. Don't send it again. The evidence for this transfer contradicts itself.");
  assert.equal(show({ ...IN_TRANSIT, source: DELIVERED.destination }).message,
    "Outcome unknown. Don't send it again. Some of the evidence does not match this transfer.");
});

test("completed and refunded need confirmed evidence in every combination", () => {
  const levels: readonly Level[] = ["not-seen", "processed", "confirmed", "finalized"];
  const times: readonly (Clock | "no-deadline")[] = ["open", "reached-unconfirmed", "passed", "no-deadline"];
  const settled = (level: Level) => level === "confirmed" || level === "finalized";
  const tally: Partial<Record<BridgeStatus, number>> = {};
  for (const source of levels) for (const destination of levels) for (const refund of levels) for (const time of times) {
    const label = [source, destination, refund, time].join("/");
    const unlimited = time === "no-deadline";
    const base = readings({ source, destination, refund }, unlimited ? "passed" : time);
    const view = unlimited
      ? show({ ...base, expiry: clock("passed", { deadline: null }) }, { ...TRANSFER, deadline: null }) : show(base);
    const paid = source !== "not-seen";
    const contradicts = (destination !== "not-seen" && refund !== "not-seen")
      || (!paid && (destination !== "not-seen" || refund !== "not-seen"))
      || (refund !== "not-seen" && time === "open");

    assert.equal(view.status === "unknown", contradicts, label);
    assert.equal(view.conflicts.length > 0, contradicts, label);
    assert.equal(view.status === "completed", !contradicts && settled(destination), label);
    assert.equal(view.status === "refunded", !contradicts && settled(refund), label);
    assert.equal(view.final, !contradicts && source === "finalized" &&
      (destination === "finalized" || refund === "finalized"), label);
    assert.equal(stepOf(view, "expiry").status, time, label);
    assert.equal(view.retry, false, label);
    assert.equal(view.message.includes("Don't send it again."), !view.final, label);
    assert.doesNotMatch(view.message.replace("Don't send it again.", ""), /\b(?:send|resend|retry|again)\b/iu, label);
    assert.ok(view.nextActions.length > 0 && view.nextActions.every(action => REVIEW_ACTIONS.includes(action)), label);
    tally[view.status] = (tally[view.status] ?? 0) + 1;
  }
  // Counted by hand: 144 with both payments, 24 without a source payment, 9 refunds inside the time limit.
  assert.deepEqual(tally, {
    "unknown": 144 + 24 + 9, "completed": 24, "delivering": 12, "refunded": 18, "refunding": 9,
    "awaiting-source": 8, "in-transit": 6, "expired": 2,
  });
});

test("one missing reading makes any status unknown", () => {
  const missing: readonly (readonly [unknown, BridgeTimelineStep["status"]])[] = [
    [undefined, "absent"], [null, "absent"], [{ status: "unknown" }, "unknown"],
    [{ status: "unavailable", reason: "synthetic outage" }, "unavailable"],
    [{ status: "observed" }, "malformed"], [{ status: "settled" }, "malformed"], ["confirmed", "malformed"],
  ];
  for (const complete of [IN_TRANSIT, DELIVERED, REFUNDED]) {
    assert.notEqual(show(complete).status, "unknown");
    for (const name of BRIDGE_STEPS) {
      for (const [value, status] of missing) {
        const view = show({ ...complete, [name]: value });
        assertUnknown(view, "evidence-missing", name + " " + inspect(value));
        const { step: _step, label: _label, ...rest } = stepOf(view, name);
        assert.deepEqual(rest, { status, payment: null, mismatches: [], evidence: null });
      }
      const { [name]: _left, ...others } = complete;
      assertUnknown(show(others), "evidence-missing", name + " left out");
    }
  }
  for (const nothing of [undefined, null, {}]) {
    const view = show(nothing);
    assertUnknown(view, "evidence-missing", String(nothing));
    assert.deepEqual(view.steps.map(step => step.status), ["absent", "absent", "absent", "absent"]);
  }
  // A reading that every object inherits is no reading of this transfer.
  const { refund, ...others } = DELIVERED;
  Object.defineProperty(Object.prototype, "refund", { value: refund, configurable: true });
  try {
    assert.equal(stepOf(show(others), "refund").status, "absent");
  } finally {
    Reflect.deleteProperty(Object.prototype, "refund");
  }
});

test("what the other readings say stays visible when one is missing", () => {
  const view = show({ ...DELIVERED, refund: { status: "unavailable", reason: "synthetic outage" } });
  assert.equal(view.status, "unknown");
  assert.deepEqual(view.steps.map(({ label }) => label), [
    "Payment on Solana devnet: final",
    "Delivery on Base Sepolia: final",
    "Time limit: not reached yet",
    "Refund on Solana devnet: could not be checked",
  ]);
  assert.deepEqual(stepOf(view, "destination").payment, { ...PAYMENTS.destination, commitment: "finalized" });
  assert.deepEqual(stepOf(view, "destination").evidence, evidenceOf("destination"));
});

test("a contradiction is named even when another reading is missing", () => {
  const { expiry: _expiry, ...rest } = readings({ source: "confirmed", destination: "confirmed", refund: "processed" });
  const view = show(rest);
  assertUnknown(view, "evidence-conflicting", "both payments");
  assert.deepEqual(view.conflicts, ["delivered-and-refunded"]);
});

test("every reading must name the same transfer, chains, assets and parties", () => {
  const { sourceAsset, destinationAsset } = IDENTITY;
  const others: readonly (readonly [Partial<BridgeTransferIdentity>, BridgeMismatch])[] = [
    [{ provider: "debridge-dln" }, "provider"],
    [{ transferId: "synthetic-order-2" }, "transferId"],
    [{ transferId: "Synthetic-order-1" }, "transferId"],
    [{ sourceAsset: { ...sourceAsset, chain: "solana:testnet" } }, "sourceChain"],
    [{ sourceAsset: { ...sourceAsset, assetId: "N".repeat(44) } }, "sourceAsset"],
    [{ sourceAsset: { ...sourceAsset, decimals: 9 } }, "sourceAsset"],
    [{ destinationAsset: { ...destinationAsset, chain: "eip155:421614" } }, "destinationChain"],
    [{ destinationAsset: { ...destinationAsset, assetId: STRANGER } }, "destinationAsset"],
    [{ destinationAsset: { ...destinationAsset, decimals: 6 } }, "destinationAsset"],
    [{ sender: "s".repeat(44) }, "sender"], // Letter case matters in base58.
    [{ recipient: STRANGER }, "recipient"],
  ];
  for (const name of BRIDGE_STEPS) {
    for (const [change, field] of others) {
      const reading = DELIVERED[name];
      assert.ok(reading.status === "observed");
      const foreign = { ...reading, value: { ...reading.value, transfer: { ...IDENTITY, ...change } } };
      const view = show({ ...DELIVERED, [name]: foreign });
      assertUnknown(view, "evidence-mismatched", name + " " + field);
      const { step: _step, label, ...rest } = stepOf(view, name);
      // The payment and the evidence belong to another transfer, so neither is shown.
      assert.deepEqual(rest, { status: "mismatched", payment: null, mismatches: [field], evidence: null });
      assert.ok(label.endsWith("the evidence does not match this transfer"));
    }
  }
});

test("a payment in another asset or to another account does not count", () => {
  const usdt = { ...LEAST, asset: { ...LEAST.asset, assetId: STRANGER } };
  const wrong: readonly (readonly [PaymentStep, Partial<BridgePayment>, BridgeMismatch])[] = [
    ["destination", { accountId: STRANGER }, "paymentAccount"],
    ["destination", { amount: usdt }, "paymentAsset"],
    ["source", { accountId: "T".repeat(44) }, "paymentAccount"],
    ["source", { amount: { ...SENT, asset: { ...SENT.asset, decimals: 9 } } }, "paymentAsset"],
    ["refund", { accountId: "T".repeat(44) }, "paymentAccount"],
    // Whether a refund may come in another token is an open owner question (BRIDGE1).
    ["refund", { amount: { ...SENT, asset: { ...SENT.asset, assetId: "N".repeat(44) } } }, "paymentAsset"],
  ];
  for (const [name, change, field] of wrong) {
    const base = name === "refund" ? REFUNDED : DELIVERED;
    const view = show({ ...base, [name]: payment(name, "finalized", change) });
    assertUnknown(view, "evidence-mismatched", name + " " + field);
    assert.deepEqual(stepOf(view, name).mismatches, [field]);
  }
  // A refund on the destination chain is neither the right asset nor the right account.
  const elsewhere = payment("refund", "finalized", { ...PAYMENTS.destination, receiptId: "0x" + "a2".repeat(32) });
  const misplaced = stepOf(show({ ...REFUNDED, refund: elsewhere }), "refund");
  assert.deepEqual(misplaced.mismatches, ["paymentAsset", "paymentAccount"]);
});

test("amounts are compared to the last unit", () => {
  const more = (amount: BridgeAmount, by: bigint) => ({ ...amount, units: amount.units + by });
  const cases: readonly (readonly [PaymentStep, bigint, BridgeConflict | null, bigint | null])[] = [
    ["destination", 0n, null, null], ["destination", 1n, null, null], ["destination", -1n, "below-minimum", null],
    ["refund", 0n, null, 0n], ["refund", -1n, null, 1n], ["refund", 1n, "refund-above-payment", null],
    ["refund", 1n - SENT.units, null, SENT.units - 1n],
    ["source", 1n, "payment-amount", null], ["source", -1n, "payment-amount", null],
  ];
  for (const [name, by, conflict, shortfall] of cases) {
    const base = name === "refund" ? REFUNDED : DELIVERED;
    const change = { amount: more(PAYMENTS[name].amount as BridgeAmount, by) };
    const view = show({ ...base, [name]: payment(name, "finalized", change) });
    const label = name + " " + by;
    assert.deepEqual(view.conflicts, conflict === null ? [] : [conflict], label);
    if (conflict !== null) { assertUnknown(view, "evidence-conflicting", label); continue; }
    assert.equal(view.status, name === "refund" ? "refunded" : "completed", label);
    assert.equal(view.refundShortfall, shortfall, label);
    assert.equal(view.message.endsWith(" It is less than you sent."), shortfall !== null && shortfall > 0n, label);
  }
});

test("a refund contradicts an open time limit and one transaction proves one step", () => {
  const early = show({ ...REFUNDED, expiry: clock("open") });
  assertUnknown(early, "evidence-conflicting", "early refund");
  assert.deepEqual(early.conflicts, ["refund-before-deadline"]);

  const recycled = show({ ...REFUNDED, refund: payment("refund", "finalized", { receiptId: PAID_IN }) });
  assertUnknown(recycled, "evidence-conflicting", "deposit shown as refund");
  assert.deepEqual(recycled.conflicts, ["transaction-reused"]);

  const orphan = show(readings({ destination: "finalized", refund: "finalized" }, "passed"));
  assert.deepEqual(orphan.conflicts, ["delivered-and-refunded", "payment-not-seen"]);
});

test("the time limit ends after its last second and needs a confirmed block", () => {
  const at = (chainTime: bigint, commitment: BridgeCommitment) =>
    show({ ...IN_TRANSIT, expiry: clock("open", { chainTime, commitment }) });
  assert.equal(at(DEADLINE, "finalized").status, "in-transit");
  assert.equal(at(DEADLINE + 1n, "processed").status, "in-transit");
  assert.equal(at(DEADLINE + 1n, "confirmed").status, "expired");
  assert.deepEqual(at(DEADLINE + 1n, "confirmed").nextActions, ["inspect-evidence", "review-recovery"]);
  // Milliseconds would look like a time far in the future.
  assertUnknown(at(DEADLINE * 1000n, "confirmed"), "evidence-missing", "milliseconds");

  const unlimited = { ...TRANSFER, provider: "debridge-dln", deadline: null };
  const transfer = { ...IDENTITY, provider: "debridge-dln" } as const;
  const move = (reading: BridgeObservations["source"]) =>
    reading.status === "observed" ? { ...reading, value: { ...reading.value, transfer } } : reading;
  const early = {
    source: move(REFUNDED.source), destination: move(REFUNDED.destination), refund: move(REFUNDED.refund),
    expiry: clock("open", { transfer, deadline: null }),
  };
  assert.equal(show(early, unlimited).status, "refunded");
  // The order states a time limit that Bark's record does not have.
  const surprise = show({ ...early, expiry: clock("open", { transfer }) }, unlimited);
  assertUnknown(surprise, "evidence-mismatched", "unexpected time limit");
  assert.deepEqual(stepOf(surprise, "expiry").mismatches, ["deadline"]);
});

test("EVM letter case is spelling and the view uses one spelling", () => {
  const upper = (hex: string) => "0x" + hex.slice(2).toUpperCase();
  const asset = { ...LEAST.asset, assetId: upper(CONTRACT) };
  const transfer = { ...IDENTITY, recipient: upper(RECIPIENT), destinationAsset: asset };
  const destination = observed("destination", {
    transfer,
    payment: {
      receiptId: upper(DELIVERED_IN), accountId: upper(RECIPIENT), amount: { ...LEAST, asset }, commitment: "finalized",
    },
  });
  const view = show({ ...DELIVERED, destination });
  assert.equal(view.reason, "delivered-final");
  assert.deepEqual(stepOf(view, "destination").payment, { ...PAYMENTS.destination, commitment: "finalized" });
  assert.deepEqual(show(DELIVERED, { ...TRANSFER, recipient: upper(RECIPIENT) }).transfer, TRANSFER);
});

test("broken and hostile readings are malformed and never quoted", () => {
  const marker = "PRIVATE-MARKER";
  const paid = { ...PAYMENTS.destination, commitment: "finalized" };
  const inside = (value: unknown) => ({ ...DELIVERED.destination, value });
  const withPayment = (change: object) => inside({ transfer: IDENTITY, payment: { ...paid, ...change } });
  const withEvidence = (change: object) =>
    ({ ...DELIVERED.destination, evidence: { ...evidenceOf("destination"), ...change } });
  const withAsset = (change: object) =>
    inside({ transfer: { ...IDENTITY, destinationAsset: { ...LEAST.asset, ...change } }, payment: paid });
  const angry = () => { throw new Error(marker); };
  const hostile: Readonly<Record<string, unknown>> = {
    "outage text": { status: "unavailable", reason: marker },
    "unknown commitment": withPayment({ commitment: "safe" }),
    "extra payment field": withPayment({ note: marker }),
    "extra reading field": inside({ transfer: IDENTITY, payment: paid, note: marker }),
    "payment left out": inside({ transfer: IDENTITY }),
    "transfer left out": inside({ payment: paid }),
    "zero units": withPayment({ amount: { ...LEAST, units: 0n } }),
    "negative units": withPayment({ amount: { ...LEAST, units: -LEAST.units } }),
    "units above u256": withPayment({ amount: { ...LEAST, units: 2n ** 256n } }),
    "number units": withPayment({ amount: { ...LEAST, units: 1e30 } }),
    "text units": withPayment({ amount: { ...LEAST, units: "9007199254740993000000000001" } }),
    "project asset": inside({
      payment: paid,
      transfer: {
        ...IDENTITY, destinationAsset: { kind: "projectToken", projectId: "p", chain: "eip155:84532", decimals: 18 },
      },
    }),
    "short account": withPayment({ accountId: RECIPIENT.slice(0, -1) }),
    "padded transaction": withPayment({ receiptId: DELIVERED_IN + " " }),
    "huge transaction": withPayment({ receiptId: "0x" + "d".repeat(1_000_000) }),
    "padded id": inside({ transfer: { ...IDENTITY, transferId: "synthetic-order-1 " }, payment: paid }),
    "mainnet chain": withAsset({ chain: "eip155:8453" }),
    "inherited chain name": withAsset({ chain: "constructor" }),
    "padded chain name": withAsset({ chain: "eip155:84532 " }),
    "invisible evidence text": withEvidence({ source: marker + "\u202e" }),
    "long evidence text": withEvidence({ id: marker.repeat(1_000) }),
    "impossible time": withEvidence({ observedAt: "2026-02-30T00:00:00Z" }),
    "accessor": inside({
      transfer: IDENTITY, payment: Object.defineProperty({ ...paid }, "accountId", { get: angry, enumerable: true }),
    }),
    "inherited payment": inside(Object.assign(Object.create({ payment: paid }) as object, { transfer: IDENTITY })),
    "proxy": inside(new Proxy({}, { getPrototypeOf: angry, ownKeys: angry, get: angry })),
    "cycle": (() => { const loop: { value?: unknown } = {}; loop.value = loop; return inside(loop); })(),
  };
  for (const [label, destination] of Object.entries(hostile)) {
    const view = show({ ...DELIVERED, destination });
    assertUnknown(view, "evidence-missing", label);
    const step = stepOf(view, "destination");
    assert.equal(step.status, label === "outage text" ? "unavailable" : "malformed", label);
    assert.equal(step.payment, null, label);
    assert.equal(step.evidence, null, label);
    assert.ok(!inspect(view, { depth: null, maxStringLength: null }).includes(marker), label);
  }
  // An unreadable container says nothing about any step, not even about the readable ones.
  const containers: readonly unknown[] = [
    { ...DELIVERED, refunds: DELIVERED.refund }, Object.create(DELIVERED), [DELIVERED], "all fine",
    { ...DELIVERED, get refund() { return angry(); } }, new Proxy({}, { ownKeys: angry, getPrototypeOf: angry }),
  ];
  for (const container of containers) {
    const view = show(container);
    assertUnknown(view, "evidence-missing", typeof container);
    assert.ok(view.steps.every(step => step.status === "malformed" && step.payment === null));
  }
});

test("a transfer that is no test-network bridge transfer is refused by field name", () => {
  const marker = "PRIVATE-MARKER";
  const on = (amount: BridgeAmount, chain: string) => ({ ...amount, asset: { ...amount.asset, chain } });
  const bad: readonly (readonly [string, unknown])[] = [
    ["fields", null], ["fields", { ...TRANSFER, note: marker }], ["fields", Object.create(TRANSFER)],
    ["fields", new Proxy({}, { getPrototypeOf() { throw new Error(marker); } })],
    ["provider", { ...TRANSFER, provider: marker }],
    ["transferId", { ...TRANSFER, transferId: "" }], ["transferId", { ...TRANSFER, transferId: "<" + marker + ">" }],
    ["transferId", { ...TRANSFER, transferId: "x".repeat(129) }],
    ["sent", { ...TRANSFER, sent: on(SENT, "solana:mainnet") }], ["sent", { ...TRANSFER, sent: on(SENT, "constructor") }],
    ["sent", { ...TRANSFER, sent: { ...SENT, units: 0n } }],
    ["sent", { ...TRANSFER, sent: { ...SENT, units: 5 } }],
    ["minimumReceived", { ...TRANSFER, minimumReceived: on(LEAST, "eip155:1") }],
    ["minimumReceived", { ...TRANSFER, minimumReceived: SENT }], // A move within one chain.
    ["sender", { ...TRANSFER, sender: RECIPIENT }], ["recipient", { ...TRANSFER, recipient: SENDER }],
    ["deadline", { ...TRANSFER, deadline: undefined }], ["deadline", { ...TRANSFER, deadline: 0n }],
    ["deadline", { ...TRANSFER, deadline: DEADLINE * 1000n }], ["deadline", { ...TRANSFER, deadline: Number(DEADLINE) }],
  ];
  for (const [field, transfer] of bad) {
    assert.throws(() => show(DELIVERED, transfer), (error: unknown) => {
      assert.ok(error instanceof TypeError, field);
      assert.equal(error.message, "invalid bridge transfer: " + field);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
});

test("each test network has a name and every mainnet is refused", () => {
  const named = {
    "eip155:11155111": "Ethereum Sepolia", "eip155:97": "BNB Smart Chain testnet", "eip155:421614": "Arbitrum Sepolia",
    "eip155:84532": "Base Sepolia", "eip155:998": "HyperEVM testnet",
  };
  const to = (chain: string) => ({ ...TRANSFER, minimumReceived: { ...LEAST, asset: { ...LEAST.asset, chain } } });
  const from = (chain: string) => ({ ...TRANSFER, sent: { ...SENT, asset: { ...SENT.asset, chain } } });
  for (const [chain, name] of Object.entries(named)) {
    assert.equal(stepOf(show({}, to(chain)), "destination").label, "Delivery on " + name + ": not checked yet");
  }
  for (const cluster of ["devnet", "testnet", "localnet"]) {
    const { label } = stepOf(show({}, from("solana:" + cluster)), "source");
    assert.equal(label, "Payment on Solana " + cluster + ": not checked yet");
  }
  for (const chain of ["eip155:1", "eip155:56", "eip155:8453", "eip155:42161", "eip155:999", "84532", ""]) {
    assert.throws(() => show({}, to(chain)), { message: "invalid bridge transfer: minimumReceived" }, chain);
  }
  for (const chain of ["solana:mainnet", "solana:mainnet-beta", "solana"]) {
    assert.throws(() => show({}, from(chain)), { message: "invalid bridge transfer: sent" }, chain);
  }
});

test("the timeline only reads its input and returns a detached copy", () => {
  const observations = deepFreeze(structuredClone(DELIVERED));
  const transfer = deepFreeze(structuredClone(TRANSFER));
  const first = show(observations, transfer);
  assert.deepEqual(show(observations, transfer), first);
  assert.deepEqual(first.steps.map(({ step }) => step), ["source", "destination", "expiry", "refund"]);
  // Spoil everything the caller got. Later answers must not change.
  const spoil = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    for (const child of Object.values(value)) spoil(child);
    for (const key of Object.keys(value)) (value as Record<string, unknown>)[key] = "spoiled";
  };
  const expected = structuredClone(first);
  spoil(first);
  assert.deepEqual(show(observations, transfer), expected);
  assert.deepEqual(observations, DELIVERED);
});

test("the package entry offers the timeline and no way to act", () => {
  assert.equal(lifecycle.bridgeTransferTimeline, bridgeTransferTimeline);
  // A view and nothing else: no list, builder or action comes with it.
  assert.deepEqual(Object.keys(lifecycle).filter(name => /bridge/iu.test(name)), ["bridgeTransferTimeline"]);
  assert.deepEqual(Object.keys(show(DELIVERED)).sort(), [
    "conflicts", "final", "message", "nextActions", "reason", "refundShortfall", "retry", "status", "steps", "transfer",
  ]);
  assert.ok(Object.values(show(DELIVERED)).every(value => typeof value !== "function"));
});
