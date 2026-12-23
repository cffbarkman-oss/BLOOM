import test from "node:test";
import assert from "node:assert/strict";
import {
  NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS, nextNotificationTime, previewOrderFinalRouting,
  type OrderOwnerBinding, type OrderRoutingPreference, type OrderRoutingSettings, type Preference,
} from "../src/index.js";
import { ORDER_ALERT_TEST_LABEL, ORDER_FINAL_ALERT_COPY, orderFinalEvent, type OrderFinalAlertSource } from "../src/order-final-sources.js";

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
  OrderReconciler: new () => Reconciler;
};

// 2025-12-06 05:46:40 UTC, in milliseconds, as order records store it.
const T = 1_765_000_000_000;
const DAY_START = 1_764_979_200; // 2025-12-06 00:00:00 UTC, in seconds.
const HEIGHT = 500n;
const SLOT = 987_654_321;
const REVERT = { InstructionError: [0, { Custom: 6001 }] };
const finalized = (err: unknown) => ({ slot: SLOT, err, confirmationStatus: "finalized" });

const owner = (requestId: string, overrides: Partial<OrderOwnerBinding> = {}): OrderOwnerBinding =>
  ({ synthetic: true, requestId, principal: "key-a", ownerId: "user-a", ...overrides });
const pref = (channel: string, extra: Record<string, unknown> = {}): OrderRoutingPreference =>
  ({ category: "orders", channel, enabled: true, ...extra }) as OrderRoutingPreference;
const settings = (preferences: readonly unknown[], ownerId = "user-a"): OrderRoutingSettings =>
  ({ synthetic: true, ownerId, preferences }) as OrderRoutingSettings;
const QUIET_UTC = { timeZone: "UTC", start: "22:00", end: "07:00" };

function sentOrder(reconciler: Reconciler, requestId: string): void {
  reconciler.register({ requestId, principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markSigned(requestId, "sig-" + requestId, T + 1000);
  reconciler.markSubmitted(requestId, T + 2000);
}

/** A finalized landing (O1) or revert (O2), observed at T + 5999 ms. */
function finalOrder(requestId: string, err: unknown = null): OrderFinalAlertSource {
  const reconciler = new execution.OrderReconciler();
  sentOrder(reconciler, requestId);
  return reconciler.applyChainStatus(requestId, finalized(err), HEIGHT - 10n, T + 5999);
}
const OBSERVED = Math.floor((T + 5999) / 1000);

test("O1 landing routes to the bound owner at once, on opted-in channels only", () => {
  const record = finalOrder("order-a");
  assert.equal(record.state, "landed");
  const preview = previewOrderFinalRouting(record, owner("order-a"),
    settings([pref("in-app"), pref("email", { enabled: false })]), OBSERVED + 60);
  assert.equal(preview.outcome, "routed");
  assert.equal(preview.refusal, null);
  assert.deepEqual(preview.event, orderFinalEvent(record, owner("order-a")));
  assert.equal(preview.event?.kind, "order-finalized");
  assert.equal(preview.recipientId, "user-a");
  assert.deepEqual(preview.text, { ...ORDER_FINAL_ALERT_COPY["order-finalized"], label: ORDER_ALERT_TEST_LABEL, href: "/orders/order-a" });
  assert.deepEqual(preview.routes, [
    { channel: "in-app", delivery: "in-app", skipped: null, notBefore: OBSERVED + 60, deferredSeconds: 0, deferredBy: [] },
    { channel: "email", delivery: null, skipped: "disabled", notBefore: null, deferredSeconds: null, deferredBy: [] },
    { channel: "push", delivery: null, skipped: "no-preference", notBefore: null, deferredSeconds: null, deferredBy: [] },
    { channel: "webhook", delivery: null, skipped: "no-preference", notBefore: null, deferredSeconds: null, deferredBy: [] },
  ]);
  assert(Object.isFrozen(preview) && Object.isFrozen(preview.routes) && preview.routes.every(route => Object.isFrozen(route)));
});

test("O2 finalized revert routes the failed-on-chain copy", () => {
  const record = finalOrder("order-f", REVERT);
  assert.equal(record.state, "failed");
  const preview = previewOrderFinalRouting(record, owner("order-f"), settings([pref("in-app")]), OBSERVED);
  assert.equal(preview.outcome, "routed");
  assert.equal(preview.event?.kind, "order-reverted");
  assert.equal(preview.text?.title, "Transaction failed on chain");
  assert.equal(preview.routes[0].notBefore, OBSERVED);
});

test("confirmed and processed statuses stay silent despite misleading notes", () => {
  const reconciler = new execution.OrderReconciler();
  for (const [id, status] of [["order-c", "confirmed"], ["order-p", "processed"]] as const) {
    sentOrder(reconciler, id);
    const pending = reconciler.applyChainStatus(id, { slot: SLOT, err: null, confirmationStatus: status }, HEIGHT, T + 4000);
    assert.equal(pending.state, "pending");
    const last = pending.history.at(-1)!;
    for (const note of [last.note, "finalized, landed", "Transaction finalized", "failed on chain"]) {
      const misleading = { ...pending, slot: SLOT, history: [...pending.history.slice(0, -1), { ...last, note }] };
      const preview = previewOrderFinalRouting(misleading, owner(id), settings([pref("in-app")]), OBSERVED);
      assert.deepEqual(preview, { synthetic: true, outcome: "none", refusal: "not-final", event: null, text: null,
        recipientId: null, routes: [] }, `${status} / ${note}`);
    }
  }
});

test("every non-final record state gives no route", () => {
  const reconciler = new execution.OrderReconciler();
  reconciler.register({ requestId: "order-q", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.register({ requestId: "order-s", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markSigned("order-s", "sig-order-s", T + 1000);
  sentOrder(reconciler, "order-u");
  sentOrder(reconciler, "order-n");
  reconciler.applyChainStatus("order-n", null, HEIGHT - 100n, T + 3999);
  reconciler.register({ requestId: "order-d", principal: "key-a", lastValidBlockHeight: HEIGHT, now: T });
  reconciler.markRejected("order-d", "declined", T + 1000);
  const ids = ["order-q", "order-s", "order-u", "order-n", "order-d"];
  assert.deepEqual(ids.map(id => reconciler.get(id)!.state),
    ["quoted", "signed", "submitted", "unknown-pending-reconciliation", "rejected"]);
  reconciler.expireStale(HEIGHT + 1_000_000n, T + 60_000);
  assert.equal(reconciler.get("order-q")!.state, "expired");
  for (const id of ids) {
    const preview = previewOrderFinalRouting(reconciler.get(id)!, owner(id), settings([pref("in-app")]), OBSERVED);
    assert.equal(preview.refusal, "not-final", id);
    assert.equal(preview.event, null, id);
  }
});

test("quiet hours defer delivery to the exact end instant", () => {
  const record = finalOrder("order-a");
  // 05:46:45 UTC is inside 22:00-07:00 UTC, so the alert waits until 07:00:00 UTC.
  const preview = previewOrderFinalRouting(record, owner("order-a"),
    settings([pref("in-app", { quietHours: QUIET_UTC }), pref("push")]), OBSERVED);
  assert.equal(OBSERVED, DAY_START + 5 * 3600 + 46 * 60 + 45);
  assert.deepEqual(preview.routes[0], { channel: "in-app", delivery: "in-app", skipped: null,
    notBefore: DAY_START + 7 * 3600, deferredSeconds: DAY_START + 7 * 3600 - OBSERVED, deferredBy: ["quiet-hours"] });
  // Push has no quiet hours, so it is immediate, but only as a disabled external intent.
  assert.deepEqual(preview.routes[2], { channel: "push", delivery: "external-disabled", skipped: null,
    notBefore: OBSERVED, deferredSeconds: 0, deferredBy: [] });
  // Stockholm is UTC+1 in December: a 22:00-08:00 local window also ends at 07:00 UTC.
  const local = previewOrderFinalRouting(record, owner("order-a"),
    settings([pref("in-app", { quietHours: { timeZone: "Europe/Stockholm", start: "22:00", end: "08:00" } })]), OBSERVED);
  assert.equal(local.routes[0].notBefore, DAY_START + 7 * 3600);
  // At the end instant itself the window is over: start inclusive, end exclusive.
  const atEnd = previewOrderFinalRouting(record, owner("order-a"),
    settings([pref("in-app", { quietHours: QUIET_UTC })]), DAY_START + 7 * 3600);
  assert.deepEqual([atEnd.routes[0].notBefore, atEnd.routes[0].deferredBy], [DAY_START + 7 * 3600, []]);
  const lastQuietSecond = previewOrderFinalRouting(record, owner("order-a"),
    settings([pref("in-app", { quietHours: QUIET_UTC })]), DAY_START + 7 * 3600 - 1);
  assert.equal(lastQuietSecond.routes[0].deferredSeconds, 1);
});

test("a daily digest defers to its slot, and quiet hours can defer it further", () => {
  const record = finalOrder("order-a");
  const digest = { digest: "daily", digestAt: "09:30", digestTimeZone: "UTC" };
  const plain = previewOrderFinalRouting(record, owner("order-a"), settings([pref("email", digest)]), OBSERVED);
  assert.deepEqual(plain.routes[1], { channel: "email", delivery: "external-disabled", skipped: null,
    notBefore: DAY_START + 9 * 3600 + 1800, deferredSeconds: DAY_START + 9 * 3600 + 1800 - OBSERVED, deferredBy: ["digest"] });
  // A 23:00 digest lands in 22:00-07:00 quiet hours, so it moves to 07:00 the next day.
  const both = previewOrderFinalRouting(record, owner("order-a"),
    settings([pref("in-app", { digest: "daily", digestAt: "23:00", digestTimeZone: "UTC", quietHours: QUIET_UTC })]), OBSERVED);
  assert.deepEqual([both.routes[0].notBefore, both.routes[0].deferredBy], [DAY_START + 86400 + 7 * 3600, ["digest", "quiet-hours"]]);
  // A digest slot exactly now is not a deferral.
  const onSlot = previewOrderFinalRouting(record, owner("order-a"), settings([pref("email", digest)]), DAY_START + 9 * 3600 + 1800);
  assert.deepEqual([onSlot.routes[1].deferredSeconds, onSlot.routes[1].deferredBy], [0, []]);
});

test("the orders schedule matches nextNotificationTime for every category", () => {
  const record = finalOrder("order-a");
  const timing = { channel: "in-app", enabled: true, digest: "daily", digestAt: "06:15", digestTimeZone: "Asia/Tokyo",
    quietHours: { timeZone: "America/New_York", start: "21:00", end: "06:30" } };
  for (const now of [OBSERVED, OBSERVED + 3600 * 5, DAY_START + 86400 * 3 + 777]) {
    const expected = NOTIFICATION_CATEGORIES.map(category => nextNotificationTime({ ...timing, category } as Preference, now));
    assert.equal(new Set(expected).size, 1, "the category must not change any instant");
    const preview = previewOrderFinalRouting(record, owner("order-a"), settings([{ ...timing, category: "orders" }]), now);
    assert.equal(preview.routes[0].notBefore, expected[0]);
    assert.equal(preview.routes[0].deferredSeconds, expected[0] - now);
  }
});

test("an unbound owner binding is refused without an event", () => {
  const record = finalOrder("order-a");
  const bindings: OrderOwnerBinding[] = [
    owner("order-b"), owner("order-a", { principal: "key-b" }), owner("order-a", { ownerId: "" }),
    owner("order-a", { ownerId: "user a" }), { ...owner("order-a"), synthetic: false } as unknown as OrderOwnerBinding,
    null as unknown as OrderOwnerBinding,
  ];
  for (const binding of bindings) {
    const preview = previewOrderFinalRouting(record, binding, settings([pref("in-app")]), OBSERVED);
    assert.deepEqual(preview, { synthetic: true, outcome: "none", refusal: "unbound-owner", event: null, text: null,
      recipientId: null, routes: [] }, JSON.stringify(binding));
  }
  // A record with no API key has no owner to tell, even with an otherwise right binding.
  const keyless = { ...record, principal: null };
  assert.equal(previewOrderFinalRouting(keyless, owner("order-a"), settings([pref("in-app")]), OBSERVED).refusal, "unbound-owner");
});

test("preferences saved by another account never route the alert", () => {
  const record = finalOrder("order-a");
  const preview = previewOrderFinalRouting(record, owner("order-a"), settings([pref("in-app")], "user-b"), OBSERVED);
  assert.deepEqual(preview, { synthetic: true, outcome: "none", refusal: "preferences-not-owner", event: null, text: null,
    recipientId: null, routes: [] });
  // The binding decides the recipient, never the settings: user-b cannot redirect user-a's alert.
  const rebound = previewOrderFinalRouting(record, owner("order-a", { ownerId: "user-b" }), settings([pref("in-app")], "user-b"), OBSERVED);
  assert.equal(rebound.recipientId, "user-b");
  assert.deepEqual(rebound.event?.recipientIds, ["user-b"]);
});

test("missing or disabled preferences are no permission", () => {
  const record = finalOrder("order-a");
  for (const preferences of [[], [pref("in-app", { enabled: false })], NOTIFICATION_CHANNELS.map(channel => pref(channel, { enabled: false }))]) {
    const preview = previewOrderFinalRouting(record, owner("order-a"), settings(preferences), OBSERVED);
    assert.equal(preview.outcome, "none");
    assert.equal(preview.refusal, "no-enabled-channel");
    assert.equal(preview.event?.kind, "order-finalized", "the owner's own event stays visible to the host");
    assert.deepEqual(preview.routes, []);
  }
});

test("landed or failed records with disagreeing fields are never called final", () => {
  const landed = finalOrder("order-a");
  const failed = finalOrder("order-f", REVERT);
  const cases: OrderFinalAlertSource[] = [
    { ...landed, error: REVERT }, { ...failed, error: null }, { ...landed, slot: null }, { ...landed, signature: null },
    { ...landed, state: "failed" }, { ...landed, history: [] },
  ];
  for (const record of cases) {
    const preview = previewOrderFinalRouting(record, owner(record.requestId), settings([pref("in-app")]), OBSERVED);
    assert.equal(preview.refusal, "inconsistent-record");
    assert.equal(preview.event, null);
  }
});

test("rendered previews leak no wallet, amount, token, slot, signature, API key or note", () => {
  for (const [id, err] of [["order-a", null], ["order-f", REVERT]] as const) {
    const base = finalOrder(id, err);
    const last = base.history.at(-1)!;
    const record = {
      ...base, payer: "PayerWalletFixture", destination: "DestinationWalletFixture", wallet: "OwnerWalletFixture",
      mint: "TokenMintFixture", token: "DOGEFIXTURE", amount: "123456789012", amountAtomic: 555_000_111n,
      history: [...base.history.slice(0, -1), { ...last, note: "PRIVATE-NOTE-FIXTURE" }],
    };
    const preview = previewOrderFinalRouting(record, owner(id), settings(NOTIFICATION_CHANNELS.map(channel =>
      pref(channel, { quietHours: QUIET_UTC }))), OBSERVED);
    assert.equal(preview.outcome, "routed");
    // Drop the event ID digest: a hex digest may contain any digits by chance.
    const rendered = JSON.stringify(preview).replace(/orders:[0-9a-f]{64}/g, "orders:<digest>");
    for (const secret of ["Wallet", "Fixture", "FIXTURE", "123456789012", "555000111", String(SLOT), "sig-", "key-a",
      "InstructionError", "6001", "Custom", "note"]) {
      assert(!rendered.includes(secret), `${id} leaks ${secret}`);
    }
    assert.deepEqual(Object.keys(preview).sort(), ["event", "outcome", "recipientId", "refusal", "routes", "synthetic", "text"]);
  }
});

test("no wallet, amount or token field of the record is read", () => {
  const read = new Set<string>();
  const base = { ...finalOrder("order-a"), payer: "x", destination: "x", wallet: "x", mint: "x", amount: "1" };
  const forbidden = ["payer", "destination", "wallet", "mint", "amount", "recoveryTerms", "absence", "lastValidBlockHeight"];
  const record = new Proxy(base, {
    get(target, property, receiver) {
      if (typeof property === "string") {
        read.add(property);
        if (forbidden.includes(property)) throw new Error("wallet field read: " + property);
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const preview = previewOrderFinalRouting(record, owner("order-a"), settings([pref("in-app")]), OBSERVED);
  assert.equal(preview.outcome, "routed");
  assert.deepEqual([...read].sort(), ["error", "history", "principal", "requestId", "signature", "slot", "state"]);
});

test("malformed clocks and preferences throw instead of routing", () => {
  const record = finalOrder("order-a");
  const run = (preferences: readonly unknown[], now = OBSERVED, extra: Partial<OrderRoutingSettings> = {}) => () =>
    previewOrderFinalRouting(record, owner("order-a"), { ...settings(preferences), ...extra }, now);
  for (const now of [-1, 1.5, Number.NaN, OBSERVED - 1]) assert.throws(run([pref("in-app")], now), /Invalid notification clock/);
  const getter = Object.defineProperty({ category: "orders", channel: "in-app" }, "enabled", { get: () => true, enumerable: true });
  const hidden = Object.defineProperty(pref("in-app"), "extra", { value: 1, enumerable: false });
  for (const bad of [
    { ...pref("in-app"), category: "lifecycle" }, { channel: "in-app", enabled: true }, { ...pref("in-app"), extra: 1 },
    getter, hidden, { ...pref("in-app"), [Symbol("x")]: 1 }, Object.assign(Object.create({ inherited: 1 }), pref("in-app")),
    null, [pref("in-app")],
  ]) assert.throws(run([bad]), /Invalid order routing preference/);
  assert.throws(run([pref("sms")]), /Invalid notification preference/);
  assert.throws(run([pref("in-app", { quietHours: { timeZone: "Mars/Base", start: "22:00", end: "07:00" } })]), /time zone/);
  assert.throws(run([pref("in-app"), pref("in-app", { enabled: false })]), /Duplicate order routing preference/);
  assert.throws(run([...NOTIFICATION_CHANNELS.map(channel => pref(channel)), pref("in-app")]), /Invalid order routing settings/);
  assert.throws(run([pref("in-app")], OBSERVED, { synthetic: false as unknown as true }), /Invalid order routing settings/);
  assert.throws(run([pref("in-app")], OBSERVED, { preferences: "in-app" as unknown as [] }), /Invalid order routing settings/);
});

test("a replayed record gives the identical preview", () => {
  const preferences = [pref("in-app", { quietHours: QUIET_UTC }), pref("webhook", { digest: "daily", digestAt: "12:00", digestTimeZone: "UTC" })];
  const first = previewOrderFinalRouting(finalOrder("order-a"), owner("order-a"), settings(preferences), OBSERVED);
  const second = previewOrderFinalRouting(finalOrder("order-a"), owner("order-a"), settings(preferences), OBSERVED);
  assert.deepEqual(second, first);
  assert.equal(first.routes[3].notBefore, DAY_START + 12 * 3600);
  // The caller's preference objects are read, never changed.
  assert.deepEqual(preferences[0], { category: "orders", channel: "in-app", enabled: true, quietHours: QUIET_UTC });
});
