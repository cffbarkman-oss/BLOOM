import test from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { EXTERNAL_DELIVERY, previewWebhookDestination } from "../src/delivery.js";
import { NOTIFICATION_CHANNELS } from "../src/types.js";
import {
  ORDER_ALERT_COPY, orderAttemptClosableEvent, orderOutcomeUnknownEvent, type OrderAlertSource, type OrderOwnerBinding,
} from "../src/order-sources.js";
import {
  ORDER_ALERT_TEST_LABEL, ORDER_FINAL_ALERT_COPY, ORDER_FINAL_ALERT_KINDS, latestOrderAlertsWithFinal, orderAlertText,
  orderFinalEvent, type OrderAlertEvent, type OrderFinalAlertSource, type OrderFinalNotificationEvent,
} from "../src/order-final-sources.js";

// Edge cases only. The sibling suites cover the common paths and the real order state machine.
// Every record here is a frozen literal, so a write to an input throws.
const T = 1_765_000_000_000;
const LATEST_MS = 8_640_000_000_000_000;
const REVERT = { InstructionError: [0, { Custom: 6001 }] };
const LONGEST_ID = "a".repeat(200);

function deepFreeze<V>(value: V): V {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function assertDeepFrozen(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  assert(Object.isFrozen(value));
  Object.values(value).forEach(assertDeepFrozen);
}

/** A finalized landing whose last history step is number `step`. */
function landed(requestId: string, step = 3, overrides: object = {}): OrderFinalAlertSource {
  const history = Array.from({ length: step + 1 }, (_, index) =>
    ({ state: index === step ? "landed" : "submitted", at: T + index * 1000 }));
  return deepFreeze({ requestId, principal: "key-a", state: "landed", signature: "sig-" + requestId, slot: 7, error: null,
    lastValidBlockHeight: 500n, history, ...overrides });
}
const reverted = (requestId: string, error: unknown = REVERT): OrderFinalAlertSource => landed(requestId, 1,
  { state: "failed", error, history: [{ state: "submitted", at: T }, { state: "failed", at: T + 1000 }] });
const bind = (requestId: string, overrides: object = {}): OrderOwnerBinding =>
  deepFreeze({ synthetic: true, requestId, principal: "key-a", ownerId: "user-a", ...overrides });

const HELD = "unknown-pending-reconciliation";
/** Held at history step `step`, `at` ms after T: the source of an O3. */
const heldRecord = (requestId: string, step: number, at: number, signature = "sig-" + requestId): OrderAlertSource => deepFreeze({
  requestId, principal: "key-a", state: HELD, signature, lastValidBlockHeight: 500n,
  history: Array.from({ length: step + 1 }, (_, index) =>
    index === step ? { state: HELD, at: T + at } : { state: "submitted", at: T }),
});

function final(requestId: string, step = 3, ownerId = "user-a", overrides: object = {}): OrderFinalNotificationEvent {
  const alert = orderFinalEvent(landed(requestId, step, overrides), bind(requestId, { ownerId }));
  assert(alert);
  return alert;
}
function unknown(requestId: string, step = 1, at = 1000, ownerId = "user-a", signature?: string): OrderAlertEvent {
  const alert = orderOutcomeUnknownEvent(heldRecord(requestId, step, at, signature), bind(requestId, { ownerId }), 501n);
  assert(alert);
  return alert;
}
function closable(requestId: string): OrderAlertEvent {
  const alert = orderAttemptClosableEvent(deepFreeze({
    requestId, principal: "key-a", state: "rejected", signature: "sig-" + requestId, lastValidBlockHeight: 500n,
    recoveryTerms: { startSlot: 100 }, absence: { slot: 200, blockHeight: "501", historyFromSlot: 90 },
    history: [{ state: "submitted", at: T }, { state: HELD, at: T + 1000 },
      { state: "rejected", at: T + 2000, note: "Finalized reconciliation found no execution." }],
  }), bind(requestId));
  assert(alert);
  return alert;
}

function permutations<V>(items: readonly V[]): V[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, index) => permutations(items.filter((_, other) => other !== index)).map(rest => [item, ...rest]));
}

/** The threads for every arrival order, which must all be the same. */
function threadsInAnyOrder(alerts: readonly OrderAlertEvent[]): ReturnType<typeof latestOrderAlertsWithFinal> {
  const expected = latestOrderAlertsWithFinal(Object.freeze([...alerts]));
  for (const arrival of permutations(alerts)) {
    const before = [...arrival];
    // Not frozen here, so an in-place sort would show as a changed order.
    assert.deepEqual(latestOrderAlertsWithFinal(arrival), expected);
    assert(arrival.length === before.length && arrival.every((alert, index) => alert === before[index]), "input order kept");
  }
  assertDeepFrozen(expected);
  return expected;
}

test("every external channel is listed and none can be switched on", () => {
  const external = NOTIFICATION_CHANNELS.filter(channel => channel !== "in-app");
  assert.deepEqual(Object.keys(EXTERNAL_DELIVERY).sort(), [...external].sort());
  const flags = EXTERNAL_DELIVERY as unknown as Record<string, unknown>;
  for (const channel of external) {
    assert.throws(() => { flags[channel] = true; }, TypeError, channel);
    assert.throws(() => Object.defineProperty(flags, channel, { value: true }), TypeError, channel);
    assert.throws(() => { delete flags[channel]; }, TypeError, channel);
    assert.equal(flags[channel], false, channel);
  }
  assert.throws(() => { flags.sms = true; }, TypeError);
  assert.equal(flags.sms, undefined);
});

test("an accepted preview is the bare origin of the real host", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["https://example.invalid/hook?token=fixture-a&sig=fixture-b#fixture-c", "https://example.invalid"],
    ["https://fixture-user@example.invalid", "https://example.invalid"],
    ["https://:fixture-pass@example.invalid:8443/", "https://example.invalid:8443"],
    ["https://fixture%40user:fixture-pass@example.invalid/", "https://example.invalid"],
    // The name before the at sign is userinfo, never the shown host.
    ["https://trusted.invalid@other.invalid/fixture", "https://other.invalid"],
    // A backslash ends the host, so the at sign belongs to the path.
    ["https://example.invalid\\@other.invalid/fixture", "https://example.invalid"],
    ["https://example.invalid?@other.invalid/fixture", "https://example.invalid"],
    ["https://example.invalid#@other.invalid/fixture", "https://example.invalid"],
    ["HTTPS://EXAMPLE.INVALID:443/FIXTURE", "https://example.invalid"],
    [" \n\thttps://example.invalid/fixture \r\n", "https://example.invalid"],
    ["https://b\u00fccher.invalid/fixture", "https://xn--bcher-kva.invalid"],
  ];
  for (const [destination, origin] of cases) assert.equal(previewWebhookDestination(destination), origin, destination);
});

test("a refused destination leaks nothing through the error", () => {
  const refused: readonly unknown[] = [
    "", " ", "fixture-token", "//example.invalid/fixture", "/fixture", "example.invalid/fixture", "https://", "https://?token=fixture",
    "https://fixture-user:fixture-pass@", "https://fixture-user:fixture-pass@example.invalid:65536/", "https://fixture host.invalid/",
    "https://fixture%zz.invalid/", "https://[fixture]/", "http://fixture-user:fixture-pass@example.invalid/?token=fixture",
    "wss://example.invalid/fixture", "ftp://fixture:fixture@example.invalid/", "javascript:fixture", "data:text/plain,fixture",
    // The origin of a blob URL is its inner HTTPS origin, yet it is no HTTPS destination.
    "blob:https://example.invalid/fixture",
    null, undefined, 7, true, Symbol("fixture"), {}, ["fixture"],
    { toString() { throw new Error("fixture"); } },
  ];
  for (const destination of refused) {
    const label = inspect(destination);
    let caught: unknown;
    try { previewWebhookDestination(destination as string); } catch (error) { caught = error; }
    assert(caught instanceof Error, label);
    assert.equal(caught.message, "not a valid HTTPS webhook URL", label);
    // The URL parser's own error carries the raw text in "input" and could travel on as "cause".
    assert.deepEqual(Object.getOwnPropertyNames(caught).sort(), ["message", "stack"], label);
    assert.doesNotMatch(inspect(caught, { showHidden: true, depth: 5 }), /fixture/i, label);
  }
});

test("a binding with a missing or near-miss field tells nobody", () => {
  const record = landed("order-a");
  assert.equal(orderFinalEvent(record, bind("order-a"))?.recipientIds[0], "user-a");
  for (const field of ["synthetic", "requestId", "principal", "ownerId"]) {
    const missing = Object.fromEntries(Object.entries(bind("order-a")).filter(([name]) => name !== field));
    assert.equal(orderFinalEvent(record, deepFreeze(missing) as unknown as OrderOwnerBinding), null, "no " + field);
  }
  const nearMisses: readonly object[] = [
    { synthetic: 1 }, { synthetic: "true" }, { synthetic: Object(true) },
    { requestId: "Order-a" }, { requestId: "order-a " }, { requestId: "order-" }, { requestId: ["order-a"] },
    { principal: "KEY-A" }, { principal: " key-a" }, { principal: "key-" }, { principal: ["key-a"] }, { principal: null },
    { ownerId: "user-a\n" }, { ownerId: "-user-a" }, { ownerId: ":user-a" }, { ownerId: "user/a" }, { ownerId: "us\u00e9r" },
    { ownerId: ["user-a"] }, { ownerId: 7 }, { ownerId: null }, { ownerId: LONGEST_ID + "a" },
  ];
  for (const overrides of nearMisses) {
    assert.equal(orderFinalEvent(record, bind("order-a", overrides)), null, inspect(overrides));
  }
  assert.equal(orderFinalEvent(record, bind("order-a", { ownerId: LONGEST_ID }))?.recipientIds[0], LONGEST_ID);
  // Two absent values that match each other are still no owner.
  for (const principal of [null, undefined, "", 7]) {
    const unowned = landed("order-a", 3, { principal });
    assert.equal(orderFinalEvent(unowned, bind("order-a", { principal })), null, "both principals " + String(principal));
  }
  for (const requestId of [undefined, "", "-order", LONGEST_ID + "a"]) {
    const unnamed = landed("order-a", 3, { requestId });
    assert.equal(orderFinalEvent(unnamed, bind("order-a", { requestId })), null, "both requests " + String(requestId));
  }
});

test("final records are exact at the edges of time, slot, signature and error", () => {
  const only = (at: number): object => ({ history: [{ state: "landed", at }] });
  for (const [at, seconds] of [[0, 0], [999, 0], [1000, 1], [T + 999, T / 1000], [LATEST_MS, LATEST_MS / 1000]]) {
    const alert = orderFinalEvent(landed("order-a", 0, only(at)), bind("order-a"));
    assert.deepEqual(alert && [alert.observedAt, alert.step], [seconds, 0], String(at));
  }
  const accepts = (overrides: object): boolean => orderFinalEvent(landed("order-a", 3, overrides), bind("order-a")) !== null;
  assert(accepts({ slot: 0 }) && accepts({ slot: Number.MAX_SAFE_INTEGER }));
  for (const slot of [Number.MAX_SAFE_INTEGER + 1, Number.NaN, "7", 7n, undefined]) assert(!accepts({ slot }), String(slot));
  assert(accepts({ signature: "s" }) && accepts({ signature: "s".repeat(256) }));
  for (const signature of ["s".repeat(257), "sig\n", "sig\u007f", "s\u00efg", ["sig"], undefined]) {
    assert(!accepts({ signature }), inspect(signature));
  }
  // Only null means no error. A falsy error is an error, so it never reads as a landing.
  for (const error of [0, "", false, Number.NaN]) {
    assert(!accepts({ error }), inspect(error));
    assert.equal(orderFinalEvent(reverted("order-b", error), bind("order-b"))?.kind, "order-reverted", inspect(error));
  }
});

test("an event is a detached copy that repeats exactly and leaves its inputs alone", () => {
  const record = structuredClone(landed("order-a")) as { -readonly [K in keyof OrderFinalAlertSource]: OrderFinalAlertSource[K] };
  const binding = { ...bind("order-a") } as { -readonly [K in keyof OrderOwnerBinding]: OrderOwnerBinding[K] };
  const alert = orderFinalEvent(record, binding);
  assert.deepEqual(record, landed("order-a"));
  assert.deepEqual(binding, bind("order-a"));
  assertDeepFrozen(alert);
  const kept = structuredClone(alert);
  record.requestId = "order-b";
  record.state = "failed";
  binding.ownerId = "user-b";
  assert.deepEqual(alert, kept);
  assert.deepEqual(orderFinalEvent(landed("order-a"), bind("order-a")), kept);
});

test("one outcome cannot reach two owners", () => {
  // The event ID leaves the owner out, so a second owner is a conflict and not a second alert.
  const mine = final("order-a");
  const theirs = final("order-a", 3, "user-b");
  assert.equal(mine.eventId, theirs.eventId);
  for (const input of permutations([mine, theirs])) {
    assert.throws(() => latestOrderAlertsWithFinal(input), { message: "Conflicting order notification identity" });
  }
  // The order, the signature, the step and the kind each give another identity.
  const ids = [mine, final("order-b", 3, "user-a", { signature: "sig-order-a" }),
    final("order-a", 3, "user-a", { signature: "sig-other" }), final("order-a", 4),
    orderFinalEvent(landed("order-a", 3, { state: "failed", error: REVERT,
      history: [...landed("order-a").history.slice(0, 3), { state: "failed", at: T + 3000 }] }), bind("order-a"))!]
    .map(alert => alert.eventId);
  assert.equal(new Set(ids).size, ids.length);
});

test("equal timestamps never decide: the higher step is current", () => {
  // The hold, its repeat and the landing all fall inside one second.
  const first = unknown("order-a", 1, 100);
  const second = unknown("order-a", 2, 200);
  const outcome = final("order-a", 3, "user-a", { history: [...heldRecord("order-a", 2, 200).history, { state: "landed", at: T + 300 }] });
  assert.deepEqual([first, second, outcome].map(alert => alert.observedAt), [T / 1000, T / 1000, T / 1000]);
  assert.deepEqual(threadsInAnyOrder([first, second, outcome]), [
    { ownerId: "user-a", requestId: "order-a", current: outcome, superseded: [second, first] },
  ]);
});

test("a full tie of open alerts breaks the same way in every arrival order", () => {
  // Same order, step and second. Only the signature differs, so the event ID orders them.
  const tied = ["sig-1", "sig-2", "sig-3"].map(signature => unknown("order-a", 1, 1000, "user-a", signature));
  const sorted = [...tied].sort((a, b) => a.eventId < b.eventId ? -1 : 1);
  assert.deepEqual(threadsInAnyOrder(tied), [
    { ownerId: "user-a", requestId: "order-a", current: sorted[0], superseded: sorted.slice(1) },
  ]);
  // At one step the later second comes first, whatever the event ID.
  const later = tied.map((alert, index) => deepFreeze({ ...alert, observedAt: alert.observedAt + index }));
  assert.deepEqual(threadsInAnyOrder(later), [
    { ownerId: "user-a", requestId: "order-a", current: later[2], superseded: [later[1], later[0]] },
  ]);
});

test("an open alert at or after the final step is refused at any timestamp", () => {
  const outcome = final("order-a", 3);
  for (const at of [0, 3000, 9000]) {
    for (const input of permutations([outcome, unknown("order-a", 3, at), unknown("order-a", 1)])) {
      assert.throws(() => latestOrderAlertsWithFinal(input), { message: "Conflicting final order outcome" });
    }
  }
  // Nothing may follow an outcome, even inside the same second.
  for (const input of permutations([outcome, unknown("order-a", 4, 3000), unknown("order-a", 1)])) {
    assert.throws(() => latestOrderAlertsWithFinal(input), { message: "Conflicting final order outcome" });
  }
  // The same landing read from two history lengths is two outcomes for one order.
  for (const input of permutations([outcome, final("order-a", 4), unknown("order-a", 1)])) {
    assert.throws(() => latestOrderAlertsWithFinal(input), { message: "Conflicting final order outcome" });
  }
});

test("one order ID under two owners makes two separate threads", () => {
  const mine = final("order-a", 3, "user-a", { signature: "sig-mine" });
  const theirs = unknown("order-a", 5, 9000, "user-b", "sig-theirs");
  assert.deepEqual(threadsInAnyOrder([mine, theirs, unknown("order-a", 1)]), [
    { ownerId: "user-a", requestId: "order-a", current: mine, superseded: [unknown("order-a", 1)] },
    { ownerId: "user-b", requestId: "order-a", current: theirs, superseded: [] },
  ]);
});

test("replayed copies count once, and threads sort by code unit", () => {
  const nine = final("order-9");
  const ten = final("order-10");
  const upper = final("order-Z", 3, "user-Z");
  const copies = [nine, structuredClone(nine), { ...ten }, ten, upper].map(deepFreeze);
  const threads = threadsInAnyOrder(copies);
  assert.deepEqual(threads.map(thread => [thread.ownerId, thread.requestId, thread.superseded.length]),
    [["user-Z", "order-Z", 0], ["user-a", "order-10", 0], ["user-a", "order-9", 0]]);
  assert.deepEqual(threads.map(thread => thread.current), [upper, ten, nine]);
});

test("a hole or an array-like list is refused, not skipped", () => {
  const outcome = final("order-a");
  const holed = [outcome];
  holed[2] = outcome;
  const lists: readonly unknown[] = [holed, new Array(1), { 0: outcome, length: 1 }, new Set([outcome]), null, undefined];
  for (const list of lists) {
    assert.throws(() => latestOrderAlertsWithFinal(list as OrderAlertEvent[]), { message: "Invalid order notification event" });
  }
});

test("every kind shows the devnet label, current or superseded, whatever the alert claims", () => {
  assert.equal(ORDER_ALERT_TEST_LABEL, "Devnet test. Not real funds.");
  const o2 = orderFinalEvent(reverted("order-b"), bind("order-b"));
  assert(o2);
  const threads = latestOrderAlertsWithFinal([final("order-a"), unknown("order-a"), o2, closable("order-c")]);
  const shown = threads.flatMap(thread => [thread.current, ...thread.superseded]);
  assert.deepEqual(shown.map(alert => alert.kind),
    ["order-finalized", "order-outcome-unknown", "order-reverted", "order-attempt-closable"]);
  const copy = { ...ORDER_ALERT_COPY, ...ORDER_FINAL_ALERT_COPY };
  assert.deepEqual(Object.keys(ORDER_FINAL_ALERT_COPY), [...ORDER_FINAL_ALERT_KINDS]);
  for (const alert of shown) {
    const expected = { ...copy[alert.kind], label: ORDER_ALERT_TEST_LABEL, href: "/orders/" + alert.subjectId };
    const text = orderAlertText(alert);
    assert.deepEqual(text, expected, alert.kind);
    assertDeepFrozen(text);
    // Text planted on the alert never replaces the fixed copy or the label.
    const planted = deepFreeze({ ...alert, label: "Real funds", title: "Claim now", body: "Sign here", href: "/planted", amount: 5n });
    assert.deepEqual(orderAlertText(planted), expected, alert.kind);
    // Without the synthetic mark there is no text at all.
    for (const synthetic of [false, undefined, 1, "true"]) {
      assert.equal(orderAlertText({ ...alert, synthetic } as unknown as OrderAlertEvent), null, alert.kind);
    }
  }
});

test("the order link escapes the ID and is refused past the ID limit", () => {
  const outcome = final("order:a.b_c-1");
  assert.equal(orderAlertText(outcome)?.href, "/orders/order%3Aa.b_c-1");
  assert.equal(orderAlertText({ ...outcome, subjectId: LONGEST_ID })?.href, "/orders/" + LONGEST_ID);
  for (const subjectId of [LONGEST_ID + "a", "", "..", "order-a/../b", "order-a?x=1", "order-a\n", "//example"]) {
    assert.equal(orderAlertText({ ...outcome, subjectId }), null, subjectId);
  }
  for (const kind of ["constructor", "__proto__", "toString", "Order-finalized", ["order-finalized"]]) {
    assert.equal(orderAlertText({ ...outcome, kind } as unknown as OrderAlertEvent), null, String(kind));
  }
});
