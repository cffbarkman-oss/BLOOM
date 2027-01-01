import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  MAX_LIVE_RULES, createLiveAlertEngine, createLiveMarketAlerts, livePriceUnit,
  type Channel, type Delivery, type LiveAlertDelivery, type LiveAlertInput, type LiveAlertMemory, type MarketAlertRule,
} from "../src/index.js";
import {
  MAX_LIVE_WATCHLISTS, ownerChannels, planWatchlistLiveRules,
  type OwnerAlertChannel, type WatchlistAlertRecipient, type WatchlistLiveList, type WatchlistLivePlan, type WatchlistLiveRule,
} from "../src/watchlist-live-rules.js";

// Synthetic fixtures only: no network, no keys, and channels that write to an array.
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** The base58 form of 32 equal bytes. */
function address(byte: number): string {
  let value = BigInt("0x" + byte.toString(16).padStart(2, "0").repeat(32)), text = "";
  for (; value > 0n; value /= 58n) text = ALPHABET[Number(value % 58n)]! + text;
  return text;
}
/** A made-up transaction signature for a whole number. */
const signature = (n: number): string => "5".repeat(80) + [...String(n).padStart(8, "0")].map(digit => ALPHABET[Number(digit)]!).join("");

const SOL = "So11111111111111111111111111111111111111112";
const MINT = address(0x21), OTHER = address(0x22), USD = address(0x23);
const UNIT = "quote:" + SOL + "-per-base-unit";
const NOW = 1_800_000_000;

type PriceRule = Extract<WatchlistLiveRule, { unit: string }>;
/** Fires at 1,000 lamports for 1,000,000 base units. */
const price = (over: Partial<PriceRule> = {}): PriceRule => ({
  id: "rule-1", ownerId: "alice", network: "devnet", mint: MINT, metric: "price", unit: UNIT, cooldownSeconds: 0,
  condition: { kind: "above", threshold: "0.001" }, ...over,
});
const line = (threshold: string, kind: "above" | "below" = "above"): PriceRule["condition"] => ({ kind, threshold });
const graduation = (over: Partial<WatchlistLiveRule> = {}): WatchlistLiveRule =>
  ({ id: "rule-g", ownerId: "alice", network: "devnet", mint: MINT, metric: "graduation", ...over }) as WatchlistLiveRule;
const saved = (rules: readonly WatchlistLiveRule[], over: Partial<WatchlistLiveList> = {}): WatchlistLiveList =>
  ({ ownerId: "alice", id: "main", mints: [MINT, OTHER], channels: ["app"], rules, ...over });
const plan = (...watchlists: WatchlistLiveList[]): WatchlistLivePlan => planWatchlistLiveRules({ network: "devnet", watchlists });
/** The status of each rule, and the reason if it was left out. */
const verdicts = ({ outcomes }: WatchlistLivePlan): string[] =>
  outcomes.map(outcome => outcome.status === "accepted" ? "accepted" : outcome.status + " " + outcome.reason);

interface Shape {
  n: number;
  slot: number;
  /** Lamports for `base` units. */
  quote?: bigint;
  base?: bigint;
  at?: number;
  commitment?: "confirmed" | "finalized";
  kind?: "trade" | "graduation";
  mint?: string;
  network?: string;
}
/** One decoded event, finalized on devnet unless told otherwise. */
function event({ n, slot, quote = 1n, base = 1_000_000n, at = NOW, commitment = "finalized", kind = "trade", mint = MINT, network = "devnet" }: Shape): LiveAlertInput {
  return { network, kind: "event", commitment, event: {
    id: [signature(n), "pumpfun", kind, "0"].join(":"), kind, source: "pumpfun", slot, index: 0, blockTime: at, signature: signature(n), mint,
    payload: kind === "trade" ? { price: 0.001, baseSize: base, quoteSize: quote, quoteMint: SOL } : {},
  } };
}
const finalized = (n: number, slot: number): LiveAlertInput =>
  ({ network: "devnet", kind: "status", signature: signature(n), level: "finalized", slot, observedSlot: slot });
const rollback = (slot: number): LiveAlertInput => ({ network: "devnet", kind: "rollback", slot });
const before = event({ n: 1, slot: 10, quote: 900n }), crossing = event({ n: 2, slot: 11, quote: 1_100n });

interface Sent { to: WatchlistAlertRecipient; channel: Channel; delivery: Delivery }
/** The plan in the real live alerts, the real engine and channels that note who got what. */
function run(planned: WatchlistLivePlan, memory?: LiveAlertMemory) {
  const sent: Sent[] = [], saves: LiveAlertMemory[] = [];
  const adapters = (["app", "telegram", "discord", "webhook"] as const).map((channel): OwnerAlertChannel => ({ channel, async send(to, delivery) {
    sent.push({ to, channel, delivery });
    return { channel, ok: true, error: null };
  } }));
  const { network, priceRules, graduationRules } = planned;
  const alerts = createLiveMarketAlerts({ network, priceRules, graduationRules, ...(memory === undefined ? {} : { memory }) });
  const engine = createLiveAlertEngine({ alerts, channels: ownerChannels(planned, adapters), clock: () => NOW,
    save: state => { saves.push(JSON.parse(JSON.stringify(state)) as LiveAlertMemory); } });
  return { sent, saves, engine, owners: () => sent.map(({ to }) => to.ownerId) };
}

describe("watchlist live rules: what alerts nobody", () => {
  test("a rolled-back trade or graduation alerts nobody, and its finalized copy alerts only the owner, once", async () => {
    const { engine, sent, owners } = run(plan(saved([price(), graduation()])));
    const trade = event({ n: 2, slot: 12, quote: 1_100n, commitment: "confirmed" });
    const graduated = event({ n: 3, slot: 12, kind: "graduation", commitment: "confirmed" });
    const waits = await engine.handle([before, trade, graduated], NOW);
    assert.deepEqual(waits.steps.map(step => step.status), ["evaluated", "waiting", "waiting"]);
    const back = await engine.handle([rollback(11)], NOW);
    assert.deepEqual(back.steps[0]!.dropped.map(drop => drop.reason), ["rolled-back", "rolled-back"]);
    // Not even a late word of finality brings them back.
    const late = await engine.handle([finalized(2, 12), finalized(3, 12)], NOW);
    assert.deepEqual([sent, back.sent, late.sent], [[], 0, 0]);

    // The rules are still armed: both events land on the new fork.
    await engine.handle([event({ n: 2, slot: 13, quote: 1_100n }), event({ n: 3, slot: 14, kind: "graduation" })], NOW);
    assert.deepEqual(owners(), ["alice", "alice"]);
    assert.deepEqual(sent.map(({ to }) => to.rules), [[{ watchlistId: "main", ruleId: "rule-1" }], [{ watchlistId: "main", ruleId: "rule-g" }]]);
    assert.deepEqual(sent.map(({ delivery }) => (delivery as LiveAlertDelivery).origin.commitment), ["finalized", "finalized"]);
  });

  test("an old trade, another token and another network alert nobody", async () => {
    const { engine, sent } = run(plan(saved([price(), graduation()])));
    await engine.handle([before,
      event({ n: 2, slot: 11, quote: 1_100n, at: NOW - 121 }), event({ n: 3, slot: 12, kind: "graduation", at: NOW - 121 }),
      event({ n: 4, slot: 13, quote: 1_100n, mint: OTHER }), event({ n: 5, slot: 14, kind: "graduation", mint: OTHER }),
      event({ n: 6, slot: 15, quote: 1_100n, network: "mainnet-beta" }), event({ n: 7, slot: 16, kind: "graduation", network: "localnet" }),
    ], NOW);
    assert.deepEqual(sent, []);
    // The same rules do fire for a fresh trade and a fresh graduation of their token.
    await engine.handle([event({ n: 8, slot: 17, quote: 1_100n }), event({ n: 9, slot: 18, kind: "graduation" })], NOW);
    assert.equal(sent.length, 2);
  });
});

describe("watchlist live rules: a threshold is never rounded", () => {
  test("each decimal threshold becomes the same number in whole units", () => {
    const cases: [text: string, threshold: bigint, baseUnits: bigint][] = [
      ["1", 1n, 1n], ["1.0", 1n, 1n], ["0.001", 1n, 1_000n], ["0.0125", 125n, 10_000n], ["0.012500", 125n, 10_000n],
      ["1200", 1_200n, 1n], ["10.10", 101n, 10n],
      // Beyond what a floating-point number can hold.
      ["9007199254740993", 9_007_199_254_740_993n, 1n], ["0.30000000000000004", 30_000_000_000_000_004n, 10n ** 17n],
      ["0.000000000000000001", 1n, 10n ** 18n], ["0.000000000000000001" + "0".repeat(12), 1n, 10n ** 18n],
      ["9".repeat(128) + "." + "9".repeat(18), 10n ** 146n - 1n, 10n ** 18n],
    ];
    for (const [text, threshold, baseUnits] of cases) {
      const { priceRules } = plan(saved([price({ condition: line(text) })]));
      assert.deepEqual(priceRules.map(rule => [rule.threshold, rule.unit]), [[threshold, livePriceUnit(SOL, baseUnits)]], text);
    }
  });

  test("a threshold with any number of decimal places is kept exactly or reported", () => {
    const seen = { exact: 0, refused: 0 };
    const digit = fc.integer({ min: 0, max: 9 }), whole = fc.bigInt({ min: 0n, max: 10n ** 40n });
    fc.assert(fc.property(whole, fc.array(digit, { minLength: 1, maxLength: 30, size: "max" }), (integer, digits) => {
      const text = String(integer) + "." + digits.join("");
      const planned = plan(saved([price({ condition: line(text) })])), [rule] = planned.priceRules;
      const numerator = BigInt(String(integer) + digits.join("")), denominator = 10n ** BigInt(digits.length);
      const fits = digits.slice(18).every(value => value === 0);
      if (numerator === 0n) assert.deepEqual([verdicts(planned), rule], [["unsupported zero-threshold"], undefined]);
      else if (!fits) {
        seen.refused += 1;
        assert.deepEqual([verdicts(planned), rule], [["unsupported too-precise"], undefined]);
      } else {
        seen.exact += 1;
        const baseUnits = BigInt(/-per-(?:(\d+)-base-units|base-unit)$/u.exec(rule!.unit)![1] ?? "1");
        assert.equal(rule!.threshold * denominator, numerator * baseUnits);
      }
    }), { numRuns: 300, seed: 68_506 });
    assert.ok(seen.exact > 50 && seen.refused > 50, JSON.stringify(seen));
  });

  test("the owner hears at the exact line, not one part in 10^18 before it", async () => {
    // The line is 0.333333333333333333. A trade at one third is over it. No rounding may hide that.
    const third = "0." + "3".repeat(18);
    const cases = [
      { condition: line(third), far: [1n, 4n], near: [333_333_333_333_333_332n, 10n ** 18n], at: [333_333_333_333_333_333n, 10n ** 18n] },
      { condition: line(third, "below"), far: [1n, 2n], near: [1n, 3n], at: [333_333_333_333_333_333n, 10n ** 18n] },
    ] as const;
    for (const { condition, far, near, at } of cases) {
      const { engine, sent } = run(plan(saved([price({ condition })])));
      const trade = (n: number, [quote, base]: readonly [bigint, bigint]) => event({ n, slot: 10 + n, quote, base });
      await engine.handle([trade(1, far), trade(2, near)], NOW);
      assert.equal(sent.length, 0, condition.kind);
      await engine.handle([trade(3, at)], NOW);
      assert.equal(sent.length, 1, condition.kind);
      assert.match(sent[0]!.delivery.message, /the 333333333333333333 line/u);
    }
  });
});

describe("watchlist live rules: a rule that cannot run is reported", () => {
  /** A saved rule as an untyped record, for what a store should not hold but might. */
  const raw = (over: Record<string, unknown>): WatchlistLiveRule => ({ ...price(), ...over }) as unknown as WatchlistLiveRule;
  const cases: [verdict: string, rule: WatchlistLiveRule][] = [
    ["unsupported metric", price({ metric: "volume", unit: "base-units" })],
    ["unsupported metric", price({ metric: "holders", unit: "holders" })],
    ["unsupported metric", price({ metric: "liquidity", unit: "usd-observed" })],
    ["unsupported metric", raw({ metric: "constructor" })],
    ["unsupported condition", price({ condition: { kind: "percent-change", direction: "increase", threshold: "5", windowSeconds: 3_600 } })],
    ["unsupported condition", price({ condition: { kind: "stale", staleSeconds: 600 } })],
    ["unsupported condition", raw({ metric: "graduation" })],
    ["unsupported closed-candles", price({ intervalSeconds: 3_600 })],
    ["unsupported network", price({ network: "mainnet-beta" })],
    ["unsupported network", graduation({ network: "localnet" })],
    ["unsupported token", price({ mint: "0x" + "ab".repeat(20) })],
    ["unsupported quote-token", price({ unit: "quote:usd-per-base-unit" })],
    ["unsupported quote-token", price({ unit: "quote:" + "1".repeat(44) + "-per-base-unit" })],
    ["unsupported quote-token", price({ unit: livePriceUnit(SOL, 1_000n) })],
    ["unsupported too-precise", price({ condition: line("0." + "0".repeat(18) + "1") })],
    ["unsupported zero-threshold", price({ condition: line("0.000") })],
    ["refused not-on-watchlist", price({ mint: USD })],
    ["refused other-owner", price({ ownerId: "bob" })],
    ["refused unreadable-rule", raw({ id: " " })],
    ["refused unreadable-rule", raw({ ownerId: 7 })],
    ["refused unreadable-rule", raw({ mint: null })],
    ["refused unreadable-rule", raw({ condition: null })],
    ["refused unreadable-rule", null as unknown as WatchlistLiveRule],
    ...["", "-1", "+1", "1e3", "01", ".5", "5.", "1,5", " 1", "1\n", "0x10", "NaN", "0." + "1".repeat(31), 1_000, 5n]
      .map((threshold): [string, WatchlistLiveRule] => ["refused unreadable-rule", raw({ condition: { kind: "above", threshold } })]),
    ...[-1, 0.5, NaN, "60", undefined, 2_592_001]
      .map((cooldownSeconds): [string, WatchlistLiveRule] => ["refused unreadable-rule", raw({ cooldownSeconds })]),
  ];

  test("each rule has one outcome in its place, and the good rules beside it still run", () => {
    const rules = [price(), ...cases.map(([, rule]) => rule), graduation()];
    const planned = plan(saved(rules, { mints: [MINT, "0x" + "ab".repeat(20)] }));
    assert.deepEqual(verdicts(planned), ["accepted", ...cases.map(([verdict]) => verdict), "accepted"]);
    assert.deepEqual(planned.outcomes.map(({ list, rule }) => [list, rule]), rules.map((_, position) => [0, position]));
    assert.deepEqual([planned.priceRules.length, planned.graduationRules.length], [1, 1]);
    for (const outcome of planned.outcomes) {
      if (outcome.status === "accepted") continue;
      assert.match(outcome.message, /^[A-Z].{15,}\.$/u);
      // The text is ours. It repeats nothing that came with the rule.
      for (const value of [MINT, "alice", "bob", "rule-1", "mainnet"]) assert.ok(!outcome.message.includes(value), outcome.message);
    }
  });

  test("an unsupported rule stays reported and never fires", async () => {
    const planned = plan(saved([price({ metric: "volume", unit: "base-units" }), price({ intervalSeconds: 60 })]));
    assert.deepEqual(planned.outcomes[0], { list: 0, rule: 0, ownerId: "alice", ruleId: "rule-1", status: "unsupported", reason: "metric",
      message: "Live alerts cover only a token's price and its graduation." });
    const { engine, sent } = run(planned);
    await engine.handle([before, crossing], NOW);
    assert.deepEqual(sent, []);
  });

  test("a stored candle rule is reported, and it runs once its owner asks for single trades", () => {
    const candle: MarketAlertRule = { id: "0d3f", asset: { chain: "devnet", address: MINT }, metric: "price", sourceId: "market-candles-finalized",
      unit: UNIT, intervalSeconds: 3_600, cooldownSeconds: 60, condition: { kind: "below", threshold: "0.0005" } };
    const { asset, intervalSeconds, ...rest } = candle;
    const live = { ...rest, ownerId: "alice", network: asset.chain, mint: asset.address };
    const planned = plan(saved([{ ...live, intervalSeconds }, live]));
    assert.deepEqual(verdicts(planned), ["unsupported closed-candles", "accepted"]);
    assert.deepEqual(planned.priceRules.map(({ id: _, ...rule }) => rule), [{ source: { kind: "token", mint: MINT }, channels: ["app"],
      direction: "below", threshold: 5n, unit: livePriceUnit(SOL, 10_000n), bandBps: 0, throttleSeconds: 60 }]);
  });

  test("an unreadable list is reported, and the others still run", () => {
    const throwing = Object.defineProperty({ ...saved([price()]) }, "rules", { enumerable: true, get() { throw new Error("store is broken"); } });
    const planned = plan(
      saved([price()], { mints: null as never }), saved([price()], { channels: ["app", "email"] as never }), saved([price()], { ownerId: "" }),
      saved([price()], { channels: [] }), null as never, saved("rules" as never), throwing, saved([graduation()]),
    );
    assert.deepEqual(verdicts(planned), ["refused unreadable-list", "refused unreadable-list", "refused unreadable-list", "refused no-channel",
      "refused unreadable-list", "refused unreadable-list", "refused unreadable-list", "accepted"]);
    assert.deepEqual(planned.outcomes.map(({ list, rule, ownerId, ruleId }) => [list, rule, ownerId, ruleId]), [
      [0, 0, "alice", "rule-1"], [1, 0, "alice", "rule-1"], [2, 0, "alice", "rule-1"], [3, 0, "alice", "rule-1"],
      [4, null, null, null], [5, null, "alice", null], [6, null, null, null], [7, 0, "alice", "rule-g"]]);
    assert.deepEqual([planned.priceRules, planned.graduationRules.length], [[], 1]);
  });

  test("rules beyond the capacity of the live alerts are reported, but shared ones still fit in", () => {
    const many = Array.from({ length: MAX_LIVE_RULES }, (_, n) => price({ id: "r" + String(n), condition: line(String(n + 1)) }));
    const planned = plan(saved(many), saved([price(), many[7]!, graduation()], { id: "second" }));
    assert.deepEqual(verdicts(planned).slice(MAX_LIVE_RULES), ["unsupported too-many-rules", "accepted", "unsupported too-many-rules"]);
    assert.ok(verdicts(planned).slice(0, MAX_LIVE_RULES).every(verdict => verdict === "accepted"));
    // The engine takes the plan as it is.
    assert.equal(run(planned).sent.length, 0);
  });

  test("a wrong network or an unreadable input as a whole throws", () => {
    for (const network of ["mainnet", "mainnet-beta", "testnet", "", undefined]) {
      assert.throws(() => planWatchlistLiveRules({ network: network as "devnet", watchlists: [] }), /only devnet and localnet/u);
    }
    for (const watchlists of [undefined, null, {}, "lists", Array.from({ length: MAX_LIVE_WATCHLISTS + 1 })]) {
      assert.throws(() => planWatchlistLiveRules({ network: "devnet", watchlists: watchlists as never }), /at most 100000 watchlists/u);
    }
    const nothing = planWatchlistLiveRules({ network: "localnet", watchlists: [] });
    assert.deepEqual([nothing.network, nothing.outcomes, nothing.priceRules, nothing.graduationRules], ["localnet", [], [], []]);
  });
});

describe("watchlist live rules: only the owner gets the alert", () => {
  test("two accounts with equal list and rule ids get only their own alerts", async () => {
    const planned = plan(
      saved([price(), graduation()]),
      saved([price({ ownerId: "bob", condition: line("0.002") })], { ownerId: "bob", channels: ["telegram"] }),
    );
    assert.deepEqual(verdicts(planned), ["accepted", "accepted", "accepted"]);
    const { engine, sent } = run(planned);
    await engine.handle([before, crossing, event({ n: 3, slot: 12, kind: "graduation" })], NOW);
    assert.deepEqual(sent.map(({ to, channel, delivery }) => [to.ownerId, channel, delivery.message.includes("Graduation")]),
      [["alice", "app", false], ["alice", "app", true]]);
    await engine.handle([event({ n: 4, slot: 13, quote: 2_000n })], NOW);
    assert.deepEqual(sent.slice(2).map(({ to, channel }) => [to, channel]),
      [[{ ownerId: "bob", rules: [{ watchlistId: "main", ruleId: "rule-1" }] }, "telegram"]]);
  });

  test("two accounts with an equal alert get one each, on their own channel", async () => {
    const planned = plan(saved([price()]), saved([price({ ownerId: "bob" })], { ownerId: "bob", channels: ["discord"] }));
    assert.equal(planned.priceRules.length, 2);
    const { engine, sent } = run(planned);
    await engine.handle([before, crossing], NOW);
    assert.deepEqual(sent.map(({ to, channel }) => [to.ownerId, channel]).sort(), [["alice", "app"], ["bob", "discord"]]);
  });

  test("a rule joined to another account's list alerts neither account", async () => {
    // Both lists are called "main", so a join by list id alone puts the rule of alice on the list of bob.
    const planned = plan(saved([price()], { ownerId: "bob" }));
    assert.deepEqual(planned.outcomes.map(({ ownerId, status }) => [ownerId, status]), [["alice", "refused"]]);
    const { engine, sent } = run(planned);
    await engine.handle([before, crossing], NOW);
    assert.deepEqual(sent, []);
  });

  test("an alert of a rule outside the plan is sent to nobody and counts as failed", async () => {
    const mine = plan(saved([price()])), other = plan(saved([price({ ownerId: "bob" })], { ownerId: "bob" }));
    const sent: string[] = [];
    const channels = ownerChannels(mine, [{ channel: "app", async send(to) { sent.push(to.ownerId); return { channel: "app", ok: true, error: null }; } }]);
    const engine = createLiveAlertEngine({ alerts: createLiveMarketAlerts({ network: "devnet", priceRules: other.priceRules }), channels,
      save: () => undefined, clock: () => NOW });
    const outcome = await engine.handle([before, crossing], NOW);
    assert.deepEqual([sent, outcome.sent, outcome.failed], [[], 0, 1]);
    assert.match(outcome.dispatched[0]!.results[0]!.error!, /no account has this alert/u);
    for (const id of ["", "rule-1", "__proto__", "constructor"]) assert.equal(mine.recipientOf(id), null);
  });

  test("a channel cannot change who gets the next alert", () => {
    const planned = plan(saved([price()])), id = planned.priceRules[0]!.id;
    const first = planned.recipientOf(id) as unknown as { ownerId: string; rules: { ruleId: string }[] };
    first.ownerId = "bob";
    first.rules[0]!.ruleId = "changed";
    assert.deepEqual(planned.recipientOf(id), { ownerId: "alice", rules: [{ watchlistId: "main", ruleId: "rule-1" }] });
  });

  test("the stored memory and the alert name no account", async () => {
    const { engine, sent, saves } = run(plan(saved([price(), graduation()])));
    await engine.handle([before, crossing, event({ n: 3, slot: 12, kind: "graduation" })], NOW);
    const text = JSON.stringify([saves, sent.map(({ delivery }) => delivery)]);
    assert.ok(text.includes(MINT) && sent.length === 2);
    for (const name of ["alice", "rule-1", "rule-g", "main"]) assert.ok(!text.includes(name), name);
  });
});

describe("watchlist live rules: one rule, one memory", () => {
  test("the same alert on two lists goes out once, on the channels of both", async () => {
    const planned = plan(saved([price()]), saved([price({ id: "rule-2", condition: line("0.00100") })], { id: "second", channels: ["telegram", "app"] }));
    assert.equal(planned.priceRules.length, 1);
    assert.equal(new Set(planned.outcomes.map(outcome => outcome.status === "accepted" && outcome.liveRuleId)).size, 1);
    const { engine, sent } = run(planned);
    await engine.handle([before, crossing], NOW);
    assert.deepEqual(sent.map(({ channel }) => channel), ["app", "telegram"]);
    assert.deepEqual(sent[0]!.to.rules, [{ watchlistId: "main", ruleId: "rule-1" }, { watchlistId: "second", ruleId: "rule-2" }]);
  });

  test("rules that differ in one thing are never merged, and each hears only its own token", async () => {
    const rules = [
      price(), price({ condition: line("0.002") }), price({ condition: line("0.01") }), price({ condition: line("0.001", "below") }),
      price({ cooldownSeconds: 60 }), price({ unit: "quote:" + USD + "-per-base-unit" }), price({ mint: OTHER }), graduation(), graduation({ mint: OTHER }),
    ];
    const planned = plan(saved(rules));
    assert.equal(planned.priceRules.length + planned.graduationRules.length, rules.length);
    assert.equal(new Set([...planned.priceRules, ...planned.graduationRules].map(rule => rule.id)).size, rules.length);

    const { engine, sent } = run(plan(saved([price(), price({ id: "other", mint: OTHER }), graduation(), graduation({ id: "other-g", mint: OTHER })])));
    const other = (shape: Shape) => event({ ...shape, mint: OTHER });
    await engine.handle([before, other({ n: 3, slot: 12, quote: 900n }), other({ n: 4, slot: 13, quote: 1_100n }), other({ n: 5, slot: 14, kind: "graduation" })], NOW);
    assert.deepEqual(sent.map(({ to, delivery }) => [to.rules.map(rule => rule.ruleId), delivery.mint]), [[["other"], OTHER], [["other-g"], OTHER]]);
  });

  test("a restart with new rule ids repeats no alert, but an edited line starts over again", async () => {
    const first = run(plan(saved([price(), graduation()])));
    const replay = [before, crossing, event({ n: 3, slot: 12, kind: "graduation" })];
    await first.engine.handle(replay, NOW);
    assert.equal(first.sent.length, 2);

    const again = run(plan(saved([graduation({ id: "new-g" }), price({ id: "new-1" })])), first.saves.at(-1));
    await again.engine.handle(replay, NOW);
    assert.deepEqual(again.sent, []);
    // Without the memory the same replay does alert, so it is the memory that holds it back.
    const forgot = run(plan(saved([graduation(), price()])));
    await forgot.engine.handle(replay, NOW);
    assert.equal(forgot.sent.length, 2);

    // The edited line was never watched before. The first price is its baseline, not a crossing.
    const edited = run(plan(saved([price({ condition: line("0.0015") })])), first.saves.at(-1));
    await edited.engine.handle([event({ n: 4, slot: 13, quote: 1_600n })], NOW);
    assert.deepEqual(edited.sent, []);
    await edited.engine.handle([event({ n: 5, slot: 14, quote: 1_400n }), event({ n: 6, slot: 15, quote: 1_500n })], NOW);
    assert.equal(edited.sent.length, 1);
  });

  test("the cooldown holds a second crossing back until it is over", async () => {
    const { engine, sent } = run(plan(saved([price({ cooldownSeconds: 30 })])));
    const trade = (n: number, quote: bigint, at: number) => event({ n, slot: 10 + n, quote, at });
    await engine.handle([trade(1, 900n, NOW - 60), trade(2, 1_000n, NOW - 50), trade(3, 999n, NOW - 45), trade(4, 1_000n, NOW - 40)], NOW);
    assert.deepEqual(sent.map(({ delivery }) => delivery.at), [NOW - 50]);
    await engine.handle([trade(5, 1_001n, NOW - 20)], NOW);
    assert.deepEqual(sent.map(({ delivery }) => delivery.at), [NOW - 50, NOW - 20]);
  });

  test("each field of the caller is read once", () => {
    const reads: Record<string, number> = {};
    /** The same record with counting getters. A second read gives another account and another line. */
    const counted = <T extends object>(name: string, value: T, second: Readonly<Record<string, unknown>> = {}): T =>
      Object.defineProperties({}, Object.fromEntries(Object.keys(value).map(key => [key, { enumerable: true, get() {
        const label = name + "." + key;
        reads[label] = (reads[label] ?? 0) + 1;
        return reads[label] > 1 && key in second ? second[key] : value[key as keyof T];
      } }]))) as T;
    const rule = counted("rule", price({ condition: counted("condition", line("0.001"), { threshold: "9" }) }), { ownerId: "bob", mint: OTHER });
    const planned = plan(counted("list", saved([rule]), { ownerId: "bob", mints: [] }));
    assert.deepEqual(verdicts(planned), ["accepted"]);
    assert.ok(Object.keys(reads).length >= 13 && Object.values(reads).every(count => count === 1), JSON.stringify(reads));
    assert.equal(planned.recipientOf(planned.priceRules[0]!.id)!.ownerId, "alice");
  });

  test("a list with a false length or iterator is copied by position or refused", () => {
    const lying = (length: unknown): never => new Proxy([price()], { get: (target, key) => key === "length" ? length : Reflect.get(target, key) }) as never;
    for (const length of [Infinity, NaN, -1, 1.5, "1", MAX_LIVE_RULES + 1]) {
      assert.deepEqual(verdicts(plan(saved(lying(length)))), ["refused unreadable-list"], String(length));
    }
    const rules = [price()];
    rules[Symbol.iterator] = () => { throw new Error("the iterator was used"); };
    assert.deepEqual(verdicts(plan(saved(rules))), ["accepted"]);
    assert.deepEqual(verdicts(plan(saved([, price()] as never))), ["refused unreadable-rule", "accepted"]);
  });

  test("a field that only the prototype has is missing", () => {
    const inherited = Object.assign(Object.create({ intervalSeconds: 60, ownerId: "alice" }) as object, { ...price(), ownerId: undefined });
    assert.deepEqual(verdicts(plan(saved([inherited as never]))), ["refused unreadable-rule"]);
    const { ownerId: _, ...orphan } = price();
    const heir = Object.assign(Object.create({ ownerId: "alice" }) as object, orphan);
    assert.deepEqual(verdicts(plan(saved([heir as never]))), ["refused unreadable-rule"]);
  });
});
