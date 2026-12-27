import test from "node:test";
import assert from "node:assert/strict";
import {
  NOTIFICATION_CATEGORIES, NotificationEngine, ORDER_ALERT_COPY, ORDER_ALERT_KINDS, latestOrderAlerts,
  orderAlertHref, orderAttemptClosableEvent, orderOutcomeUnknownEvent,
  type NotificationEvent, type OrderAlertSource, type OrderNotificationEvent, type OrderOwnerBinding,
} from "../src/index.js";

// The real execution state machine, loaded from its build: @bark/notify takes no package dependency on it.
interface Reconciler {
  register(input: { requestId: string; principal?: string; lastValidBlockHeight: bigint; now?: number }): OrderAlertSource;
  markHandedToWallet(requestId: string, now: number): OrderAlertSource;
  markSigned(requestId: string, signature: string, now: number): OrderAlertSource;
  markSubmitted(requestId: string, now: number): OrderAlertSource;
  markRejected(requestId: string, reason: unknown, now: number): OrderAlertSource;
  applyChainStatus(requestId: string, status: unknown, height: bigint, now: number): OrderAlertSource;
  expireStale(height: bigint, now: number): OrderAlertSource[];
  get(requestId: string): OrderAlertSource | null;
}
const execution = await import(new URL("../../../execution/dist/src/order-state.js", import.meta.url).href) as {
  OrderReconciler: new (options?: { persister?: unknown }) => Reconciler;
};

const T = 1_765_000_000_000;
const HEIGHT = 500n;
const owner = (requestId: string, overrides: Partial<OrderOwnerBinding> = {}): OrderOwnerBinding =>
  ({ synthetic: true, requestId, principal: "key-a", ownerId: "user-a", ...overrides });

/** A held order: signed, sent, then a null status before its height passed. */
function heldOrder(reconciler: Reconciler, requestId: string): OrderAlertSource {
  reconciler.register({ requestId, principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markSigned(requestId, "sig-" + requestId, T + 1000);
  reconciler.markSubmitted(requestId, T + 2000);
  return reconciler.applyChainStatus(requestId, null, HEIGHT - 100n, T + 3999);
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

/** An in-memory persister: the real loader checks the stored row before any read. */
function loaded(rows: readonly Record<string, unknown>[]): Reconciler {
  let kept = rows.map(row => structuredClone(row));
  return new execution.OrderReconciler({ persister: {
    complete: true,
    all: () => kept.map(row => structuredClone(row)),
    save(record: { requestId: string }) {
      kept = [...kept.filter(row => row.requestId !== record.requestId), structuredClone(record)];
    },
  } });
}

test("O3 needs the hold and an observed height past the order's", () => {
  const reconciler = new execution.OrderReconciler();
  const held = heldOrder(reconciler, "order-a");
  assert.equal(held.state, "unknown-pending-reconciliation");
  // A null status before the height passes is normal just after a send, so no alert.
  assert.equal(orderOutcomeUnknownEvent(held, owner("order-a"), HEIGHT - 1n), null);
  assert.equal(orderOutcomeUnknownEvent(held, owner("order-a"), HEIGHT), null);
  assert.equal(orderOutcomeUnknownEvent(held, owner("order-a"), 501 as unknown as bigint), null);
  const alert = orderOutcomeUnknownEvent(held, owner("order-a"), HEIGHT + 1n);
  assert(alert);
  assert.match(alert.eventId, /^orders:[0-9a-f]{64}$/);
  assert.deepEqual({ ...alert, eventId: "" }, {
    synthetic: true, eventId: "", category: "orders", kind: "order-outcome-unknown", subjectId: "order-a",
    recipientIds: ["user-a"], observedAt: Math.floor((T + 3999) / 1000), step: 3,
  });
  // Replay is stable. The same record gives the same event at any later height.
  assert.deepEqual(orderOutcomeUnknownEvent(reconciler.get("order-a")!, owner("order-a"), HEIGHT + 900n), alert);
  // A pending order is not unknown, whatever the height.
  reconciler.register({ requestId: "order-p", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markSigned("order-p", "sig-order-p", T + 1000);
  const pending = reconciler.applyChainStatus("order-p", { slot: 9, err: null, confirmationStatus: "processed" }, HEIGHT + 5n, T + 2000);
  assert.equal(orderOutcomeUnknownEvent(pending, owner("order-p"), HEIGHT + 5n), null);
});

test("O3 for a signed order held by expireStale; spec copy", () => {
  const reconciler = new execution.OrderReconciler();
  reconciler.register({ requestId: "order-s", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markSigned("order-s", "sig-order-s", T + 1000);
  assert.deepEqual(reconciler.expireStale(HEIGHT + 1n, T + 4200), [], "a signed order is held, not expired");
  const alert = orderOutcomeUnknownEvent(reconciler.get("order-s")!, owner("order-s"), HEIGHT + 1n);
  assert.equal(alert?.observedAt, Math.floor((T + 4200) / 1000));
  assert.equal(alert?.step, 2);
  // A late wallet signature adds a step to the same hold: the alert still reports where the hold began.
  reconciler.register({ requestId: "order-w", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markHandedToWallet("order-w", T + 500);
  reconciler.expireStale(HEIGHT + 1n, T + 6000);
  const before = orderOutcomeUnknownEvent(reconciler.get("order-w")!, owner("order-w"), HEIGHT + 1n)!;
  const late = reconciler.markSigned("order-w", "sig-order-w", T + 7000);
  assert.deepEqual(late.history.map(step => step.state).slice(2), ["unknown-pending-reconciliation", "unknown-pending-reconciliation"]);
  const after = orderOutcomeUnknownEvent(late, owner("order-w"), HEIGHT + 1n)!;
  assert.deepEqual([before.step, before.observedAt, after.step, after.observedAt], [2, T / 1000 + 6, 2, T / 1000 + 6]);
  assert.equal(latestOrderAlerts([before, after]).length, 1, "one order, one thread");
  assert.deepEqual(ORDER_ALERT_KINDS, ["order-outcome-unknown", "order-attempt-closable"]);
  assert.deepEqual(ORDER_ALERT_COPY["order-outcome-unknown"], {
    title: "Outcome unknown. Don't retry.",
    body: "We cannot yet tell whether your transaction landed. Do not place it again. We keep checking. Open the order for its status.",
  });
  assert.deepEqual(ORDER_ALERT_COPY["order-attempt-closable"], {
    title: "Earlier order can be closed",
    body: "Your earlier order can no longer land, and it did not execute. You can close it. A new order needs your fresh confirmation.",
  });
  assert(Object.isFrozen(ORDER_ALERT_COPY) && Object.isFrozen(ORDER_ALERT_COPY["order-outcome-unknown"]));
  for (const { title, body } of Object.values(ORDER_ALERT_COPY)) assert.doesNotMatch(title + body, /\d/, "no inserted numbers");
});

test("owner-only audience: the bound owner of this order and key", () => {
  const reconciler = new execution.OrderReconciler();
  const held = heldOrder(reconciler, "order-a");
  const above = HEIGHT + 1n;
  assert.deepEqual(orderOutcomeUnknownEvent(held, owner("order-a"), above)?.recipientIds, ["user-a"]);
  // Nobody, for a binding to another order or key, a non-host binding or a bad owner id.
  for (const binding of [owner("order-b"), owner("order-a", { principal: "key-b" }), owner("order-a", { principal: "" }),
    { ...owner("order-a"), synthetic: false }, owner("order-a", { ownerId: "" }), owner("order-a", { ownerId: "user a" }),
    null, undefined]) {
    assert.equal(orderOutcomeUnknownEvent(held, binding as OrderOwnerBinding, above), null);
  }
  // Nobody can read an order bound to no key, so there is no owner to tell.
  reconciler.register({ requestId: "order-n", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markSigned("order-n", "sig-order-n", T + 1000);
  reconciler.expireStale(above, T + 2000);
  const unbound = reconciler.get("order-n")!;
  assert.equal(unbound.principal, null);
  assert.equal(orderOutcomeUnknownEvent(unbound, owner("order-n"), above), null);
  // Extra audience fields on a binding are ignored: no recipient list is taken.
  const widened = { ...owner("order-a"), recipientIds: ["user-b", "user-c"] } as OrderOwnerBinding;
  assert.deepEqual(orderOutcomeUnknownEvent(held, widened, above)?.recipientIds, ["user-a"]);
  // The record's wallet facts are not an audience: a different payer changes nothing.
  const released = loaded([releasedRow()]).get("order-r")!;
  const otherPayer = { ...released, recoveryTerms: { startSlot: 100, payer: "payer-other" } } as OrderAlertSource;
  assert.deepEqual(orderAttemptClosableEvent(otherPayer, owner("order-r")), orderAttemptClosableEvent(released, owner("order-r")));
  assert.equal(orderAttemptClosableEvent(released, owner("order-r", { ownerId: "user-b", principal: "key-b" })), null);
});

test("O4 is never emitted on expiry alone", () => {
  const reconciler = new execution.OrderReconciler();
  const far = HEIGHT + 1_000_000n;
  // An unsigned quote past its height expires.
  reconciler.register({ requestId: "order-q", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  // A quote handed to a wallet that never answered is held with no signature.
  reconciler.register({ requestId: "order-w", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markHandedToWallet("order-w", T + 500);
  // A signed order past its height is held.
  reconciler.register({ requestId: "order-s", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markSigned("order-s", "sig-order-s", T + 1000);
  // A quote the wallet definitely declined is rejected. It has no absence receipt.
  reconciler.register({ requestId: "order-d", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markRejected("order-d", "declined", T + 1000);
  heldOrder(reconciler, "order-u");
  const expired = reconciler.expireStale(far, T + 60_000);
  assert.deepEqual(expired.map(record => record.requestId), ["order-q"]);
  const states = ["order-q", "order-w", "order-s", "order-d", "order-u"].map(id => reconciler.get(id)!.state);
  assert.deepEqual(states, ["expired", "unknown-pending-reconciliation", "unknown-pending-reconciliation", "rejected",
    "unknown-pending-reconciliation"]);
  for (const id of ["order-q", "order-w", "order-s", "order-d", "order-u"]) {
    assert.equal(orderAttemptClosableEvent(reconciler.get(id)!, owner(id)), null, id);
  }
  assert.equal(orderOutcomeUnknownEvent(reconciler.get("order-q")!, owner("order-q"), far), null, "an expired quote is no O3");
});

test("O4 comes only from a whole, uncontradicted absence receipt", () => {
  const released = loaded([releasedRow()]).get("order-r")!;
  assert.equal(released.state, "reconciled-absent", "the real loader accepts and presents the fixture");
  const alert = orderAttemptClosableEvent(released, owner("order-r"));
  assert(alert);
  assert.deepEqual({ ...alert, eventId: "" }, {
    synthetic: true, eventId: "", category: "orders", kind: "order-attempt-closable", subjectId: "order-r",
    recipientIds: ["user-a"], observedAt: Math.floor((T + 9500) / 1000), step: 4,
  });
  // The stored form ("rejected" plus the receipt) is the same release and gives the same alert.
  assert.deepEqual(orderAttemptClosableEvent(releasedRow() as unknown as OrderAlertSource, owner("order-r")), alert);
  const text = JSON.stringify(alert);
  for (const source of ["payer-fixture", "destination-fixture", "sig-order-r", "Finalized", "501"]) assert(!text.includes(source), source);
  assert.equal(orderOutcomeUnknownEvent(released, owner("order-r"), HEIGHT + 9n), null, "a release is no O3");

  const forged = (patch: Record<string, unknown>) => ({ ...released, ...patch }) as OrderAlertSource;
  const history = released.history;
  const lastStep = history[history.length - 1];
  for (const [name, record] of [
    ["no receipt", forged({ absence: undefined })],
    ["receipt not an object", forged({ absence: "yes" })],
    ["height equal to the order's", forged({ absence: { slot: 200, blockHeight: "500", historyFromSlot: 90 } })],
    ["height below, zero-padded", forged({ absence: { slot: 200, blockHeight: "0499", historyFromSlot: 90 } })],
    ["height not digits", forged({ absence: { slot: 200, blockHeight: "5e3", historyFromSlot: 90 } })],
    ["height as a number", forged({ absence: { slot: 200, blockHeight: 501, historyFromSlot: 90 } })],
    ["history starts after the window", forged({ absence: { slot: 200, blockHeight: "501", historyFromSlot: 101 } })],
    ["bank before the window", forged({ absence: { slot: 99, blockHeight: "501", historyFromSlot: 90 } })],
    ["no recovery terms", forged({ recoveryTerms: undefined })],
    ["contradicted", forged({ contradiction: { slot: 300, commitment: "confirmed", at: T, replacement: null } })],
    ["no signature", forged({ signature: null })],
    ["other last note", forged({ history: [...history.slice(0, -1), { ...lastStep, note: "quote expired at block 500" }] })],
    ["never held", forged({ history: [history[0], lastStep] })],
    ["state is not a release", forged({ state: "expired", history: [...history.slice(0, -1), { ...lastStep, state: "expired" }] })],
    ["last step disagrees", forged({ state: "rejected", history: [...history, { state: "pending", at: T + 9999 }] })],
    ["negative order height", forged({ lastValidBlockHeight: -1n })],
    ["step time not an integer", forged({ history: [...history.slice(0, -1), { ...lastStep, at: T + 0.5 }] })],
  ] as const) {
    assert.equal(orderAttemptClosableEvent(record, owner("order-r")), null, name);
  }
  // A zero-padded height above the order's is still above it.
  const padded = orderAttemptClosableEvent(forged({ absence: { slot: 200, blockHeight: "000501", historyFromSlot: 90 } }), owner("order-r"));
  assert.equal(padded?.eventId, alert.eventId);
});

test("dedupe: latest state wins, whatever the arrival order", () => {
  const reconciler = loaded([releasedRow()]);
  const released = reconciler.get("order-r")!;
  const fromHistory = { ...released, state: "unknown-pending-reconciliation", history: released.history.slice(0, 4) };
  const unknown = orderOutcomeUnknownEvent(fromHistory, owner("order-r"), HEIGHT + 1n)!;
  const closable = orderAttemptClosableEvent(released, owner("order-r"))!;
  assert.equal(unknown.step, 3);
  for (const input of [[unknown, closable], [closable, unknown], [closable, unknown, closable, unknown]]) {
    assert.deepEqual(latestOrderAlerts(input), [
      { ownerId: "user-a", requestId: "order-r", current: closable, superseded: [unknown] },
    ]);
  }
  // The record's step order decides, not the clock: a caller clock that stepped back keeps O4 current.
  const skewedRow = releasedRow();
  const skewedSteps = skewedRow.history as { at: number }[];
  skewedSteps[3].at = T + 8000;
  skewedSteps[4].at = T + 5000;
  const skewed = loaded([skewedRow]).get("order-r")!;
  const earlyClosable = orderAttemptClosableEvent(skewed, owner("order-r"))!;
  const lateUnknown = orderOutcomeUnknownEvent({ ...skewed, state: "unknown-pending-reconciliation",
    history: skewed.history.slice(0, 4) }, owner("order-r"), HEIGHT + 1n)!;
  assert(earlyClosable.observedAt < lateUnknown.observedAt);
  assert.deepEqual(latestOrderAlerts([lateUnknown, earlyClosable]).map(thread => thread.current), [earlyClosable]);

  // A chain status after the release contradicts it. O4 is withdrawn, and the new hold's O3 wins.
  const contradicted = reconciler.applyChainStatus("order-r", { slot: 300, err: null, confirmationStatus: "confirmed" }, 0n, T + 20_000);
  assert.equal(contradicted.state, "pending");
  assert.equal(orderAttemptClosableEvent(contradicted, owner("order-r")), null);
  const heldAgain = reconciler.applyChainStatus("order-r", null, 0n, T + 30_000);
  const again = orderOutcomeUnknownEvent(heldAgain, owner("order-r"), HEIGHT + 1n)!;
  assert.equal(again.step, 6);
  assert.notEqual(again.eventId, unknown.eventId);
  assert.deepEqual(latestOrderAlerts([again, closable, unknown]), [
    { ownerId: "user-a", requestId: "order-r", current: again, superseded: [closable, unknown] },
  ]);

  // Two orders of one owner never mute each other; a replay counts once.
  const other = new execution.OrderReconciler();
  const second = orderOutcomeUnknownEvent(heldOrder(other, "order-b"), owner("order-b"), HEIGHT + 1n)!;
  const threads = latestOrderAlerts([second, unknown, second]);
  assert.deepEqual(threads.map(thread => [thread.requestId, thread.current.kind, thread.superseded.length]),
    [["order-b", "order-outcome-unknown", 0], ["order-r", "order-outcome-unknown", 0]]);
  assert.deepEqual(latestOrderAlerts([]), []);
  assert(Object.isFrozen(threads) && Object.isFrozen(threads[0]) && Object.isFrozen(threads[0].superseded));
});

test("dedupe refuses forged or conflicting order alerts", () => {
  const held = heldOrder(new execution.OrderReconciler(), "order-a");
  const alert = orderOutcomeUnknownEvent(held, owner("order-a"), HEIGHT + 1n)!;
  assert.throws(() => latestOrderAlerts([alert, { ...alert, observedAt: alert.observedAt + 1 }]), /Conflicting order notification identity/);
  assert.throws(() => latestOrderAlerts([alert, { ...alert, recipientIds: ["user-b"] }]), /Conflicting order notification identity/);
  const invalid: unknown[] = [
    { ...alert, recipientIds: ["user-a", "user-b"] }, { ...alert, recipientIds: [] }, { ...alert, category: "claims" },
    { ...alert, kind: "order-finalized" }, { ...alert, eventId: "claims:" + alert.eventId.slice(7) },
    { ...alert, synthetic: false }, { ...alert, step: -1 }, { ...alert, observedAt: 1.5 }, { ...alert, subjectId: "order a" }, null,
  ];
  for (const forged of invalid) {
    assert.throws(() => latestOrderAlerts([alert, forged as OrderNotificationEvent]), /Invalid order notification event/);
  }
  assert.throws(() => latestOrderAlerts("x" as unknown as OrderNotificationEvent[]), /Invalid order notification event/);
});

test("engine delivery unchanged: orders refused, wallet-activity off", () => {
  assert(!(NOTIFICATION_CATEGORIES as readonly string[]).includes("orders"));
  const config = { synthetic: true, retentionSeconds: 600, dedupeWindowSeconds: 0, maxEntries: 100 } as const;
  const engine = new NotificationEngine(config);
  for (const category of NOTIFICATION_CATEGORIES) {
    for (const channel of ["in-app", "email", "push", "webhook"] as const) engine.setPreference("user-a", { category, channel, enabled: true });
  }
  const alert = orderOutcomeUnknownEvent(heldOrder(new execution.OrderReconciler(), "order-a"), owner("order-a"), HEIGHT + 1n)!;
  const now = alert.observedAt + 1;
  assert.throws(() => engine.ingest(alert as unknown as NotificationEvent, now), /Invalid synthetic notification event/);
  assert.throws(() => engine.ingest({ ...alert, kind: "orders" } as unknown as NotificationEvent, now),
    /Invalid synthetic notification event/);
  assert.deepEqual(engine.listInbox("user-a", now), []);
  assert.deepEqual(engine.listOutbox(now), []);
  // No host wallet binding: a saved wallet-activity preference still delivers nothing.
  engine.ingest({ synthetic: true, kind: "wallet-activity", eventId: "wallet-fixture:1", subjectId: "fixture-record",
    observedAt: now, recipientIds: ["user-a"] }, now);
  assert.deepEqual(engine.listInbox("user-a", now), []);
  assert.deepEqual(engine.listOutbox(now), []);
  // The only action is a link to the order view.
  assert.equal(orderAlertHref(alert.subjectId), "/orders/order-a");
  assert.equal(orderAlertHref("order:a"), "/orders/order%3Aa");
  assert.equal(orderAlertHref("../admin?x=1"), null);
});
