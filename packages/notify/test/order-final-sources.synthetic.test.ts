import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  NOTIFICATION_CATEGORIES, NotificationEngine, ORDER_ALERT_COPY, latestOrderAlerts, orderAttemptClosableEvent,
  orderOutcomeUnknownEvent, type NotificationEvent, type OrderNotificationEvent, type OrderOwnerBinding,
} from "../src/index.js";
import {
  ORDER_ALERT_TEST_LABEL, ORDER_FINAL_ALERT_COPY, ORDER_FINAL_ALERT_KINDS, latestOrderAlertsWithFinal, orderAlertText,
  orderFinalEvent, type OrderAlertEvent, type OrderFinalAlertSource,
} from "../src/order-final-sources.js";

// The real execution state machine, loaded from its build: @bark/notify takes no package dependency on it.
interface Reconciler {
  register(input: { requestId: string; principal?: string; lastValidBlockHeight: bigint; now?: number }): OrderFinalAlertSource;
  markSigned(requestId: string, signature: string, now: number): OrderFinalAlertSource;
  markSubmitted(requestId: string, now: number): OrderFinalAlertSource;
  markRejected(requestId: string, reason: unknown, now: number): OrderFinalAlertSource;
  applyChainStatus(requestId: string, status: unknown, height: bigint, now: number): OrderFinalAlertSource;
  expireStale(height: bigint, now: number): OrderFinalAlertSource[];
  get(requestId: string): OrderFinalAlertSource | null;
}
const execution = await import(new URL("../../../execution/dist/src/order-state.js", import.meta.url).href) as {
  OrderReconciler: new (options?: { persister?: unknown }) => Reconciler;
};

const T = 1_765_000_000_000;
const HEIGHT = 500n;
const REVERT = { InstructionError: [0, { Custom: 6001 }] };
const owner = (requestId: string, overrides: Partial<OrderOwnerBinding> = {}): OrderOwnerBinding =>
  ({ synthetic: true, requestId, principal: "key-a", ownerId: "user-a", ...overrides });
const finalized = (err: unknown) => ({ slot: 4242, err, confirmationStatus: "finalized" });
const confirmed = (err: unknown) => ({ slot: 4100, err, confirmationStatus: "confirmed" });

/** Quoted, signed and sent: history steps 0 to 2. */
function sentOrder(reconciler: Reconciler, requestId: string, principal: string | null = "key-a"): void {
  reconciler.register({ requestId, ...(principal === null ? {} : { principal }), lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markSigned(requestId, "sig-" + requestId, T + 1000);
  reconciler.markSubmitted(requestId, T + 2000);
}

/** Sent, then a null status before its height passed: held at step 3. */
function heldOrder(reconciler: Reconciler, requestId: string): OrderFinalAlertSource {
  sentOrder(reconciler, requestId);
  return reconciler.applyChainStatus(requestId, null, HEIGHT - 100n, T + 3999);
}

/** An order store kept in memory. Two reconcilers on one store model a process restart. */
function memoryStore(rows: readonly Record<string, unknown>[] = []) {
  let kept = rows.map(row => structuredClone(row));
  return {
    complete: true,
    all: () => kept.map(row => structuredClone(row)),
    save(record: { requestId: string }) {
      kept = [...kept.filter(row => row.requestId !== record.requestId), structuredClone(record)];
    },
  };
}

/** A stored order released by the B2 absence proofs, as reconcileAbsence writes it. */
function releasedRow(): Record<string, unknown> {
  return {
    requestId: "order-r", principal: "key-a", state: "rejected",
    recoveryTerms: { payer: "payer-fixture", destination: "destination-fixture", startSlot: 100, remainingQuantity: "5",
      synthetic: true, profile: "test" },
    absence: { slot: 200, blockHeight: "501", historyFromSlot: 90 },
    signature: "sig-order-r", slot: null, error: null, lastValidBlockHeight: HEIGHT, createdAt: T, updatedAt: T + 9000,
    history: [
      { state: "quoted", at: T }, { state: "signed", at: T + 1000 }, { state: "submitted", at: T + 2000 },
      { state: "unknown-pending-reconciliation", at: T + 3000, note: "Outcome unknown. Don't retry." },
      { state: "rejected", at: T + 9500, note: "Finalized reconciliation found no execution." },
    ],
  };
}

/** The SPEC D6 identity, computed here apart from both adapter modules. */
function expectedId(requestId: string, kind: string, signature: string, step: number): string {
  const parts = [requestId, kind, signature, String(step)];
  return "orders:" + createHash("sha256").update(parts.map(part => part.length + ":" + part).join("")).digest("hex");
}

test("O1 #1: a finalized landing gives exactly one O1 for the bound owner", () => {
  const reconciler = new execution.OrderReconciler();
  sentOrder(reconciler, "order-a");
  const landed = reconciler.applyChainStatus("order-a", finalized(null), HEIGHT - 10n, T + 5999);
  assert.equal(landed.state, "landed");
  const alert = orderFinalEvent(landed, owner("order-a"));
  assert.deepEqual(alert, {
    synthetic: true, eventId: expectedId("order-a", "order-finalized", "sig-order-a", 3), category: "orders",
    kind: "order-finalized", subjectId: "order-a", recipientIds: ["user-a"], observedAt: Math.floor((T + 5999) / 1000), step: 3,
  });
  assert(alert && Object.isFrozen(alert) && Object.isFrozen(alert.recipientIds));
  // O3 uses the same identity rule, so one replay store can hold all order kinds alike.
  const held = heldOrder(reconciler, "order-h");
  assert.equal(orderOutcomeUnknownEvent(held, owner("order-h"), HEIGHT + 1n)?.eventId,
    expectedId("order-h", "order-outcome-unknown", "sig-order-h", 3));
  // Exactly one: the record read twice gives one alert, in a single thread.
  const reread = orderFinalEvent(reconciler.get("order-a")!, owner("order-a"));
  assert.deepEqual(latestOrderAlertsWithFinal([alert, reread!]), [
    { ownerId: "user-a", requestId: "order-a", current: alert, superseded: [] },
  ]);
});

test("O1 #2: a confirmed or processed status alone gives no alert", () => {
  const reconciler = new execution.OrderReconciler();
  sentOrder(reconciler, "order-c");
  const pending = reconciler.applyChainStatus("order-c", confirmed(null), HEIGHT, T + 4000);
  assert.equal(pending.state, "pending");
  assert.equal(pending.history.at(-1)?.note, "confirmed, awaiting finality");
  assert.equal(orderFinalEvent(pending, owner("order-c")), null);
  sentOrder(reconciler, "order-p");
  const processed = reconciler.applyChainStatus("order-p", { slot: 4000, err: null, confirmationStatus: "processed" }, HEIGHT, T + 4000);
  assert.equal(processed.state, "pending");
  assert.equal(orderFinalEvent(processed, owner("order-p")), null);
  // The state decides, never the note: a pending record with the landed note is still pending.
  const lastStep = pending.history.at(-1)!;
  const relabelled = { ...pending, history: [...pending.history.slice(0, -1), { ...lastStep, note: "confirmed at slot 4100" }] };
  assert.equal(orderFinalEvent(relabelled, owner("order-c")), null);

  // No other state is final: quoted, signed, sent, held, refused, expired or released.
  reconciler.register({ requestId: "order-q", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.register({ requestId: "order-s", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markSigned("order-s", "sig-order-s", T + 1000);
  sentOrder(reconciler, "order-u");
  heldOrder(reconciler, "order-n");
  reconciler.register({ requestId: "order-d", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markRejected("order-d", "declined", T + 1000);
  const ids = ["order-q", "order-s", "order-u", "order-n", "order-d"];
  assert.deepEqual(ids.map(id => reconciler.get(id)!.state),
    ["quoted", "signed", "submitted", "unknown-pending-reconciliation", "rejected"]);
  for (const id of ids) assert.equal(orderFinalEvent(reconciler.get(id)!, owner(id)), null, id);
  reconciler.expireStale(HEIGHT + 1_000_000n, T + 60_000);
  assert.equal(reconciler.get("order-q")!.state, "expired");
  for (const id of [...ids, "order-c", "order-p"]) assert.equal(orderFinalEvent(reconciler.get(id)!, owner(id)), null, id);
  const released = new execution.OrderReconciler({ persister: memoryStore([releasedRow()]) }).get("order-r")!;
  assert.equal(released.state, "reconciled-absent");
  assert.equal(orderFinalEvent(released, owner("order-r")), null, "an absence release is not final on chain");
});

test("O1 #3: confirmed, then finalized for the same signature, gives O1", () => {
  const reconciler = new execution.OrderReconciler();
  sentOrder(reconciler, "order-a");
  assert.equal(orderFinalEvent(reconciler.applyChainStatus("order-a", confirmed(null), HEIGHT, T + 4000), owner("order-a")), null);
  const landed = reconciler.applyChainStatus("order-a", finalized(null), HEIGHT, T + 6000);
  assert.deepEqual(landed.history.map(step => step.state), ["quoted", "signed", "submitted", "pending", "landed"]);
  const alert = orderFinalEvent(landed, owner("order-a"));
  assert.deepEqual(alert && [alert.kind, alert.step, alert.observedAt], ["order-finalized", 4, Math.floor((T + 6000) / 1000)]);
  // A later status for a landed order changes nothing. The alert stays the same.
  assert.deepEqual(orderFinalEvent(reconciler.applyChainStatus("order-a", finalized(null), HEIGHT, T + 9000), owner("order-a")), alert);
  // A revert seen at confirmed, whose transaction then lands finalized, never gave O2.
  sentOrder(reconciler, "order-f");
  const revertSeen = reconciler.applyChainStatus("order-f", confirmed(REVERT), HEIGHT, T + 4000);
  assert.equal(revertSeen.state, "pending");
  assert.equal(orderFinalEvent(revertSeen, owner("order-f")), null);
  const landedAfter = orderFinalEvent(reconciler.applyChainStatus("order-f", finalized(null), HEIGHT, T + 6000), owner("order-f"));
  assert.equal(landedAfter?.kind, "order-finalized");
});

test("O1 #4: replay and a process restart give no second O1", () => {
  const store = memoryStore();
  const first = new execution.OrderReconciler({ persister: store });
  sentOrder(first, "order-a");
  const alert = orderFinalEvent(first.applyChainStatus("order-a", finalized(null), HEIGHT, T + 5000), owner("order-a"));
  assert(alert);
  const replayed = orderFinalEvent(first.get("order-a")!, owner("order-a"));
  const restarted = new execution.OrderReconciler({ persister: store });
  const afterRestart = orderFinalEvent(restarted.get("order-a")!, owner("order-a"));
  assert.deepEqual(replayed, alert);
  assert.deepEqual(afterRestart, alert);
  // The event ID is the replay identity, so the three reads are one alert.
  assert.deepEqual(latestOrderAlertsWithFinal([alert, replayed!, afterRestart!]), [
    { ownerId: "user-a", requestId: "order-a", current: alert, superseded: [] },
  ]);
  // A status polled again after the restart changes nothing either.
  assert.deepEqual(orderFinalEvent(restarted.applyChainStatus("order-a", finalized(null), HEIGHT, T + 9000), owner("order-a")), alert);
});

test("O2 #1: a finalized revert gives O2 and no O1", () => {
  const reconciler = new execution.OrderReconciler();
  sentOrder(reconciler, "order-b");
  const failed = reconciler.applyChainStatus("order-b", finalized(REVERT), HEIGHT, T + 5000);
  assert.equal(failed.state, "failed");
  assert.deepEqual(orderFinalEvent(failed, owner("order-b")), {
    synthetic: true, eventId: expectedId("order-b", "order-reverted", "sig-order-b", 3), category: "orders",
    kind: "order-reverted", subjectId: "order-b", recipientIds: ["user-a"], observedAt: T / 1000 + 5, step: 3,
  });
  // A revert seen first at confirmed gives nothing. The finalized revert then gives O2.
  sentOrder(reconciler, "order-c");
  assert.equal(orderFinalEvent(reconciler.applyChainStatus("order-c", confirmed(REVERT), HEIGHT, T + 4000), owner("order-c")), null);
  const later = orderFinalEvent(reconciler.applyChainStatus("order-c", finalized(REVERT), HEIGHT, T + 7000), owner("order-c"));
  assert.deepEqual(later && [later.kind, later.step], ["order-reverted", 4]);
});

test("O1 #5 and O2 #2: fixed copy with the devnet label, and no amount or token name", () => {
  const reconciler = new execution.OrderReconciler();
  sentOrder(reconciler, "order-a");
  sentOrder(reconciler, "order-b");
  const landed = reconciler.applyChainStatus("order-a", finalized(null), HEIGHT, T + 5000);
  const failed = reconciler.applyChainStatus("order-b", finalized(REVERT), HEIGHT, T + 5000);
  // A host record may carry more than the order state. None of it reaches an alert.
  const extra = { tokenName: "Fixture Dog", tokenSymbol: "FXDOG", amount: 123456789n, quoteCost: "987654321",
    recoveryTerms: { payer: "payer-fixture", destination: "destination-fixture", startSlot: 100, remainingQuantity: "77" } };
  const o1 = orderFinalEvent({ ...landed, ...extra } as OrderFinalAlertSource, owner("order-a"));
  const o2 = orderFinalEvent({ ...failed, ...extra } as OrderFinalAlertSource, owner("order-b"));
  assert(o1 && o2);
  assert.deepEqual(o1, orderFinalEvent(landed, owner("order-a")));
  const sources = ["Fixture Dog", "FXDOG", "123456789", "987654321", "payer-fixture", "destination-fixture", "sig-order",
    "4242", "6001", "InstructionError"];
  for (const alert of [o1, o2]) {
    const fields = JSON.stringify({ ...alert, eventId: "" });
    for (const source of sources) assert(!fields.includes(source), source);
  }
  const o1Text = orderAlertText(o1);
  const o2Text = orderAlertText(o2);
  assert.deepEqual(o1Text, {
    title: "Transaction finalized",
    body: "Your transaction is finalized on chain. Open the order to see the result.",
    label: "Devnet test. Not real funds.", href: "/orders/order-a",
  });
  assert.deepEqual(o2Text, {
    title: "Transaction failed on chain",
    body: "Your transaction is finalized on chain, but it failed. The trade did not happen. Network costs may still apply. " +
      "Open the order for details.",
    label: "Devnet test. Not real funds.", href: "/orders/order-b",
  });
  for (const text of [o1Text, o2Text]) {
    assert(text && Object.isFrozen(text));
    const shown = text.title + " " + text.body + " " + text.label;
    assert.doesNotMatch(shown, /\d/, "no number from the record");
    for (const source of sources) assert(!shown.includes(source), source);
  }

  // Every order kind carries the label. O3 and O4 keep their own fixed copy.
  const unknown = orderOutcomeUnknownEvent(heldOrder(reconciler, "order-h"), owner("order-h"), HEIGHT + 1n)!;
  const closable = orderAttemptClosableEvent(new execution.OrderReconciler({ persister: memoryStore([releasedRow()]) })
    .get("order-r")!, owner("order-r"))!;
  assert.deepEqual(orderAlertText(unknown), { ...ORDER_ALERT_COPY["order-outcome-unknown"], label: ORDER_ALERT_TEST_LABEL,
    href: "/orders/order-h" });
  assert.deepEqual(orderAlertText(closable), { ...ORDER_ALERT_COPY["order-attempt-closable"], label: ORDER_ALERT_TEST_LABEL,
    href: "/orders/order-r" });
  assert.equal(ORDER_ALERT_TEST_LABEL, "Devnet test. Not real funds.");
  assert.deepEqual(ORDER_FINAL_ALERT_KINDS, ["order-finalized", "order-reverted"]);
  assert(Object.isFrozen(ORDER_FINAL_ALERT_KINDS) && Object.isFrozen(ORDER_FINAL_ALERT_COPY) &&
    Object.isFrozen(ORDER_FINAL_ALERT_COPY["order-finalized"]) && Object.isFrozen(ORDER_FINAL_ALERT_COPY["order-reverted"]));
  // The only action is the order-view link (SPEC H4). A malformed alert renders nothing.
  for (const forged of [{ ...o1, subjectId: "../admin" }, { ...o1, kind: "order-triggered" }, { ...o1, eventId: "orders:x" },
    { ...o1, recipientIds: ["user-a", "user-b"] }, null]) {
    assert.equal(orderAlertText(forged as unknown as OrderAlertEvent), null);
  }
});

test("O1 supersedes O3, and a final outcome replaces a contradicted O4", () => {
  const reconciler = new execution.OrderReconciler();
  const held = heldOrder(reconciler, "order-a");
  const unknown = orderOutcomeUnknownEvent(held, owner("order-a"), HEIGHT + 1n)!;
  assert.equal(orderFinalEvent(held, owner("order-a")), null, "a hold is never final");
  const final = orderFinalEvent(reconciler.applyChainStatus("order-a", finalized(null), HEIGHT + 1n, T + 8000), owner("order-a"))!;
  assert.deepEqual([unknown.step, final.step], [3, 4]);
  for (const input of [[unknown, final], [final, unknown], [final, unknown, final, unknown]]) {
    assert.deepEqual(latestOrderAlertsWithFinal(input), [
      { ownerId: "user-a", requestId: "order-a", current: final, superseded: [unknown] },
    ]);
  }
  // The step decides, not the clock. An O3 stamped later than O1 still gives way.
  const lateClock = { ...unknown, observedAt: final.observedAt + 600 };
  assert.deepEqual(latestOrderAlertsWithFinal([lateClock, final]).map(thread => thread.current), [final]);

  // When a chain status contradicts a release, O4 is withdrawn and the finalized landing then wins.
  const contradicted = new execution.OrderReconciler({ persister: memoryStore([releasedRow()]) });
  const released = contradicted.get("order-r")!;
  const closable = orderAttemptClosableEvent(released, owner("order-r"))!;
  const firstHold = orderOutcomeUnknownEvent({ ...released, state: "unknown-pending-reconciliation",
    history: released.history.slice(0, 4) }, owner("order-r"), HEIGHT + 1n)!;
  const seen = contradicted.applyChainStatus("order-r", confirmed(null), 0n, T + 20_000);
  assert.equal(seen.state, "pending");
  assert.equal(orderFinalEvent(seen, owner("order-r")), null, "confirmed is not final, even for an incident");
  const landed = orderFinalEvent(contradicted.applyChainStatus("order-r", finalized(null), 0n, T + 30_000), owner("order-r"))!;
  assert.deepEqual([landed.kind, landed.step], ["order-finalized", 6]);
  assert.deepEqual(latestOrderAlertsWithFinal([closable, landed, firstHold]), [
    { ownerId: "user-a", requestId: "order-r", current: landed, superseded: [closable, firstHold] },
  ]);
  // A finalized revert recorded in the contradiction step itself gives O2 over O4.
  const reverted = new execution.OrderReconciler({ persister: memoryStore([releasedRow()]) })
    .applyChainStatus("order-r", finalized(REVERT), 0n, T + 20_000);
  assert.equal(reverted.state, "failed");
  const o2 = orderFinalEvent(reverted, owner("order-r"))!;
  assert.deepEqual([o2.kind, o2.step], ["order-reverted", 5]);
  assert.deepEqual(latestOrderAlertsWithFinal([o2, closable]), [
    { ownerId: "user-a", requestId: "order-r", current: o2, superseded: [closable] },
  ]);
});

test("dedupe refuses conflicting final outcomes and forged alerts", () => {
  const reconciler = new execution.OrderReconciler();
  const unknown = orderOutcomeUnknownEvent(heldOrder(reconciler, "order-a"), owner("order-a"), HEIGHT + 1n)!;
  const final = orderFinalEvent(reconciler.applyChainStatus("order-a", finalized(null), HEIGHT + 1n, T + 8000), owner("order-a"))!;
  // An order ends once. Two outcomes, an alert after the outcome, or one at its step all conflict.
  const twin = (kind: string, step: number) => ({ ...(kind.startsWith("order-outcome") ? unknown : final), kind, step,
    eventId: expectedId("order-a", kind, "sig-order-a", step) }) as OrderAlertEvent;
  for (const input of [[final, twin("order-reverted", 4)], [final, twin("order-finalized", 7)],
    [final, twin("order-outcome-unknown", 5)], [final, twin("order-outcome-unknown", 4)], [unknown, twin("order-attempt-closable", 9), final]]) {
    assert.throws(() => latestOrderAlertsWithFinal(input), /Conflicting final order outcome/);
  }
  // One event ID with other content conflicts.
  assert.throws(() => latestOrderAlertsWithFinal([final, { ...final, observedAt: final.observedAt + 1 }]),
    /Conflicting order notification identity/);
  assert.throws(() => latestOrderAlertsWithFinal([final, { ...final, recipientIds: ["user-b"] }]),
    /Conflicting order notification identity/);
  // A malformed alert is refused, never dropped.
  const invalid: unknown[] = [
    { ...final, kind: "order-triggered" }, { ...final, eventId: "orders:abc" }, { ...final, eventId: final.eventId.toUpperCase() },
    { ...final, category: "claims" }, { ...final, synthetic: false }, { ...final, recipientIds: [] },
    { ...final, recipientIds: ["user-a", "user-b"] }, { ...final, step: -1 }, { ...final, step: 1.5 },
    { ...final, observedAt: -1 }, { ...final, subjectId: "order a" }, null, "orders",
  ];
  for (const forged of invalid) {
    assert.throws(() => latestOrderAlertsWithFinal([final, forged as OrderAlertEvent]), /Invalid order notification event/);
  }
  assert.throws(() => latestOrderAlertsWithFinal("x" as unknown as OrderAlertEvent[]), /Invalid order notification event/);
  // Two orders never mute each other.
  const other = orderOutcomeUnknownEvent(heldOrder(reconciler, "order-b"), owner("order-b"), HEIGHT + 1n)!;
  const threads = latestOrderAlertsWithFinal([other, final, unknown, other]);
  assert.deepEqual(threads.map(thread => [thread.requestId, thread.current.kind, thread.superseded.length]),
    [["order-a", "order-finalized", 1], ["order-b", "order-outcome-unknown", 0]]);
  assert(Object.isFrozen(threads) && Object.isFrozen(threads[0]) && Object.isFrozen(threads[0].superseded));
  assert.deepEqual(latestOrderAlertsWithFinal([]), []);
  // One implementation serves both merges, and the open-order merge still takes only O3 and O4.
  assert.throws(() => latestOrderAlerts([final as unknown as OrderNotificationEvent]), /Invalid order notification event/);
});

test("O1 and O2 go only to the bound owner, and doubtful records give nothing", () => {
  const reconciler = new execution.OrderReconciler();
  sentOrder(reconciler, "order-a");
  sentOrder(reconciler, "order-b");
  const landed = reconciler.applyChainStatus("order-a", finalized(null), HEIGHT, T + 5000);
  const failed = reconciler.applyChainStatus("order-b", finalized(REVERT), HEIGHT, T + 5000);
  const expected = orderFinalEvent(landed, owner("order-a"));
  assert(expected);
  // Nobody, for a binding to another order or key, a non-host binding or a bad owner ID.
  for (const binding of [owner("order-b"), owner("order-a", { principal: "key-b" }), owner("order-a", { principal: "" }),
    { ...owner("order-a"), synthetic: false }, owner("order-a", { ownerId: "" }), owner("order-a", { ownerId: "user a" }),
    null, undefined]) {
    assert.equal(orderFinalEvent(landed, binding as OrderOwnerBinding), null);
  }
  // Extra audience fields on a binding are ignored. The record's wallet facts are no audience either.
  const widened = { ...owner("order-a"), recipientIds: ["user-b", "user-c"] } as OrderOwnerBinding;
  assert.deepEqual(orderFinalEvent(landed, widened), expected);
  const otherPayer = { ...landed, recoveryTerms: { startSlot: 100, payer: "payer-other" } } as OrderFinalAlertSource;
  assert.deepEqual(orderFinalEvent(otherPayer, owner("order-a")), expected);
  // Nobody can read an order bound to no key, so there is no owner to tell.
  sentOrder(reconciler, "order-n", null);
  const unbound = reconciler.applyChainStatus("order-n", finalized(null), HEIGHT, T + 5000);
  assert.deepEqual([unbound.state, unbound.principal], ["landed", null]);
  assert.equal(orderFinalEvent(unbound, owner("order-n")), null);

  // A record that disagrees with itself is never called final here (SPEC H1).
  const lastStep = landed.history.at(-1)!;
  const forged = (patch: Record<string, unknown>) => ({ ...landed, ...patch }) as OrderFinalAlertSource;
  const forgedFailed = (patch: Record<string, unknown>) => ({ ...failed, ...patch }) as OrderFinalAlertSource;
  const withLast = (patch: Record<string, unknown>) => [...landed.history.slice(0, -1), { ...lastStep, ...patch }];
  for (const [name, record] of [
    ["no signature", forged({ signature: null })],
    ["empty signature", forged({ signature: "" })],
    ["signature with a space", forged({ signature: "sig a" })],
    ["no slot", forged({ slot: null })],
    ["negative slot", forged({ slot: -1 })],
    ["fractional slot", forged({ slot: 1.5 })],
    ["landed with an error", forged({ error: REVERT })],
    ["landed with no error field", forged({ error: undefined })],
    ["failed with a null error", forgedFailed({ error: null })],
    ["failed with no error field", forgedFailed({ error: undefined })],
    ["a step after the outcome", forged({ history: [...landed.history, { state: "pending", at: T + 9000 }] })],
    ["state landed, last step pending", forged({ history: withLast({ state: "pending" }) })],
    ["empty history", forged({ history: [] })],
    ["history not a list", forged({ history: "landed" })],
    ["step time not an integer", forged({ history: withLast({ at: T + 0.5 }) })],
    ["step time negative", forged({ history: withLast({ at: -1 }) })],
    ["step time past the last date", forged({ history: withLast({ at: 8_640_000_000_000_001 }) })],
    ["state in other case", forged({ state: "Landed", history: withLast({ state: "Landed" }) })],
    ["state named finalized", forged({ state: "finalized", history: withLast({ state: "finalized" }) })],
    ["inherited state name", forged({ state: "constructor", history: withLast({ state: "constructor" }) })],
  ] as const) {
    assert.equal(orderFinalEvent(record, owner("order-a")), null, name);
  }
  assert.equal(orderFinalEvent(forged({ requestId: "order a" }), owner("order a")), null, "request ID not an ID");
  assert.equal(orderFinalEvent(null as unknown as OrderFinalAlertSource, owner("order-a")), null, "no record");
});

test("the engine still refuses order alerts, so nothing is delivered", () => {
  assert(!(NOTIFICATION_CATEGORIES as readonly string[]).includes("orders"));
  const config = { synthetic: true, retentionSeconds: 600, dedupeWindowSeconds: 0, maxEntries: 100 } as const;
  const engine = new NotificationEngine(config);
  for (const category of NOTIFICATION_CATEGORIES) {
    for (const channel of ["in-app", "email", "push", "webhook"] as const) engine.setPreference("user-a", { category, channel, enabled: true });
  }
  const reconciler = new execution.OrderReconciler();
  sentOrder(reconciler, "order-a");
  sentOrder(reconciler, "order-b");
  const o1 = orderFinalEvent(reconciler.applyChainStatus("order-a", finalized(null), HEIGHT, T + 5000), owner("order-a"))!;
  const o2 = orderFinalEvent(reconciler.applyChainStatus("order-b", finalized(REVERT), HEIGHT, T + 5000), owner("order-b"))!;
  const now = o1.observedAt + 1;
  for (const alert of [o1, o2]) {
    assert.throws(() => engine.ingest(alert as unknown as NotificationEvent, now), /Invalid synthetic notification event/);
    assert.throws(() => engine.ingest({ ...alert, kind: "orders" } as unknown as NotificationEvent, now),
      /Invalid synthetic notification event/);
  }
  assert.deepEqual(engine.listInbox("user-a", now), []);
  assert.deepEqual(engine.listOutbox(now), []);
});
