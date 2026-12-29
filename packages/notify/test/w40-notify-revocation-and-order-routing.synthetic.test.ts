import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as notify from "../src/index.js";
import {
  NotificationEngine, previewOrderFinalRouting, type NotificationConfig, type NotificationEvent, type Preference, type WalletActivityAccess,
} from "../src/index.js";
import * as finalModule from "../src/order-final-sources.js";
import * as orderModule from "../src/order-sources.js";
import type { OrderAlertEvent, OrderNotificationEvent } from "../src/types.js";
import type { OrderAlertSource, OrderFinalAlertSource, OrderOwnerBinding } from "../src/order-sources.js";

// Offline and synthetic. Every instant, ID and record is a fixed literal. No clock, network or random source.
const NOW = 1_782_907_200; // 2026-07-01T12:00:00Z
const HOUR = 3600;
const config: NotificationConfig = { synthetic: true, retentionSeconds: 4 * HOUR, dedupeWindowSeconds: 0, maxEntries: 10_000 };
const INVALID_ID = { message: "Invalid notification identifier" };
const CAPACITY = { message: "Synthetic notification capacity reached" };

// ---- wallet access

/** A host that never withdraws access, so only the engine's own revocation can refuse. */
const always: WalletActivityAccess = { synthetic: true, enabled: true, allows: () => true };
const activity = (eventId: string, subjectId: string, observedAt = NOW, recipientIds: readonly string[] = ["user-a"]): NotificationEvent =>
  ({ synthetic: true, kind: "wallet-activity", eventId, subjectId, observedAt, recipientIds });
const optIn = (overrides: Partial<Preference> = {}): Preference =>
  ({ category: "wallet-activity", channel: "in-app", enabled: true, ...overrides });
/** Quiet from 12:00 to 13:00 UTC. A notice taken in at NOW stays pending until NOW + HOUR. */
const quietHours = { timeZone: "UTC", start: "12:00", end: "13:00" } as const;
const rowId = (eventId: string, userId = "user-a"): string =>
  createHash("sha256").update(JSON.stringify([userId, eventId, "in-app"])).digest("hex");
const ids = (engine: NotificationEngine, now: number, userId = "user-a"): string[] => engine.listInbox(userId, now).map(row => row.id);

/** Every step that any Map or Set walk takes during one call. */
function walkSteps(t: test.TestContext, call: () => void): number {
  const walks = [new Map().entries(), new Set().values()].map(iterator => t.mock.method(Object.getPrototypeOf(iterator), "next"));
  try {
    call();
    return walks.reduce((sum, walk) => sum + walk.mock.callCount(), 0);
  } finally {
    for (const walk of walks) walk.mock.restore();
  }
}

test("a revocation withdraws the pending and visible notices of one wallet for one user", () => {
  const engine = new NotificationEngine(config, always);
  for (const user of ["user-a", "user-b"]) engine.setPreference(user, optIn());
  engine.setPreference("user-a", optIn({ category: "claims" }));
  engine.ingest(activity("seen-1", "wallet-1", NOW, ["user-a", "user-b"]), NOW);
  engine.ingest(activity("seen-2", "wallet-2"), NOW);
  engine.ingest({ ...activity("claim-1", "wallet-1"), kind: "claims" }, NOW);
  const acked = engine.ackInbox("user-a", rowId("seen-1"), NOW);
  assert.equal(acked?.acknowledgedAt, NOW);
  // From here user-a's notices wait until 13:00.
  engine.setPreference("user-a", optIn({ quietHours }));
  engine.ingest(activity("pending-1", "wallet-1", NOW + 1), NOW + 1);
  engine.ingest(activity("pending-2", "wallet-2", NOW + 1), NOW + 1);

  assert.equal(engine.revokeWalletAccess("user-a", "wallet-1"), undefined);

  assert.deepEqual(new Set(ids(engine, NOW + 1)), new Set([rowId("seen-2"), rowId("claim-1")]), "the visible notice left at once");
  assert.equal(engine.ackInbox("user-a", rowId("seen-1"), NOW + 1), undefined, "an acknowledged notice is no way back in");
  assert.deepEqual(new Set(ids(engine, NOW + HOUR)), new Set([rowId("seen-2"), rowId("claim-1"), rowId("pending-2")]),
    "the pending notice never came due");
  // The other user of the same wallet record keeps the notice.
  assert.deepEqual(ids(engine, NOW + HOUR, "user-b"), [rowId("seen-1", "user-b")]);
});

test("nothing for a revoked wallet comes back while the host still allows it", () => {
  const engine = new NotificationEngine(config, always);
  for (const user of ["user-a", "user-b"]) engine.setPreference(user, optIn());
  engine.ingest(activity("old", "wallet-1"), NOW);
  engine.revokeWalletAccess("user-a", "wallet-1");
  engine.revokeWalletAccess("user-a", "wallet-1");
  engine.ingest(activity("old", "wallet-1"), NOW + 1);
  engine.ingest(activity("new", "wallet-1", NOW + 2, ["user-a", "user-b"]), NOW + 2);
  assert.deepEqual(ids(engine, NOW + 2), []);
  assert.deepEqual(ids(engine, NOW + 2, "user-b"), [rowId("new", "user-b")], "the rest of the audience is served");
  // A new opt-in is a preference, not access.
  engine.setPreference("user-a", optIn({ enabled: false }));
  engine.setPreference("user-a", optIn());
  engine.ingest(activity("later", "wallet-1", NOW + 3), NOW + 3);
  assert.deepEqual(ids(engine, NOW + 3), []);
  // Long after every notice from before the revocation has expired, the answer is the same.
  const late = NOW + 100 * config.retentionSeconds;
  engine.ingest(activity("much-later", "wallet-1", late), late);
  assert.deepEqual(ids(engine, late), []);
  // The preference survived all of it, so the same wallet tracked again under its new record ID is delivered.
  engine.ingest(activity("tracked-again", "wallet-1b", late), late);
  assert.deepEqual(ids(engine, late), [rowId("tracked-again")]);
});

test("a revocation before the first event holds, also without a host binding", () => {
  for (const access of [always, undefined]) {
    const engine = new NotificationEngine(config, access);
    engine.setPreference("user-a", optIn());
    engine.revokeWalletAccess("user-a", "wallet-1");
    engine.ingest(activity("first", "wallet-1"), NOW);
    engine.ingest(activity("other", "wallet-2"), NOW);
    assert.deepEqual(ids(engine, NOW), access === undefined ? [] : [rowId("other")]);
  }
});

test("a revocation reads no other notice and asks the host nothing", t => {
  const measure = (others: number) => {
    let asked = 0;
    const engine = new NotificationEngine(config, { synthetic: true, enabled: true, allows: () => { asked++; return true; } });
    const people = ["user-a", ...Array.from({ length: others }, (_, index) => `other-${index}`)];
    for (const user of people) engine.setPreference(user, optIn());
    for (const eventId of ["one", "two", "three"]) engine.ingest(activity(eventId, "wallet-1", NOW, people), NOW);
    for (let index = 0; index < others; index++) engine.ingest(activity(`own-${index}`, `own-wallet-${index}`), NOW);
    assert.equal(ids(engine, NOW).length, 3 + others);
    const before = asked;
    const steps = walkSteps(t, () => engine.revokeWalletAccess("user-a", "wallet-1"));
    assert.equal(asked, before, "revoking does not wait for the host");
    assert.equal(ids(engine, NOW).length, others);
    return steps;
  };
  const alone = measure(0);
  assert(alone >= 3, "the counter must see the wallet's own three notices");
  assert.equal(measure(200), alone);
});

test("withdrawn wallets leave nothing behind for later reads to walk", t => {
  const readSteps = (wallets: number, revoke: boolean): number => {
    const engine = new NotificationEngine(config, always);
    engine.setPreference("user-a", optIn());
    for (let index = 0; index < wallets; index++) engine.ingest(activity(`event-${index}`, `wallet-${index}`), NOW);
    if (revoke) for (let index = 0; index < wallets; index++) engine.revokeWalletAccess("user-a", `wallet-${index}`);
    return walkSteps(t, () => assert.equal(engine.listInbox("user-a", NOW + 1).length, revoke ? 0 : wallets));
  };
  const empty = readSteps(0, false);
  assert(readSteps(50, false) > empty + 100, "the counter must see 50 wallets and their notices");
  assert.equal(readSteps(50, true), empty);
});

test("a revocation frees the dedupe windows of the withdrawn notices", () => {
  const run = (revoke: boolean): NotificationEngine => {
    const engine = new NotificationEngine({ ...config, dedupeWindowSeconds: HOUR, maxEntries: 5 }, always);
    engine.setPreference("user-a", optIn());
    for (const channel of notify.NOTIFICATION_CHANNELS) engine.setPreference("user-a", optIn({ category: "claims", channel }));
    engine.ingest(activity("one", "wallet-1"), NOW);
    engine.ingest(activity("two", "wallet-2"), NOW);
    if (revoke) engine.revokeWalletAccess("user-a", "wallet-1");
    // One claim notice opens four windows, one for each channel.
    engine.ingest({ ...activity("claim", "project-1"), kind: "claims" }, NOW);
    return engine;
  };
  assert.throws(() => run(false), CAPACITY);
  assert.equal(run(true).listOutbox(NOW).length, 3);
});

test("a revocation from inside a host callback still wins", () => {
  // The host withdraws access while the engine is taking the event in, after it said yes.
  const duringLocale: NotificationEngine = new NotificationEngine(config, always, undefined, userId => {
    duringLocale.revokeWalletAccess(userId, "wallet-1");
    return "en";
  });
  duringLocale.setPreference("user-a", optIn());
  duringLocale.ingest(activity("raced", "wallet-1"), NOW);
  assert.deepEqual(ids(duringLocale, NOW), []);
  assert.equal(duringLocale.ackInbox("user-a", rowId("raced"), NOW), undefined);

  // The host withdraws access while a read walks that wallet's notices.
  let withdraw = false;
  const duringRead: NotificationEngine = new NotificationEngine(config, { synthetic: true, enabled: true, allows: (userId, subjectId) => {
    if (withdraw && subjectId === "wallet-1") duringRead.revokeWalletAccess(userId, subjectId);
    return true;
  } });
  duringRead.setPreference("user-a", optIn());
  for (const [eventId, wallet] of [["a", "wallet-1"], ["b", "wallet-1"], ["c", "wallet-2"]]) duringRead.ingest(activity(eventId, wallet), NOW);
  withdraw = true;
  assert.deepEqual(ids(duringRead, NOW), [rowId("c")]);
});

test("a malformed revocation is refused and changes nothing", () => {
  const engine = new NotificationEngine(config, always);
  engine.setPreference("user-a", optIn());
  engine.ingest(activity("kept", "wallet-1"), NOW);
  for (const bad of ["", "wallet/1", " wallet-1", "wallet-1\n", "w".repeat(201), null, undefined, 1, ["wallet-1"], { toString: () => "wallet-1" }]) {
    assert.throws(() => engine.revokeWalletAccess("user-a", bad as string), INVALID_ID, String(bad));
    assert.throws(() => engine.revokeWalletAccess(bad as string, "wallet-1"), INVALID_ID, String(bad));
  }
  // The two parts are kept apart, so no other pair of names can spell this one.
  for (const [user, wallet] of [["user-", "awallet-1"], ["user-aw", "allet-1"], ["wallet-1", "user-a"], ["User-a", "wallet-1"]]) {
    engine.revokeWalletAccess(user, wallet);
  }
  assert.deepEqual(ids(engine, NOW), [rowId("kept")]);
});

test("a full revocation record withdraws first, then refuses or forgets only an outdated one", () => {
  const retentionSeconds = 100;
  let hostAllows = true;
  const engine = new NotificationEngine({ synthetic: true, retentionSeconds, dedupeWindowSeconds: 0, maxEntries: 2 },
    { synthetic: true, enabled: true, allows: () => hostAllows });
  engine.setPreference("user-a", optIn());
  engine.prune(NOW);
  engine.revokeWalletAccess("user-a", "wallet-1");
  engine.prune(NOW + 10);
  engine.revokeWalletAccess("user-a", "wallet-2");
  engine.ingest(activity("third", "wallet-3", NOW + 20), NOW + 20);
  assert.throws(() => engine.revokeWalletAccess("user-a", "wallet-3"), CAPACITY);
  assert.deepEqual(ids(engine, NOW + 20), [], "the notice is gone although the record was full");
  // A wallet already on record needs no room.
  engine.revokeWalletAccess("user-a", "wallet-1");
  engine.prune(NOW + retentionSeconds - 1);
  assert.throws(() => engine.revokeWalletAccess("user-a", "wallet-3"), CAPACITY);
  const later = NOW + retentionSeconds;
  engine.prune(later);
  engine.revokeWalletAccess("user-a", "wallet-3");
  // Only the oldest one made room. There the host is asked again, and nowhere else.
  const delivered = (at: number, name: string): string[] => {
    for (const wallet of ["wallet-1", "wallet-2", "wallet-3"]) engine.ingest(activity(`${name}-${wallet}`, wallet, at), at);
    return ids(engine, at);
  };
  hostAllows = false;
  assert.deepEqual(delivered(later, "current-host"), []);
  hostAllows = true;
  assert.deepEqual(delivered(later + 1, "stale-host"), [rowId("stale-host-wallet-1")]);
});

test("the access index matches a plain model over revocations, host answers, cancels, acks and expiry", () => {
  const retentionSeconds = 60;
  const users = ["user-a", "user-b", "user-c"];
  const denied = new Set<string>();
  const revoked = new Set<string>();
  const engine = new NotificationEngine({ ...config, retentionSeconds },
    { synthetic: true, enabled: true, allows: (user, wallet) => !denied.has(`${user} ${wallet}`) });
  type Row = { user: string; pair: string; at: number; notBefore: number; expiresAt: number; acked: boolean };
  const model = new Map<string, Row>();
  const quietEnd = NOW + 120;
  let seed = 11;
  const next = (bound: number): number => (seed = seed * 48271 % 2147483647) % bound;
  const counts = { taken: 0, withdrawn: 0, pending: 0, host: 0, cancelled: 0, expired: 0, acked: 0, refused: 0 };
  const quietUsers = new Set<string>();
  for (const user of users) engine.setPreference(user, optIn());
  for (let step = 0; step < 1500; step++) {
    const at = NOW + Math.floor(step / 8);
    // Every 100 steps the four wallets are tracked again, under new record IDs.
    const someWallet = (): string => `wallet-${next(4)}-${Math.floor(step / 100)}`;
    const wallet = someWallet(), audience = users.filter(() => next(2) === 0);
    const observedAt = at - next(50);
    const pair = `${users[next(3)]} ${someWallet()}`;
    if (next(4) === 0) denied.add(pair); else denied.delete(pair);
    engine.ingest(activity(`event-${step}`, wallet, observedAt, audience), at);
    for (const [id, row] of model) {
      if (row.expiresAt <= at) counts.expired++;
      else if (denied.has(row.pair)) counts.host++;
      else continue;
      model.delete(id);
    }
    for (const user of audience) {
      const own = `${user} ${wallet}`;
      if (revoked.has(own)) { counts.refused++; continue; }
      const notBefore = quietUsers.has(user) && at < quietEnd ? quietEnd : at;
      if (denied.has(own) || notBefore >= observedAt + retentionSeconds) continue;
      model.set(rowId(`event-${step}`, user), { user, pair: own, at, notBefore, expiresAt: observedAt + retentionSeconds, acked: false });
      counts.taken++;
    }
    if (next(30) === 0) {
      const user = users[next(3)], target = someWallet();
      engine.revokeWalletAccess(user, target);
      revoked.add(`${user} ${target}`);
      for (const [id, row] of model) if (row.pair === `${user} ${target}`) {
        model.delete(id);
        counts.withdrawn++;
        if (row.notBefore > at) counts.pending++;
      }
    }
    if (next(12) === 0) {
      const user = users[next(3)];
      engine.setPreference(user, optIn({ enabled: false }));
      for (const [id, row] of model) if (row.user === user && row.notBefore > at) { model.delete(id); counts.cancelled++; }
      const quiet = next(2) === 0;
      engine.setPreference(user, optIn(quiet ? { quietHours: { timeZone: "UTC", start: "11:59", end: "12:02" } } : {}));
      if (quiet) quietUsers.add(user); else quietUsers.delete(user);
    }
    const target = [...model.keys()][next(Math.max(model.size, 1))];
    if (target !== undefined && model.get(target)!.notBefore <= at) {
      assert.equal(engine.ackInbox(model.get(target)!.user, target, at)?.id, target);
      model.get(target)!.acked = true;
      counts.acked++;
    }
    for (const user of users) {
      const expected = [...model].filter(([, row]) => row.user === user && row.notBefore <= at)
        .sort(([a, x], [b, y]) => y.at - x.at || a.localeCompare(b)).map(([id, row]) => [id, row.acked]);
      assert.deepEqual(engine.listInbox(user, at).map(row => [row.id, row.acknowledgedAt !== null]), expected, `step ${step} ${user}`);
    }
  }
  assert(Object.values(counts).every(count => count > 10), `the run must exercise every path: ${JSON.stringify(counts)}`);
});

// ---- order events

const T = 1_765_000_000_000;
const HELD = "unknown-pending-reconciliation";
const NOTE = "Finalized reconciliation found no execution.";
const bind = (requestId: string, ownerId = "user-a"): OrderOwnerBinding =>
  Object.freeze({ synthetic: true, requestId, principal: "key-a", ownerId });
const base = (requestId: string) => ({ requestId, principal: "key-a", signature: "sig-" + requestId, lastValidBlockHeight: 500n, slot: 7, error: null });
const steps = (...states: readonly string[]) => states.map((state, index) => ({ state, at: T + index * 1000 }));
/** One order through its life: held (O3), released (O4), held again after a contradiction (O3) and landed (O1). */
const held = (requestId: string): OrderAlertSource => ({ ...base(requestId), state: HELD, history: steps("submitted", HELD) });
const released = (requestId: string): OrderAlertSource => ({ ...base(requestId), state: "rejected", recoveryTerms: { startSlot: 100 },
  absence: { slot: 200, blockHeight: "501", historyFromSlot: 90 },
  history: [...steps("submitted", HELD), { state: "rejected", at: T + 2000, note: NOTE }] });
const heldAgain = (requestId: string): OrderAlertSource =>
  ({ ...base(requestId), state: HELD, history: steps("submitted", HELD, "rejected", "pending", HELD) });
const landed = (requestId: string, overrides: object = {}): OrderFinalAlertSource =>
  ({ ...base(requestId), state: "landed", history: steps("submitted", HELD, "rejected", "pending", HELD, "landed"), ...overrides });
const failed = (requestId: string): OrderFinalAlertSource =>
  ({ ...base(requestId), state: "failed", error: { InstructionError: [0, "Custom"] }, history: steps("submitted", "failed") });

function must<V>(value: V | null): V {
  assert(value !== null);
  return value;
}
const o3 = (requestId: string, ownerId?: string) => must(orderModule.orderOutcomeUnknownEvent(held(requestId), bind(requestId, ownerId), 501n));
const o4 = (requestId: string) => must(orderModule.orderAttemptClosableEvent(released(requestId), bind(requestId)));
const o3Again = (requestId: string) => must(orderModule.orderOutcomeUnknownEvent(heldAgain(requestId), bind(requestId), 501n));
const o1 = (requestId: string) => must(finalModule.orderFinalEvent(landed(requestId), bind(requestId)));
const o2 = (requestId: string) => must(finalModule.orderFinalEvent(failed(requestId), bind(requestId)));

function permutations<V>(items: readonly V[]): V[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, index) => permutations(items.filter((_, other) => other !== index)).map(rest => [item, ...rest]));
}

test("both order modules give the same functions, and the package root gives all of them", () => {
  const root: Record<string, unknown> = notify;
  const orders: Record<string, unknown> = orderModule;
  const finals: Record<string, unknown> = finalModule;
  assert.deepEqual(Object.keys(finals).sort(), ["ORDER_ALERT_TEST_LABEL", "ORDER_FINAL_ALERT_COPY", "ORDER_FINAL_ALERT_KINDS",
    "latestOrderAlertsWithFinal", "orderAlertText", "orderFinalEvent"]);
  for (const name of Object.keys(finals)) {
    assert.equal(finals[name], root[name], name);
    if (name !== "ORDER_FINAL_ALERT_KINDS") assert.equal(finals[name], orders[name], name);
  }
  for (const name of ["ORDER_ALERT_COPY", "latestOrderAlerts", "orderAlertHref", "orderAttemptClosableEvent", "orderOutcomeUnknownEvent"]) {
    assert.equal(orders[name], root[name], name);
  }
  // The two helpers that the routing preview shares are not public.
  assert.deepEqual(["orderAlertOwner", "orderFinalKind"].map(name => [typeof orders[name], name in root]), [["function", false], ["function", false]]);
});

test("one order through all its events ends on the outcome, in every arrival order", () => {
  const events: OrderAlertEvent[] = [o3("order-a"), o4("order-a"), o3Again("order-a"), o1("order-a")];
  assert.deepEqual(events.map(event => [event.kind, event.step, event.observedAt]), [
    ["order-outcome-unknown", 1, T / 1000 + 1], ["order-attempt-closable", 2, T / 1000 + 2],
    ["order-outcome-unknown", 4, T / 1000 + 4], ["order-finalized", 5, T / 1000 + 5],
  ]);
  assert.equal(new Set(events.map(event => event.eventId)).size, 4);
  const [first, closable, again, outcome] = events;
  for (const arrival of permutations(events)) {
    const before = [...arrival];
    assert.deepEqual(finalModule.latestOrderAlertsWithFinal(arrival),
      [{ ownerId: "user-a", requestId: "order-a", current: outcome, superseded: [again, closable, first] }]);
    assert.deepEqual(arrival, before, "the caller's list keeps its order");
  }
});

test("the open-order merge and the full merge deliver the same threads in the same order", () => {
  const open: OrderNotificationEvent[] = [o3("order-b"), o4("order-b"), o3("order-z", "User-z"), o3("order-10"), o3("order-9")];
  const reference = orderModule.latestOrderAlerts(open);
  // Code units decide, so a capital comes before a small letter and 10 before 9.
  assert.deepEqual(reference.map(thread => [thread.ownerId, thread.requestId, thread.current.kind, thread.superseded.length]), [
    ["User-z", "order-z", "order-outcome-unknown", 0], ["user-a", "order-10", "order-outcome-unknown", 0],
    ["user-a", "order-9", "order-outcome-unknown", 0], ["user-a", "order-b", "order-attempt-closable", 1],
  ]);
  for (const arrival of permutations(open)) {
    assert.deepEqual(orderModule.latestOrderAlerts(arrival), reference);
    assert.deepEqual(finalModule.latestOrderAlertsWithFinal(arrival), reference);
  }
  // The open-order merge keeps refusing an outcome. The full merge takes it as the newest alert.
  for (const outcome of [o1("order-c"), o2("order-c")]) {
    assert.throws(() => orderModule.latestOrderAlerts([outcome as unknown as OrderNotificationEvent]), { message: "Invalid order notification event" });
    assert.deepEqual(finalModule.latestOrderAlertsWithFinal([outcome]).map(thread => thread.current), [outcome]);
  }
});

test("one identity, history and owner rule holds for all four order alerts", () => {
  // The event ID is the category and a sha256. Both merges now refuse anything shorter.
  for (const eventId of ["orders:abc", "orders:" + "A".repeat(64), "orders:" + "a".repeat(65), "claims:" + "a".repeat(64)]) {
    const forged = { ...o3("order-a"), eventId };
    assert.throws(() => orderModule.latestOrderAlerts([forged]), { message: "Invalid order notification event" }, eventId);
    assert.throws(() => finalModule.latestOrderAlertsWithFinal([forged]), { message: "Invalid order notification event" }, eventId);
    assert.equal(finalModule.orderAlertText(forged), null, eventId);
  }
  // A missing history step is unknown, so no alert reports the state after it as known.
  const holed = <R extends OrderAlertSource>(record: R): R => {
    const history = [...record.history];
    delete history[0];
    return { ...record, history };
  };
  const adapters: readonly (readonly [string, (hole: boolean, owner: OrderOwnerBinding) => unknown])[] = [
    ["O1", (hole, owner) => finalModule.orderFinalEvent(hole ? holed(landed("order-a")) : landed("order-a"), owner)],
    ["O2", (hole, owner) => finalModule.orderFinalEvent(hole ? holed(failed("order-a")) : failed("order-a"), owner)],
    ["O3", (hole, owner) => orderModule.orderOutcomeUnknownEvent(hole ? holed(held("order-a")) : held("order-a"), owner, 501n)],
    ["O4", (hole, owner) => orderModule.orderAttemptClosableEvent(hole ? holed(released("order-a")) : released("order-a"), owner)],
  ];
  const strangers: readonly unknown[] = [null, undefined, "user-a", bind("order-b"), { ...bind("order-a"), principal: "key-b" },
    { ...bind("order-a"), synthetic: false }, { ...bind("order-a"), ownerId: "user a" }, Object.assign(() => undefined, bind("order-a"))];
  for (const [name, adapter] of adapters) {
    assert.notEqual(adapter(false, bind("order-a")), null, name);
    assert.equal(adapter(true, bind("order-a")), null, name + " with a hole");
    for (const stranger of strangers) assert.equal(adapter(false, stranger as OrderOwnerBinding), null, name + " " + typeof stranger);
  }
  // The routing preview names the same refusal and never routes to a stranger.
  const settings = { synthetic: true, ownerId: "user-a", preferences: [{ category: "orders", channel: "in-app", enabled: true }] } as const;
  const preview = (record: OrderFinalAlertSource, owner: unknown) => previewOrderFinalRouting(record, owner as OrderOwnerBinding, settings, T / 1000 + 60);
  assert.equal(preview(landed("order-a"), bind("order-a")).recipientId, "user-a");
  for (const stranger of strangers) assert.equal(preview(landed("order-a"), stranger).refusal, "unbound-owner", typeof stranger);
  assert.equal(preview(holed(landed("order-a")), bind("order-a")).refusal, "inconsistent-record");
  assert.equal(preview(landed("order-a", { state: "pending" }), bind("order-a")).refusal, "not-final");
});
