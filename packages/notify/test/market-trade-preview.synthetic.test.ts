import test from "node:test";
import assert from "node:assert/strict";
import { EXTERNAL_DELIVERY, NOTIFICATION_CHANNELS, previewOrderFinalRouting, type OrderOwnerBinding, type OrderRoutingSettings } from "../src/index.js";
import type { OrderFinalAlertSource } from "../src/order-final-sources.js";
import { MARKET_TRADE_NOTICE_COPY, previewMarketTradeNotice, type MarketTradeNoticePreview, type MarketTradeTicket } from "../src/market-trade-preview.js";

const at = (iso: string): number => Date.parse(iso) / 1000;
const NOW = at("2026-12-29T05:46:45Z");
const QUOTED = NOW - 5;
const EXPIRES = NOW + 30;
const SEVEN = at("2026-12-29T07:00:00Z");
/** NOW is inside this window, which ends at SEVEN. */
const QUIET = { timeZone: "UTC", start: "22:00", end: "07:00" };

const quote = (extra: object = {}): object => ({ state: "observed", quotedAt: QUOTED, expiresAt: EXPIRES, ...extra });
/** Frozen, so any write to a caller's ticket throws. */
const ticket = (extra: object = {}): object => Object.freeze({
  requestId: "ticket-a", principal: "key-a", network: "devnet", side: "buy", barkFeeBps: 0, quote: Object.freeze(quote()), ...extra });
const bind = (extra: object = {}): object => ({ synthetic: true, requestId: "ticket-a", principal: "key-a", ownerId: "user-a", ...extra });
const row = (channel: string, extra: object = {}): object => Object.freeze({ category: "orders", channel, enabled: true, ...extra });
const saved = (preferences: unknown, ownerId: unknown = "user-a"): object => ({ synthetic: true, ownerId, preferences });
const IN_APP = saved([row("in-app")]);

function assertDeepFrozen(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  assert(Object.isFrozen(value));
  Object.values(value).forEach(assertDeepFrozen);
}

/** Every preview here passes through this check of its own shape. Left-out arguments are the good
 * ones. Unlike default parameters, this keeps an explicit undefined. */
function run(...given: readonly unknown[]): MarketTradeNoticePreview {
  const [input, owner, settings, now] = [...given, ...[ticket(), bind(), IN_APP, NOW].slice(given.length)];
  const preview = previewMarketTradeNotice(input as MarketTradeTicket, owner as OrderOwnerBinding, settings as OrderRoutingSettings, now as number);
  assertDeepFrozen(preview);
  assert.equal(preview.outcome, preview.refusal === null ? "routed" : "none");
  assert.equal(preview.routes.length, preview.refusal === null ? NOTIFICATION_CHANNELS.length : 0);
  assert.equal(preview.routes.some(route => route.delivery !== null), preview.refusal === null);
  // A notice and its recipient exist only for a fresh quote. The fee is shown only with a known side.
  assert.equal(preview.text !== null, preview.quote === "fresh");
  assert.equal(preview.recipientId !== null, preview.quote === "fresh");
  assert.equal(preview.barkFeeBps, preview.side === null ? null : 0);
  return preview;
}
/** A refusal that says nothing about the ticket or its owner. */
const silent = (refusal: string) => ({ synthetic: true, outcome: "none", refusal, side: null, barkFeeBps: null, quote: null, text: null,
  recipientId: null, routes: [] });
/** A refusal for a well-formed ticket whose quote is not fresh. */
const noQuote = (refusal: string, side = "buy") => ({ ...silent(refusal), side, barkFeeBps: 0, quote: "unknown" });
const skipped = (channel: string, reason: string) =>
  ({ channel, delivery: null, skipped: reason, notBefore: null, deferredSeconds: null, deferredBy: [] });
const immediate = (channel: string, delivery = "external-disabled") =>
  ({ channel, delivery, skipped: null, notBefore: NOW, deferredSeconds: 0, deferredBy: [] });
const show = (value: unknown): string => typeof value + " " + (typeof value === "object" ? JSON.stringify(value) : String(value));

test("a fresh buy ticket routes to its bound owner on opted-in channels only", () => {
  assert.deepEqual(run(ticket(), bind(), saved([row("in-app"), row("email", { enabled: false }), row("push")])), {
    synthetic: true, outcome: "routed", refusal: null, side: "buy", barkFeeBps: 0, quote: "fresh", recipientId: "user-a",
    text: {
      title: "Buy ticket ready to review", label: "Devnet test. Not real funds.",
      body: "Your buy quote is fresh. Nothing has been bought. Review the ticket before the quote expires. " +
        "Bark adds no fee. Venue and network fees still apply.",
    },
    routes: [immediate("in-app", "in-app"), skipped("email", "disabled"), immediate("push"), skipped("webhook", "no-preference")],
  });
});

test("a fresh sell ticket routes as a sell and never mentions a buy", () => {
  const sell = run(ticket({ side: "sell" }));
  assert.deepEqual(sell, {
    synthetic: true, outcome: "routed", refusal: null, side: "sell", barkFeeBps: 0, quote: "fresh", recipientId: "user-a",
    text: {
      title: "Sell ticket ready to review", label: "Devnet test. Not real funds.",
      body: "Your sell quote is fresh. Nothing has been sold. Review the ticket before the quote expires. " +
        "Bark adds no fee. Venue and network fees still apply.",
    },
    routes: [immediate("in-app", "in-app"), ...["email", "push", "webhook"].map(channel => skipped(channel, "no-preference"))],
  });
  // Neither notice names the other side, and neither calls the ticket a completed trade.
  assert.doesNotMatch(JSON.stringify(sell), /\b(?:buy|bought)\b/i);
  assert.doesNotMatch(JSON.stringify(run()), /\b(?:sell|sold)\b/i);
  for (const text of Object.values(MARKET_TRADE_NOTICE_COPY)) {
    assert.doesNotMatch(JSON.stringify(text), /\b(?:filled|finalized|landed|executed|confirmed|complete|success)/i);
  }
});

test("an unknown side is refused and never read as a buy or a sell", () => {
  const sides = [undefined, null, "", "BUY", "Sell", " buy", "buy ", "swap", "bid", "long", "constructor", "__proto__", 0, 1, true,
    ["buy"], Object("sell"), { toString: () => "buy" }];
  for (const side of sides) assert.deepEqual(run(ticket({ side })), silent("unknown-side"), show(side));
  const { side: _side, ...sideless } = ticket() as Record<string, unknown>;
  assert.deepEqual(run(sideless), silent("unknown-side"));
});

test("only a Bark fee of exactly zero is accepted and shown", () => {
  // Venue quotes state 0. The order-entry fee preview states 0n.
  for (const barkFeeBps of [0, 0n, -0]) {
    const preview = run(ticket({ barkFeeBps }));
    assert.equal(preview.outcome, "routed", show(barkFeeBps));
    assert(Object.is(preview.barkFeeBps, 0));
  }
  for (const side of ["buy", "sell"]) {
    for (const barkFeeBps of [1, 25, 68, 10_000, -1, 0.5, Number.MIN_VALUE, 1n, 68n, -1n]) {
      assert.deepEqual(run(ticket({ side, barkFeeBps })), silent("bark-fee-not-zero"), show(barkFeeBps));
    }
    // A fee that is not a number is unknown. It is not taken for zero.
    for (const barkFeeBps of [undefined, null, "", "0", "68", false, [], [0], {}, Object(0), Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.deepEqual(run(ticket({ side, barkFeeBps })), silent("bark-fee-unknown"), show(barkFeeBps));
    }
  }
});

test("an expired quote is unknown, gives no route and is exact to the second", () => {
  for (const side of ["buy", "sell"]) {
    assert.equal(run(ticket({ side }), bind(), IN_APP, EXPIRES - 1).outcome, "routed");
    // The quote is no longer fresh at the expiry instant itself.
    for (const now of [EXPIRES, EXPIRES + 1, EXPIRES + 86_400]) {
      assert.deepEqual(run(ticket({ side }), bind(), IN_APP, now), noQuote("quote-expired", side));
    }
  }
  // It is fresh from the second in which it was observed.
  assert.equal(run(ticket(), bind(), IN_APP, QUOTED).outcome, "routed");
  assert.deepEqual(run(ticket(), bind(), IN_APP, QUOTED - 1), noQuote("quote-unknown"));
});

test("a missing, unavailable or unknown quote gives no route", () => {
  for (const missing of [null, undefined]) assert.deepEqual(run(ticket({ quote: missing })), noQuote("quote-missing"));
  const { quote: _quote, ...quoteless } = ticket() as Record<string, unknown>;
  assert.deepEqual(run(quoteless), noQuote("quote-missing"));
  assert.deepEqual(run(ticket({ quote: quote({ state: "unavailable" }) })), noQuote("quote-unavailable"));

  const unknown: readonly unknown[] = [
    // Good times do not make an unobserved quote fresh.
    ...["unknown", "", "OBSERVED", "fresh", "filled", undefined, null, true].map(state => quote({ state })),
    // A venue that reports no expiry, or a host that lost the observation time.
    ...[null, undefined, Number.NaN, Number.POSITIVE_INFINITY, -1, EXPIRES + 0.5, EXPIRES * 1000, String(EXPIRES), BigInt(EXPIRES)]
      .map(expiresAt => quote({ expiresAt })),
    ...[null, undefined, Number.NaN, -1, QUOTED + 0.5, QUOTED * 1000, String(QUOTED)].map(quotedAt => quote({ quotedAt })),
    // Times that disagree: observed after now, or expired when it was observed.
    quote({ quotedAt: NOW + 1 }), quote({ quotedAt: NOW, expiresAt: NOW }), quote({ quotedAt: QUOTED, expiresAt: QUOTED - 1 }),
    {}, [], "observed", 7, true,
  ];
  for (const value of unknown) assert.deepEqual(run(ticket({ quote: value })), noQuote("quote-unknown"), String(value));
});

test("a ticket without a matching owner binding gives no route", () => {
  const bindings: readonly unknown[] = [
    undefined, null, {}, "user-a", bind({ requestId: "ticket-b" }), bind({ principal: "key-b" }), bind({ principal: null }),
    bind({ synthetic: false }), ...[undefined, null, "", "user a", " user-a", 7, ["user-a"]].map(ownerId => bind({ ownerId })),
  ];
  for (const binding of bindings) assert.deepEqual(run(ticket(), binding), silent("unbound-owner"), show(binding));
  // A ticket opened with no API key has nobody to tell, even when the binding agrees.
  for (const principal of [null, undefined, ""]) {
    assert.deepEqual(run(ticket({ principal }), bind({ principal })), silent("unbound-owner"));
  }
  for (const input of [undefined, null, {}, "ticket-a", ticket({ requestId: "" }), ticket({ requestId: "ticket-b" })]) {
    assert.deepEqual(run(input), silent("unbound-owner"));
  }
});

test("another account's preferences give no route and cannot redirect the notice", () => {
  for (const ownerId of ["user-b", "USER-A", "", null, undefined, ["user-a"]]) {
    assert.deepEqual(run(ticket(), bind(), { ...IN_APP, ownerId }), silent("preferences-not-owner"), show(ownerId));
  }
  // The binding alone names the recipient, whatever account the ticket claims.
  const claimed = ticket({ ownerId: "user-b", recipientId: "user-b", userId: "user-b" });
  assert.equal(run(claimed).recipientId, "user-a");
  assert.equal(run(claimed, bind({ ownerId: "user-b" }), saved([row("in-app")], "user-b")).recipientId, "user-b");
});

test("only a devnet ticket is previewed", () => {
  for (const network of ["mainnet", "mainnet-beta", "testnet", "localnet", "simulation", "Devnet", "", null, undefined, ["devnet"]]) {
    assert.deepEqual(run(ticket({ network })), silent("network-not-devnet"), show(network));
  }
});

test("a missing or disabled preference is no permission", () => {
  const off = NOTIFICATION_CHANNELS.map(channel => row(channel, { enabled: false }));
  for (const preferences of [[], [off[0]], off]) {
    const preview = run(ticket(), bind(), saved(preferences));
    assert.equal(preview.refusal, "no-enabled-channel");
    // The host still sees what the owner would have been told.
    assert.deepEqual([preview.recipientId, preview.text], ["user-a", MARKET_TRADE_NOTICE_COPY.buy]);
  }
});

test("a channel that would deliver at or after the quote expiry gets no route", () => {
  const until = (expiresAt: number): object => ticket({ quote: quote({ expiresAt }) });
  const quiet = saved([row("in-app", { quietHours: QUIET })]);
  // Quiet hours end at SEVEN. A quote that lives one second longer is still worth telling.
  assert.deepEqual(run(until(SEVEN + 1), bind(), quiet).routes[0], { channel: "in-app", delivery: "in-app", skipped: null,
    notBefore: SEVEN, deferredSeconds: SEVEN - NOW, deferredBy: ["quiet-hours"] });
  for (const expiresAt of [EXPIRES, SEVEN - 1, SEVEN]) {
    const preview = run(until(expiresAt), bind(), quiet);
    assert.equal(preview.refusal, "quote-expires-before-delivery");
    // The quote is fresh now, so this is not reported as an expired quote.
    assert.deepEqual([preview.quote, preview.recipientId], ["fresh", "user-a"]);
  }
  // A digest can outlast the quote as well. Each channel is judged alone.
  const digest = { digest: "daily", digestAt: "06:00", digestTimeZone: "UTC" };
  const mixed = saved([row("webhook", digest), row("push"), row("email", { ...digest, quietHours: QUIET })]);
  const SIX = SEVEN - 3600;
  assert.deepEqual(run(until(SIX), bind(), mixed).routes, [skipped("in-app", "no-preference"), skipped("email", "quote-expires-first"),
    immediate("push"), skipped("webhook", "quote-expires-first")]);
  assert.deepEqual(run(until(SEVEN + 1), bind(), mixed).routes.map(route => [route.notBefore, ...route.deferredBy]),
    [[null], [SEVEN, "digest", "quiet-hours"], [NOW], [SIX, "digest"]]);
});

test("a quote that outlives every deferral follows the order preview's schedule", () => {
  const order: OrderFinalAlertSource = { requestId: "ticket-a", principal: "key-a", state: "landed", signature: "sig-a", slot: 7,
    lastValidBlockHeight: 500n, error: null, history: [{ state: "landed", at: 0 }] };
  const quietHours = [undefined, QUIET, { timeZone: "America/New_York", start: "21:00", end: "06:30" }, { timeZone: "Asia/Tokyo", start: "12:00", end: "13:15" }];
  const digests = [{}, { digest: "immediate" }, { digest: "daily", digestAt: "02:30", digestTimeZone: "Europe/Stockholm" },
    { digest: "daily", digestAt: "23:00", digestTimeZone: "UTC" }];
  // The later clocks sit just before the 2026 changes to and from summer time in Stockholm.
  const clocks = [NOW, SEVEN - 1, SEVEN, at("2026-03-28T23:59:59Z"), at("2026-10-24T23:59:59Z")];
  const seen = new Set<string>();
  for (const now of clocks) for (const quiet of quietHours) for (const digest of digests) {
    const settings = saved(["push", "in-app"].map(channel => row(channel, { ...digest, ...(quiet ? { quietHours: quiet } : {}) })));
    const { routes } = run(ticket({ quote: quote({ quotedAt: now, expiresAt: now + 10 * 86_400 }) }), bind(), settings, now);
    assert.deepEqual(routes, previewOrderFinalRouting(order, bind() as OrderOwnerBinding, settings as OrderRoutingSettings, now).routes);
    seen.add(routes[0].deferredBy.join("+"));
  }
  assert.deepEqual([...seen].sort(), ["", "digest", "digest+quiet-hours", "quiet-hours"]);
});

test("every external route is a disabled intent and a preview has no side effects", t => {
  const effects = ["fetch", "setTimeout", "setInterval", "queueMicrotask"] as const;
  const calls = effects.map(name => t.mock.method(globalThis, name, () => { throw new Error("side effect: " + name); }));
  const settings = saved(NOTIFICATION_CHANNELS.map(channel => row(channel)));
  const input = ticket();
  const first = run(input, bind(), settings);
  assert.deepEqual(run(input, bind(), settings), first);
  assert.deepEqual(calls.map(call => call.mock.callCount()), [0, 0, 0, 0]);
  assert.deepEqual(first.routes.map(route => [route.channel, route.delivery]),
    [["in-app", "in-app"], ["email", "external-disabled"], ["push", "external-disabled"], ["webhook", "external-disabled"]]);
  assert.deepEqual(EXTERNAL_DELIVERY, { email: false, push: false, webhook: false });
});

test("each ticket field is read once, and no wallet, token or amount is read", () => {
  const reads: string[] = [];
  const private_ = { wallet: "WalletFixture", mint: "MintFixture", amountIn: 555_000_111n, minimumOut: 123_456_789n, signature: "SignatureFixture" };
  const watched = new Proxy({ ...ticket(), ...private_ }, {
    get(target, name, receiver) {
      reads.push(String(name));
      return Reflect.get(target, name, receiver);
    },
  });
  const preview = run(watched);
  assert.equal(preview.outcome, "routed");
  assert.deepEqual(reads.sort(), ["barkFeeBps", "network", "principal", "quote", "requestId", "side"]);
  assert.doesNotMatch(JSON.stringify(preview), /Fixture|555000111|123456789|key-a|ticket-a/);

  // A field that answers differently the second time cannot be shown as something it was not checked to be.
  let turn = 0;
  const shifting = Object.defineProperty({ ...ticket() }, "side", { get: () => turn++ === 0 ? "sell" : "buy", enumerable: true });
  assert.deepEqual(run(shifting), run(ticket({ side: "sell" })));
});

test("a routed notice needs every condition, and the first failed one is named", () => {
  // Each axis lists the value that passes first, then the values that fail with their refusal.
  type Axis = readonly (readonly [object, string | null])[];
  const owners: Axis = [[bind(), null], [bind({ requestId: "ticket-b" }), "unbound-owner"]];
  const accounts: Axis = [[{ ownerId: "user-a" }, null], [{ ownerId: "user-b" }, "preferences-not-owner"]];
  const networks: Axis = [[{ network: "devnet" }, null], [{ network: "mainnet-beta" }, "network-not-devnet"]];
  const sides: Axis = [[{ side: "buy" }, null], [{ side: "sell" }, null], [{ side: "hold" }, "unknown-side"]];
  const fees: Axis = [[{ barkFeeBps: 0 }, null], [{ barkFeeBps: 68 }, "bark-fee-not-zero"], [{ barkFeeBps: null }, "bark-fee-unknown"]];
  const quotes: Axis = [[{ quote: quote() }, null], [{ quote: null }, "quote-missing"], [{ quote: quote({ state: "unknown" }) }, "quote-unknown"],
    [{ quote: quote({ expiresAt: NOW }) }, "quote-expired"]];
  const optIns: Axis = [[[row("in-app")], null], [[], "no-enabled-channel"], [[row("in-app", { quietHours: QUIET })], "quote-expires-before-delivery"]];
  let routed = 0;
  let total = 0;
  for (const [owner, a] of owners) for (const [account, b] of accounts) for (const [network, c] of networks) for (const [side, d] of sides)
    for (const [fee, e] of fees) for (const [current, f] of quotes) for (const [preferences, g] of optIns) {
      const preview = run(ticket({ ...network, ...side, ...fee, ...current }), owner, { ...saved(preferences), ...account });
      const expected = a ?? b ?? c ?? d ?? e ?? f ?? g;
      assert.equal(preview.refusal, expected);
      total += 1;
      if (expected === null) routed += 1;
    }
  assert.deepEqual([routed, total], [2, 2 * 2 * 2 * 3 * 3 * 4 * 3]);
});

test("a malformed clock, settings or preference throws instead of routing", () => {
  const throws = (message: string, ...settingsAndClock: readonly unknown[]): void =>
    assert.throws(() => run(ticket(), bind(), ...settingsAndClock), { name: "Error", message }, message);
  for (const now of [Number.NaN, -1, -0, NOW + 0.5, NOW * 1000, Number.POSITIVE_INFINITY, String(NOW), BigInt(NOW), null, undefined]) {
    throws("Invalid notification clock", IN_APP, now);
  }
  for (const settings of [undefined, null, "settings", [], {}, { ownerId: "user-a", preferences: [] }, saved(undefined), saved({ length: 0 }),
    saved(new Set()), saved([...NOTIFICATION_CHANNELS, "in-app"].map(channel => row(channel)))]) {
    throws("Invalid order routing settings", settings);
  }
  throws("Duplicate order routing preference", saved([row("in-app"), row("push"), row("in-app", { enabled: false })]));

  const good = { ...row("in-app") };
  const getter = (name: string, value: unknown): object => Object.defineProperty({ ...good }, name, { get: () => value, enumerable: true });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  for (const bad of [undefined, null, "in-app", 7, [good], { channel: "in-app", enabled: true }, { ...good, category: "lifecycle" },
    { ...good, category: "Orders" }, getter("category", "orders"), revoked.proxy]) {
    throws("Invalid order routing preference", saved([row("push"), bad]));
  }
  for (const bad of [{ ...good, channel: "sms" }, { ...good, enabled: 1 }, { ...good, digest: "hourly" }, { ...good, extra: 1 },
    { ...good, [Symbol("extra")]: 1 }, getter("enabled", true), Object.defineProperty({ ...good }, "category", { enumerable: false }),
    Object.defineProperty({ ...good }, "extra", { value: 1, enumerable: false }), Object.assign(Object.create({ inherited: 1 }), good)]) {
    throws("Invalid notification preference", saved([row("push"), bad]));
  }
  // A disabled row is checked as strictly as an enabled one.
  throws("Invalid notification time zone", saved([row("push"), { ...good, enabled: false, quietHours: { ...QUIET, timeZone: "Mars/Base" } }]));
});
