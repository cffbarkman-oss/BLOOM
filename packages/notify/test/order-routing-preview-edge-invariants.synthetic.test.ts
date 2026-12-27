import test from "node:test";
import assert from "node:assert/strict";
import {
  NOTIFICATION_CHANNELS, previewOrderFinalRouting,
  type OrderFinalRoutingPreview, type OrderOwnerBinding, type OrderRoutingSettings,
} from "../src/index.js";
import type { OrderFinalAlertSource } from "../src/order-final-sources.js";

// Edge cases only. The sibling suite runs the real order state machine.
// Literal records also reach the epoch and year 9999.
const at = (iso: string): number => Date.parse(iso) / 1000;
const OBSERVED = at("2026-07-01T00:00:00Z");
const LAST_CLOCK = at("9999-12-28T23:59:59Z");
const REVERT = { InstructionError: [0, { Custom: 6001 }] };

const PREFERENCE = "Invalid order routing preference";
const SETTINGS = "Invalid order routing settings";
const DUPLICATE = "Duplicate order routing preference";
const CLOCK = "Invalid notification clock";

type Id = "a" | "b";
/** Order a belongs to key-a and user-a, order b to key-b and user-b. */
const order = (id: Id, state = "landed", observedAt = OBSERVED): OrderFinalAlertSource => ({
  requestId: "order-" + id, principal: "key-" + id, state, signature: "sig-" + id, slot: 7, lastValidBlockHeight: 500n,
  error: state === "failed" ? REVERT : null,
  history: [{ state: "submitted", at: observedAt * 1000 }, { state, at: observedAt * 1000 + 999 }],
});
const bind = (id: Id, overrides: object = {}): OrderOwnerBinding =>
  ({ synthetic: true, requestId: "order-" + id, principal: "key-" + id, ownerId: "user-" + id, ...overrides });
/** Frozen, so any write to a caller's row throws. */
const row = (channel: string, extra: object = {}): object =>
  Object.freeze({ category: "orders", channel, enabled: true, ...extra });
const saved = (preferences: unknown, ownerId: unknown = "user-a"): OrderRoutingSettings =>
  ({ synthetic: true, ownerId, preferences }) as OrderRoutingSettings;
const GOOD = [row("in-app")];
/** Throws "touched" on any field read. */
const untouchable = new Proxy({}, { get: () => { throw new Error("touched"); } });

function assertDeepFrozen(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  assert(Object.isFrozen(value));
  Object.values(value).forEach(assertDeepFrozen);
}

/** Every preview here passes through this check of its own shape. */
function run(record: unknown, binding: unknown, settings: unknown, now: unknown): OrderFinalRoutingPreview {
  const preview = previewOrderFinalRouting(record as OrderFinalAlertSource, binding as OrderOwnerBinding,
    settings as OrderRoutingSettings, now as number);
  assertDeepFrozen(preview);
  assert.equal(preview.outcome, preview.refusal === null ? "routed" : "none");
  assert.equal(preview.routes.length, preview.refusal === null ? NOTIFICATION_CHANNELS.length : 0);
  assert.equal(preview.recipientId, preview.event === null ? null : preview.event.recipientIds[0]);
  assert.equal(preview.text === null, preview.event === null);
  return preview;
}
const forOwner = (preferences: unknown, now: unknown = OBSERVED): OrderFinalRoutingPreview =>
  run(order("a"), bind("a"), saved(preferences), now);
const refuses = (call: () => unknown, message: string, label?: string): void =>
  assert.throws(call, { name: "Error", message }, label);
/** A refusal that says nothing about the order or its owner. */
const silent = (refusal: string) =>
  ({ synthetic: true, outcome: "none", refusal, event: null, text: null, recipientId: null, routes: [] });

test("a malformed clock throws before any caller object is read", () => {
  const clocks: readonly unknown[] = [
    Number.NaN, -1, -OBSERVED, -0, 0.5, OBSERVED + 0.5, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
    LAST_CLOCK + 1, 2 ** 53, OBSERVED * 1000, // the last one is milliseconds passed as seconds
    String(OBSERVED), BigInt(OBSERVED), new Date(OBSERVED * 1000), Object(OBSERVED), [OBSERVED], null, undefined, true,
  ];
  for (const now of clocks) {
    const label = typeof now + " " + String(now);
    refuses(() => run(untouchable, untouchable, untouchable, now), CLOCK, label);
    refuses(() => run(order("a"), bind("a"), saved(GOOD), now), CLOCK, label);
  }
  refuses(() => run(untouchable, untouchable, untouchable, OBSERVED), "touched");
});

test("clock bounds are exact at finality, the epoch and year 9999", () => {
  // Finality is noted 999 ms into its second and rounds down.
  for (const observedAt of [0, OBSERVED, LAST_CLOCK]) {
    const [inApp] = run(order("a", "landed", observedAt), bind("a"), saved(GOOD), observedAt).routes;
    // At the epoch both numbers are 0, still a real instant.
    assert.deepEqual(inApp, { channel: "in-app", delivery: "in-app", skipped: null, notBefore: observedAt,
      deferredSeconds: 0, deferredBy: [] });
    refuses(() => run(order("a", "landed", observedAt), bind("a"), saved(GOOD), observedAt - 1), CLOCK);
  }
  // A well-formed early clock reveals nothing without a bound, final record.
  assert.deepEqual(run(order("a"), bind("b"), saved(GOOD), OBSERVED - 1), silent("unbound-owner"));
  assert.deepEqual(run(order("a", "pending"), bind("a"), saved(GOOD), OBSERVED - 1), silent("not-final"));
});

test("malformed settings throw before the record or binding is read", () => {
  const good = saved(GOOD);
  const five = [...NOTIFICATION_CHANNELS, "in-app"].map(channel => row(channel));
  const cases: readonly (readonly [string, unknown])[] = [
    ["undefined", undefined], ["null", null], ["string", "settings"], ["number", 7], ["array", []], ["empty", {}],
    ["function", Object.assign(() => 0, good)],
    ...[undefined, null, false, 1, "true"].map(value => ["synthetic " + String(value), { ...good, synthetic: value }] as const),
    ["no list", saved(undefined)], ["null list", saved(null)], ["row as list", saved(GOOD[0])],
    ["array-like", saved({ 0: GOOD[0], length: 1 })], ["set", saved(new Set(GOOD))], ["iterator", saved(GOOD.values())],
    // The size limit comes first, so no row of an oversized list is read.
    ["five rows", saved(five)], ["five holes", saved(new Array(5))], ["five unreadable rows", saved(new Array(5).fill(untouchable))],
  ];
  for (const [label, settings] of cases) refuses(() => run(untouchable, untouchable, settings, OBSERVED), SETTINGS, label);
  refuses(() => run(untouchable, untouchable, good, OBSERVED), "touched");
});

test("one malformed row spoils the list at any position", () => {
  class SavedRow { category = "orders"; channel = "push"; enabled = true; }
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const push = row("push");
  const bad: readonly (readonly [string, unknown])[] = [
    ["undefined", undefined], ["string", "push"], ["number", 7], ["function", Object.assign(() => 0, { category: "orders" })],
    ["map", new Map(Object.entries(push))], ["class", new SavedRow()], ["revoked proxy", revoked.proxy],
    ["hidden known key", Object.defineProperty({ ...push }, "digest", { value: "immediate", enumerable: false })],
    ["category getter", Object.defineProperty({ ...push }, "category", { get: () => "orders", enumerable: true })],
    ["setter only", Object.defineProperty({ ...push }, "digest", { set: () => {}, enumerable: true })],
    ["own __proto__ key", JSON.parse('{"category":"orders","channel":"push","enabled":true,"__proto__":{}}')],
    ["misspelled key", { ...push, quiethours: undefined }],
    ...[undefined, null, "", "Orders", " orders", "wallet-activity", ["orders"], Object("orders")].map(category =>
      ["category " + typeof category + " " + String(category), { ...push, category }] as const),
  ];
  for (const [label, value] of bad) {
    for (const list of [[value], [value, row("in-app")], [row("in-app"), row("email"), value]]) {
      refuses(() => forOwner(list), PREFERENCE, label);
    }
  }
  // The gap in this list is a hole, not a typo.
  refuses(() => forOwner([row("in-app"), , row("email")]), PREFERENCE, "hole");
  // A bare object without a prototype is still plain data.
  assert.equal(forOwner([Object.assign(Object.create(null), push)]).routes[2].notBefore, OBSERVED);
});

test("a disabled row is checked as strictly as an enabled one", () => {
  const cases: readonly (readonly [object, string])[] = [
    [{ channel: "In-App" }, "Invalid notification preference"],
    [{ digest: "hourly" }, "Invalid notification preference"],
    [{ digest: "daily", digestAt: "24:00", digestTimeZone: "UTC" }, "Invalid notification civil time"],
    [{ digest: "daily", digestAt: "09:00" }, "Invalid notification time zone"],
    [{ digestAt: "09:00" }, "Unexpected notification digest time"],
    [{ quietHours: { timeZone: "UTC", start: "22:00", end: "22:00" } }, "Invalid notification quiet hours"],
    [{ quietHours: { timeZone: "UTC", start: "22:00", end: "7:00" } }, "Invalid notification civil time"],
  ];
  for (const [extra, message] of cases) {
    for (const enabled of [true, false]) refuses(() => forOwner([row("email"), row("in-app", { enabled, ...extra })]), message);
  }
  // Only a real boolean is an opt-in or an opt-out.
  for (const enabled of [undefined, null, 0, 1, "true", "false", Object(false)]) {
    refuses(() => forOwner([row("in-app", { enabled })]), "Invalid notification preference", typeof enabled + " " + String(enabled));
  }
});

test("a second row for any channel throws, whatever it says", () => {
  const quiet = { quietHours: { timeZone: "UTC", start: "22:00", end: "07:00" } };
  for (const channel of NOTIFICATION_CHANNELS) {
    const others = NOTIFICATION_CHANNELS.filter(name => name !== channel).map(name => row(name));
    const same = row(channel);
    for (const [first, second] of [
      [same, same], [same, row(channel, { enabled: false })], [row(channel, { enabled: false }), same],
      [row(channel, { enabled: false }), row(channel, { enabled: false })], [same, row(channel, quiet)],
    ]) {
      for (const list of [[first, second], [first, others[0], others[1], second], [others[2], first, second]]) {
        refuses(() => forOwner(list), DUPLICATE, channel);
      }
    }
    refuses(() => forOwner([same, same, same, same]), DUPLICATE, channel);
    // Four rows are fine when each channel has its own.
    assert.equal(forOwner([...others, same]).refusal, null, channel);
  }
  // Every row is checked before the rows are compared.
  refuses(() => forOwner([GOOD[0], GOOD[0], null]), PREFERENCE);
});

test("no refusal hides a malformed or duplicate row", () => {
  const cases: readonly (readonly [string, unknown, unknown, string, object])[] = [
    ["unbound-owner", order("a"), bind("b"), "user-a", row("in-app")],
    ["unbound-owner", null, null, "user-a", row("in-app")],
    ["not-final", order("a", "pending"), bind("a"), "user-a", row("in-app")],
    ["inconsistent-record", { ...order("a"), slot: null }, bind("a"), "user-a", row("in-app")],
    ["preferences-not-owner", order("a"), bind("a"), "user-b", row("in-app")],
    ["no-enabled-channel", order("a"), bind("a"), "user-a", row("in-app", { enabled: false })],
  ];
  for (const [refusal, record, binding, settingsOwner, only] of cases) {
    const preview = (preferences: unknown) => () => run(record, binding, saved(preferences, settingsOwner), OBSERVED);
    assert.equal(preview([only])().refusal, refusal);
    refuses(preview([only, only]), DUPLICATE, refusal);
    refuses(preview([only, null]), PREFERENCE, refusal);
    refuses(preview(null), SETTINGS, refusal);
  }
});

test("every mix of missing, disabled and enabled rows is labelled exactly", () => {
  // Disabled rows carry a schedule that would defer, and it must not show.
  const schedule = { digest: "daily", digestAt: "12:00", digestTimeZone: "UTC",
    quietHours: { timeZone: "UTC", start: "11:00", end: "13:00" } };
  for (let mix = 0; mix < 3 ** NOTIFICATION_CHANNELS.length; mix += 1) {
    const choices = NOTIFICATION_CHANNELS.map((channel, place) =>
      ({ channel, choice: (["missing", "disabled", "enabled"] as const)[Math.floor(mix / 3 ** place) % 3] }));
    const rows = choices.filter(({ choice }) => choice !== "missing")
      .map(({ channel, choice }) => choice === "enabled" ? row(channel) : row(channel, { enabled: false, ...schedule }));
    const label = choices.map(({ choice }) => choice).join(" ");
    for (const list of [rows, [...rows].reverse()]) {
      const preview = forOwner(list);
      if (!choices.some(({ choice }) => choice === "enabled")) {
        assert.equal(preview.refusal, "no-enabled-channel", label);
        assert.equal(preview.recipientId, "user-a", label);
        continue;
      }
      assert.deepEqual(preview.routes, choices.map(({ channel, choice }) => choice === "enabled"
        ? { channel, delivery: channel === "in-app" ? "in-app" : "external-disabled", skipped: null,
          notBefore: OBSERVED, deferredSeconds: 0, deferredBy: [] }
        : { channel, delivery: null, skipped: choice === "missing" ? "no-preference" : "disabled",
          notBefore: null, deferredSeconds: null, deferredBy: [] }), label);
    }
  }
});

const daily = (digestAt: string, digestTimeZone = "UTC") => ({ digest: "daily", digestAt, digestTimeZone });
const quiet = (start: string, end: string, timeZone = "UTC") => ({ quietHours: { timeZone, start, end } });
const NIGHT = quiet("22:00", "07:00");

test("each deferral names only the causes that moved it", () => {
  const STOCKHOLM = "Europe/Stockholm";
  const stockholmNight = { ...daily("02:30", STOCKHOLM), ...quiet("22:00", "02:30", STOCKHOLM) };
  const cases: readonly (readonly [string, object, string, string, readonly string[]])[] = [
    ["quiet now, slot after the end", { ...daily("12:00"), ...NIGHT }, "2026-07-01T03:00:00Z", "2026-07-01T12:00:00Z", ["digest"]],
    ["quiet now, slot still inside", { ...daily("05:00"), ...NIGHT }, "2026-07-01T03:00:00Z", "2026-07-01T07:00:00Z", ["digest", "quiet-hours"]],
    ["slot is now, but quiet", { ...daily("05:00"), ...NIGHT }, "2026-07-01T05:00:00Z", "2026-07-01T07:00:00Z", ["quiet-hours"]],
    ["slot missed by a second", { ...daily("05:00"), ...NIGHT }, "2026-07-01T05:00:01Z", "2026-07-02T07:00:00Z", ["digest", "quiet-hours"]],
    ["slot on the quiet end", { ...daily("07:00"), ...NIGHT }, "2026-07-01T03:00:00Z", "2026-07-01T07:00:00Z", ["digest"]],
    ["slot on the quiet start", { ...daily("22:00"), ...NIGHT }, "2026-07-01T12:00:00Z", "2026-07-02T07:00:00Z", ["digest", "quiet-hours"]],
    ["slot a minute before quiet", { ...daily("21:59"), ...NIGHT }, "2026-07-01T12:00:00Z", "2026-07-01T21:59:00Z", ["digest"]],
    ["slot and quiet end are now", { ...daily("07:00"), ...NIGHT }, "2026-07-01T07:00:00Z", "2026-07-01T07:00:00Z", []],
    ["explicit immediate, quiet now", { digest: "immediate", ...NIGHT }, "2026-07-01T03:00:00Z", "2026-07-01T07:00:00Z", ["quiet-hours"]],
    ["explicit immediate, daytime", { digest: "immediate", ...NIGHT }, "2026-07-01T12:00:00Z", "2026-07-01T12:00:00Z", []],
    // 09:00 in Tokyo is 00:00 UTC, which is 20:00 in New York in July.
    ["two time zones", { ...daily("09:00", "Asia/Tokyo"), ...quiet("20:00", "21:00", "America/New_York") },
      "2026-07-01T12:00:00Z", "2026-07-02T01:00:00Z", ["digest", "quiet-hours"]],
    // Clocks go back. The digest takes the first 02:30. Quiet hours end at the second.
    ["repeated hour, both", stockholmNight, "2026-10-24T22:30:00Z", "2026-10-25T01:30:00Z", ["digest", "quiet-hours"]],
    ["repeated hour, slot is now", stockholmNight, "2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z", ["quiet-hours"]],
    ["repeated hour, slot gone", stockholmNight, "2026-10-25T01:00:00Z", "2026-10-26T01:30:00Z", ["digest"]],
    // Clocks go forward: 02:30 never happens, so both move to 03:00 local time.
    ["skipped hour", stockholmNight, "2027-03-27T23:30:00Z", "2027-03-28T01:00:00Z", ["digest"]],
  ];
  for (const [label, schedule, now, notBefore, deferredBy] of cases) {
    const { routes } = forOwner(NOTIFICATION_CHANNELS.map(channel => row(channel, schedule)), at(now));
    assert.deepEqual(routes, NOTIFICATION_CHANNELS.map(channel => ({
      channel, delivery: channel === "in-app" ? "in-app" : "external-disabled", skipped: null,
      notBefore: at(notBefore), deferredSeconds: at(notBefore) - at(now), deferredBy,
    })), label);
  }
});

test("each channel keeps its own schedule in one preview", () => {
  const now = at("2026-07-01T03:00:00Z");
  const rows = [row("in-app"), row("email", daily("12:00")), row("push", NIGHT), row("webhook", { ...daily("05:00"), ...NIGHT })];
  for (const list of [rows, [...rows].reverse()]) {
    assert.deepEqual(forOwner(list, now).routes.map(route => [route.channel, route.deferredSeconds, route.deferredBy]), [
      ["in-app", 0, []], ["email", 9 * 3600, ["digest"]], ["push", 4 * 3600, ["quiet-hours"]],
      ["webhook", 4 * 3600, ["digest", "quiet-hours"]],
    ]);
  }
});

test("only a fully matching owner chain routes", () => {
  const ids = ["a", "b"] as const;
  let routed = 0;
  for (const state of ["landed", "failed"]) for (const record of ids) for (const requestId of ids) for (const principal of ids) {
    for (const ownerId of ids) for (const settingsOwner of ids) {
      const binding = bind("a", { requestId: "order-" + requestId, principal: "key-" + principal, ownerId: "user-" + ownerId });
      const preview = run(order(record, state), binding, saved(GOOD, "user-" + settingsOwner), OBSERVED);
      const label = [state, record, requestId, principal, ownerId, settingsOwner].join(" ");
      if (requestId !== record || principal !== record) assert.deepEqual(preview, silent("unbound-owner"), label);
      else if (settingsOwner !== ownerId) assert.deepEqual(preview, silent("preferences-not-owner"), label);
      else {
        // The host may bind either user to an order. Its choice is the recipient.
        assert.deepEqual([preview.refusal, preview.recipientId, preview.event?.subjectId, preview.event?.kind, preview.text?.href],
          [null, "user-" + ownerId, "order-" + record, state === "landed" ? "order-finalized" : "order-reverted", "/orders/order-" + record], label);
        routed += 1;
      }
    }
  }
  assert.equal(routed, 8, "two states, two orders, two owners");
});

test("a stranger learns nothing about the order", () => {
  const inconsistent = { ...order("a"), signature: null };
  for (const record of [order("a"), order("a", "failed"), order("a", "pending"), inconsistent]) {
    assert.deepEqual(run(record, bind("b"), saved(GOOD, "user-b"), OBSERVED), silent("unbound-owner"));
  }
  assert.deepEqual(run(order("a", "pending"), bind("a"), saved(GOOD, "user-b"), OBSERVED), silent("not-final"));
  assert.deepEqual(run(inconsistent, bind("a"), saved(GOOD, "user-b"), OBSERVED), silent("inconsistent-record"));
  // "no-enabled-channel" carries the event, so the owner check must win.
  for (const preferences of [[], [row("in-app", { enabled: false })]]) {
    assert.deepEqual(run(order("a"), bind("a"), saved(preferences, "user-b"), OBSERVED), silent("preferences-not-owner"));
  }
});

test("a near-miss owner, key or order name never matches", () => {
  const cyrillic = "us\u0435r-a";
  for (const ownerId of [undefined, null, "", "User-a", " user-a", "user-a ", "user-a\n", "user-", "user-a1", cyrillic,
    ["user-a"], Object("user-a"), { toString: () => "user-a" }, 0, true]) {
    assert.deepEqual(run(order("a"), bind("a"), { ...saved(GOOD), ownerId }, OBSERVED), silent("preferences-not-owner"), String(ownerId));
  }
  for (const overrides of [
    { synthetic: "true" }, { synthetic: 1 }, { requestId: "Order-a" }, { requestId: ["order-a"] }, { principal: "key-A" },
    { principal: Object("key-a") }, { principal: undefined }, { ownerId: ["user-a"] }, { ownerId: "user-a\n" }, { ownerId: cyrillic },
    { ownerId: "-user-a" }, { ownerId: "u".repeat(201) },
  ]) {
    // The settings name the same owner, so only the binding check can refuse.
    const binding = bind("a", overrides);
    assert.deepEqual(run(order("a"), binding, saved(GOOD, binding.ownerId), OBSERVED), silent("unbound-owner"), JSON.stringify(overrides));
  }
  const longest = "u".repeat(200);
  assert.equal(run(order("a"), bind("a", { ownerId: longest }), saved(GOOD, longest), OBSERVED).recipientId, longest);
});

test("settings and rows that change between reads are read once", () => {
  /** Each field gives its first answer once, then the later one. */
  const changing = (ownerIds: readonly [string, string], lists: readonly [readonly unknown[], readonly unknown[]]) => {
    const reads = { ownerId: 0, preferences: 0 };
    return { reads, settings: { synthetic: true,
      get ownerId() { return ownerIds[reads.ownerId++ === 0 ? 0 : 1]; },
      get preferences() { return lists[reads.preferences++ === 0 ? 0 : 1]; } } };
  };
  // Each first answer refuses. Each later answer would route.
  const owners = changing(["user-b", "user-a"], [GOOD, GOOD]);
  assert.deepEqual(run(order("a"), bind("a"), owners.settings, OBSERVED), silent("preferences-not-owner"));
  const lists = changing(["user-a", "user-a"], [[], GOOD]);
  assert.equal(run(order("a"), bind("a"), lists.settings, OBSERVED).refusal, "no-enabled-channel");
  for (const { reads, settings } of [owners, lists]) {
    assert.deepEqual(reads, { ownerId: 1, preferences: 1 });
    assert.equal(run(order("a"), bind("a"), settings, OBSERVED).refusal, null, "the later answers do route");
  }
  let enabledReads = 0;
  const shifty = new Proxy({ category: "orders", channel: "in-app", enabled: true }, {
    get: () => { throw new Error("touched"); },
    getOwnPropertyDescriptor: (target, key) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
      return key === "enabled" && descriptor ? { ...descriptor, value: enabledReads++ > 0 } : descriptor;
    },
  });
  assert.equal(forOwner([shifty]).refusal, "no-enabled-channel");
  assert.equal(enabledReads, 1);
  assert.equal(forOwner([shifty]).refusal, null, "the later answer does opt in");
});
