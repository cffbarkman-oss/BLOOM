/** SYNTHETIC transfers only. No bridge was asked for this file. Offline: no wallet, key or network. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { bridgeTransferTimeline } from "@bark/lifecycle";
import type {
  BridgeAmount, BridgeCommitment, BridgeObservations, BridgeProvider, BridgeReason, BridgeStatus, BridgeTimeline,
  BridgeTransfer,
} from "@bark/lifecycle";
import { assertNoSecrets, inMemoryCaseRepository, summarizeBridgeRecovery } from "../src/index.js";
import * as nextStepModule from "../src/escrow-recovery-next-step.js";
import { escrowRecoveryNextStep } from "../src/escrow-recovery-next-step.js";
import type {
  EscrowRecoveryNextStep, EscrowRecoveryReason, EscrowRecoveryRecord, EscrowRecoveryStep,
} from "../src/escrow-recovery-next-step.js";
import { baseEntry, clock, opening } from "./fixtures/case.synthetic.js";

const ORDER = "synthetic-order-1";
const SENDER = "S".repeat(44);
const RECIPIENT = "0x" + "ab".repeat(20);
const SENT: BridgeAmount = {
  asset: { kind: "chainAsset", assetId: "M".repeat(44), chain: "solana:devnet", decimals: 6 }, units: 5_000_001n,
};
const LEAST: BridgeAmount = {
  asset: { kind: "chainAsset", assetId: "0x" + "cd".repeat(20), chain: "eip155:84532", decimals: 6 }, units: 4_900_001n,
};
const DEADLINE = 1_798_000_000;
/** The readings are taken here, and every check is made ten seconds later unless a test says otherwise. */
const READ_AT = DEADLINE + 500;
const NOW = READ_AT + 10;
const PROVIDERS: readonly BridgeProvider[] = ["mayan-swift", "debridge-dln"];
const isoAt = (second: number): string => new Date(second * 1_000).toISOString();

interface Seen {
  readonly source?: BridgeCommitment;
  readonly destination?: BridgeCommitment;
  readonly refund?: BridgeCommitment;
  /** The chain that enforces the time limit is past it, in a confirmed or in an unconfirmed block. */
  readonly late?: boolean | "unconfirmed";
  /** The bridge's own rule when left out: a time limit for Mayan Swift, and none for deBridge DLN. */
  readonly deadline?: bigint | null;
  /** When each step was read. */
  readonly readAt?: Partial<Record<keyof BridgeObservations, number>>;
}
function transferOf(provider: BridgeProvider, seen: Seen): BridgeTransfer {
  const { deadline = provider === "mayan-swift" ? BigInt(DEADLINE) : null } = seen;
  return { provider, transferId: ORDER, sender: SENDER, recipient: RECIPIENT, sent: SENT, minimumReceived: LEAST, deadline };
}
function readings(provider: BridgeProvider, seen: Seen): BridgeObservations {
  const transfer = { provider, transferId: ORDER, sender: SENDER, recipient: RECIPIENT,
    sourceAsset: SENT.asset, destinationAsset: LEAST.asset };
  const reading = <T>(id: keyof BridgeObservations, value: T) => ({ status: "observed", value,
    evidence: { id, source: "synthetic reader", observedAt: isoAt(seen.readAt?.[id] ?? READ_AT) } }) as const;
  const payment = (id: keyof BridgeObservations, commitment: BridgeCommitment | undefined, receiptId: string, accountId: string,
    amount: BridgeAmount) =>
    reading(id, { transfer, payment: commitment === undefined ? null : { receiptId, accountId, amount, commitment } });
  return {
    source: payment("source", seen.source, "P".repeat(88), SENDER, SENT),
    destination: payment("destination", seen.destination, "0x" + "d1".repeat(32), RECIPIENT, LEAST),
    expiry: reading("expiry", { transfer, deadline: transferOf(provider, seen).deadline,
      chainTime: BigInt(DEADLINE) + (seen.late ? 1n : 0n), commitment: seen.late === "unconfirmed" ? "processed" : "confirmed" }),
    refund: payment("refund", seen.refund, "R".repeat(88), SENDER, { ...SENT, units: 4_999_001n }),
  };
}
/** A real timeline. A payment left out of `seen` was looked for and not seen. */
const timelineOf = (provider: BridgeProvider, seen: Seen): BridgeTimeline =>
  bridgeTransferTimeline(transferOf(provider, seen), readings(provider, seen));
const recordOf = (timeline: BridgeTimeline): EscrowRecoveryRecord => ({
  provider: timeline.transfer.provider, transferId: ORDER, recipient: "user", escrow: "user-recoverable", timeline,
});

const MAYAN_RECOVERABLE = timelineOf("mayan-swift", { source: "finalized", late: true });
const DLN_RECOVERABLE = timelineOf("debridge-dln", { source: "finalized" });
const PROVEN = [recordOf(MAYAN_RECOVERABLE), recordOf(DLN_RECOVERABLE)] as const;

/** Hostile and untyped input goes through here. */
const ask = (record: unknown, now: unknown = NOW): EscrowRecoveryNextStep =>
  escrowRecoveryNextStep(record as EscrowRecoveryRecord, now as number);
function assertUnknown(record: unknown, reason: EscrowRecoveryReason, message?: string, now: unknown = NOW): void {
  const { step, reason: given, transferStatus, staleAt, text } = ask(record, now);
  assert.deepEqual({ step, given, transferStatus, staleAt }, { step: "unknown", given: reason, transferStatus: null, staleAt: null }, message);
  assert.ok(text.includes("Outcome unknown. Don't retry."), message);
  assert.doesNotMatch(text, /recovery path\.|refunds an undelivered|cancel the order/, message);
}

/** Every reason of a settled timeline, for each bridge that can give it. Written by hand. */
type Row = readonly [BridgeReason, BridgeStatus, Seen, EscrowRecoveryStep, EscrowRecoveryReason];
const STORY: Readonly<Record<BridgeProvider, readonly Row[]>> = {
  "mayan-swift": [
    ["source-not-seen", "awaiting-source", {}, "wait", "payment-not-confirmed"],
    ["source-unconfirmed", "awaiting-source", { source: "processed" }, "wait", "payment-not-confirmed"],
    ["in-transit", "in-transit", { source: "confirmed" }, "wait", "time-limit-open"],
    ["in-transit", "in-transit", { source: "finalized" }, "wait", "time-limit-open"],
    ["time-limit-passed", "expired", { source: "confirmed", late: true }, "wait", "payment-not-final"],
    ["time-limit-passed", "expired", { source: "finalized", late: true }, "offer-recovery", "refund-after-time-limit"],
    ["delivery-unconfirmed", "delivering", { source: "finalized", destination: "processed" }, "wait", "delivery-not-final"],
    ["delivered", "completed", { source: "finalized", destination: "confirmed" }, "wait", "delivery-not-final"],
    ["delivered", "completed", { source: "confirmed", destination: "finalized", late: true }, "wait", "delivery-not-final"],
    ["delivered-final", "completed", { source: "finalized", destination: "finalized", late: true }, "none", "delivered"],
    ["refund-unconfirmed", "refunding", { source: "finalized", refund: "processed", late: true }, "wait", "refund-not-final"],
    ["refunded", "refunded", { source: "finalized", refund: "confirmed", late: true }, "wait", "refund-not-final"],
    ["refunded-final", "refunded", { source: "finalized", refund: "finalized", late: true }, "none", "refunded"],
  ],
  "debridge-dln": [
    ["source-not-seen", "awaiting-source", {}, "wait", "payment-not-confirmed"],
    ["source-unconfirmed", "awaiting-source", { source: "processed" }, "wait", "payment-not-confirmed"],
    ["in-transit", "in-transit", { source: "confirmed" }, "wait", "payment-not-final"],
    ["in-transit", "in-transit", { source: "finalized" }, "offer-recovery", "user-can-cancel"],
    ["delivery-unconfirmed", "delivering", { source: "confirmed", destination: "processed" }, "wait", "delivery-not-final"],
    ["delivered", "completed", { source: "finalized", destination: "confirmed" }, "wait", "delivery-not-final"],
    ["delivered-final", "completed", { source: "finalized", destination: "finalized" }, "none", "delivered"],
    ["refund-unconfirmed", "refunding", { source: "finalized", refund: "processed" }, "wait", "refund-not-final"],
    ["refunded", "refunded", { source: "finalized", refund: "confirmed" }, "wait", "refund-not-final"],
    ["refunded-final", "refunded", { source: "finalized", refund: "finalized" }, "none", "refunded"],
  ],
};
const STORIES = PROVIDERS.flatMap(provider => STORY[provider].map(([cause, status, seen, step, reason]) =>
  ({ provider, cause, status, seen, step, reason, label: `${provider} ${cause} ${JSON.stringify(seen)}` })));

/** Every combination of readings, with and without a time limit, as the lifecycle judges it. */
const LEVELS = [undefined, "processed", "confirmed", "finalized"] as const;
const EVERY_TIMELINE = PROVIDERS.flatMap(provider => [null, BigInt(DEADLINE)].flatMap(deadline =>
  ([false, "unconfirmed", true] as const).flatMap(late => LEVELS.flatMap(source => LEVELS.flatMap(destination =>
    LEVELS.map(refund => timelineOf(provider, { deadline, late, source, destination, refund })))))));

test("proven recoverable escrow offers the refund of Mayan Swift", () => {
  assert.deepEqual(ask(PROVEN[0]), {
    label: "Test networks only. Not real funds.", step: "offer-recovery", reason: "refund-after-time-limit",
    transferStatus: "expired", staleAt: READ_AT + 60,
    text: "Test networks only. Not real funds. Next step: offer the user's own recovery path. " +
      "The time limit has passed. No delivery and no refund was seen. " +
      "Mayan Swift refunds an undelivered order after its time limit. The user does not have to request it. " +
      "A refund is not certain, and it can be less than was sent. A late delivery can still show up. " +
      "Don't send it again. Bark does not hold the escrow. This next step cancels, signs and sends nothing.",
  });
});

test("proven recoverable escrow offers the cancellation of deBridge DLN", () => {
  assert.deepEqual(ask(PROVEN[1]), {
    label: "Test networks only. Not real funds.", step: "offer-recovery", reason: "user-can-cancel",
    transferStatus: "in-transit", staleAt: READ_AT + 60,
    text: "Test networks only. Not real funds. Next step: offer the user's own recovery path. " +
      "The payment is final. No delivery and no refund was seen. deBridge DLN does not refund by itself. " +
      "The user has to cancel the order there first, with their own wallet. " +
      "A refund is not certain, and it can be less than was sent. Without a cancellation, a delivery can still arrive. " +
      "Don't send it again. Bark does not hold the escrow. This next step cancels, signs and sends nothing.",
  });
});

test("each settled timeline has one next step, and shows its own status", () => {
  for (const { provider, cause, status, seen, step, reason, label } of STORIES) {
    const timeline = timelineOf(provider, seen);
    assert.deepEqual([timeline.reason, timeline.status], [cause, status], label);
    const given = ask(recordOf(timeline));
    assert.deepEqual([given.step, given.reason, given.transferStatus], [step, reason, status], label);
    assert.equal(given.staleAt, step === "none" ? null : READ_AT + 60, label);
    // Only an offer names a way to get the funds back, and only one bridge's way.
    const offers = step === "offer-recovery";
    assert.equal(given.text.includes("offer the user's own recovery path."), offers, label);
    assert.equal(given.text.includes("Mayan Swift refunds"), offers && provider === "mayan-swift", label);
    assert.equal(given.text.includes("cancel the order there first"), offers && provider === "debridge-dln", label);
    // Until the transfer ended, the text warns against paying twice.
    assert.equal(given.text.includes("Don't send it again."), step !== "none", label);
  }
});

test("of every possible timeline, only a final payment that can come back gives an offer", () => {
  assert.equal(EVERY_TIMELINE.length, 768);
  const offers = EVERY_TIMELINE.filter(timeline => ask(recordOf(timeline)).step === "offer-recovery")
    .map(({ transfer, reason, steps }) => [transfer.provider, transfer.deadline, reason, ...steps.map(step => step.status)].join(" "));
  assert.deepEqual([...new Set(offers)].sort(), [
    "debridge-dln  in-transit finalized not-seen no-deadline not-seen",
    `mayan-swift ${DEADLINE} time-limit-passed finalized not-seen passed not-seen`,
  ]);
  for (const timeline of EVERY_TIMELINE) {
    const { step, transferStatus } = ask(recordOf(timeline));
    // The status shown is the one of the timeline, or none at all.
    if (transferStatus !== null) assert.equal(transferStatus, timeline.status);
    assert.equal(step === "none", timeline.final, timeline.reason);
    if (timeline.status === "unknown") assert.equal(step, "unknown");
  }
});

test("unknown evidence gives unknown, never an offer", () => {
  for (const { provider, seen, label } of STORIES) {
    const good = readings(provider, seen);
    for (const step of ["source", "destination", "expiry", "refund"] as const) {
      const gaps: readonly unknown[] = [undefined, { status: "unknown" }, { status: "unavailable", reason: "synthetic outage" },
        { status: "observed", value: null }, { ...good[step], evidence: undefined }];
      for (const gap of gaps) {
        const timeline = bridgeTransferTimeline(transferOf(provider, seen), { ...good, [step]: gap } as BridgeObservations);
        assert.equal(timeline.status, "unknown", label);
        const given = ask(recordOf(timeline));
        assert.deepEqual([given.step, given.reason, given.transferStatus, given.staleAt],
          ["unknown", "evidence-unclear", "unknown", null], `${label}: ${step}`);
        assert.ok(given.text.includes("Outcome unknown. Don't retry."));
      }
    }
  }
  // Delivered and refunded cannot both be true.
  const contradiction = timelineOf("mayan-swift", { source: "finalized", destination: "finalized", refund: "finalized", late: true });
  assert.equal(contradiction.reason, "evidence-conflicting");
  assert.equal(ask(recordOf(contradiction)).step, "unknown");
  for (const timeline of [undefined, null, {}, [], "expired", { ...MAYAN_RECOVERABLE, transfer: null }]) {
    assertUnknown({ ...PROVEN[0], timeline }, "other-transfer", String(timeline));
  }
});

test("a completed or refunded transfer never offers recovery", () => {
  let checked = 0;
  for (const { provider, status, seen, label } of STORIES) {
    if (status !== "completed" && status !== "refunded") continue;
    for (const escrow of ["user-recoverable", "unknown"] as const) for (const now of [NOW, READ_AT + 59, READ_AT + 86_400]) {
      const given = ask({ ...recordOf(timelineOf(provider, seen)), escrow }, now);
      assert.notEqual(given.step, "offer-recovery", label);
      assert.doesNotMatch(given.text, /recovery path\.|cancel the order|refunds an/, label);
      checked++;
    }
  }
  assert.equal(checked, 54);
  const delivered = ask(recordOf(timelineOf("mayan-swift", { source: "finalized", destination: "finalized", late: true })));
  assert.equal(delivered.text, "Test networks only. Not real funds. Next step: none. Nothing is left to recover. " +
    "The delivery to the user is final. This next step cancels, signs and sends nothing.");
});

test("without proof that the user controls the escrow, an open order is unknown", () => {
  for (const record of PROVEN) {
    for (const escrow of ["unknown", "validator-signatures", "User-recoverable", "", null, undefined, true, ["user-recoverable"]]) {
      const given = ask({ ...record, escrow });
      // The timeline itself is proven, so its status still shows.
      assert.deepEqual([given.step, given.reason, given.transferStatus, given.staleAt],
        ["unknown", "escrow-not-proven", record.timeline.status, READ_AT + 60], String(escrow));
      assert.doesNotMatch(given.text, /Bark does not hold the escrow|recovery path\./);
    }
    const { escrow: _dropped, ...rest } = record;
    assert.equal(ask(rest).reason, "escrow-not-proven");
  }
});

test("a record that names Bark as holder or recipient is unknown", () => {
  for (const { provider, seen, label } of STORIES) for (const control of [{ escrow: "bark" }, { recipient: "bark" }]) {
    const record = { ...recordOf(timelineOf(provider, seen)), ...control };
    assertUnknown(record, "bark-controlled", label);
    // Another problem does not hide it.
    assertUnknown({ ...record, provider: "wormhole", timeline: null }, "bark-controlled", label, Number.NaN);
  }
  for (const recipient of ["unknown", "User", "", null, undefined, ["user"]]) {
    for (const record of PROVEN) assertUnknown({ ...record, recipient }, "recipient-not-user", String(recipient));
  }
});

test("an old reading never offers recovery, and one old step is enough", () => {
  for (const record of PROVEN) {
    assert.equal(ask(record, READ_AT + 59).step, "offer-recovery");
    assertUnknown(record, "evidence-not-current", "a minute old", READ_AT + 60);
    // A reading may be two seconds ahead, because two clocks never agree exactly.
    assert.equal(ask(record, READ_AT - 2).step, "offer-recovery");
    assertUnknown(record, "evidence-not-current", "ahead of the clock", READ_AT - 3);
    const { provider } = record;
    for (const step of ["source", "destination", "expiry", "refund"] as const) {
      const seen: Seen = { source: "finalized", late: provider === "mayan-swift" };
      assertUnknown(recordOf(timelineOf(provider, { ...seen, readAt: { [step]: NOW - 60 } })), "evidence-not-current", step);
      assertUnknown(recordOf(timelineOf(provider, { ...seen, readAt: { [step]: NOW + 3 } })), "evidence-not-current", step);
      // The oldest reading decides how long the answer lasts.
      assert.equal(ask(recordOf(timelineOf(provider, { ...seen, readAt: { [step]: NOW - 30 } }))).staleAt, NOW + 30, step);
    }
  }
});

test("only a final end outlives its readings", () => {
  for (const { provider, seen, step, reason, label } of STORIES) {
    const record = recordOf(timelineOf(provider, seen));
    if (step === "none") assert.deepEqual(ask(record, READ_AT + 86_400), ask(record), `${label} ${reason}`);
    else assertUnknown(record, "evidence-not-current", label, READ_AT + 86_400);
    // A reading from the future is wrong for every transfer.
    assertUnknown(record, "evidence-not-current", label, READ_AT - 3);
  }
});

test("a reading from before the deadline never leads to an offer", () => {
  for (const step of ["source", "destination", "expiry", "refund"] as const) {
    const at = (second: number, now: number) => ask(recordOf(timelineOf("mayan-swift",
      { source: "finalized", late: true, readAt: { source: now, destination: now, expiry: now, refund: now, [step]: second } })), now);
    // The order can still be filled in the second of the deadline itself.
    assert.deepEqual([at(DEADLINE, DEADLINE + 5).step, at(DEADLINE, DEADLINE + 5).reason], ["unknown", "evidence-not-current"], step);
    assert.equal(at(DEADLINE + 1, DEADLINE + 5).step, "offer-recovery", step);
  }
  // Readings slightly ahead of a clock that has not reached the end yet.
  const early = Object.fromEntries(["source", "destination", "expiry", "refund"].map(step => [step, DEADLINE + 1]));
  const record = recordOf(timelineOf("mayan-swift", { source: "finalized", late: true, readAt: early }));
  assertUnknown(record, "evidence-not-current", "clock at the deadline", DEADLINE);
  assert.equal(ask(record, DEADLINE + 1).step, "offer-recovery");
});

test("evidence about another transfer is never used", () => {
  for (const { provider, seen, label } of STORIES) {
    const record = recordOf(timelineOf(provider, seen));
    for (const transferId of ["synthetic-order-2", ORDER.toUpperCase(), `${ORDER} `, "", null, undefined, [ORDER]]) {
      assertUnknown({ ...record, transferId }, "other-transfer", label);
    }
    const other = PROVIDERS.find(known => known !== provider);
    assertUnknown({ ...record, provider: other }, "other-transfer", label);
  }
  // Two missing or empty ids are equal, and that proves nothing.
  const { transferId: _id, ...transfer } = MAYAN_RECOVERABLE.transfer;
  assertUnknown({ ...PROVEN[0], transferId: undefined, timeline: { ...MAYAN_RECOVERABLE, transfer } }, "other-transfer");
  const unnamed = { ...MAYAN_RECOVERABLE, transfer: { ...transfer, transferId: "" } };
  assertUnknown({ ...PROVEN[0], transferId: "", timeline: unnamed }, "other-transfer");
  for (const provider of ["wormhole", "Mayan Swift", "toString", "__proto__", "", null, undefined, ["mayan-swift"]]) {
    assertUnknown({ ...PROVEN[0], provider }, "unsupported-bridge", String(provider));
  }
});

test("a mainnet or a single network is refused", () => {
  const routed = (from: unknown, to: unknown) => ({ ...PROVEN[0], timeline: { ...MAYAN_RECOVERABLE, transfer: {
    ...MAYAN_RECOVERABLE.transfer, sent: { ...SENT, asset: { ...SENT.asset, chain: from } },
    minimumReceived: { ...LEAST, asset: { ...LEAST.asset, chain: to } },
  } } });
  assert.equal(ask(routed("eip155:97", "solana:testnet")).step, "offer-recovery");
  for (const network of ["solana:mainnet", "solana:mainnet-beta", "eip155:1", "eip155:56", "eip155:8453", "eip155:999",
    "solana:devnet ", "toString", "", null, undefined, ["solana:devnet"]]) {
    assertUnknown(routed(network, "eip155:84532"), "not-test-network", `from ${String(network)}`);
    assertUnknown(routed("solana:devnet", network), "not-test-network", `to ${String(network)}`);
  }
  assertUnknown(routed("solana:devnet", "solana:devnet"), "not-test-network");
});

const STEP_WORDS = ["not-seen", "unconfirmed", "confirmed", "finalized", "open", "reached-unconfirmed", "passed", "no-deadline",
  "mismatched", "absent", "unknown", "unavailable", "malformed", "toString", null] as const;

test("a status without proof from its own steps is never shown", () => {
  const keyOf = ({ reason, status }: BridgeTimeline, steps: readonly { readonly status: unknown }[]) =>
    [reason, status, ...steps.map(step => step.status)].join();
  const possible = new Set(EVERY_TIMELINE.map(timeline => keyOf(timeline, timeline.steps)));
  let accepted = 0, refused = 0;
  for (const { provider, seen, label } of STORIES) {
    const timeline = timelineOf(provider, seen);
    for (const position of timeline.steps.keys()) for (const word of STEP_WORDS) {
      const steps = timeline.steps.map((step, at) => at === position ? { ...step, status: word } : step);
      const given = ask({ ...recordOf(timeline), timeline: { ...timeline, steps } });
      if (given.transferStatus === null) { refused++; continue; }
      accepted++;
      // Two final steps under a reason that is not final: support only waits longer.
      if (given.step === "wait" && steps[0].status === "finalized" && steps.slice(1).some(step => step.status === "finalized")) continue;
      assert.ok(possible.has(keyOf(timeline, steps)), `${label}: ${position} ${String(word)}`);
    }
    // The words of one timeline never prove the reason or the status of another.
    for (const other of STORIES) {
      if (other.status !== timeline.status) {
        assertUnknown({ ...recordOf(timeline), timeline: { ...timeline, status: other.status } }, "evidence-unclear", label);
      }
    }
  }
  assert.equal(accepted + refused, 23 * 4 * STEP_WORDS.length);
  assert.ok(accepted > 23 * 4 && refused > accepted, `${accepted} accepted, ${refused} refused`);
  const timeline = MAYAN_RECOVERABLE;
  const [source, destination, expiry, refund] = timeline.steps;
  for (const steps of [[], [source, destination, expiry], [...timeline.steps, refund], [destination, source, expiry, refund],
    { 0: source, 1: destination, 2: expiry, 3: refund }, null]) {
    assertUnknown({ ...PROVEN[0], timeline: { ...timeline, steps } }, "evidence-unclear");
  }
  for (const reason of ["evidence-missing", "evidence-unclear", "toString", "", null, undefined]) {
    assertUnknown({ ...PROVEN[0], timeline: { ...timeline, reason } }, "evidence-unclear", String(reason));
  }
  for (const observedAt of ["2026-02-30T00:00:00Z", "2026-12-23", "", READ_AT, null, undefined]) {
    const steps = [source, { ...destination, evidence: { ...destination.evidence, observedAt } }, expiry, refund];
    assertUnknown({ ...PROVEN[0], timeline: { ...timeline, steps } }, "evidence-unclear", String(observedAt));
  }
});

test("a time limit that does not fit the bridge is unknown", () => {
  const withDeadline = (timeline: BridgeTimeline, deadline: unknown) =>
    ({ ...recordOf(timeline), timeline: { ...timeline, transfer: { ...timeline.transfer, deadline } } });
  for (const deadline of [null, undefined, DEADLINE, String(DEADLINE)]) {
    assertUnknown(withDeadline(MAYAN_RECOVERABLE, deadline), "evidence-unclear", String(deadline));
  }
  for (const deadline of [BigInt(DEADLINE), undefined, 0]) {
    assertUnknown(withDeadline(DLN_RECOVERABLE, deadline), "evidence-unclear", String(deadline));
  }
  // The words of one bridge under the name of the other.
  const swapped = (timeline: BridgeTimeline, provider: BridgeProvider) =>
    ({ ...recordOf(timeline), provider, timeline: { ...timeline, transfer: { ...timeline.transfer, provider } } });
  assertUnknown(swapped(MAYAN_RECOVERABLE, "debridge-dln"), "evidence-unclear");
  assertUnknown(swapped(DLN_RECOVERABLE, "mayan-swift"), "evidence-unclear");
});

test("a clock that is no Unix second gives unknown", () => {
  for (const now of [Number.NaN, Infinity, 0, -1, NOW + 0.5, NOW * 1_000, BigInt(NOW), String(NOW), null, undefined, new Date(NOW * 1_000)]) {
    assert.equal(escrowRecoveryNextStep(PROVEN[0], now as number).reason, "invalid-clock", String(now));
  }
});

test("input code never runs, and nothing is inherited", () => {
  const trap = (): never => assert.fail("input code ran");
  const hostile = new Proxy({}, { get: trap, ownKeys: trap, getPrototypeOf: trap, getOwnPropertyDescriptor: trap, has: trap });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  for (const value of [undefined, null, 0, 1n, "wait", [], () => PROVEN[0], hostile, revoked.proxy, Object.create(PROVEN[0])]) {
    assert.equal(ask(value).step, "unknown");
  }
  /** Every own field of a plain value, at any depth, as the path to it. */
  const pathsOf = (value: unknown, path: readonly string[] = []): (readonly string[])[] =>
    value === null || typeof value !== "object" ? [] : Object.keys(value).flatMap(key =>
      [[...path, key], ...pathsOf((value as Record<string, unknown>)[key], [...path, key])]);
  const USED = ["provider", "transferId", "recipient", "escrow", "timeline.status", "timeline.reason", "timeline.transfer.provider",
    "timeline.transfer.transferId", "timeline.transfer.deadline", "timeline.transfer.sent.asset.chain",
    "timeline.transfer.minimumReceived.asset.chain",
    ...[0, 1, 2, 3].flatMap(at => ["step", "status", "evidence.observedAt"].map(name => `timeline.steps.${at}.${name}`))];
  for (const record of PROVEN) for (const plant of [{ get: trap, enumerable: true }, { value: hostile }]) {
    for (const path of pathsOf(record)) {
      const copy = structuredClone(record) as unknown as Record<string, unknown>;
      const parent = path.slice(0, -1).reduce((part, key) => part[key] as Record<string, unknown>, copy);
      Object.defineProperty(parent, path.at(-1)!, plant);
      const name = path.join("."), given = ask(copy);
      // A used field, or an object that holds one, gives unknown. Any other field changes nothing.
      if (USED.some(used => used === name || used.startsWith(`${name}.`))) assert.equal(given.step, "unknown", name);
      else assert.deepEqual(given, ask(record), name);
    }
  }
  const planted = { escrow: "user-recoverable", recipient: "user", value: "user-recoverable" };
  const { escrow: _escrow, ...withoutEscrow } = PROVEN[0];
  // Built before the planting, because a planted `value` also breaks defineProperty with a getter.
  const withGetter = Object.defineProperty({ ...PROVEN[0] }, "escrow", { get: trap, enumerable: true });
  try {
    for (const [key, value] of Object.entries(planted)) Object.defineProperty(Object.prototype, key, { value, configurable: true });
    const reasons = [withoutEscrow, withGetter].map(record => ask(record).reason);
    assert.deepEqual(reasons, ["escrow-not-proven", "escrow-not-proven"]);
  } finally {
    for (const key of Object.keys(planted)) Reflect.deleteProperty(Object.prototype, key);
  }
});

test("the next step never contradicts the bridge summary of that transfer", () => {
  for (const { provider, seen, step, label } of STORIES) {
    const timeline = timelineOf(provider, seen);
    const summarized = summarizeBridgeRecovery({ bridge: provider, status: timeline.status, sourceNetwork: "solana:devnet",
      destinationNetwork: "eip155:84532", recipient: "user", escrow: "user-recoverable" });
    assert.ok(summarized.status === "summarized");
    const { recovery } = summarized.summary;
    if (step === "offer-recovery") assert.equal(recovery, "recoverable", label);
    if (step === "none") assert.ok(recovery === "delivered" || recovery === "recovered", label);
    if (recovery !== "recoverable") assert.notEqual(step, "offer-recovery", label);
  }
});

test("every text fits a case note, and holds no id, account or amount", () => {
  const records = [...STORIES.map(({ provider, seen }) => recordOf(timelineOf(provider, seen))),
    ...PROVEN.map(record => ({ ...record, escrow: "unknown" })), { ...PROVEN[0], escrow: "bark" }, { ...PROVEN[0], recipient: "unknown" },
    { ...PROVEN[0], provider: "wormhole" }, { ...PROVEN[0], transferId: "synthetic-order-2" }, { ...PROVEN[0], timeline: { ...MAYAN_RECOVERABLE, steps: [] } }];
  const given = [...records.map(record => ask(record)), ask(PROVEN[0], 0), ask(PROVEN[0], READ_AT + 60),
    ask({ ...PROVEN[0], timeline: { ...MAYAN_RECOVERABLE, transfer: { ...MAYAN_RECOVERABLE.transfer, sent: null } } })];
  assert.equal(new Set(given.map(({ reason }) => reason)).size, 18, "every reason is covered");
  for (const view of given) {
    // The journal refuses text that looks like a recovery phrase, so every wording has to pass.
    assert.doesNotThrow(() => assertNoSecrets(view), view.text);
    const shown = JSON.stringify(view);
    for (const part of [ORDER, SENDER, RECIPIENT, "5000001", "4999001", "wormhole"]) assert.ok(!shown.includes(part), view.text);
    const repository = inMemoryCaseRepository(clock);
    repository.append(opening, 0);
    const record = repository.append({ ...baseEntry, id: "entry-note", type: "note", text: view.text }, 1);
    assert.deepEqual([record.status, record.paymentInstructions, record.compensations], ["open", [], []]);
  }
});

test("the result is frozen advice, and the module has no way to move funds", () => {
  const before = structuredClone(PROVEN[0]);
  const given = ask(PROVEN[0]);
  assert.ok(Object.isFrozen(given) && Object.isFrozen(ask(null)));
  assert.deepEqual(PROVEN[0], before);
  assert.deepEqual(JSON.parse(JSON.stringify(given)), given);
  assert.ok(Object.values(given).every(value => value === null || typeof value === "string" || typeof value === "number"));

  assert.deepEqual(Object.keys(nextStepModule), ["escrowRecoveryNextStep"]);
  const built = readFileSync(new URL("../src/escrow-recovery-next-step.js", import.meta.url), "utf8");
  assert.deepEqual(ts.preProcessFile(built).importedFiles.map(file => file.fileName),
    ["node:util/types", "./b2-states.js", "./bridge-recovery-case.js", "./validate.js"]);
  assert.doesNotMatch(built, /\bfetch\b|process\.|\bimport\(|Date\.now/);
});
