import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import { bridgeTransferTimeline, type BridgeObservations, type BridgeTransfer } from "@bark/lifecycle";
import { BRIDGE_TEST_LABEL } from "@bark/support";
import { NOTIFICATION_CHANNELS, previewMarketTradeNotice, type MarketTradeTicket, type OrderOwnerBinding, type OrderRoutingSettings } from "../src/index.js";
import { ESCROW_RECOVERY_COPY, escrowRecoveryPreview, type BridgeOwnerBinding, type EscrowRecoveryPreview,
  type EscrowRecoverySource } from "../src/escrow-recovery-preview.js";

const at = (iso: string): number => Date.parse(iso) / 1000;
const NOW = at("2027-01-01T05:46:45Z");
const READ = NOW - 5;
const DEADLINE = NOW - 300;
/** Evidence that was read at READ expires here. */
const EXPIRES = READ + 60;
const SEVEN = at("2027-01-01T07:00:00Z");
/** NOW is inside this window, which ends at SEVEN. */
const QUIET = { timeZone: "UTC", start: "22:00", end: "07:00" };
const STEPS = ["source", "destination", "expiry", "refund"] as const;
type Step = typeof STEPS[number];

const SOL = { kind: "chainAsset", chain: "solana:devnet", assetId: "M".repeat(44), decimals: 6 };
const EVM = { kind: "chainAsset", chain: "eip155:84532", assetId: "0x" + "b".repeat(40), decimals: 6 };
const SENDER = "S".repeat(44), RECIPIENT = "0x" + "c".repeat(40);
const SENT = 5_000_000n, LEAST = 4_900_000n;
const transfer = (extra: object = {}): Record<string, unknown> => ({ provider: "mayan-swift", transferId: "order-a", sender: SENDER,
  recipient: RECIPIENT, sent: { asset: SOL, units: SENT }, minimumReceived: { asset: EVM, units: LEAST }, deadline: BigInt(DEADLINE), ...extra });
const identity = (extra: object = {}): object => ({ provider: "mayan-swift", transferId: "order-a", sender: SENDER, recipient: RECIPIENT,
  sourceAsset: SOL, destinationAsset: EVM, ...extra });

const observed = (step: string, value: object, readAt: number, ids: object = {}): object => ({ status: "observed",
  value: { transfer: identity(ids), ...value }, evidence: { id: "reading-" + step, source: "synthetic-reader", observedAt: new Date(readAt * 1000).toISOString() } });
const paid = (commitment = "finalized", units = SENT): object =>
  ({ receiptId: "P".repeat(88), accountId: SENDER, amount: { asset: SOL, units }, commitment });
const delivery = (commitment: string): object =>
  ({ receiptId: "0x" + "d".repeat(64), accountId: RECIPIENT, amount: { asset: EVM, units: LEAST }, commitment });
const refund = (commitment: string): object => ({ ...paid(commitment), receiptId: "R".repeat(88) });

interface Facts { readonly source?: object | null; readonly destination?: object | null; readonly refund?: object | null;
  readonly chainTime?: number; readonly deadline?: bigint | null; readonly limit?: string; readonly ids?: object;
  /** When each reading was taken. READ when left out. */
  readonly readAt?: Partial<Record<Step, number>> }
/** Good readings of a transfer that is paid, past its limit, and neither delivered nor refunded. */
function readings(facts: Facts = {}): Record<Step, unknown> {
  const time = (step: Step): number => facts.readAt?.[step] ?? READ;
  const limit = { deadline: facts.deadline === undefined ? BigInt(DEADLINE) : facts.deadline,
    chainTime: BigInt(facts.chainTime ?? READ), commitment: facts.limit ?? "finalized" };
  return {
    source: observed("source", { payment: facts.source === undefined ? paid() : facts.source }, time("source"), facts.ids),
    destination: observed("destination", { payment: facts.destination ?? null }, time("destination"), facts.ids),
    expiry: observed("expiry", limit, time("expiry"), facts.ids),
    refund: observed("refund", { payment: facts.refund ?? null }, time("refund"), facts.ids),
  };
}
const source = (facts: Facts = {}, extra: object = {}): object =>
  ({ transfer: transfer(), observations: readings(facts), recipient: "user", escrow: "user-recoverable", ...extra });
const bind = (extra: object = {}): object => ({ synthetic: true, provider: "mayan-swift", transferId: "order-a", ownerId: "user-a", ...extra });
const row = (channel: string, extra: object = {}): object => ({ category: "orders", channel, enabled: true, ...extra });
const saved = (preferences: unknown, ownerId: unknown = "user-a"): object => ({ synthetic: true, ownerId, preferences });
const IN_APP = saved([row("in-app")]);

/** Freezing the inputs makes any write to them throw. */
function deepFreeze<T>(value: T): T {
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

const call = (input: unknown, owner: unknown, settings: unknown, now: unknown): EscrowRecoveryPreview =>
  escrowRecoveryPreview(input as EscrowRecoverySource, owner as BridgeOwnerBinding, settings as OrderRoutingSettings, now as number);
/** Every preview here passes through this check of its own shape. Left-out arguments are the good ones. */
function run(...given: readonly unknown[]): EscrowRecoveryPreview {
  const [input, owner, settings, now] = [...given, ...[source(), bind(), IN_APP, NOW].slice(given.length)];
  const preview = call(input, owner, settings, now);
  assertDeepFrozen(preview);
  assert.equal(preview.outcome, preview.refusal === null ? "routed" : "none");
  assert.equal(preview.routes.length, preview.refusal === null ? NOTIFICATION_CHANNELS.length : 0);
  assert.equal(preview.routes.some(route => route.delivery !== null), preview.refusal === null);
  assert.equal(preview.recipientId === null, preview.notice === null);
  // A route never outlives the evidence.
  for (const { notBefore } of preview.routes) assert(notBefore === null || notBefore < preview.notice!.expiresAt);
  return preview;
}
/** A refusal that carries no notice and names nobody. */
const silent = (refusal: string): object => ({ synthetic: true, outcome: "none", refusal, notice: null, recipientId: null, routes: [] });
const skipped = (channel: string, reason: string): object =>
  ({ channel, delivery: null, skipped: reason, notBefore: null, deferredSeconds: null, deferredBy: [] });
const immediate = (channel: string, delivery = "external-disabled"): object =>
  ({ channel, delivery, skipped: null, notBefore: NOW, deferredSeconds: 0, deferredBy: [] });
const timeline = (given: object) => {
  const { transfer: own, observations } = given as { transfer: BridgeTransfer; observations: BridgeObservations };
  return bridgeTransferTimeline(own, observations);
};

test("proven recoverable escrow previews a notice for its owner on the opted-in channels", () => {
  const input = deepFreeze(source());
  assert.deepEqual(run(input, bind(), saved([row("in-app"), row("email", { enabled: false }), row("push")])), {
    synthetic: true, outcome: "routed", refusal: null, recipientId: "user-a",
    notice: {
      provider: "mayan-swift", transferId: "order-a", sourceNetwork: "solana:devnet", destinationNetwork: "eip155:84532",
      status: "expired", recovery: "recoverable", observedAt: READ, expiresAt: EXPIRES,
      text: {
        title: "Bridge transfer expired: funds may be recoverable", label: "Test networks only. Not real funds.",
        body: "The time limit has passed. No delivery and no refund was seen yet. " +
          "Mayan Swift refunds an order that nobody filled. You do not have to request it. " +
          "A refund is not certain, and it can be less than you sent. It also needs signatures from validators outside Bark. " +
          "A late delivery can still show up. Don't send it again. Bark does not hold the escrow.",
      },
    },
    routes: [immediate("in-app", "in-app"), skipped("email", "disabled"), immediate("push"), skipped("webhook", "no-preference")],
  });
});

test("the notice follows the lifecycle status of the same transfer, and only an expired one gives it", () => {
  const before = BigInt(NOW + 600), open = { deadline: before };
  const cases: readonly (readonly [string, string, string | null, object])[] = [
    ["time-limit-passed", "expired", null, source()],
    ["in-transit", "in-transit", "not-expired", source(open, { transfer: transfer(open) })],
    // The limit is reached, but the block that says so can still disappear.
    ["in-transit", "in-transit", "not-expired", source({ limit: "processed" })],
    ["source-not-seen", "awaiting-source", "recovery-unknown", source({ source: null })],
    ["source-unconfirmed", "awaiting-source", "recovery-unknown", source({ source: paid("processed") })],
    ["delivery-unconfirmed", "delivering", "recovery-unknown", source({ destination: delivery("processed") })],
    ["delivered", "completed", "not-expired", source({ destination: delivery("confirmed") })],
    ["delivered-final", "completed", "not-expired", source({ destination: delivery("finalized") })],
    ["refund-unconfirmed", "refunding", "not-expired", source({ refund: refund("processed") })],
    ["refunded", "refunded", "not-expired", source({ refund: refund("confirmed") })],
    ["refunded-final", "refunded", "not-expired", source({ refund: refund("finalized") })],
    ["evidence-missing", "unknown", "recovery-unknown", source({}, { observations: null })],
    ["evidence-mismatched", "unknown", "recovery-unknown", source({ ids: { transferId: "order-b" } })],
    ["evidence-conflicting", "unknown", "recovery-unknown", source({ source: paid("finalized", SENT - 1n) })],
  ];
  for (const [reason, status, refusal, input] of cases) {
    // The fixture really is in this state. So no refusal comes from a broken one.
    const { reason: seen, status: label } = timeline(input);
    assert.deepEqual([seen, label], [reason, status]);
    const preview = run(input);
    assert.equal(preview.refusal, refusal, reason);
    if (refusal === null) assert.equal(preview.notice?.status, label);
    else assert.deepEqual(preview, silent(refusal), reason);
  }
});

test("unknown recovery previews no recoverable notice, whichever reading is missing", () => {
  const good = readings();
  const gaps: readonly unknown[] = [undefined, null, { status: "unknown" }, { status: "unavailable", reason: "timeout" }, {}, [], "observed", 7,
    { status: "observed" }, { ...good.source as object, evidence: null }];
  for (const step of STEPS) {
    const { [step]: _left, ...rest } = good;
    for (const observations of [rest, ...gaps.map(gap => ({ ...good, [step]: gap }))]) {
      const preview = run(source({}, { observations }));
      assert.deepEqual(preview, silent("recovery-unknown"), step);
      assert.doesNotMatch(JSON.stringify(preview), /recoverable|expired/);
    }
    // A day that does not exist is no time. A parser that rolls it over makes the reading look newer.
    const entry = good[step] as { evidence: object };
    const nowhere = { ...entry, evidence: { ...entry.evidence, observedAt: "2026-02-30T00:00:00Z" } };
    assert.deepEqual(run(source({}, { observations: { ...good, [step]: nowhere } })), silent("recovery-unknown"));
  }
  for (const observations of [undefined, "none", 7, [], { ...good, extra: 1 }]) {
    assert.deepEqual(run(source({}, { observations })), silent("recovery-unknown"));
  }
});

test("another owner is not routed, and nothing of the transfer is read for them", () => {
  const reads: PropertyKey[] = [];
  const trap = (_target: object, key?: PropertyKey): never => { reads.push(key ?? "keys"); throw new Error("read"); };
  const untouchable = new Proxy({}, { get: trap, ownKeys: trap, getPrototypeOf: trap, getOwnPropertyDescriptor: trap, has: trap });
  for (const ownerId of ["user-b", "USER-A", " user-a", "", null, undefined, ["user-a"]]) {
    for (const input of [source(), untouchable]) {
      assert.deepEqual(run(input, bind(), { ...IN_APP, ownerId }), silent("preferences-not-owner"), String(ownerId));
    }
  }
  assert.deepEqual(reads, []);

  // The binding alone names the recipient. A wallet of the transfer never does.
  const other = run(source(), bind({ ownerId: "user-b" }), saved([row("in-app")], "user-b"));
  assert.deepEqual([other.refusal, other.recipientId], [null, "user-b"]);
  assert.deepEqual(run(source(), bind(), saved([row("in-app")], SENDER)), silent("preferences-not-owner"));
});

test("a binding for another transfer or without a valid owner gives no route", () => {
  const bindings: readonly unknown[] = [undefined, null, {}, [], "user-a", bind({ synthetic: false }), bind({ transferId: "order-b" }),
    bind({ transferId: "ORDER-A" }), bind({ transferId: undefined }), bind({ provider: "debridge-dln" }), bind({ provider: undefined }),
    bind({ extra: 1 }), ...[undefined, null, "", "user a", 7, ["user-a"]].map(ownerId => bind({ ownerId }))];
  for (const binding of bindings) assert.deepEqual(run(source(), binding), silent("unbound-owner"), JSON.stringify(binding));
  // The owner's own binding cannot route a transfer of somebody else.
  const foreign = source({ ids: { transferId: "order-b" } }, { transfer: transfer({ transferId: "order-b" }) });
  assert.equal(timeline(foreign).status, "expired");
  assert.deepEqual(run(foreign), silent("unbound-owner"));
});

test("escrow that is not proven to be user-recoverable gives no route", () => {
  const cases: readonly (readonly [string, object])[] = [
    ["bark-controlled", { escrow: "bark" }], ["bark-controlled", { recipient: "bark" }],
    // BRIDGE1 leaves escrow with validator signatures open, so a host reports it as unknown.
    ...["unknown", undefined, null, "", "User-Recoverable", "user", true].map(escrow => ["escrow-not-user-recoverable", { escrow }] as const),
    ...["unknown", undefined, null, "", "User"].map(recipient => ["recipient-not-user", { recipient }] as const),
  ];
  for (const [refusal, extra] of cases) assert.deepEqual(run(source({}, extra)), silent(refusal), JSON.stringify(extra));
});

test("the evidence expires a minute after its oldest reading, whichever reading that is", () => {
  assert.equal(run(source(), bind(), IN_APP, EXPIRES - 1).outcome, "routed");
  for (const now of [EXPIRES, EXPIRES + 1, EXPIRES + 86_400]) {
    assert.deepEqual(run(source(), bind(), IN_APP, now), silent("evidence-stale"));
  }
  for (const step of STEPS) {
    const fresh = run(source({ readAt: { [step]: NOW - 59 } }));
    assert.deepEqual([fresh.refusal, fresh.notice?.observedAt, fresh.notice?.expiresAt], [null, NOW - 59, NOW + 1], step);
    assert.deepEqual(run(source({ readAt: { [step]: NOW - 60 } })), silent("evidence-stale"), step);
    // Two clocks may differ by two seconds. A reading from further ahead has an unknown age.
    assert.equal(run(source({ readAt: { [step]: NOW + 2 } })).outcome, "routed", step);
    assert.deepEqual(run(source({ readAt: { [step]: NOW + 3 } })), silent("evidence-stale"), step);
  }
  // Old evidence is called stale and not "not-expired": the status may have changed since.
  const open = { deadline: BigInt(NOW + 600) };
  assert.deepEqual(run(source({ ...open, readAt: { refund: NOW - 60 } }, { transfer: transfer(open) })), silent("evidence-stale"));
});

test("a reading from before the time limit proves nothing, even while it is recent", () => {
  const limit = (deadline: number, facts: Facts = {}): object =>
    source({ deadline: BigInt(deadline), chainTime: NOW, ...facts }, { transfer: transfer({ deadline: BigInt(deadline) }) });
  for (const step of STEPS) {
    // The order can still be filled in the second of the deadline itself.
    for (const deadline of [READ, READ + 1]) {
      const input = limit(deadline, { readAt: { source: NOW, destination: NOW, expiry: NOW, refund: NOW, [step]: READ } });
      assert.equal(timeline(input).status, "expired");
      assert.deepEqual(run(input), silent("evidence-stale"), step);
    }
  }
  assert.equal(run(limit(READ - 1)).outcome, "routed");
  // Readings that run ahead of the clock cannot end the time limit early.
  const ahead = { readAt: { source: NOW + 2, destination: NOW + 2, expiry: NOW + 2, refund: NOW + 2 }, chainTime: NOW + 2 };
  assert.deepEqual(run(limit(NOW, ahead)), silent("evidence-stale"));
  assert.equal(run(limit(NOW - 1, ahead)).outcome, "routed");
});

test("the preview and the alert decision of packages/alerts always agree", async () => {
  // The root of @bark/alerts does not export the decision yet, so the built file is loaded.
  const { bridgeRecoveryNotice } = await import(new URL("../../../alerts/dist/src/bridge-recovery-notice.js", import.meta.url).href) as {
    bridgeRecoveryNotice: (request: object, saved: object) => { notify: boolean; notice?: { ownerId: string; status: string; observedAt: number; expiresAt: number } } };
  const facts: readonly Facts[] = [{}, { source: null }, { source: paid("processed") }, { source: paid("confirmed") }, { limit: "processed" },
    { limit: "confirmed" }, { destination: delivery("processed") }, { destination: delivery("finalized") }, { refund: refund("processed") },
    { refund: refund("finalized") }, { source: paid("finalized", 1n) }, { ids: { transferId: "order-b" } }, { chainTime: DEADLINE }];
  const times = [-61, -60, -59.5, -59, -5.5, 0, 1, 2, 2.9, 3], deadlines = [DEADLINE, NOW - 60, NOW - 6, NOW - 1, NOW, NOW + 1];
  const verdicts = { told: 0, silent: 0 };
  const compare = (given: Facts, provider: string, escrow: string, viewer: string): void => {
    const limit = { deadline: given.deadline ?? null }, ids = { provider, ...given.ids };
    const input = source({ ...given, ids }, { escrow, transfer: transfer({ provider, ...limit }) });
    const preview = run(input, bind({ provider }), saved([row("in-app")], viewer));
    const decision = bridgeRecoveryNotice({ ownerId: viewer, now: NOW },
      { ownerId: "user-a", provider, transferId: "order-a", escrow, timeline: timeline(input) });
    const where = JSON.stringify([given, provider, escrow, viewer], (_key, value: unknown) => typeof value === "bigint" ? String(value) : value);
    assert.equal(preview.notice !== null, decision.notify, where);
    verdicts[decision.notify ? "told" : "silent"] += 1;
    if (preview.notice === null) return;
    const { status, observedAt, expiresAt } = preview.notice;
    const { notice } = decision;
    assert.deepEqual([preview.recipientId, status, observedAt, expiresAt], [notice?.ownerId, notice?.status, notice?.observedAt, notice?.expiresAt], where);
  };
  for (const fact of facts) for (const provider of ["mayan-swift", "debridge-dln"]) for (const escrow of ["user-recoverable", "bark", "unknown"]) {
    for (const viewer of ["user-a", "user-b"]) for (const deadline of [BigInt(DEADLINE), null]) compare({ deadline, ...fact }, provider, escrow, viewer);
  }
  for (const deadline of deadlines) for (const step of STEPS) for (const time of times) {
    for (const rest of [0, -5]) {
      const readAt = { source: NOW + rest, destination: NOW + rest, expiry: NOW + rest, refund: NOW + rest, [step]: NOW + time };
      compare({ deadline: BigInt(deadline), chainTime: NOW + 2, readAt }, "mayan-swift", "user-recoverable", "user-a");
    }
  }
  assert(verdicts.told > 100 && verdicts.silent > 100, JSON.stringify(verdicts));
});

test("a payment that is not final gives no notice", () => {
  const input = source({ source: paid("confirmed") });
  assert.equal(timeline(input).status, "expired");
  assert.deepEqual(run(input), silent("payment-not-final"));
  // The time limit itself needs a confirmed block only, as in the timeline.
  assert.equal(run(source({ limit: "confirmed" })).outcome, "routed");
});

test("a deBridge DLN order never previews a notice, with or without a time limit", () => {
  const ids = { provider: "debridge-dln" };
  for (const deadline of [null, BigInt(DEADLINE)]) {
    const input = source({ ids, deadline }, { transfer: transfer({ ...ids, deadline }) });
    assert.equal(timeline(input).status, deadline === null ? "in-transit" : "expired");
    assert.deepEqual(run(input, bind(ids)), silent("unsupported-bridge"));
  }
});

test("a later reading ends the notice, and a restart or an older reading never brings it back", () => {
  const first = source(), later = NOW + 20, take = { source: later, destination: later, expiry: later, refund: later };
  assert.equal(run(first).outcome, "routed");
  // The same evidence gives the same answer. No earlier call is remembered, so a restart changes nothing.
  assert.deepEqual(run(first), run(source()));
  for (const end of [{ refund: refund("processed") }, { refund: refund("finalized") }, { destination: delivery("confirmed") }]) {
    assert.deepEqual(run(source({ ...end, readAt: take }), bind(), IN_APP, later), silent("not-expired"));
  }
  assert.deepEqual(run(first, bind(), IN_APP, EXPIRES), silent("evidence-stale"));
  // One new reading does not refresh the three old ones.
  assert.deepEqual(run(source({ readAt: { destination: EXPIRES } }), bind(), IN_APP, EXPIRES), silent("evidence-stale"));
});

test("a transfer that is malformed or touches a mainnet is refused", () => {
  const assets = (chain: string): object => ({ sent: { asset: { ...SOL, chain }, units: SENT } });
  const transfers: readonly unknown[] = [undefined, null, {}, [], "order-a", transfer(assets("solana:mainnet")), transfer(assets("eip155:1")),
    transfer({ minimumReceived: { asset: { ...EVM, chain: "eip155:8453" }, units: LEAST } }), transfer({ provider: "wormhole" }),
    transfer({ transferId: "" }), transfer({ sent: { asset: SOL, units: 0n } }), transfer({ deadline: DEADLINE }), transfer({ extra: 1 })];
  for (const own of transfers) assert.deepEqual(run(source({}, { transfer: own })), silent("invalid-record"));
  for (const input of [undefined, null, {}, [], "order-a", source({}, { ownerId: "user-a" })]) {
    assert.deepEqual(run(input), silent("invalid-record"));
  }
});

test("no getter of the caller runs, so no field can change between its check and its use", () => {
  let calls = 0;
  const getter = (base: object, name: string): object =>
    Object.defineProperty({ ...base }, name, { enumerable: true, get: () => { calls += 1; return (base as Record<string, unknown>)[name]; } });
  for (const name of ["transfer", "observations", "recipient", "escrow"]) {
    assert.deepEqual(run(getter(source(), name)), silent("invalid-record"), name);
  }
  for (const name of ["synthetic", "provider", "transferId", "ownerId"]) {
    assert.deepEqual(run(source(), getter(bind(), name)), silent("unbound-owner"), name);
  }
  assert.deepEqual(run(source({}, { transfer: getter(transfer(), "deadline") })), silent("invalid-record"));
  assert.deepEqual(run(source({}, { observations: getter(readings(), "refund") })), silent("recovery-unknown"));
  for (const name of ["category", "channel", "enabled"]) {
    assert.throws(() => run(source(), bind(), saved([getter(row("in-app"), name)])), /^Error: Invalid order routing preference$/);
  }
  assert.equal(calls, 0);
});

test("without an opted-in channel nobody is told, and the host still sees the notice", () => {
  const off = NOTIFICATION_CHANNELS.map(channel => row(channel, { enabled: false }));
  for (const preferences of [[], [off[0]], off]) {
    const preview = run(source(), bind(), saved(preferences));
    assert.deepEqual([preview.refusal, preview.recipientId, preview.notice?.text], ["no-enabled-channel", "user-a", ESCROW_RECOVERY_COPY]);
  }
  // An opt-in to another category is no opt-in to order alerts.
  assert.throws(() => run(source(), bind(), saved([row("in-app", { category: "support" })])), /^Error: Invalid order routing preference$/);
});

test("a channel that would deliver at or after the evidence expires gets no route", () => {
  const quiet = saved([row("in-app", { quietHours: QUIET })]);
  const readAtAll = (time: number): object => source({ readAt: { source: time, destination: time, expiry: time, refund: time } });
  // Quiet hours end at SEVEN. Here the evidence lasts one second longer.
  const now = SEVEN - 59;
  assert.deepEqual(run(readAtAll(now), bind(), quiet, now).routes[0], { channel: "in-app", delivery: "in-app", skipped: null,
    notBefore: SEVEN, deferredSeconds: 59, deferredBy: ["quiet-hours"] });
  for (const time of [now - 1, now - 2]) {
    const preview = run(readAtAll(time), bind(), quiet, now);
    assert.equal(preview.refusal, "evidence-expires-before-delivery");
    // The evidence is still good, so this is not called stale.
    assert.deepEqual([preview.recipientId, preview.notice?.status], ["user-a", "expired"]);
  }
  // Each channel is judged alone. New readings after the quiet hours give the route back.
  const mixed = saved([row("push"), row("webhook", { digest: "daily", digestAt: "06:00", digestTimeZone: "UTC" }), row("in-app", { quietHours: QUIET })]);
  assert.deepEqual(run(source(), bind(), mixed).routes, [skipped("in-app", "evidence-expires-first"), skipped("email", "no-preference"),
    immediate("push"), skipped("webhook", "evidence-expires-first")]);
  assert.equal(run(readAtAll(SEVEN), bind(), quiet, SEVEN).outcome, "routed");
});

test("settings are refused and scheduled exactly as by the marketplace preview", () => {
  const ticket = { requestId: "ticket-a", principal: "key-a", network: "devnet", side: "buy", barkFeeBps: 0,
    quote: { state: "observed", quotedAt: READ, expiresAt: EXPIRES } } as const;
  const owner: OrderOwnerBinding = { synthetic: true, requestId: "ticket-a", principal: "key-a", ownerId: "user-a" };
  const market = (settings: unknown) => previewMarketTradeNotice(ticket as MarketTradeTicket, owner, settings as OrderRoutingSettings, NOW);
  const answer = (preview: () => { readonly outcome: string; readonly routes: readonly object[] }): unknown => {
    try {
      const { outcome, routes } = preview();
      return { outcome, routes: routes.map(route => ({ ...route, skipped: String((route as { skipped: unknown }).skipped).replace("quote-", "evidence-") })) };
    } catch { return "refused"; } // The previews word their errors differently.
  };
  const hole = new Array(1), day = { digest: "daily", digestAt: "05:47", digestTimeZone: "UTC" };
  const settings: readonly unknown[] = [IN_APP, saved([]), saved(NOTIFICATION_CHANNELS.map(channel => row(channel))), saved([row("push", day), row("email", { quietHours: QUIET })]),
    saved([row("push", { ...day, digestAt: "05:46" })]), { ...IN_APP, savedAt: 7 },
    undefined, null, {}, "user-a", { ...IN_APP, synthetic: false }, saved(undefined), saved({ length: 0 }), saved(hole), saved([null]), saved([row("sms")]),
    saved([row("push"), row("push", { enabled: false })]), saved([...NOTIFICATION_CHANNELS, "push"].map(channel => row(channel))),
    saved([row("push", { enabled: "yes" })]), saved([row("push", { extra: 1 })]), saved([row("push", { digest: "daily" })]),
    saved([row("push", { quietHours: { ...QUIET, timeZone: "Nowhere/Land" } })]), saved([Object.create(row("push"))])];
  const outcomes = settings.map(value => {
    const expected = answer(() => market(value));
    assert.deepEqual(answer(() => run(source(), bind(), value)), expected, JSON.stringify(value));
    return expected;
  });
  // The first six are usable settings. Every other row throws.
  assert.deepEqual(outcomes.map(outcome => outcome === "refused"), settings.map((_, position) => position >= 6));
  for (const now of [undefined, null, -1, NOW + 0.5, NOW * 1000, Number.NaN, String(NOW)]) {
    assert.throws(() => call(source(), bind(), IN_APP, now), /^Error: Invalid notification clock$/);
  }
});

test("nothing is sent, stored, scheduled or changed", t => {
  const touched: string[] = [];
  const stop = (name: string) => (): never => { touched.push(name); throw new Error(name); };
  t.mock.method(globalThis, "fetch", stop("fetch"));
  t.mock.method(net.Socket.prototype, "connect", stop("connect"));
  for (const name of ["writeFileSync", "appendFileSync", "openSync", "writeFile", "open"] as const) t.mock.method(fs, name, stop(name));
  for (const name of ["setTimeout", "setInterval", "setImmediate"] as const) t.mock.method(globalThis, name, stop(name));
  const all = saved(NOTIFICATION_CHANNELS.map(channel => row(channel)));
  const [input, owner, settings] = deepFreeze([source(), bind(), all] as const);
  const preview = run(input, owner, settings);
  t.mock.restoreAll();
  assert.deepEqual(touched, []);
  // Every channel is opted in, and still no external one is more than a disabled intent.
  assert.deepEqual(preview.routes.map(route => route.delivery), ["in-app", "external-disabled", "external-disabled", "external-disabled"]);
  // Plain data: a host can log or keep it, and nothing in it can be called.
  assert.deepEqual(JSON.parse(JSON.stringify(preview)), preview);
});

test("the copy promises nothing and repeats no value of the transfer", () => {
  const { title, body, label } = ESCROW_RECOVERY_COPY;
  assert.equal(label, BRIDGE_TEST_LABEL);
  assert.match(title, /^Bridge transfer expired/);
  assert.match(body, /not certain/);
  assert.match(body, /Don't send it again\./);
  assert.match(body, /Bark does not hold the escrow\./);
  assert.doesNotMatch(title + body, /\b(?:refunded|recovered|guaranteed|safe|claim now|retry)\b/i);
  const shown = JSON.stringify(run());
  for (const hidden of [SENDER, RECIPIENT, SOL.assetId, EVM.assetId, String(SENT), String(LEAST), "P".repeat(88), "synthetic-reader", String(DEADLINE)]) {
    assert(!shown.includes(hidden), hidden);
  }
});
