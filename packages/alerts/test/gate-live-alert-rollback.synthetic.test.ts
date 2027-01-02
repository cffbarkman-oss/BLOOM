import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import fc from "fast-check";
import {
  BoundedHold, createLiveAlertEngine, createLiveMarketAlerts, createPriceCrossAlerts, livePriceUnit,
  type AlertChannel, type AlertRule, type LiveAlertDelivery, type LiveAlertInput, type LiveAlertMemory, type LiveAlertStep,
  type LiveMarketAlertOptions, type LiveMarketAlerts, type PriceCrossRule,
} from "../src/index.js";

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
const UNIT = livePriceUnit(SOL, 1_000_000n);
const NOW = 1_800_000_000;

const above = (over: Partial<PriceCrossRule> = {}): PriceCrossRule => ({
  id: "above-1000", source: { kind: "token", mint: MINT }, channels: ["app"], threshold: 1000n, direction: "above", bandBps: 100, unit: UNIT, ...over,
});
const graduates = (over: Partial<AlertRule> = {}): AlertRule => ({ id: "graduates", source: { kind: "token", mint: MINT }, channels: ["app"], ...over });

interface Shape {
  n: number;
  slot: number;
  /** In UNIT. */
  price?: bigint;
  at?: number;
  commitment?: "processed" | "confirmed" | "finalized";
  position?: number;
  index?: number;
  kind?: string;
  network?: string;
  payload?: Record<string, unknown>;
  event?: Record<string, unknown>;
}
/** One decoded event, finalized on devnet unless told otherwise. */
function event({ n, slot, price = 1000n, at = NOW, commitment = "finalized", position, index = 0, kind = "trade", network = "devnet", payload, event: over }: Shape): LiveAlertInput {
  return { network, kind: "event", commitment, event: {
    id: [signature(n), "pumpfun", kind, String(index)].join(":"), kind, source: "pumpfun", slot, index, blockTime: at, signature: signature(n), mint: MINT,
    ...(position === undefined ? {} : { transactionIndex: position }),
    payload: { price: Number(price) / 1e6, baseSize: 1_000_000n, quoteSize: price, quoteMint: SOL, ...payload }, ...over,
  } } as LiveAlertInput;
}
const status = (n: number, slot: number, level: "processed" | "confirmed" | "finalized" = "finalized", observedSlot = slot): LiveAlertInput =>
  ({ network: "devnet", kind: "status", signature: signature(n), level, slot, observedSlot });
const clock = (observedSlot: number): LiveAlertInput => ({ network: "devnet", kind: "clock", observedSlot });
const rollback = (slot: number): LiveAlertInput => ({ network: "devnet", kind: "rollback", slot });

const create = (over: Partial<LiveMarketAlertOptions> = {}): LiveMarketAlerts =>
  createLiveMarketAlerts({ network: "devnet", priceRules: [above()], ...over });
/** Alerts with one armed rule: a finalized trade in slot 10 was under the line. */
function armed(over: Partial<LiveMarketAlertOptions> = {}): LiveMarketAlerts {
  const alerts = create(over);
  assert.equal(alerts.apply(event({ n: 1, slot: 10, price: 900n }), NOW).results[0]?.status, "seeded");
  return alerts;
}
const phase = (alerts: LiveMarketAlerts): string => alerts.memory().price[0]!.phase;
const statuses = (step: LiveAlertStep): string[] => step.results.map(result => result.status);
const reasons = (step: LiveAlertStep): string[] => step.dropped.map(drop => drop.reason);
const stored = (memory: LiveAlertMemory): LiveAlertMemory => JSON.parse(JSON.stringify(memory)) as LiveAlertMemory;

describe("live market alerts: what can trigger", () => {
  test("a rolled-back trade triggers no alert, but a later finalized trade still does", () => {
    const alerts = armed();
    const seen = alerts.apply(event({ n: 2, slot: 12, price: 1100n, commitment: "confirmed" }), NOW);
    assert.deepEqual([seen.status, seen.deliveries, seen.results], ["waiting", [], []]);

    const back = alerts.apply(rollback(11), NOW);
    assert.deepEqual(back.dropped, [{ eventId: signature(2) + ":pumpfun:trade:0", slot: 12, reason: "rolled-back" }]);
    assert.equal(alerts.waiting().size, 0);
    // Even a late report of finality finds nothing left to release.
    const late = alerts.apply(status(2, 12), NOW);
    assert.deepEqual([late.status, late.deliveries], ["ignored", []]);
    assert.equal(phase(alerts), "armed");

    const { deliveries } = alerts.apply(event({ n: 3, slot: 13, price: 1100n, at: NOW + 1 }), NOW + 2);
    assert.equal(deliveries.length, 1);
    const [alert] = deliveries;
    assert.deepEqual(alert!.origin, { network: "devnet", commitment: "finalized", eventId: signature(3) + ":pumpfun:trade:0",
      source: "pumpfun", signature: signature(3), slot: 13, blockTime: NOW + 1 });
    assert.match(alert!.alertId, /^live-alert:[0-9a-f]{64}$/u);
    assert.equal(alert!.kind === "price-cross" && alert!.evidence.price, "1100");
    assert.match(alert!.message, /pumpfun on devnet, finalized in slot 13, .*previous valid reading 900 .*not a trade signal/u);
  });

  test("a rollback keeps the slot it names and everything finalized", () => {
    const alerts = armed();
    alerts.apply(event({ n: 2, slot: 12, price: 1100n, commitment: "confirmed" }), NOW);
    assert.deepEqual(alerts.apply(rollback(12), NOW).dropped, []);
    assert.equal(alerts.apply(status(2, 12), NOW).deliveries.length, 1);
    // A notice below a finalized trade is wrong. It neither re-arms the rule nor sends the alert again.
    alerts.apply(rollback(5), NOW);
    assert.equal(phase(alerts), "disarmed");
    assert.deepEqual(statuses(alerts.apply(event({ n: 2, slot: 12, price: 1100n }), NOW)), ["out-of-order"]);
  });

  test("a stale trade triggers no alert and does not re-arm; a fresh one still does", () => {
    const alerts = armed({ maxAgeSeconds: 60 });
    const stale = alerts.apply(event({ n: 2, slot: 12, price: 1100n, at: NOW }), NOW + 61);
    assert.deepEqual([statuses(stale), stale.deliveries, phase(alerts)], [["stale"], [], "armed"]);
    assert.match(stale.results[0]!.reason, /price stale .*carried price 1100 ignored/u);
    // Exactly at the limit is still fresh.
    assert.equal(alerts.apply(event({ n: 3, slot: 13, price: 1100n, at: NOW + 1 }), NOW + 61).deliveries.length, 1);
    assert.deepEqual(statuses(alerts.apply(event({ n: 4, slot: 14, price: 1n, at: NOW + 1 }), NOW + 62)), ["stale"]);
    assert.equal(phase(alerts), "disarmed");
  });

  test("a trade that turns stale while it waits for finality does not trigger", () => {
    const alerts = armed({ maxAgeSeconds: 60 });
    alerts.apply(event({ n: 2, slot: 12, price: 1100n, commitment: "confirmed" }), NOW);
    assert.deepEqual(statuses(alerts.apply(status(2, 12), NOW + 61)), ["stale"]);
  });

  test("a block time ahead of the host clock is not usable", () => {
    const alerts = armed();
    const ahead = alerts.apply(event({ n: 2, slot: 12, price: 1100n, at: NOW + 61 }), NOW);
    assert.deepEqual([statuses(ahead), ahead.deliveries, phase(alerts)], [["unavailable"], [], "armed"]);
    assert.match(ahead.results[0]!.reason, /ahead of the host clock/u);
    assert.equal(alerts.apply(event({ n: 3, slot: 13, price: 1100n, at: NOW + 60 }), NOW).deliveries.length, 1);
  });

  test("inputs from another network or with a synthetic marker change nothing", () => {
    const alerts = armed();
    alerts.apply(event({ n: 2, slot: 12, price: 1100n, commitment: "confirmed" }), NOW);
    const before = [stored(alerts.memory()), alerts.waiting()];
    for (const network of ["mainnet", "mainnet-beta", "testnet", "localnet", "synthetic", "", undefined]) {
      for (const input of [event({ n: 3, slot: 13, price: 1100n }), status(2, 12), clock(9_999), rollback(1)]) {
        const step = alerts.apply({ ...input, network } as LiveAlertInput, NOW);
        assert.deepEqual([step.status, "reason" in step && step.reason, step.deliveries, step.dropped], ["refused", "wrong-network", [], []]);
      }
    }
    for (const input of [
      { ...event({ n: 3, slot: 13 }), synthetic: true }, event({ n: 3, slot: 13, event: { synthetic: true } }),
      event({ n: 3, slot: 13, payload: { synthetic: "yes" } }), event({ n: 3, slot: 13, kind: "graduation", payload: { synthetic: true } }),
    ]) {
      const step = alerts.apply(input as LiveAlertInput, NOW);
      assert.deepEqual([step.status, "reason" in step && step.reason], ["refused", "synthetic"]);
    }
    assert.deepEqual([stored(alerts.memory()), alerts.waiting()], before);
    assert.equal(alerts.apply(status(2, 12), NOW).deliveries.length, 1);
    for (const network of ["mainnet", "mainnet-beta", "testnet", "synthetic", undefined]) {
      assert.throws(() => create({ network: network as "devnet" }), /only devnet and localnet/u);
    }
  });

  test("a trade without a known price never triggers", () => {
    const alerts = armed({ priceRules: [above(), above({ id: "below-900", direction: "below", threshold: 900n })] });
    const unknown: Record<string, unknown>[] = [
      { price: null }, { price: undefined }, { price: 0 }, { quoteSize: undefined }, { quoteSize: 0n }, { quoteMint: undefined },
      { quoteMint: "unknown" }, { layout: "extended-unknown" },
    ];
    unknown.forEach((payload, i) => {
      const step = alerts.apply(event({ n: 20 + i, slot: 20 + i, price: 5000n, payload }), NOW);
      assert.deepEqual([statuses(step), step.deliveries], [["unavailable", "unavailable"], []], JSON.stringify(Object.keys(payload)));
    });
    // Another quote token is another unit, however large the number is.
    const usd = alerts.apply(event({ n: 40, slot: 40, price: 5000n, payload: { quoteMint: USD } }), NOW);
    assert.deepEqual([statuses(usd), usd.deliveries], [["unit-mismatch", "unit-mismatch"], []]);
    assert.equal(alerts.apply(event({ n: 41, slot: 41, price: 5000n }), NOW).deliveries.length, 1);
  });
});

describe("live market alerts: waiting for finality", () => {
  test("finality in the same slot releases every trade of the transaction, in its order", () => {
    const alerts = armed();
    // One transaction: it sells under the band, then buys over the line. Its trades arrive in reverse.
    alerts.apply(event({ n: 2, slot: 12, index: 1, price: 1200n, commitment: "confirmed" }), NOW);
    alerts.apply(event({ n: 2, slot: 12, index: 0, price: 1100n, commitment: "confirmed" }), NOW);
    assert.equal(alerts.apply(status(2, 12, "confirmed"), NOW).status, "unchanged");
    assert.equal(alerts.apply(status(2, 99, "processed"), NOW).dropped.length, 0);
    const step = alerts.apply(status(2, 12), NOW);
    assert.deepEqual(step.results.map(result => [result.eventId.slice(-1), result.status]), [["0", "fired"], ["1", "waiting"]]);
    assert.equal(step.deliveries.length, 1);
    assert.equal(alerts.waiting().size, 0);
  });

  test("a transaction that lands in another slot is dropped, and its finalized copy counts", () => {
    for (const level of ["confirmed", "finalized"] as const) {
      const alerts = armed();
      alerts.apply(event({ n: 2, slot: 12, price: 5000n, commitment: "confirmed" }), NOW);
      const moved = alerts.apply(status(2, 14, level), NOW);
      assert.deepEqual([moved.deliveries, reasons(moved), alerts.waiting().size], [[], ["moved"], 0]);
      // On the surviving fork the same transaction traded under the line.
      assert.deepEqual(statuses(alerts.apply(event({ n: 2, slot: 14, price: 950n }), NOW)), ["waiting"]);
      assert.equal(alerts.apply(event({ n: 3, slot: 15, price: 1000n }), NOW).deliveries.length, 1);
    }
    // A finalized copy on its own also clears the copy from the dead fork.
    const alerts = armed();
    alerts.apply(event({ n: 2, slot: 12, price: 5000n, commitment: "confirmed" }), NOW);
    assert.deepEqual(reasons(alerts.apply(event({ n: 2, slot: 14, price: 950n }), NOW)), ["moved"]);
    assert.equal(alerts.apply(status(2, 12), NOW).status, "ignored");
  });

  test("a processed trade is not kept", () => {
    const alerts = armed();
    const step = alerts.apply(event({ n: 2, slot: 12, price: 1100n, commitment: "processed" }), NOW);
    assert.deepEqual([step.status, "reason" in step && step.reason, alerts.waiting().size], ["ignored", "not-final", 0]);
    assert.equal(alerts.apply(status(2, 12), NOW).deliveries.length, 0);
  });

  test("a trade that is not final in time is dropped, and its finalized copy still counts", () => {
    const alerts = armed({ maxUnfinalizedSlots: 100 });
    alerts.apply(event({ n: 2, slot: 12, price: 1100n, commitment: "confirmed" }), NOW);
    assert.deepEqual(alerts.apply(clock(112), NOW).dropped, []);
    assert.deepEqual(reasons(alerts.apply(clock(113), NOW)), ["not-finalized"]);
    assert.equal(alerts.apply(status(2, 12), NOW).deliveries.length, 0);
    // An older clock notice moves nothing back, so an old confirmed copy does not wait again.
    alerts.apply(clock(12), NOW);
    const again = alerts.apply(event({ n: 2, slot: 12, price: 1100n, commitment: "confirmed" }), NOW);
    assert.deepEqual([again.status, reasons(again)], ["unchanged", ["not-finalized"]]);
    assert.equal(alerts.apply(event({ n: 2, slot: 12, price: 1100n }), NOW).deliveries.length, 1);
  });

  test("copies that disagree never trigger, and a finalized copy settles it", () => {
    const alerts = armed();
    const copy = (price: bigint) => alerts.apply(event({ n: 2, slot: 12, price, commitment: "confirmed" }), NOW).status;
    assert.deepEqual([copy(1100n), copy(1100n), copy(1200n), copy(1100n)], ["waiting", "unchanged", "unchanged", "unchanged"]);
    const step = alerts.apply(status(2, 12), NOW);
    assert.deepEqual([step.deliveries, reasons(step), phase(alerts)], [[], ["disputed"], "armed"]);
    assert.equal(alerts.apply(event({ n: 2, slot: 12, price: 1200n }), NOW).deliveries.length, 1);
  });

  test("the waiting trades are bounded, and a dropped one still counts once finalized", () => {
    const alerts = armed({ maxWaiting: 2 });
    for (const n of [2, 3]) alerts.apply(event({ n, slot: 10 + n, price: 1100n, commitment: "confirmed" }), NOW);
    const third = alerts.apply(event({ n: 4, slot: 14, price: 1100n, commitment: "confirmed" }), NOW);
    assert.deepEqual([third.status, third.dropped], ["waiting", [{ eventId: signature(2) + ":pumpfun:trade:0", slot: 12, reason: "evicted" }]]);
    assert.deepEqual(alerts.waiting(), { size: 2, capacity: 2, evictions: 1 });
    assert.equal(alerts.apply(event({ n: 2, slot: 12, price: 1100n }), NOW).deliveries.length, 1);
  });
});

describe("live market alerts: order and exact prices", () => {
  test("trades in the same second are told apart by slot", () => {
    const alerts = armed();
    assert.equal(alerts.apply(event({ n: 2, slot: 11, price: 1100n }), NOW).deliveries.length, 1);
    assert.deepEqual(statuses(alerts.apply(event({ n: 3, slot: 12, price: 900n }), NOW)), ["rearmed"]);
    assert.equal(alerts.apply(event({ n: 4, slot: 13, price: 1100n }), NOW).deliveries.length, 1);
    // A trade from an older slot comes too late to say anything about the price now.
    assert.deepEqual(statuses(alerts.apply(event({ n: 5, slot: 12, price: 1n }), NOW)), ["out-of-order"]);
    assert.equal(phase(alerts), "disarmed");
  });

  test("known block positions order the trades of one slot", () => {
    const alerts = armed();
    const at = (n: number, position: number, price: bigint) => statuses(alerts.apply(event({ n, slot: 11, position, price }), NOW))[0];
    assert.deepEqual([at(2, 3, 1100n), at(3, 4, 900n), at(4, 7, 1100n), at(5, 5, 900n)], ["fired", "rearmed", "fired", "out-of-order"]);
  });

  test("an unproven order inside a slot neither re-arms nor fires", () => {
    const alerts = armed();
    assert.equal(alerts.apply(event({ n: 2, slot: 11, price: 1100n }), NOW).deliveries.length, 1);
    const dip = alerts.apply(event({ n: 3, slot: 11, price: 900n }), NOW);
    assert.deepEqual([statuses(dip), phase(alerts)], [["waiting"], "disarmed"]);
    assert.match(dip.results[0]!.reason, /not proven to come after the reading in slot 11/u);
    assert.deepEqual(statuses(alerts.apply(event({ n: 4, slot: 12, price: 900n }), NOW)), ["rearmed"]);
    assert.deepEqual(statuses(alerts.apply(event({ n: 5, slot: 12, price: 1100n }), NOW)), ["waiting"]);
    // The evidence names the reading that provably comes first, not the unproven neighbour.
    const [alert] = alerts.apply(event({ n: 6, slot: 13, price: 1100n }), NOW).deliveries;
    assert.deepEqual(alert?.kind === "price-cross" && alert.evidence.armedBy, { price: "900", observedAt: NOW });
  });

  test("once seeded, arrival order inside a slot changes neither the phase nor the number of alerts", () => {
    const slots = fc.array(fc.array(fc.constantFrom(850n, 950n, 990n, 1000n, 1200n), { minLength: 1, maxLength: 5 }), { minLength: 1, maxLength: 8 });
    fc.assert(fc.property(slots, fc.infiniteStream(fc.double({ min: 0, max: 1, noNaN: true })), (prices, random) => {
      const run = (shuffled: boolean) => {
        const alerts = armed();
        const fired: number[] = [];
        prices.forEach((slotPrices, s) => {
          const trades = slotPrices.map((price, i) => ({ key: shuffled ? random.next().value as number : i, input: event({ n: 100 + s * 10 + i, slot: 20 + s, price }) }));
          trades.sort((a, b) => a.key - b.key);
          for (const { input } of trades) for (const alert of alerts.apply(input, NOW).deliveries) fired.push(alert.origin.slot);
        });
        return { fired, phase: phase(alerts) };
      };
      assert.deepEqual(run(true), run(false));
    }), { numRuns: 300, seed: 20261230 });
  });

  test("a ratio is compared exactly on both sides of the line", () => {
    const rules = [above({ bandBps: 0 }), above({ id: "below-1000", direction: "below", bandBps: 0 })];
    /** `quote / base` lamports for each million base units. */
    const at = (alerts: LiveMarketAlerts, n: number, quoteSize: bigint, baseSize: bigint) =>
      alerts.apply(event({ n, slot: n, payload: { quoteSize, baseSize } }), NOW);
    const up = create({ priceRules: rules });
    // 999.999... and 1000.0003...: a rounded or floored price would meet both lines at once.
    assert.deepEqual(statuses(at(up, 1, 2999n, 3_000_000n)), ["seeded", "seeded"]);
    const over = at(up, 2, 3001n, 3_000_000n);
    assert.deepEqual(statuses(over), ["fired", "rearmed"]);
    const [alert] = over.deliveries;
    assert.ok(alert?.kind === "price-cross");
    assert.deepEqual([alert.evidence.price, alert.evidence.priceDenominator, alert.evidence.previous],
      ["3001", "3", { price: "2999", priceDenominator: "3", observedAt: NOW }]);
    assert.match(alert.message, /price about 1000\.333333 quote:.* previous valid reading about 999\.666666 at/u);
    assert.deepEqual(statuses(at(up, 3, 3000n, 3_000_000n)), ["waiting", "fired"]);
    // The largest amounts of the token program stay exact as well.
    const max = (1n << 64n) - 1n;
    const wide = create({ priceRules: [above({ threshold: 1_000_000n, bandBps: 0 })] });
    assert.deepEqual([at(wide, 1, max - 1n, max), at(wide, 2, max, max)].map(statuses), [["seeded"], ["fired"]]);
  });

  test("a unit names a quote token and a number of base units, nothing else", () => {
    assert.equal(livePriceUnit(SOL, 1n), "quote:" + SOL + "-per-base-unit");
    assert.equal(UNIT, "quote:" + SOL + "-per-1000000-base-units");
    assert.throws(() => livePriceUnit("unknown", 1n), /address of the quote mint/u);
    for (const units of [0n, -1n, 10n ** 18n + 1n, 6 as unknown as bigint]) assert.throws(() => livePriceUnit(SOL, units), /base units/u);
    for (const unit of ["lamports", "quote:" + SOL + "-per-1-base-units", UNIT + " ", "quote:" + "1".repeat(44) + "-per-base-unit", undefined]) {
      assert.throws(() => create({ priceRules: [above({ unit: unit as string })] }), /unit|quote mint/u);
    }
  });
});

describe("live market alerts: graduation", () => {
  const only = { priceRules: [], graduationRules: [graduates()] };
  const graduation = (over: Partial<Shape> & { n: number; slot: number }) => event({ kind: "graduation", ...over });

  test("it triggers once, from a finalized event and never from a rolled-back one", () => {
    const alerts = create(only);
    assert.equal(alerts.apply(graduation({ n: 2, slot: 12, commitment: "confirmed" }), NOW).status, "waiting");
    assert.deepEqual(reasons(alerts.apply(rollback(11), NOW)), ["rolled-back"]);
    assert.deepEqual(alerts.memory().graduated, []);
    const step = alerts.apply(graduation({ n: 3, slot: 13 }), NOW);
    assert.deepEqual(statuses(step), ["fired"]);
    const [alert] = step.deliveries;
    assert.deepEqual([alert!.kind, alert!.ruleId, alert!.mint, alert!.at, alert!.origin.slot], ["graduation", "graduates", MINT, NOW, 13]);
    assert.match(alert!.message, /^Graduation of .* observed from pumpfun on devnet, finalized in slot 13, at 2027-.*not a trade signal/u);
    for (const n of [3, 4]) assert.deepEqual(statuses(alerts.apply(graduation({ n, slot: 10 + n }), NOW)), ["already-alerted"]);
  });

  test("a stale or undatable graduation triggers nothing and does not use up the rule", () => {
    const alerts = create(only);
    assert.deepEqual(statuses(alerts.apply(graduation({ n: 2, slot: 12, at: NOW - 121 }), NOW)), ["stale"]);
    assert.deepEqual(statuses(alerts.apply(graduation({ n: 3, slot: 13, at: NOW + 61 }), NOW)), ["unavailable"]);
    assert.equal(alerts.apply(graduation({ n: 4, slot: 14, at: NOW - 120 }), NOW).deliveries.length, 1);
  });

  test("graduations leave price rules alone, and trades leave graduation rules alone", () => {
    const alerts = create({ graduationRules: [graduates(), graduates({ id: "silent", channels: [] })] });
    assert.deepEqual(alerts.apply(event({ n: 1, slot: 10, price: 900n }), NOW).results.map(result => result.ruleId), ["above-1000"]);
    const step = alerts.apply(graduation({ n: 2, slot: 11 }), NOW);
    assert.deepEqual(step.results.map(result => [result.ruleId, result.status]), [["graduates", "fired"], ["silent", "not-applicable"]]);
  });
});

describe("live market alerts: restart", () => {
  test("a replay after a restart never sends a delivered alert again", () => {
    const rules = { graduationRules: [graduates()] };
    const history = [event({ n: 1, slot: 10, price: 900n }), event({ n: 2, slot: 11, price: 1100n }), event({ n: 3, slot: 12, kind: "graduation" })];
    const first = create(rules);
    const sent = history.flatMap(input => first.apply(input, NOW).deliveries);
    assert.deepEqual(sent.map(alert => alert.ruleId), ["above-1000", "graduates"]);

    const second = create({ ...rules, memory: stored(first.memory()) });
    assert.deepEqual(history.flatMap(input => second.apply(input, NOW + 5).deliveries), []);
    assert.deepEqual(second.memory(), first.memory());
    // The rule goes on where it was: it re-arms, and the next real crossing is a new alert.
    second.apply(event({ n: 4, slot: 13, price: 900n }), NOW + 5);
    const [next] = second.apply(event({ n: 5, slot: 14, price: 1100n }), NOW + 5).deliveries;
    assert.ok(next !== undefined && !sent.some(alert => alert.alertId === next.alertId));
    // Without the memory the same replay does alert again, so the memory is what prevents it.
    const forgetful = create(rules);
    assert.deepEqual(history.flatMap(input => forgetful.apply(input, NOW + 5).deliveries).map(alert => alert.alertId), sent.map(alert => alert.alertId));
  });

  test("restarts with replays give the alerts of one uninterrupted run, each exactly once", () => {
    const scenario = fc.record({
      prices: fc.array(fc.constantFrom(850n, 950n, 990n, 1000n, 1200n), { minLength: 1, maxLength: 40 }),
      perSlot: fc.integer({ min: 1, max: 3 }),
      restarts: fc.array(fc.record({ after: fc.nat(40), replay: fc.nat(40) }), { maxLength: 4 }),
    });
    let interrupted = 0;
    fc.assert(fc.property(scenario, ({ prices, perSlot, restarts }) => {
      const history = prices.map((price, i) => event({ n: i, slot: 20 + Math.floor(i / perSlot), price, at: NOW + i }));
      const now = NOW + prices.length;
      const whole = create();
      const expected = history.flatMap(input => whole.apply(input, now).deliveries).map(alert => alert.alertId);

      let alerts = create();
      const got: string[] = [];
      history.forEach((input, i) => {
        got.push(...alerts.apply(input, now).deliveries.map(alert => alert.alertId));
        for (const { replay } of restarts.filter(({ after }) => after % prices.length === i)) {
          interrupted += 1;
          alerts = create({ memory: stored(alerts.memory()) });
          // A feed goes back to its checkpoint, at the start of a slot.
          const from = Math.max(0, Math.floor((i - replay) / perSlot)) * perSlot;
          for (const old of history.slice(from, i + 1)) got.push(...alerts.apply(old, now).deliveries.map(alert => alert.alertId));
        }
      });
      assert.deepEqual(got, expected);
      assert.deepEqual(alerts.memory().price[0]!.phase, whole.memory().price[0]!.phase);
    }), { numRuns: 300, seed: 20261231 });
    assert.ok(interrupted > 100, "the runs did restart");
  });

  test("a changed line starts again, and a removed rule is forgotten", () => {
    const first = armed({ priceRules: [above(), above({ id: "gone" })] });
    first.apply(event({ n: 2, slot: 11, price: 1100n }), NOW);
    const memory = stored(first.memory());
    const second = create({ priceRules: [above({ threshold: 1001n }), above({ id: "new" })], memory });
    assert.deepEqual(second.memory().price.map(entry => [entry.ruleId, entry.phase]), [["above-1000", "unseeded"], ["new", "unseeded"]]);
    // A graduation rule that now watches another token has not fired for it.
    const graduated = [{ ruleId: "graduates", mint: OTHER, eventId: "x" }];
    assert.deepEqual(create({ graduationRules: [graduates()], memory: { ...memory, graduated } }).memory().graduated, []);
  });

  test("memory that cannot be trusted is refused, never ignored", () => {
    const alerts = armed();
    const good = stored(alerts.memory()), entry = good.price[0]!;
    const price = (over: object): unknown => ({ ...good, price: [{ ...entry, ...over }] });
    const bad: unknown[] = [
      null, "memory", {}, { ...good, version: 2 }, { ...good, network: "localnet" }, { ...good, price: {} }, { ...good, graduated: null },
      { ...good, price: [null] }, { ...good, price: [{}] }, { ...good, price: [entry, entry] },
      { ...good, graduated: [{ ruleId: "a", mint: MINT }] }, { ...good, graduated: [null] },
      price({ line: 1 }), price({ phase: "ready" }), price({ phase: "unseeded" }), price({ touched: "no" }), price({ lastAt: null }), price({ lastAt: 1.5 }),
      price({ lastFiredAt: -1 }), price({ armedBy: null }), price({ lastValid: null }), price({ lastValid: "900" }), price({ lastPosition: {} }),
      price({ turnedAt: { ...entry.turnedAt, slot: -1 } }), price({ armedBy: { ...entry.armedBy, price: "09" } }),
      price({ armedBy: { ...entry.armedBy, price: 900 } }), price({ armedBy: { ...entry.armedBy, priceDenominator: "0" } }),
      price({ armedBy: { ...entry.armedBy, observedAt: "now" } }), price({ armedBy: { ...entry.armedBy, position: 5 } }),
    ];
    for (const memory of bad) assert.throws(() => create({ memory: memory as LiveAlertMemory }), /memory is malformed/u, JSON.stringify(memory));
    assert.deepEqual(create({ memory: good }).memory(), good);
  });
});

describe("live market alerts: input and resource limits", () => {
  test("malformed input is refused and changes nothing", () => {
    const alerts = armed();
    alerts.apply(event({ n: 2, slot: 12, price: 1100n, commitment: "confirmed" }), NOW);
    const before = [stored(alerts.memory()), alerts.waiting()];
    const base = { n: 3, slot: 13, price: 1100n };
    const throwing = Object.defineProperty({}, "kind", { get() { throw new Error("a getter with a secret"); } });
    const bad: unknown[] = [
      { network: "devnet" }, { network: "devnet", kind: "trade" }, { ...event(base), commitment: "final" }, { ...event(base), event: null },
      { ...event(base), event: throwing }, event({ ...base, slot: -1 }), event({ ...base, slot: 1.5 }), event({ ...base, position: -1 }),
      event({ ...base, at: 0 }), event({ ...base, at: NOW * 1000 }), event({ ...base, at: NOW + 0.5 }),
      event({ ...base, event: { id: "other" } }), event({ ...base, event: { signature: "short" } }), event({ ...base, event: { source: "" } }),
      event({ ...base, event: { mint: undefined } }), event({ ...base, event: { payload: null } }), event({ ...base, event: { kind: 7 } }),
      ...[0n, -1n, 1n << 64n, 5, "5"].map(baseSize => event({ ...base, payload: { baseSize } })),
      ...[-1n, 1n << 64n, 5, null].map(quoteSize => event({ ...base, payload: { quoteSize } })),
      ...[-1, Number.NaN, Infinity, "1"].map(price => event({ ...base, payload: { price } })),
      { ...status(2, 12), level: "done" }, { ...status(2, 12), slot: "12" }, { ...status(2, 12), signature: 2 }, { ...status(2, 12), observedSlot: null },
      clock(-1), clock(Number.NaN), rollback(-1), { network: "devnet", kind: "rollback" },
    ];
    for (const [i, input] of bad.entries()) {
      const step = alerts.apply(input as LiveAlertInput, NOW);
      assert.deepEqual([step.status, "reason" in step && step.reason, step.deliveries, step.dropped], ["refused", "malformed", [], []], "input " + String(i));
      assert.doesNotMatch("message" in step ? step.message : "", /secret/u);
    }
    for (const input of [null, undefined, 5]) assert.equal(alerts.apply(input as unknown as LiveAlertInput, NOW).status, "refused");
    assert.deepEqual([stored(alerts.memory()), alerts.waiting()], before);
    for (const now of [-1, 1.5, Number.NaN, NOW * 1000]) assert.throws(() => alerts.apply(event(base), now), /Unix seconds/u);
    assert.equal(alerts.apply(event(base), NOW).deliveries.length, 1);
  });

  test("each field is read once, so a changing getter cannot pass the checks", () => {
    const alerts = armed();
    const reads: Record<string, number> = Object.create(null);
    const counted = <T extends object>(target: T, name: string): T => new Proxy(target, { get(from, key) {
      reads[name + String(key)] = (reads[name + String(key)] ?? 0) + 1;
      return Reflect.get(from, key) as unknown;
    } });
    const input = event({ n: 2, slot: 12, price: 1100n }) as Extract<LiveAlertInput, { kind: "event" }>;
    const inner = counted({ ...input.event, payload: counted(input.event.payload as object, "payload.") }, "event.");
    assert.equal(alerts.apply(counted({ ...input, event: inner }, "input."), NOW).deliveries.length, 1);
    assert.deepEqual(Object.entries(reads).filter(([, count]) => count !== 1), []);
    assert.ok(reads["payload.quoteSize"] === 1 && reads["event.slot"] === 1 && reads["input.network"] === 1);
  });

  test("other events and tokens are ignored and take no memory", () => {
    const alerts = armed();
    for (const [input, reason] of [
      [event({ n: 2, slot: 12, kind: "liquidity" }), "not-alertable"],
      [event({ n: 2, slot: 12, event: { mint: OTHER }, commitment: "confirmed" }), "not-watched"],
      [event({ n: 2, slot: 12, event: { mint: "__proto__" } }), "not-watched"],
    ] as const) {
      const step = alerts.apply(input, NOW);
      assert.deepEqual([step.status, "reason" in step && step.reason], ["ignored", reason]);
    }
    assert.equal(alerts.waiting().size, 0);
    // The older id form of the stream is the same event.
    const legacy = event({ n: 2, slot: 12, price: 1100n, event: { id: signature(2) + ":0" } });
    assert.equal(alerts.apply(legacy, NOW).deliveries[0]?.origin.eventId, signature(2) + ":pumpfun:trade:0");
  });

  test("rules and limits that cannot work are refused at the start", () => {
    assert.throws(() => create({ priceRules: [above(), above()] }), /duplicate/u);
    assert.throws(() => create({ graduationRules: [graduates({ id: "above-1000" })] }), /duplicate/u);
    assert.throws(() => create({ graduationRules: [graduates({ source: { kind: "wallet", address: MINT } })] }), /watch one token/u);
    assert.throws(() => create({ graduationRules: [graduates({ minQuote: 1n })] }), /no quote threshold/u);
    assert.throws(() => create({ graduationRules: [graduates({ id: " " })] }), /nonempty/u);
    assert.throws(() => create({ priceRules: [above({ source: { kind: "token", mint: "not-an-address" } })] }), /by its address/u);
    for (const value of [0, -1, 1.5, Number.NaN, 1e9]) {
      for (const name of ["maxAgeSeconds", "maxUnfinalizedSlots", "maxWaiting"]) assert.throws(() => create({ [name]: value }), RangeError);
    }
    const many = Array.from({ length: 5_001 }, (_, i) => graduates({ id: "g" + String(i) }));
    assert.throws(() => create({ priceRules: [], graduationRules: many }), /too many/u);
  });

  test("a hold keeps whole groups and drops the oldest first", () => {
    const hold = new BoundedHold<number>(3);
    assert.deepEqual([hold.set("a", [1]), hold.set("b", [2, 3])], [[], []]);
    assert.deepEqual([hold.set("a", [1, 4]), hold.get("a"), hold.get("b")], [[1, 4], [], [2, 3]]);
    hold.set("c", [5]);
    assert.deepEqual([hold.take(value => value > 2), hold.get("b"), hold.get("c")], [[3, 5], [2], []]);
    assert.deepEqual(hold.stats(), { size: 1, capacity: 3, evictions: 2 });
    assert.deepEqual([hold.set("d", [6, 7, 8, 9]), hold.stats().size], [[2, 6, 7, 8, 9], 0]);
    for (const capacity of [0, -1, 1.5, Number.NaN]) assert.throws(() => new BoundedHold(capacity), /positive integer/u);
  });

  test("a price alerter without the live gate takes positions, ratios and memory too", () => {
    const rule = above({ bandBps: 0 });
    const at = (slot: number, price: bigint, over: object = {}) => ({ mint: MINT, at: 5, state: "valid" as const, price, unit: UNIT, source: "fixture",
      position: { slot, signature: "tx" + String(slot), source: "pumpfun", index: 0 }, ...over });
    const alerts = createPriceCrossAlerts({ rules: [rule] });
    alerts.observe(at(1, 999n), "a");
    const repeat = alerts.observe(at(1, 5000n), "a");
    assert.deepEqual([repeat.duplicate, repeat.results[0]?.status, alerts.seen().size], [false, "out-of-order", 0]);
    const next = createPriceCrossAlerts({ rules: [rule], memory: alerts.memory() });
    assert.equal(next.observe(at(2, 2001n, { priceDenominator: 2n }), "b").deliveries[0]?.evidence.priceDenominator, "2");
    for (const over of [{ priceDenominator: 0n }, { priceDenominator: 2 }, { state: "unavailable", price: null, priceDenominator: 1n },
      { position: { slot: 3 } }, { position: null }]) {
      assert.throws(() => next.observe(at(3, 1n, over) as never, "c"), /denominator|position/u);
    }
  });
});

describe("live alert engine: from observation to channel", () => {
  interface Saved { memory: LiveAlertMemory; sending: string[] }
  // The clock is always injected. With the wall clock these fixtures would go stale on 15 January 2027.
  function harness(over: { fail?: () => boolean; memory?: LiveAlertMemory; wait?: () => Promise<void>; clock?: () => number } = {}) {
    const log: string[] = [], saves: Saved[] = [], sent: string[] = [];
    const channel: AlertChannel = { channel: "app", async send(delivery) {
      log.push("send");
      sent.push((delivery as LiveAlertDelivery).alertId);
      return { channel: "app", ok: true, error: null };
    } };
    const alerts = create({ graduationRules: [graduates()], ...(over.memory === undefined ? {} : { memory: over.memory }) });
    const engine = createLiveAlertEngine({ alerts, channels: [channel], clock: over.clock ?? (() => NOW), save: async (memory, sending) => {
      await over.wait?.();
      if (over.fail?.()) throw new Error("disk full");
      log.push("save");
      saves.push({ memory: stored(memory), sending: sending.map(alert => alert.alertId) });
    } });
    return { engine, log, saves, sent };
  }
  const seed = event({ n: 1, slot: 10, price: 900n }), crossing = event({ n: 2, slot: 11, price: 1100n });

  test("rolled-back and stale trades reach no channel, and a finalized one reaches it once", async () => {
    const { engine, sent, log } = harness();
    await engine.handle([seed, event({ n: 3, slot: 12, price: 1100n, commitment: "confirmed" }), rollback(11), event({ n: 4, slot: 13, price: 1100n, at: NOW - 121 })], NOW);
    assert.deepEqual([sent, log], [[], ["save"]]);
    const outcome = await engine.handle([event({ n: 5, slot: 14, price: 1100n })], NOW);
    assert.deepEqual([outcome.sent, outcome.failed, sent], [1, 0, [outcome.dispatched[0]!.delivery.alertId]]);
    // What changes no rule needs no write.
    log.length = 0;
    await engine.handle([clock(20), event({ n: 6, slot: 15, commitment: "confirmed" })], NOW);
    assert.deepEqual(log, []);
  });

  test("a feed that crashes and replays its last batch sends each alert once", async () => {
    const batches = [[seed], [crossing, event({ n: 3, slot: 12, kind: "graduation" })], [event({ n: 4, slot: 13, price: 900n })], [event({ n: 5, slot: 14, price: 1100n })]];
    const sent: string[] = [];
    let memory: LiveAlertMemory | undefined;
    for (const [i, batch] of batches.entries()) {
      // Each run dies after the send but before the feed moves its checkpoint. So the next run gets the batch again.
      const run = harness({ memory });
      if (i > 0) await run.engine.handle(batches[i - 1]!, NOW);
      await run.engine.handle(batch, NOW);
      memory = run.saves.at(-1)!.memory;
      sent.push(...run.sent);
    }
    assert.equal(sent.length, 3);
    assert.equal(new Set(sent).size, 3);
  });

  test("nothing goes out before the memory is stored, and a failed save loses nothing", async () => {
    let failing = true;
    const { engine, log, saves, sent } = harness({ fail: () => failing });
    await assert.rejects(engine.handle([seed, crossing], NOW), /disk full/u);
    // While saving fails, a new batch is not even looked at.
    await assert.rejects(engine.handle([event({ n: 3, slot: 12, kind: "graduation" })], NOW), /disk full/u);
    assert.deepEqual([log, sent], [[], []]);
    failing = false;
    const outcome = await engine.handle([seed, crossing], NOW);
    assert.deepEqual([outcome.sent, sent.length, saves[0]!.sending], [1, 1, sent]);
    assert.deepEqual([log.indexOf("save") < log.indexOf("send"), saves[0]!.memory.graduated], [true, []]);
    assert.deepEqual(outcome.steps.flatMap(statuses), ["out-of-order", "out-of-order"]);
    assert.equal((await engine.handle([event({ n: 3, slot: 12, kind: "graduation" })], NOW)).sent, 1);
  });

  test("overlapping batches are saved in order, so an old memory never comes last", async () => {
    let release!: () => void;
    const slow = new Promise<void>(resolve => { release = resolve; });
    let calls = 0;
    const { engine, saves } = harness({ wait: () => calls++ === 0 ? slow : Promise.resolve() });
    const inputs = [seed];
    const first = engine.handle(inputs, NOW), second = engine.handle([crossing], NOW);
    inputs.length = 0; // The caller's array is not read later.
    // Every step that does not depend on the slow save has run by the next turn of the event loop.
    await new Promise(resolve => { setImmediate(resolve); });
    assert.equal(calls, 1, "the second batch waits for the first save");
    release();
    await Promise.all([first, second]);
    assert.deepEqual(saves.map(save => save.memory.price[0]!.phase), ["armed", "disarmed"]);
  });

  test("a failed or missing channel is counted and does not repeat the alert", async () => {
    const broken: AlertChannel = { channel: "telegram", send: async () => { throw new Error("offline"); } };
    const engine = createLiveAlertEngine({ channels: [broken], save: () => undefined, clock: () => NOW,
      alerts: create({ priceRules: [above({ channels: ["telegram", "webhook"] })] }) });
    const outcome = await engine.handle([seed, crossing], NOW);
    assert.deepEqual([outcome.sent, outcome.failed], [0, 2]);
    assert.deepEqual(outcome.dispatched[0]!.results.map(result => [result.channel, result.ok]), [["telegram", false], ["webhook", false]]);
    assert.equal(outcome.dispatched[0]!.results[0]!.error, "offline");
    assert.deepEqual((await engine.handle([crossing], NOW)).dispatched, []);
    // An unreadable channel result also counts as a failure.
    const mute: AlertChannel = { channel: "app", send: async () => null as never };
    const unread = createLiveAlertEngine({ channels: [mute], save: () => undefined, alerts: create(), clock: () => NOW });
    assert.deepEqual([(await unread.handle([seed, crossing], NOW)).failed], [1]);
  });
});

describe("live alert engine: an alert is judged again when it is sent", () => {
  const seed = event({ n: 1, slot: 10, price: 900n }), crossing = event({ n: 2, slot: 11, price: 1100n });
  const graduation = event({ n: 3, slot: 12, kind: "graduation" });

  interface World {
    /** What the engine's clock says. A save or a send can move it. */
    time: number;
    failing: boolean;
    onSave: () => void;
    onSend: (channel: string) => void | Promise<void>;
    readonly sent: { readonly channel: string; readonly alertId: string; readonly age: number }[];
    saves: number;
  }
  function world(options: Partial<LiveMarketAlertOptions> = {}, names: readonly AlertChannel["channel"][] = ["app"]) {
    const state: World = { time: NOW, failing: false, onSave: () => undefined, onSend: () => undefined, sent: [], saves: 0 };
    const alerts = create({ graduationRules: [graduates()], ...options });
    const channels = names.map((channel): AlertChannel => ({ channel, async send(delivery) {
      state.sent.push({ channel, alertId: (delivery as LiveAlertDelivery).alertId, age: state.time - delivery.at });
      await state.onSend(channel);
      return { channel, ok: true, error: null };
    } }));
    const engine = createLiveAlertEngine({ alerts, channels, clock: () => state.time, save: async () => {
      state.onSave();
      if (state.failing) throw new Error("disk full");
      state.saves += 1;
    } });
    return { state, alerts, engine };
  }

  test("an alert that a failed save kept for an hour is expired, not sent", async () => {
    // Either time source is enough: the host can repeat its old `now`, and the clock can stand still.
    for (const [now, time] of [[NOW + 3599, NOW + 3599], [NOW, NOW + 3599], [NOW + 3599, NOW]] as const) {
      const { state, alerts, engine } = world();
      state.failing = true;
      await assert.rejects(engine.handle([seed, crossing, graduation], NOW), /disk full/u);
      assert.equal(phase(alerts), "disarmed");

      state.failing = false;
      state.time = time;
      const outcome = await engine.handle([seed, crossing, graduation], now);
      assert.deepEqual([state.sent, outcome.dispatched, outcome.sent, outcome.failed], [[], [], 0, 0]);
      assert.deepEqual(outcome.expired.map(({ delivery, channels, ageSeconds }) => [delivery.ruleId, channels, ageSeconds]),
        [["above-1000", ["app"], 3599], ["graduates", ["app"], 3599]]);

      // The record keeps the facts of the alert, without words that call them current.
      const [late] = outcome.expired;
      assert.ok(late?.delivery.kind === "price-cross");
      assert.deepEqual([late.delivery.origin.eventId, late.delivery.at, late.delivery.evidence.price], [signature(2) + ":pumpfun:trade:0", NOW, "1100"]);
      for (const { delivery: { message } } of outcome.expired) {
        assert.doesNotMatch(message, /is now|at or above/u);
        assert.equal(message, "Not sent to app. This alert is about " + MINT + " at 2027-01-15T08:00:00.000Z, 3599 seconds before its turn to go out. The limit is 120 seconds.");
      }
    }
  });

  test("an expired alert is never sent on a later call, and its rules stay used up", async () => {
    const { state, alerts, engine } = world();
    state.onSave = () => { state.time = NOW + 121; };
    assert.equal((await engine.handle([seed, crossing, graduation], NOW)).expired.length, 2);
    state.onSave = () => undefined;
    // A clock that goes back to a time when both were recent does not bring them back.
    state.time = NOW;
    for (const batch of [[], [seed, crossing, graduation], [event({ n: 4, slot: 13, price: 1200n }), event({ n: 5, slot: 14, kind: "graduation" })]]) {
      const outcome = await engine.handle(batch, NOW);
      assert.deepEqual([outcome.dispatched, outcome.expired, state.sent], [[], [], []]);
    }
    assert.deepEqual([phase(alerts), alerts.memory().graduated.map(({ ruleId }) => ruleId)], ["disarmed", ["graduates"]]);
    // As after a crash, the price rule goes on once the price has left the band.
    const next = await engine.handle([event({ n: 6, slot: 15, price: 900n }), event({ n: 7, slot: 16, price: 1100n })], NOW);
    assert.deepEqual([next.sent, next.expired, next.dispatched[0]?.delivery.origin.slot], [1, [], 16]);
  });

  test("a batch that waited behind a slow channel is judged at the moment when it runs", async () => {
    const { state, alerts, engine } = world({ priceRules: [above(), above({ id: "above-2000", threshold: 2000n })] });
    let release!: () => void;
    const slow = new Promise<void>(resolve => { release = resolve; });
    const reached = new Promise<void>(resolve => { state.onSend = () => { resolve(); return slow; }; });
    const first = engine.handle([seed, crossing], NOW);
    await reached;
    // Both events are recent when the host hands them over, and too old when the channel answers.
    const second = engine.handle([event({ n: 4, slot: 13, price: 2100n }), graduation], NOW);
    state.time = NOW + 121;
    state.onSend = () => undefined;
    release();
    assert.equal((await first).sent, 1);
    const outcome = await second;
    assert.deepEqual(outcome.steps.map(statuses), [["stale", "stale"], ["stale"]]);
    assert.deepEqual([outcome.dispatched, outcome.expired, state.sent.length], [[], [], 1]);
    // Nothing fired, so nothing is used up, and the next recent events still alert.
    assert.deepEqual([alerts.memory().price[1]!.phase, alerts.memory().graduated], ["armed", []]);
    const fresh = await engine.handle([event({ n: 5, slot: 14, price: 2100n, at: NOW + 121 }), event({ n: 6, slot: 15, kind: "graduation", at: NOW + 1 })], NOW);
    assert.deepEqual(fresh.dispatched.map(({ delivery }) => delivery.ruleId), ["above-2000", "graduates"]);
  });

  test("an age equal to the limit is sent, and one second more is not", async () => {
    for (const [options, limit] of [[{}, 120], [{ maxAgeSeconds: 60 }, 60]] as const) {
      for (const [age, sent] of [[limit, 1], [limit + 1, 0]] as const) {
        const { state, alerts, engine } = world(options);
        assert.equal(alerts.maxAgeSeconds, limit);
        // The alert is recent when it is judged. Only the save takes long.
        state.onSave = () => { state.time = NOW + age; };
        const outcome = await engine.handle([seed, crossing], NOW);
        assert.deepEqual(outcome.steps.map(statuses), [["seeded"], ["fired"]]);
        assert.deepEqual([outcome.sent, outcome.failed, outcome.expired.map(({ ageSeconds }) => ageSeconds)], [sent, 0, sent === 1 ? [] : [age]]);
        assert.deepEqual(state.sent.map(entry => entry.age), sent === 1 ? [age] : []);
      }
    }
  });

  test("a clock that returns NaN before the send sends nothing", async () => {
    const broken: (() => number)[] = [() => Number.NaN, () => undefined as unknown as number, () => Infinity, () => { throw new Error("no clock"); }];
    for (const read of broken) {
      let tell = (): number => NOW;
      const sent: unknown[] = [];
      const engine = createLiveAlertEngine({ alerts: create(), clock: () => tell(), save: () => { tell = read; },
        channels: [{ channel: "app", send: async delivery => { sent.push(delivery); return { channel: "app", ok: true, error: null }; } }] });
      const outcome = await engine.handle([seed, crossing], NOW);
      assert.deepEqual([sent, outcome.dispatched, outcome.sent, outcome.failed], [[], [], 0, 0]);
      assert.deepEqual(outcome.expired.map(({ channels, ageSeconds }) => [channels, ageSeconds]), [[["app"], null]]);
      assert.match(outcome.expired[0]!.delivery.message, /^Not sent to app\. .*, and its age is unknown because the clock gave no time\.$/u);
      // It stays expired once the clock works again.
      tell = () => NOW;
      assert.deepEqual([(await engine.handle([crossing], NOW)).dispatched, sent], [[], []]);
    }
  });

  test("a batch whose time is unknown is not taken, and nothing is lost", async () => {
    const { state, alerts, engine } = world();
    await engine.handle([seed], NOW);
    state.failing = true;
    await assert.rejects(engine.handle([crossing], NOW), /disk full/u);
    state.failing = false;
    const before = stored(alerts.memory());
    for (const time of [Number.NaN, Infinity, NOW + 0.5, undefined as unknown as number]) {
      state.time = time;
      for (const batch of [[], [graduation]]) await assert.rejects(engine.handle(batch, NOW), /now and the clock must be in Unix seconds/u);
    }
    state.time = NOW;
    await assert.rejects(engine.handle([], Number.NaN), RangeError);
    assert.deepEqual([state.sent, stored(alerts.memory())], [[], before]);
    // The kept alert and the graduation are still recent, so both go out now.
    const outcome = await engine.handle([graduation], NOW + 5);
    assert.deepEqual(outcome.dispatched.map(({ delivery }) => delivery.ruleId), ["above-1000", "graduates"]);
  });

  test("each channel has its own check, so a slow one does not make the next send late", async () => {
    const rule = above({ channels: ["app", "telegram", "webhook"] });
    const { state, engine } = world({ priceRules: [rule], graduationRules: [graduates({ channels: ["app", "webhook"] })] }, ["app", "telegram"]);
    state.onSend = () => { state.time = NOW + 200; };
    const outcome = await engine.handle([seed, crossing, graduation], NOW);
    assert.deepEqual(state.sent.map(({ channel, age }) => [channel, age]), [["app", 0]]);
    // No adapter exists for the webhook. That is a failure for an alert that went out, but not for one that expired.
    assert.deepEqual(outcome.dispatched.map(({ results }) => results.map(({ channel, ok }) => [channel, ok])), [[["app", true], ["webhook", false]]]);
    assert.deepEqual([outcome.sent, outcome.failed], [1, 1]);
    assert.deepEqual(outcome.expired.map(({ delivery, channels, ageSeconds }) => [delivery.ruleId, channels, ageSeconds]),
      [["above-1000", ["telegram"], 200], ["graduates", ["app", "webhook"], 200]]);
    assert.match(outcome.dispatched[0]!.delivery.message, /is now at or above/u, "what went out in time is reported as it was");
    assert.match(outcome.expired[0]!.delivery.message, /^Not sent to telegram\. /u);
  });

  test("once too old for one channel, an alert is too old for the rest of them", async () => {
    const times = [NOW, NOW, NOW, NOW + 121, NOW];
    const asked: string[] = [];
    const channels = (["app", "telegram", "webhook"] as const).map((channel): AlertChannel => ({ channel, async send() {
      asked.push(channel);
      return null as never; // Unreadable, so what this channel did is unknown and counts as its failure.
    } }));
    const engine = createLiveAlertEngine({ alerts: create({ priceRules: [above({ channels: ["app", "telegram", "webhook"] })] }), channels,
      save: () => undefined, clock: () => times.length > 1 ? times.shift()! : times[0]! });
    const outcome = await engine.handle([seed, crossing], NOW);
    assert.deepEqual(asked, ["app"]);
    assert.deepEqual(outcome.dispatched.map(({ results }) => results.map(({ channel, ok }) => [channel, ok])), [[["app", false]]]);
    assert.deepEqual([outcome.sent, outcome.failed, outcome.expired.map(entry => entry.channels)], [0, 1, [["telegram", "webhook"]]]);
  });

  test("without a clock option the wall clock decides", async () => {
    mock.timers.enable({ apis: ["Date"], now: NOW * 1000 + 999 });
    try {
      const run = async (late: number) => {
        mock.timers.setTime(NOW * 1000 + 999);
        const engine = createLiveAlertEngine({ alerts: create(), save: () => { mock.timers.setTime((NOW + late) * 1000 + 999); },
          channels: [{ channel: "app", send: async () => ({ channel: "app", ok: true, error: null }) }] });
        const { sent, expired } = await engine.handle([seed, crossing], NOW - 50);
        return [sent, expired.map(({ ageSeconds }) => ageSeconds)];
      };
      assert.deepEqual([await run(120), await run(121)], [[1, []], [0, [121]]]);
    } finally {
      mock.timers.reset();
    }
  });

  test("whatever is slow or fails, each alert is either sent while recent or expired, exactly once", async () => {
    const turn = fc.record({ price: fc.constantFrom(900n, 1100n), wait: fc.nat(150), save: fc.nat(150), send: fc.nat(150), failures: fc.nat(2) });
    const totals = { sent: 0, expired: 0 };
    await fc.assert(fc.asyncProperty(fc.array(turn, { minLength: 2, maxLength: 12 }), async turns => {
      const { state, alerts, engine } = world();
      const decided: string[] = [], reported: string[] = [];
      const apply = alerts.apply.bind(alerts);
      alerts.apply = (input, now) => {
        const step = apply(input, now);
        decided.push(...step.deliveries.map(({ alertId }) => alertId));
        return step;
      };
      for (const [i, { price, wait, save, send, failures }] of turns.entries()) {
        const batch = [event({ n: 10 + i, slot: 20 + i, price, at: state.time })], now = state.time;
        state.time += wait;
        state.onSave = () => { state.time += save; };
        state.onSend = () => { state.time += send; };
        for (let left = failures; ; left -= 1) {
          state.failing = left > 0;
          const outcome = await engine.handle(batch, now).catch(() => null);
          if (outcome !== null) {
            reported.push(...outcome.dispatched.map(({ delivery }) => delivery.alertId), ...outcome.expired.map(({ delivery }) => delivery.alertId));
            totals.sent += outcome.dispatched.length;
            totals.expired += outcome.expired.length;
          }
          if (left === 0) break;
        }
      }
      assert.ok(state.sent.every(({ age }) => age <= 120), "nothing goes out late");
      assert.deepEqual([...reported].sort(), [...decided].sort());
      assert.equal(new Set(reported).size, reported.length);
    }), { numRuns: 200, seed: 20261231 });
    assert.ok(totals.sent > 50 && totals.expired > 50, "both outcomes were reached: " + JSON.stringify(totals));
  });
});
