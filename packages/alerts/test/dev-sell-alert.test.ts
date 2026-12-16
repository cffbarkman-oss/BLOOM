import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createDevSellAlerts, type DevSellRule, type DevSellTrade } from "../src/dev-sell-alert.js";
import { BoundedSeenSet } from "../src/seen-set.js";

// Synthetic fixtures only: base58 of 32 repeated bytes, not real wallets or mints.
const MINT = "F83muwL8bL5M9vH5ASB2oxJS2By4mHVNnHJ9BSND9dQk";
const OTHER_MINT = "7DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3";
const CREATOR = "FBy54Eo9BdNaJ1XabjVx6q5CGMBGSMBCLgxoEpQotxjT";
const STRANGER = "CHTMuHmhkobqJ7mkqtUSbBtPmX8cUcewK9JajUV3mds4";

const rule = (over: Partial<DevSellRule> = {}): DevSellRule => ({
  id: "dev-sell",
  source: { kind: "token", mint: MINT },
  channels: ["app"],
  devWallets: [{ address: CREATOR, role: "creator", attribution: "synthetic create event" }],
  minSoldBps: 5_000,
  windowSeconds: 600,
  ...over,
});

const sell = (at: number, amount: bigint | null, balanceAfter: bigint | null, over: Partial<DevSellTrade> = {}): DevSellTrade => ({
  mint: MINT, wallet: CREATOR, side: "sell", amount, balanceAfter, at, source: "synthetic trade feed", ...over,
});
const buy = (at: number, amount: bigint | null, balanceAfter: bigint | null): DevSellTrade => sell(at, amount, balanceAfter, { side: "buy" });

describe("dev-sell alert", () => {
  test("fires at the inclusive threshold with the window's trades as evidence, quiet one base unit below", () => {
    const alerts = createDevSellAlerts({ rules: [rule()] });
    const first = alerts.observe(sell(1_000, 400n, 1_600n), "t1");
    assert.deepEqual(first.deliveries, []);
    assert.deepEqual(first.suppressed, [{ ruleId: "dev-sell", reason: "below the sell threshold" }]);

    const fired = alerts.observe(sell(1_100, 600n, 1_000n), "t2");
    assert.equal(fired.deliveries.length, 1);
    const delivery = fired.deliveries[0]!;
    assert.equal(delivery.kind, "dev-sell");
    assert.equal(delivery.mint, MINT);
    assert.equal(delivery.at, 1_100);
    assert.deepEqual(delivery.channels, ["app"]);
    assert.deepEqual(delivery.evidence, {
      state: "observed",
      wallet: CREATOR,
      role: "creator",
      attribution: "synthetic create event",
      windowSeconds: 600,
      windowStart: 500,
      windowEnd: 1_100,
      startHolding: "2000",
      bought: "0",
      sold: "1000",
      soldBps: 5_000,
      minSoldBps: 5_000,
      trades: [
        { key: "t1", at: 1_000, side: "sell", amount: "400", balanceAfter: "1600", source: "synthetic trade feed" },
        { key: "t2", at: 1_100, side: "sell", amount: "600", balanceAfter: "1000", source: "synthetic trade feed" },
      ],
    });
    assert.match(delivery.message, /creator wallet .* sold 50\.00% of its tokens within 600 s/);
    assert.match(delivery.message, /not proof of intent/);

    const below = createDevSellAlerts({ rules: [rule()] });
    below.observe(sell(1_000, 400n, 1_600n), "t1");
    const quiet = below.observe(sell(1_100, 599n, 1_001n), "t2");
    assert.deepEqual(quiet.deliveries, []);
    assert.deepEqual(quiet.suppressed, [{ ruleId: "dev-sell", reason: "below the sell threshold" }]);
  });

  test("the window is open at its lower bound: a trade exactly windowSeconds earlier is outside it", () => {
    const outside = createDevSellAlerts({ rules: [rule()] });
    outside.observe(sell(1_000, 600n, 1_400n), "t1");
    // At 1600 the window is (1000, 1600]: it starts with 1400 held and sells 500 (35.71%).
    const atEdge = outside.observe(sell(1_600, 500n, 900n), "t2");
    assert.deepEqual(atEdge.deliveries, []);

    const inside = createDevSellAlerts({ rules: [rule()] });
    inside.observe(sell(1_000, 600n, 1_400n), "t1");
    // At 1599 the window still holds the first sell: 1100 of 2000 (55.00%).
    const justInside = inside.observe(sell(1_599, 500n, 900n), "t2");
    assert.equal(justInside.deliveries[0]?.evidence.soldBps, 5_500);
    assert.equal(justInside.deliveries[0]?.evidence.trades.length, 2);
  });

  test("buys in the window add to the tokens the wallet could sell; a buy never fires", () => {
    const alerts = createDevSellAlerts({ rules: [rule()] });
    const bought = alerts.observe(buy(1_000, 1_000n, 1_000n), "b1");
    assert.deepEqual(bought.suppressed, [{ ruleId: "dev-sell", reason: "not a sell" }]);
    const fired = alerts.observe(sell(1_010, 1_000n, 0n), "s1");
    assert.equal(fired.deliveries[0]?.evidence.startHolding, "0");
    assert.equal(fired.deliveries[0]?.evidence.bought, "1000");
    assert.equal(fired.deliveries[0]?.evidence.soldBps, 10_000);
    const again = alerts.observe(buy(1_020, 10n, 10n), "b2");
    assert.deepEqual(again.deliveries, []);
  });

  test("selling more than was held and bought counts as 100%, not more", () => {
    const alerts = createDevSellAlerts({ rules: [rule()] });
    alerts.observe(sell(1_000, 100n, 0n), "s1");
    // A transfer in that the feed did not see, then another sell.
    const fired = alerts.observe(sell(1_010, 900n, 0n), "s2");
    assert.equal(fired.deliveries[0]?.evidence.startHolding, "100");
    assert.equal(fired.deliveries[0]?.evidence.sold, "1000");
    assert.equal(fired.deliveries[0]?.evidence.soldBps, 10_000);
  });

  test("unknown data keeps the rule quiet with its reason until it leaves the window", () => {
    const alerts = createDevSellAlerts({ rules: [rule()] });
    alerts.observe(sell(1_000, null, 1_500n), "u1");
    const unknownAmount = alerts.observe(sell(1_100, 100n, 1_400n), "s1");
    assert.deepEqual(unknownAmount.deliveries, []);
    assert.deepEqual(unknownAmount.suppressed, [{ ruleId: "dev-sell", reason: "dev sell unknown: a trade amount in the window was not observed" }]);
    // Once the unobserved trade is out of the window, the reading is known again: 100 of 1500 sold.
    const later = alerts.observe(sell(1_650, 0n, 1_400n), "s2");
    assert.deepEqual(later.suppressed, [{ ruleId: "dev-sell", reason: "below the sell threshold" }]);

    const noBalance = createDevSellAlerts({ rules: [rule()] });
    const missing = noBalance.observe(sell(1_000, 900n, null), "s1");
    assert.deepEqual(missing.suppressed, [{ ruleId: "dev-sell", reason: "dev sell unknown: the balance at the window start was not observed" }]);
    // A later unobserved balance does not matter: only the window start's balance is read.
    const known = noBalance.observe(sell(1_700, 900n, 100n), "s2");
    assert.equal(known.deliveries[0]?.evidence.soldBps, 9_000);
    assert.equal(known.deliveries[0]?.evidence.trades[0]?.balanceAfter, "100");

    const inconsistent = createDevSellAlerts({ rules: [rule()] });
    inconsistent.observe(buy(1_000, 500n, 100n), "b1");
    const reading = inconsistent.observe(sell(1_010, 100n, 0n), "s1");
    assert.deepEqual(reading.suppressed, [{ ruleId: "dev-sell", reason: "dev sell unknown: observed balances are inconsistent" }]);
  });

  test("throttling and first-touch follow the engine's predicate, per rule", () => {
    const alerts = createDevSellAlerts({
      rules: [rule({ throttleSeconds: 300 }), rule({ id: "once", firstTouchOnly: true }), rule({ id: "every" })],
    });
    const first = alerts.observe(sell(1_000, 600n, 400n), "s1");
    assert.deepEqual(first.deliveries.map(d => d.ruleId), ["dev-sell", "once", "every"]);

    const second = alerts.observe(sell(1_299, 100n, 300n), "s2");
    assert.deepEqual(second.deliveries.map(d => d.ruleId), ["every"]);
    assert.deepEqual(second.suppressed, [
      { ruleId: "dev-sell", reason: "throttled" },
      { ruleId: "once", reason: "already alerted on this token" },
    ]);

    // Exactly throttleSeconds after the last fire, and the window still holds 900 of 1000 sold.
    const third = alerts.observe(sell(1_300, 200n, 100n), "s3");
    assert.deepEqual(third.deliveries.map(d => d.ruleId), ["dev-sell", "every"]);
    assert.equal(third.deliveries[0]?.evidence.soldBps, 9_000);
  });

  test("other tokens, other wallets and rules without channels are not dev sells", () => {
    const alerts = createDevSellAlerts({ rules: [rule(), rule({ id: "silent", channels: [] })] });
    const otherToken = alerts.observe(sell(1_000, 900n, 100n, { mint: OTHER_MINT }), "x1");
    assert.deepEqual(otherToken.suppressed, [
      { ruleId: "dev-sell", reason: "event is for another token" },
      { ruleId: "silent", reason: "no delivery channel configured" },
    ]);
    const stranger = alerts.observe(sell(1_000, 900n, 100n, { wallet: STRANGER }), "x2");
    assert.deepEqual(stranger.deliveries, []);
    assert.equal(stranger.suppressed[0]?.reason, "trade is not from a listed dev wallet");
    // Neither trade entered the creator's window.
    const own = alerts.observe(sell(1_001, 100n, 900n), "s1");
    assert.equal(own.deliveries.length, 0);
    assert.equal(own.suppressed[0]?.reason, "below the sell threshold");
  });

  test("a repeated trade key is evaluated zero times; malformed input throws before it is remembered", () => {
    const seen = new BoundedSeenSet(10);
    const alerts = createDevSellAlerts({ rules: [rule()] }, seen);
    assert.throws(() => alerts.observe(sell(1_000, -1n, 0n), "s1"), /nonnegative bigint/);
    assert.throws(() => alerts.observe(sell(1.5, 1n, 0n), "s1"), /nonnegative integer/);
    assert.throws(() => alerts.observe(sell(1_000, 1n, 0n, { side: "swap" as "sell" }), "s1"), /buy or sell/);
    assert.throws(() => alerts.observe(sell(1_000, 1n, 0n), ""), /key/);
    assert.equal(alerts.seen().size, 0);

    const fired = alerts.observe(sell(1_000, 900n, 100n), "s1");
    assert.equal(fired.deliveries.length, 1);
    const repeat = alerts.observe(sell(1_000, 900n, 100n), "s1");
    assert.deepEqual(repeat, { key: "s1", duplicate: true, deliveries: [], suppressed: [] });
    assert.deepEqual(alerts.seen(), { size: 1, capacity: 10, evictions: 0 });
  });

  test("dropped history the window needs makes the reading unknown", () => {
    const capped = createDevSellAlerts({ rules: [rule()], maxTradesPerWallet: 2 });
    capped.observe(sell(1_000, 0n, 1_000n), "s1");
    capped.observe(sell(1_001, 0n, 1_000n), "s2");
    capped.observe(sell(1_002, 0n, 1_000n), "s3");
    // A late sell at 1000 needs the dropped trade at 1000 in its window.
    const late = capped.observe(sell(1_000, 600n, 400n), "s4");
    assert.deepEqual(late.suppressed, [{ ruleId: "dev-sell", reason: "dev sell unknown: history the window needs was dropped" }]);

    const aged = createDevSellAlerts({ rules: [rule()] });
    aged.observe(sell(1_000, 0n, 1_000n), "s1");
    aged.observe(sell(2_000, 0n, 1_000n), "s2");
    // A trade arriving after its window's history aged out is unknown, not quiet-as-safe.
    const stale = aged.observe(sell(1_200, 900n, 100n), "s3");
    assert.deepEqual(stale.suppressed, [{ ruleId: "dev-sell", reason: "dev sell unknown: history the window needs was dropped" }]);
  });

  test("an out-of-order trade inside the retained history is placed by time", () => {
    const alerts = createDevSellAlerts({ rules: [rule()] });
    alerts.observe(sell(1_100, 300n, 0n), "s2");
    // The earlier sell arrives second; the window (450, 1050] holds it alone: 300 of 600 sold.
    const late = alerts.observe(sell(1_050, 300n, 300n), "s1");
    assert.equal(late.deliveries[0]?.evidence.soldBps, 5_000);
    assert.deepEqual(late.deliveries[0]?.evidence.trades.map(t => t.key), ["s1"]);
  });

  test("rules are checked when the alerter is created", () => {
    const make = (over: Partial<DevSellRule>) => () => createDevSellAlerts({ rules: [rule(over)] });
    assert.throws(make({ minSoldBps: 0 }), /1\.\.10000/);
    assert.throws(make({ minSoldBps: 10_001 }), /1\.\.10000/);
    assert.throws(make({ windowSeconds: 0 }), /positive integer/);
    assert.throws(make({ devWallets: [] }), /at least one dev wallet/);
    assert.throws(make({ devWallets: [{ address: "not-an-address", role: "dev", attribution: "x" }] }), /Solana address/);
    assert.throws(make({ devWallets: [{ address: CREATOR, role: "dev", attribution: " " }] }), /attribution/);
    assert.throws(make({
      devWallets: [{ address: CREATOR, role: "dev", attribution: "a" }, { address: CREATOR, role: "creator", attribution: "b" }],
    }), /duplicate dev wallet/);
    assert.throws(make({ source: { kind: "wallet", address: CREATOR } }), /one token/);
    assert.throws(make({ minQuote: 1n }), /no quote threshold/);
    assert.throws(() => createDevSellAlerts({ rules: [rule(), rule()] }), /duplicate alert rule id/);
    assert.throws(() => createDevSellAlerts({ rules: [rule()], maxTradesPerWallet: 0 }), /positive integer/);
  });
});
