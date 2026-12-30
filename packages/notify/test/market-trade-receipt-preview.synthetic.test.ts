import test from "node:test";
import assert from "node:assert/strict";
import {
  EXTERNAL_DELIVERY, MARKET_TRADE_RECEIPT_COPY, NOTIFICATION_CHANNELS, NotificationEngine, ORDER_ALERT_COPY, previewMarketTradeNotice,
  previewMarketTradeReceiptNotice, previewOrderFinalRouting, type MarketTradeOutcome, type MarketTradeReceiptNoticePreview,
  type MarketTradeReceiptTicket, type MarketTradeTicket, type OrderOwnerBinding, type OrderRoutingSettings,
} from "../src/index.js";
import type { OrderFinalAlertSource } from "../src/order-final-sources.js";

const at = (iso: string): number => Date.parse(iso) / 1000;
const NOW = at("2026-12-30T05:46:45Z");
const SEVEN = at("2026-12-30T07:00:00Z");
const U64_MAX = 18_446_744_073_709_551_615n;

// Synthetic identifiers. Each mint decodes to 32 bytes.
const TOKEN = "2".repeat(44);
const QUOTE = "4".repeat(44);
const OTHER_MINT = "5".repeat(44);
const SIGNED = "3".repeat(87);
const OTHER_SIGNED = "3".repeat(86) + "4";
/** Above 2^53, so a detour through a number would change it. */
const TOKEN_UNITS = 9_007_199_254_740_993n;

type Fields = Readonly<Record<string, unknown>>;
/** Frozen, so any write to a caller's input throws. */
const ticket = (extra: object = {}): Fields => Object.freeze({ requestId: "order-a", principal: "key-a", network: "devnet", side: "buy",
  barkFeeBps: 0, tokenMint: TOKEN, quoteMint: QUOTE, signature: SIGNED, ...extra });
const receipt = (extra: object = {}): Fields => Object.freeze({ cluster: "devnet", signature: SIGNED, side: "buy", tokenMint: TOKEN,
  quoteMint: QUOTE, tokenUnits: TOKEN_UNITS, quoteUnits: 1n, barkFeeBps: 0, barkFeeUnits: 0n, ...extra });
const recorded = (extra: object = {}): Fields => Object.freeze({ cluster: "devnet", signature: SIGNED, status: "recorded", receipt: receipt(extra) });
const ended = (status: unknown, extra: object = {}): Fields => Object.freeze({ cluster: "devnet", signature: SIGNED, status, ...extra });
const bind = (extra: object = {}): Fields => ({ synthetic: true, requestId: "order-a", principal: "key-a", ownerId: "user-a", ...extra });
const row = (channel: string, extra: object = {}): Fields => Object.freeze({ category: "orders", channel, enabled: true, ...extra });
const saved = (preferences: unknown, ownerId: unknown = "user-a"): Fields => ({ synthetic: true, ownerId, preferences });
const IN_APP = saved([row("in-app")]);

function assertDeepFrozen(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  assert(Object.isFrozen(value));
  Object.values(value).forEach(assertDeepFrozen);
}

/** Every preview here passes through this check of its own shape. Left-out arguments are the good
 * ones. Unlike default parameters, this keeps an explicit undefined. */
function run(...given: readonly unknown[]): MarketTradeReceiptNoticePreview {
  const [input, outcome, owner, settings, now] = [...given, ...[ticket(), recorded(), bind(), IN_APP, NOW].slice(given.length)];
  const preview = previewMarketTradeReceiptNotice(input as MarketTradeReceiptTicket, outcome as MarketTradeOutcome,
    owner as OrderOwnerBinding, settings as OrderRoutingSettings, now as number);
  assertDeepFrozen(preview);
  const { notice, refusal, routes } = preview;
  assert.equal(preview.outcome, refusal === null ? "routed" : "none");
  assert.equal(routes.length, refusal === null ? NOTIFICATION_CHANNELS.length : 0);
  assert.equal(routes.some(route => route.delivery !== null), refusal === null);
  assert.equal(notice !== null, refusal === null || refusal === "no-enabled-channel");
  assert.equal(preview.recipientId !== null, notice !== null);
  if (notice !== null) {
    assert(Object.is(notice.barkFeeBps, 0));
    // Amounts exist for a confirmed receipt and for nothing else.
    assert.deepEqual([notice.spent !== null, notice.received !== null], Array(2).fill(notice.result === "confirmed"));
    assert.equal(notice.text, MARKET_TRADE_RECEIPT_COPY[notice.side][notice.result]);
  }
  return preview;
}
/** A refusal that says nothing about the trade or its owner. */
const silent = (refusal: string) => ({ synthetic: true, outcome: "none", refusal, notice: null, recipientId: null, routes: [] });
const skipped = (channel: string, reason: string) =>
  ({ channel, delivery: null, skipped: reason, notBefore: null, deferredSeconds: null, deferredBy: [] });
const immediate = (channel: string, delivery = "external-disabled") =>
  ({ channel, delivery, skipped: null, notBefore: NOW, deferredSeconds: 0, deferredBy: [] });
const show = (value: unknown): string => typeof value + " " + String(value);

test("a recorded buy shows its side, mint, exact amounts, result and zero Bark fee", () => {
  assert.deepEqual(run(ticket(), recorded(), bind(), saved([row("in-app"), row("email", { enabled: false }), row("push")])), {
    synthetic: true, outcome: "routed", refusal: null, recipientId: "user-a",
    notice: {
      result: "confirmed", side: "buy", mint: TOKEN, barkFeeBps: 0,
      spent: { mint: QUOTE, units: "1" }, received: { mint: TOKEN, units: "9007199254740993" },
      text: {
        title: "Buy confirmed", label: "Devnet test. Not real funds.",
        body: "Your buy is confirmed on chain. The receipt lists the exact amounts. Bark charged no fee. The amounts leave out network fees.",
      },
    },
    routes: [immediate("in-app", "in-app"), skipped("email", "disabled"), immediate("push"), skipped("webhook", "no-preference")],
  });
});

test("a recorded sell spends the token and receives the quote asset", () => {
  const sell = run(ticket({ side: "sell", barkFeeBps: 0n }), recorded({ side: "sell", quoteUnits: U64_MAX, barkFeeBps: 0n }));
  assert.equal(sell.outcome, "routed");
  assert.deepEqual(sell.notice, {
    result: "confirmed", side: "sell", mint: TOKEN, barkFeeBps: 0,
    spent: { mint: TOKEN, units: "9007199254740993" }, received: { mint: QUOTE, units: "18446744073709551615" },
    text: {
      title: "Sell confirmed", label: "Devnet test. Not real funds.",
      body: "Your sell is confirmed on chain. The receipt lists the exact amounts. Bark charged no fee. The amounts leave out network fees.",
    },
  });
  // The preview has no bigint, so a host can send it as JSON without losing a digit.
  assert.deepEqual(JSON.parse(JSON.stringify(sell)), sell);
});

test("a failed trade is told as failed and shows no amount", () => {
  for (const [side, title, nothingDone] of [["buy", "Buy failed", "Nothing was bought."], ["sell", "Sell failed", "Nothing was sold."]]) {
    for (const outcome of [ended("failed"), ended("failed", { receipt: null })]) {
      const preview = run(ticket({ side }), outcome);
      assert.equal(preview.outcome, "routed");
      assert.deepEqual(preview.notice, {
        result: "failed", side, mint: TOKEN, barkFeeBps: 0, spent: null, received: null,
        text: { title, label: "Devnet test. Not real funds.",
          body: `Your ${side} failed on chain. ${nothingDone} Bark charged no fee. Network fees may still apply.` },
      });
    }
  }
});

test("an unknown result stays unknown and warns against a retry", () => {
  for (const side of ["buy", "sell"] as const) {
    const preview = run(ticket({ side }), ended("unknown"));
    assert.equal(preview.outcome, "routed");
    assert.deepEqual(preview.notice, {
      result: "unknown", side, mint: TOKEN, barkFeeBps: 0, spent: null, received: null,
      text: { title: "Outcome unknown. Don't retry.", label: "Devnet test. Not real funds.",
        body: `We cannot yet tell whether your ${side} landed. Do not place it again. No amount is known yet. Bark adds no fee.` },
    });
    // The same warning as the order alert for an unknown outcome.
    assert.equal(preview.notice?.text.title, ORDER_ALERT_COPY["order-outcome-unknown"].title);
  }
});

test("the copy of one result or side never claims another", () => {
  const { buy, sell } = MARKET_TRADE_RECEIPT_COPY;
  for (const copy of [buy, sell]) {
    assert.doesNotMatch(JSON.stringify(copy.confirmed), /fail|unknown|cannot|nothing|retry/i);
    assert.doesNotMatch(JSON.stringify(copy.failed), /confirm|unknown|success|amount/i);
    assert.doesNotMatch(JSON.stringify(copy.unknown), /confirm|fail|success|expired|cancel|nothing/i);
    // The recorded evidence supports no claim of finality or safety, and the text inserts no value.
    assert.doesNotMatch(JSON.stringify(copy), /finali[sz]ed|\bsafe\b|protected|\d/i);
  }
  assert.doesNotMatch(JSON.stringify(buy), /\b(?:sell|sold)\b/i);
  assert.doesNotMatch(JSON.stringify(sell), /\b(?:buy|bought)\b/i);
  assert.equal(new Set([buy, sell].flatMap(copy => Object.values(copy).map(text => text.body))).size, 6);
});

test("a status other than recorded, failed or unknown gives no notice", () => {
  for (const status of ["refused", "confirmed", "landed", "pending", "processed", "filled", "Recorded", "FAILED", "unknown ", "", "constructor",
    "__proto__", undefined, null, 0, true, ["failed"], Object("unknown")]) {
    assert.deepEqual(run(ticket(), ended(status)), silent("result-not-recorded"), show(status));
    // A good receipt does not turn an unsupported status into a confirmed trade.
    assert.deepEqual(run(ticket(), ended(status, { receipt: receipt() })), silent("result-not-recorded"), show(status));
  }
  for (const outcome of [undefined, null, false, ""]) assert.deepEqual(run(ticket(), outcome), silent("result-not-recorded"), show(outcome));
});

test("a receipt and its status must agree", () => {
  for (const status of ["failed", "unknown"]) {
    for (const value of [receipt(), {}, false, 0, ""]) {
      assert.deepEqual(run(ticket(), ended(status, { receipt: value })), silent("invalid-receipt"), show(value));
    }
  }
  for (const value of [undefined, null, false, 0, ""]) {
    assert.deepEqual(run(ticket(), ended("recorded", { receipt: value })), silent("invalid-receipt"), show(value));
  }
});

test("a receipt of another owner is refused", () => {
  // Another account's order, API key or preferences.
  for (const binding of [undefined, null, {}, bind({ requestId: "order-b" }), bind({ principal: "key-b" }), bind({ synthetic: false }),
    bind({ ownerId: "" }), bind({ ownerId: undefined })]) {
    assert.deepEqual(run(ticket(), recorded(), binding), silent("unbound-owner"));
  }
  for (const input of [undefined, null, {}, ticket({ principal: null }), ticket({ requestId: "order-b" })]) {
    assert.deepEqual(run(input), silent("unbound-owner"));
  }
  for (const ownerId of ["user-b", "USER-A", "", null, undefined]) {
    assert.deepEqual(run(ticket(), recorded(), bind(), { ...IN_APP, ownerId }), silent("preferences-not-owner"), show(ownerId));
  }
  // The transaction of somebody else's order, with every other field equal. This holds for all three results.
  const theirs = { signature: OTHER_SIGNED };
  for (const outcome of [{ ...recorded(theirs), ...theirs }, { ...recorded(), ...theirs }, recorded(theirs), ended("failed", theirs), ended("unknown", theirs)]) {
    assert.deepEqual(run(ticket(), outcome), silent("transaction-mismatch"));
  }
  // The binding alone names the recipient, whatever account the input claims.
  const claims = { ownerId: "user-b", recipientId: "user-b" };
  assert.equal(run(ticket(claims), recorded(claims)).recipientId, "user-a");
});

test("a missing or malformed signature matches nothing, not even itself", () => {
  const bad = [undefined, null, "", "sig", SIGNED.slice(0, 63), SIGNED + "33", "0" + SIGNED.slice(1), " " + SIGNED.slice(1), SIGNED + "\n",
    7, [SIGNED], Object(SIGNED)];
  for (const signature of bad) {
    for (const outcome of [recorded({ signature }), ended("failed"), ended("unknown")]) {
      assert.deepEqual(run(ticket({ signature }), { ...outcome, signature }), silent("transaction-mismatch"), show(signature).trim());
    }
  }
});

test("a receipt of another mint or side is refused", () => {
  for (const extra of [{ tokenMint: OTHER_MINT }, { quoteMint: OTHER_MINT }, { tokenMint: QUOTE, quoteMint: TOKEN }, { tokenMint: undefined },
    { tokenMint: TOKEN + " " }, { quoteMint: null }]) {
    assert.deepEqual(run(ticket(), recorded(extra)), silent("mint-mismatch"));
  }
  for (const side of ["sell", "BUY", "", undefined, null]) {
    assert.deepEqual(run(ticket(), recorded({ side })), silent("side-mismatch"), show(side));
  }
  assert.deepEqual(run(ticket({ side: "sell" })), silent("side-mismatch"));
});

test("a ticket must name two different mint addresses, whatever the result", () => {
  // The last value has the length of an address, but decodes to 33 bytes.
  const bad = [undefined, null, "", "mint", "<b>" + TOKEN.slice(3), "\u202e" + TOKEN.slice(1), TOKEN.slice(0, 31), 7, [TOKEN], "z".repeat(44)];
  for (const mint of bad) {
    for (const extra of [{ tokenMint: mint }, { quoteMint: mint }]) {
      for (const outcome of [recorded(extra), ended("failed"), ended("unknown")]) {
        assert.deepEqual(run(ticket(extra), outcome), silent("invalid-mint"), typeof mint);
      }
    }
  }
  assert.deepEqual(run(ticket({ quoteMint: TOKEN }), recorded({ quoteMint: TOKEN })), silent("invalid-mint"));
});

test("only devnet is previewed: ticket, result and receipt must all say so", () => {
  for (const network of ["mainnet", "mainnet-beta", "testnet", "localnet", "Devnet", "devnet ", "", null, undefined, ["devnet"]]) {
    const cluster = { cluster: network };
    for (const [input, outcome] of [[ticket({ network }), recorded()], [ticket(), { ...recorded(), ...cluster }], [ticket(), recorded(cluster)],
      [ticket(), ended("failed", cluster)], [ticket(), ended("unknown", cluster)]]) {
      assert.deepEqual(run(input, outcome), silent("network-not-devnet"), show(network));
    }
  }
});

test("a Bark fee other than exactly zero is refused, on the ticket and on the receipt", () => {
  const notZero = [1, 68, 10_000, -1, 0.5, Number.MIN_VALUE, 1n, -1n, U64_MAX];
  const unknown = [undefined, null, "", "0", false, [], {}, Number.NaN, Number.POSITIVE_INFINITY];
  for (const [refusal, fees] of [["bark-fee-not-zero", notZero], ["bark-fee-unknown", unknown]] as const) {
    for (const fee of fees) {
      for (const extra of [{ barkFeeBps: fee }, { barkFeeUnits: fee }]) {
        assert.deepEqual(run(ticket(), recorded(extra)), silent(refusal), show(fee));
      }
      for (const outcome of [recorded(), ended("failed"), ended("unknown")]) {
        assert.deepEqual(run(ticket({ barkFeeBps: fee }), outcome), silent(refusal), show(fee));
      }
    }
  }
});

test("amounts are exact positive u64 base units and are never rounded or assumed", () => {
  for (const units of [1n, 2n ** 53n + 1n, U64_MAX - 1n, U64_MAX]) {
    const { notice } = run(ticket(), recorded({ tokenUnits: units, quoteUnits: units }));
    assert.deepEqual([notice?.spent?.units, notice?.received?.units], [String(units), String(units)]);
  }
  for (const units of [0n, -1n, U64_MAX + 1n, 1, 0, 1.5, "1", "", null, undefined, Number.NaN, [1n], Object(1n)]) {
    for (const extra of [{ tokenUnits: units }, { quoteUnits: units }]) {
      assert.deepEqual(run(ticket(), recorded(extra)), silent("invalid-receipt"), show(units));
    }
  }
});

test("without an opted-in channel the host still sees the notice, but no route", () => {
  const off = NOTIFICATION_CHANNELS.map(channel => row(channel, { enabled: false }));
  for (const outcome of [recorded(), ended("failed"), ended("unknown")]) {
    for (const preferences of [[], [off[0]], off]) {
      const preview = run(ticket(), outcome, bind(), saved(preferences));
      assert.equal(preview.refusal, "no-enabled-channel");
      assert.deepEqual([preview.notice, preview.recipientId], [run(ticket(), outcome).notice, "user-a"]);
    }
  }
});

test("quiet hours and digests follow the order preview's schedule and never drop a result", () => {
  const order: OrderFinalAlertSource = { requestId: "order-a", principal: "key-a", state: "landed", signature: "sig-a", slot: 7,
    lastValidBlockHeight: 500n, error: null, history: [{ state: "landed", at: 0 }] };
  const quietHours = [{}, { quietHours: { timeZone: "UTC", start: "22:00", end: "07:00" } },
    { quietHours: { timeZone: "America/New_York", start: "21:00", end: "06:30" } }];
  const digests = [{}, { digest: "daily", digestAt: "02:30", digestTimeZone: "Europe/Stockholm" },
    { digest: "daily", digestAt: "23:00", digestTimeZone: "UTC" }];
  const seen: string[] = [];
  for (const now of [NOW, SEVEN - 1, SEVEN, at("2026-03-28T23:59:59Z"), at("2026-10-24T23:59:59Z")]) {
    for (const quiet of quietHours) for (const digest of digests) {
      const settings = saved(["push", "in-app"].map(channel => row(channel, { ...digest, ...quiet })));
      const { routes } = run(ticket(), ended("unknown"), bind(), settings, now);
      assert.deepEqual(routes, previewOrderFinalRouting(order, bind() as unknown as OrderOwnerBinding,
        settings as unknown as OrderRoutingSettings, now).routes);
      seen.push(routes[0].deferredBy.join("+"));
    }
  }
  assert.deepEqual([...new Set(seen)].sort(), ["", "digest", "digest+quiet-hours", "quiet-hours"]);
});

test("a preview is never sent, stored or queued, and reads each field once", t => {
  const effects = ["fetch", "setTimeout", "setInterval", "queueMicrotask"] as const;
  const calls = [...effects.map(name => t.mock.method(globalThis, name, () => { throw new Error("side effect: " + name); })),
    t.mock.method(NotificationEngine.prototype, "ingest", () => { throw new Error("side effect: ingest"); })];
  const reads: string[] = [];
  const watch = (name: string, target: Fields): Fields => new Proxy(target, {
    get(inner, key, receiver) {
      reads.push(name + "." + String(key));
      return Reflect.get(inner, key, receiver);
    },
  });
  const settings = saved(NOTIFICATION_CHANNELS.map(channel => row(channel)));
  const watched = { cluster: "devnet", signature: SIGNED, status: "recorded", receipt: watch("receipt", { ...receipt() }) };
  const preview = run(watch("ticket", { ...ticket() }), watch("outcome", watched), bind(), settings);
  assert.deepEqual(preview, run(ticket(), recorded(), bind(), settings));
  assert.deepEqual(calls.map(call => call.mock.callCount()), [0, 0, 0, 0, 0]);
  assert.deepEqual(preview.routes.map(route => [route.channel, route.delivery]),
    [["in-app", "in-app"], ["email", "external-disabled"], ["push", "external-disabled"], ["webhook", "external-disabled"]]);
  assert.deepEqual(EXTERNAL_DELIVERY, { email: false, push: false, webhook: false });

  assert.deepEqual(reads.sort(), ["outcome.cluster", "outcome.receipt", "outcome.signature", "outcome.status",
    ...["barkFeeBps", "barkFeeUnits", "cluster", "quoteMint", "quoteUnits", "side", "signature", "tokenMint", "tokenUnits"].map(key => "receipt." + key),
    ...["barkFeeBps", "network", "principal", "quoteMint", "requestId", "side", "signature", "tokenMint"].map(key => "ticket." + key)]);
  // The preview repeats no signature, request ID or API key.
  assert.doesNotMatch(JSON.stringify(preview), new RegExp([SIGNED, "order-a", "key-a"].join("|")));
});

test("the ticket preview and the receipt preview take the same ticket, owner and settings", () => {
  const quote = { state: "observed", quotedAt: NOW - 5, expiresAt: NOW + 30 };
  const before = previewMarketTradeNotice(ticket({ quote }) as unknown as MarketTradeTicket, bind() as unknown as OrderOwnerBinding,
    IN_APP as unknown as OrderRoutingSettings, NOW);
  const after = run(ticket({ quote }), recorded(), bind(), IN_APP);
  assert.deepEqual([before.outcome, before.recipientId, before.routes], ["routed", after.recipientId, after.routes]);
  // A quote that expired after the order was sent does not hide the result.
  assert.equal(run(ticket({ quote: { ...quote, expiresAt: NOW - 1 } })).outcome, "routed");
});

test("the first failed check is the one that is named", () => {
  // Each step breaks one more field, from the last check to the first.
  const steps: readonly (readonly [string | null, readonly unknown[]])[] = [
    [null, []],
    ["no-enabled-channel", [ticket(), recorded(), bind(), saved([])]],
    ["invalid-receipt", [ticket(), recorded({ tokenUnits: 0n }), bind(), saved([])]],
    ["bark-fee-not-zero", [ticket(), recorded({ tokenUnits: 0n, barkFeeUnits: 1n }), bind(), saved([])]],
    ["mint-mismatch", [ticket(), recorded({ tokenUnits: 0n, barkFeeUnits: 1n, tokenMint: OTHER_MINT }), bind(), saved([])]],
    ["side-mismatch", [ticket(), recorded({ barkFeeUnits: 1n, tokenMint: OTHER_MINT, side: "sell" }), bind(), saved([])]],
    ["transaction-mismatch", [ticket(), recorded({ tokenMint: OTHER_MINT, side: "sell", signature: OTHER_SIGNED }), bind(), saved([])]],
    ["network-not-devnet", [ticket(), recorded({ side: "sell", signature: OTHER_SIGNED, cluster: "mainnet-beta" }), bind(), saved([])]],
    ["transaction-mismatch", [ticket(), ended("landed", { signature: OTHER_SIGNED }), bind(), saved([])]],
    ["network-not-devnet", [ticket(), ended("landed", { signature: OTHER_SIGNED, cluster: "testnet" }), bind(), saved([])]],
    ["invalid-mint", [ticket({ tokenMint: "mint" }), null, bind(), saved([])]],
    ["bark-fee-unknown", [ticket({ tokenMint: "mint", barkFeeBps: null }), null, bind(), saved([])]],
    ["unknown-side", [ticket({ barkFeeBps: null, side: "hold" }), null, bind(), saved([])]],
    ["network-not-devnet", [ticket({ side: "hold", network: "testnet" }), null, bind(), saved([])]],
    ["preferences-not-owner", [ticket({ network: "testnet" }), null, bind(), saved([], "user-b")]],
    ["unbound-owner", [ticket({ network: "testnet" }), null, bind({ principal: "key-b" }), saved([], "user-b")]],
  ];
  for (const [refusal, given] of steps) {
    const preview = run(...given);
    assert.equal(preview.refusal, refusal);
    if (refusal !== null && refusal !== "no-enabled-channel") assert.deepEqual(preview, silent(refusal));
  }
});

test("a malformed clock, settings or preference throws instead of routing", () => {
  const throws = (message: string, ...settingsAndClock: readonly unknown[]): void =>
    assert.throws(() => run(ticket(), recorded(), bind(), ...settingsAndClock), { name: "Error", message }, message);
  for (const now of [Number.NaN, -1, NOW + 0.5, NOW * 1000, String(NOW), null, undefined]) throws("Invalid notification clock", IN_APP, now);
  for (const settings of [undefined, null, [], {}, saved(undefined), saved([...NOTIFICATION_CHANNELS, "in-app"].map(channel => row(channel)))]) {
    throws("Invalid order routing settings", settings);
  }
  throws("Duplicate order routing preference", saved([row("in-app"), row("in-app", { enabled: false })]));
  throws("Invalid order routing preference", saved([row("in-app", { category: "lifecycle" })]));
  throws("Invalid notification preference", saved([row("sms")]));
});
