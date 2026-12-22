/**
 * Invariants for risk correlation, quiet hours and liquidity drops.
 *
 * Synthetic data only, with no clock and no network. The sibling suites cover the main behaviour.
 * This one adds exhaustive tables, exact boundaries and integer oracles.
 *
 * Cases marked "current behaviour" pin a known limit of the source. A fix must update them.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Channel } from "../src/alerts.js";
import type { ConcentrationDelivery } from "../src/concentration-alert.js";
import type { Delivery } from "../src/delivery.js";
import type { DevSellDelivery, DevWalletRole } from "../src/dev-sell-alert.js";
import { deepestLiquidityUsd, liquidityDrop, liquidityDropAlert, type LiquidityObservation } from "../src/liquidity-drop.js";
import {
  createQuietHours,
  MINUTES_PER_DAY,
  QUIET_HOURS_MAX_SECONDS,
  releaseDue,
  type QuietCandidate,
  type QuietRecord,
} from "../src/quiet-hours.js";
import {
  correlateTokenRiskOutcomes,
  type TaggedConcentrationOutcome,
  type TaggedDevSellOutcome,
  type TokenRiskCorrelationInput,
  type TokenRiskReading,
  type TokenRiskStatus,
} from "../src/risk-correlation.js";

const MINT = "synthetic-mint-a";
const OTHER_MINT = "synthetic-mint-b";
/** Fixture clock origin, Unix seconds. */
const T = 1_800_000_000;

/** Freeze a value and all it holds, so that any write by the code under test throws. */
function deepFreeze<V>(value: V): V {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

// Quiet hours.

/** 15 January 2026, 00:00 UTC. */
const DAY = Date.UTC(2026, 0, 15) / 1000;
const hm = (hour: number, minute = 0, second = 0): number => DAY + hour * 3600 + minute * 60 + second;
const utcWindow = (startMinute: number, endMinute: number, urgentClasses: string[] = []) =>
  createQuietHours({ timeZone: "UTC", startMinute, endMinute, urgentClasses });
const makeDelivery = (ruleId: string, at: number, message = ruleId): Delivery => ({ ruleId, mint: MINT, channels: ["app"], message, at });
const candidate = (ruleId: string, at: number, throttleSeconds?: number, alertClass = "trade", message = ruleId): QuietCandidate =>
  ({ delivery: makeDelivery(ruleId, at, message), alertClass, ...(throttleSeconds === undefined ? {} : { throttleSeconds }) });
type Scheduled = Extract<QuietRecord, { status: "scheduled" }>;
const scheduled = (entry: QuietRecord | undefined): Scheduled => {
  assert.equal(entry?.status, "scheduled");
  return entry as Scheduled;
};
/** The release facts of a record, in one comparable tuple. */
const release = (entry: QuietRecord): [number, string] => [scheduled(entry).deliverAt, scheduled(entry).deferredBy.join("+")];

describe("alerts quiet hours invariants", () => {
  test("every minute of a UTC day matches a modular oracle", () => {
    // Wrap, plain, one-minute and all-but-one-minute windows.
    const windows: Array<[number, number]> = [[0, 1], [1439, 0], [0, 1439], [1, 0], [22 * 60, 7 * 60], [13 * 60, 14 * 60]];
    let checked = 0;
    let quietSeen = 0;
    for (const [start, end] of windows) {
      const hours = utcWindow(start, end);
      const length = (end - start + MINUTES_PER_DAY) % MINUTES_PER_DAY;
      for (let minute = 0; minute < MINUTES_PER_DAY; minute += 1) {
        const quiet = (minute - start + MINUTES_PER_DAY) % MINUTES_PER_DAY < length;
        for (const second of [0, 59]) {
          const at = DAY + minute * 60 + second;
          const open = quiet ? DAY + (minute + (end - minute + MINUTES_PER_DAY) % MINUTES_PER_DAY) * 60 : at;
          const where = String(start) + "-" + String(end) + " minute " + String(minute);
          assert.equal(hours.isQuiet(at), quiet, where);
          assert.equal(hours.nextOpen(at), open, where);
          checked += 1;
        }
        if (quiet) quietSeen += 1;
      }
    }
    assert.equal(checked, windows.length * MINUTES_PER_DAY * 2);
    assert.equal(quietSeen, 1 + 1 + 1439 + 1439 + 540 + 60);
  });

  test("releaseDue orders by release time, then input position, including now", () => {
    const hours = utcWindow(22 * 60, 7 * 60);
    // Input order differs from fire order. The three night alerts tie at 07:00.
    const records = hours.schedule([
      candidate("late-night", hm(30)),
      candidate("noon", hm(12)),
      candidate("evening", hm(23)),
      candidate("broken", -1),
      candidate("midnight", hm(24)),
      candidate("morning", hm(31, 0, 1)),
    ]);
    const open = hm(31);
    const ids = (entries: readonly Scheduled[]): string[] => entries.map(entry => entry.delivery.ruleId);

    const early = releaseDue(records, open - 1);
    assert.deepEqual(ids(early.due), ["noon"]);
    assert.deepEqual(ids(early.waiting), ["late-night", "evening", "midnight", "morning"]);

    const exact = releaseDue(records, open);
    assert.deepEqual(ids(exact.due), ["noon", "late-night", "evening", "midnight"]);
    assert.deepEqual(ids(exact.waiting), ["morning"]);
    assert.deepEqual(exact.due.map(entry => entry.deliverAt), [hm(12), open, open, open]);
    assert.equal(records[3]?.status, "refused");
  });

  test("releaseDue leaves its frozen input alone and repeats exactly", () => {
    const hours = utcWindow(22 * 60, 7 * 60);
    const records = deepFreeze(hours.schedule([candidate("b", hm(23)), candidate("a", hm(12))]));
    const before = structuredClone(records);
    const first = releaseDue(records, hm(31));
    assert.deepEqual(first.due.map(entry => entry.delivery.ruleId), ["a", "b"]);
    assert.deepEqual(releaseDue(records, hm(31)), first);
    assert.deepEqual(records, before, "the input keeps its own order");
  });

  test("same rule, same instant: input position picks who goes first", () => {
    const hours = utcWindow(22 * 60, 7 * 60);
    const input = deepFreeze([
      candidate("r", hm(23), 600, "trade", "first"),
      candidate("r", hm(23), 600, "trade", "second"),
      candidate("r", hm(23), 600, "trade", "third"),
    ]);
    const records = hours.schedule(input);
    assert.deepEqual(records.map(entry => [scheduled(entry).delivery.message, scheduled(entry).deliverAt]), [
      ["first", hm(31)],
      ["second", hm(31, 10)],
      ["third", hm(31, 20)],
    ]);
    assert.deepEqual(hours.schedule(input), records);
  });

  test("exactly one throttle apart is not paced, one second short waits", () => {
    const hours = utcWindow(22 * 60, 7 * 60);
    const apart = hours.schedule([candidate("r", hm(12), 600), candidate("r", hm(12, 10), 600)]);
    assert.deepEqual(apart.map(release), [[hm(12), ""], [hm(12, 10), ""]]);

    const short = hours.schedule([candidate("r", hm(12), 600), candidate("r", hm(12, 9, 59), 600)]);
    assert.deepEqual(short.map(release), [[hm(12), ""], [hm(12, 10), "throttle"]]);
    assert.equal(scheduled(short[1]).heldSeconds, 1);

    // A zero or absent throttle never spaces releases of one rule.
    const free = hours.schedule([candidate("r", hm(12), 0), candidate("r", hm(12), 0), candidate("r", hm(12))]);
    assert.deepEqual(free.map(release), [[hm(12), ""], [hm(12), ""], [hm(12), ""]]);
  });

  test("an urgent release counts toward the pace and never rewinds it", () => {
    const hours = utcWindow(22 * 60, 7 * 60, ["urgent"]);
    const records = hours.schedule([
      candidate("s", hm(12), 600, "urgent"),
      candidate("s", hm(12, 1), 600),
      candidate("s", hm(12, 2), 600, "urgent"),
      candidate("s", hm(12, 3), 600),
      candidate("r", hm(23), 600),
      candidate("r", hm(23, 30), 86_400, "urgent"),
      candidate("r", hm(23, 45), 600),
    ]);
    assert.deepEqual(records.map(release), [
      [hm(12), ""],
      [hm(12, 10), "throttle"],
      [hm(12, 2), ""],
      [hm(12, 20), "throttle"],
      [hm(31), "quiet-hours"],
      [hm(23, 30), ""],
      // The pace runs from 07:00, not from the earlier urgent send at 23:30.
      [hm(31, 10), "quiet-hours+throttle"],
    ]);
  });

  test("a paced release beyond the accepted range is refused, pace unchanged", () => {
    const hours = utcWindow(60, 120);
    const max = QUIET_HOURS_MAX_SECONDS;
    const input = [
      candidate("r", max - 10, 100),
      candidate("r", max - 5, 100),
      candidate("r", max - 1, 9),
      candidate("r", max, 1),
    ];
    const records = hours.schedule(input);
    assert.deepEqual(records[1], {
      status: "refused", delivery: input[1]!.delivery, alertClass: "trade", reason: "release time out of range",
    });
    assert.deepEqual([records[0]!, records[2]!, records[3]!].map(release), [[max - 10, ""], [max - 1, ""], [max, ""]]);
    assert.equal(releaseDue(records, max).due.length, 3);
  });

  test("current behaviour: the last window can end beyond the accepted range", () => {
    // nextOpen does not bound its result, unlike the paced path above.
    // Such a record can never become due. A follow-up should refuse it.
    const hours = utcWindow(23 * 60, 7 * 60);
    const records = hours.schedule([candidate("r", QUIET_HOURS_MAX_SECONDS - 100)]);
    const beyond = QUIET_HOURS_MAX_SECONDS + 1 + 7 * 3600;
    assert.deepEqual(records.map(release), [[beyond, "quiet-hours"]]);
    assert.equal(releaseDue(records, QUIET_HOURS_MAX_SECONDS).waiting.length, 1);
    assert.throws(() => releaseDue(records, beyond), /release time must be whole Unix seconds/);
  });

  test("the applied policy is a private copy of the caller's objects", () => {
    const urgentClasses = ["claim"];
    const policy = { timeZone: "europe/stockholm", startMinute: 22 * 60, endMinute: 7 * 60, urgentClasses };
    const hours = createQuietHours(policy);
    urgentClasses.push("trade");
    policy.startMinute = 0;
    policy.endMinute = 1;

    assert.deepEqual(hours.policy, {
      timeZone: "Europe/Stockholm", startMinute: 1320, endMinute: 420, urgentClasses: ["claim"],
    });
    assert.ok(Object.isFrozen(hours.policy.urgentClasses));
    // 23:00 local in winter, released at 07:00 local.
    assert.deepEqual(hours.schedule([candidate("r", hm(22))]).map(release), [[hm(30), "quiet-hours"]]);
  });
});

// Liquidity drops.

/** The drop in basis points, rounded half up in exact integers. */
function exactDrop(previous: number, current: number): { bps: number; half: boolean } {
  if (current >= previous) return { bps: 0, half: false };
  const numerator = BigInt(previous - current) * 10_000n;
  const denominator = BigInt(previous);
  return {
    bps: Number((numerator * 2n + denominator) / (denominator * 2n)),
    half: (numerator % denominator) * 2n === denominator,
  };
}

describe("alerts liquidity drop invariants", () => {
  test("drop basis points equal exact integer rounding away from half points", () => {
    const wrong: Array<[number, number, number]> = [];
    let checked = 0;
    for (let previousUsd = 1; previousUsd <= 600; previousUsd += 1) {
      for (let currentUsd = 0; currentUsd <= previousUsd + 2; currentUsd += 1) {
        const expected = exactDrop(previousUsd, currentUsd);
        if (expected.half) continue;
        const actual = liquidityDrop({ previousUsd, currentUsd }).dropBps;
        if (actual !== expected.bps) wrong.push([previousUsd, currentUsd, actual]);
        checked += 1;
      }
    }
    assert.deepEqual(wrong, []);
    assert.ok(checked > 180_000, String(checked));
  });

  test("current behaviour: float rounding can land one basis point low", () => {
    // Exact halves that floating point holds exactly round up.
    assert.equal(liquidityDrop({ previousUsd: 32, currentUsd: 31 }).dropBps, 313);
    assert.equal(liquidityDrop({ previousUsd: 32, currentUsd: 29 }).dropBps, 938);
    // The exact value is 7887.5, so integers round up to 7888.
    assert.deepEqual(exactDrop(800, 169), { bps: 7888, half: true });
    assert.equal(liquidityDrop({ previousUsd: 800, currentUsd: 169 }).dropBps, 7887);
  });

  test("each threshold is inclusive and nothing below it alerts", () => {
    // With 10000 USD before, one USD is one basis point.
    const previousUsd = 10_000;
    for (let minDropBps = 1; minDropBps <= 10_000; minDropBps += 1) {
      const at = { previousUsd, currentUsd: previousUsd - minDropBps };
      const under = { previousUsd, currentUsd: previousUsd - minDropBps + 1 };
      assert.deepEqual(liquidityDrop(at, { minDropBps }), { dropBps: minDropBps, triggered: true, ...at });
      assert.equal(liquidityDrop(under, { minDropBps }).triggered, false, String(minDropBps));
      assert.equal(liquidityDropAlert(MINT, under, { minDropBps }), null, String(minDropBps));
    }
    assert.equal(liquidityDropAlert(MINT, { previousUsd, currentUsd: 7_000 })?.dropBps, 3000);
    assert.equal(liquidityDropAlert(MINT, { previousUsd, currentUsd: 7_001 }), null);
  });

  test("current behaviour: rounding lets 29.996 percent fire a 30 percent rule", () => {
    // The comparison uses the rounded figure, while the sibling share rules use floor.
    const near = liquidityDrop({ previousUsd: 10_000, currentUsd: 7_000.4 });
    assert.deepEqual([near.dropBps, near.triggered], [3000, true]);
    const under = liquidityDrop({ previousUsd: 10_000, currentUsd: 7_000.6 });
    assert.deepEqual([under.dropBps, under.triggered], [2999, false]);
  });

  test("a bad baseline or reading throws, never a calm null", () => {
    const previous: unknown[] = [0, -0, -1, Number.NaN, Infinity, -Infinity, undefined, null, "10000"];
    const current: unknown[] = [-1, -Number.MIN_VALUE, Number.NaN, Infinity, -Infinity, undefined, null, "0"];
    const cases: Array<[unknown, unknown, RegExp]> = [
      ...previous.map((value): [unknown, unknown, RegExp] => [value, 0, /previous liquidity must be a positive number/]),
      ...current.map((value): [unknown, unknown, RegExp] => [10_000, value, /current liquidity must be zero or more/]),
    ];
    assert.equal(cases.length, 17);
    for (const [previousUsd, currentUsd, message] of cases) {
      const observation = { previousUsd, currentUsd } as LiquidityObservation;
      assert.throws(() => liquidityDrop(observation), message, String(previousUsd) + " " + String(currentUsd));
      assert.throws(() => liquidityDropAlert(MINT, observation), message, String(previousUsd) + " " + String(currentUsd));
    }
    // The tiniest positive baseline counts. A measured zero is a full drop.
    assert.equal(liquidityDrop({ previousUsd: Number.MIN_VALUE, currentUsd: 0 }).dropBps, 10_000);
  });

  test("current behaviour: the threshold option itself is not validated", () => {
    const drained = { previousUsd: 10_000, currentUsd: 0 };
    const rose = { previousUsd: 10_000, currentUsd: 12_000 };
    // A NaN threshold silences even a full drain.
    assert.equal(liquidityDropAlert(MINT, drained, { minDropBps: Number.NaN }), null);
    // A zero or negative threshold alerts on a rise.
    for (const minDropBps of [0, -1]) {
      const raised = liquidityDropAlert(MINT, rose, { minDropBps });
      assert.equal(raised?.message, MINT + " liquidity fell 0.0% (from 10000 to 12000 USD)");
    }
  });

  test("the deepest pair is the same in any order, and unknown is not zero", () => {
    type Pair = Parameters<typeof deepestLiquidityUsd>[0][number];
    const permutations = <V>(items: V[]): V[][] => items.length <= 1
      ? [items]
      : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [item, ...rest]));
    const junk = [
      {},
      { liquidity: { usd: Number.NaN } },
      { liquidity: { usd: Infinity } },
      { liquidity: { usd: "999" } },
    ] as unknown as Pair[];
    const orders = permutations<Pair>([{ liquidity: { usd: 5 } }, { liquidity: { usd: 0 } }, ...junk]);
    assert.equal(orders.length, 720);
    for (const pairs of orders) assert.equal(deepestLiquidityUsd(deepFreeze(pairs)), 5);

    assert.equal(deepestLiquidityUsd([...junk, { liquidity: { usd: 0 } }]), 0);
    assert.equal(deepestLiquidityUsd([...junk, { liquidity: {} }]), null);
    // Current behaviour: a negative figure passes through and is not unknown.
    assert.equal(deepestLiquidityUsd([{ liquidity: { usd: -5 } }, { liquidity: { usd: -9 } }]), -5);
  });

  test("frozen observations give equal alerts, and only the text is rounded", () => {
    const observation = deepFreeze({ previousUsd: 10_000.6, currentUsd: 999.4 });
    const options = deepFreeze({ minDropBps: 100 });
    const first = liquidityDropAlert(MINT, observation, options);
    assert.deepEqual(first, {
      kind: "liquidity-drop",
      mint: MINT,
      dropBps: 9001,
      previousUsd: 10_000.6,
      currentUsd: 999.4,
      message: MINT + " liquidity fell 90.0% (from 10001 to 999 USD)",
    });
    assert.deepEqual(liquidityDropAlert(MINT, observation, options), first);
    assert.deepEqual(liquidityDrop(observation, options), {
      dropBps: 9001, triggered: true, previousUsd: 10_000.6, currentUsd: 999.4,
    });
    assert.deepEqual(observation, { previousUsd: 10_000.6, currentUsd: 999.4 });
  });
});

// Token risk correlation.

interface UpFields { shareBps?: number; thresholdBps?: number; direction?: "above" | "below"; channels?: Channel[] }
interface SellFields { soldBps?: number; role?: DevWalletRole; windowSeconds?: number; channels?: Channel[] }

const crossing = (ruleId: string, at: number, fields: UpFields = {}): ConcentrationDelivery => ({
  kind: "holder-concentration",
  ruleId,
  mint: MINT,
  channels: fields.channels ?? ["app"],
  message: ruleId,
  at,
  evidence: {
    state: "observed",
    source: "synthetic " + ruleId,
    observedAt: at,
    topN: 10,
    topAmount: "25",
    supply: "100",
    shareBps: fields.shareBps ?? 2500,
    thresholdBps: fields.thresholdBps ?? 2000,
    direction: fields.direction ?? "above",
    previous: { shareBps: 1000, observedAt: 0 },
    identity: "owner",
  },
});

const devSale = (ruleId: string, at: number, fields: SellFields = {}): DevSellDelivery => ({
  kind: "dev-sell",
  ruleId,
  mint: MINT,
  channels: fields.channels ?? ["app"],
  message: ruleId,
  at,
  evidence: {
    state: "observed",
    wallet: "synthetic-wallet",
    role: fields.role ?? "creator",
    attribution: "synthetic create event",
    windowSeconds: fields.windowSeconds ?? 600,
    windowStart: at - (fields.windowSeconds ?? 600),
    windowEnd: at,
    startHolding: "10",
    bought: "0",
    sold: "6",
    soldBps: fields.soldBps ?? 6000,
    minSoldBps: 5000,
    trades: [],
  },
});

let serial = 0;
const concOutcome = (deliveries: ConcentrationDelivery[], reasons: Array<[string, string]> = [], mint?: string): TaggedConcentrationOutcome => ({
  key: "c" + String(serial += 1),
  duplicate: false,
  deliveries,
  suppressed: reasons.map(([ruleId, reason]) => ({ ruleId, reason })),
  ...(mint === undefined ? {} : { mint }),
});
const devOutcome = (deliveries: DevSellDelivery[], reasons: Array<[string, string]> = [], mint?: string): TaggedDevSellOutcome => ({
  key: "d" + String(serial += 1),
  duplicate: false,
  deliveries,
  suppressed: reasons.map(([ruleId, reason]) => ({ ruleId, reason })),
  ...(mint === undefined ? {} : { mint }),
});

type Signal = "fired" | "held" | "below" | "unknown";
const SIGNALS: readonly Signal[] = ["fired", "held", "below", "unknown"];
const CONC_UNKNOWN = "concentration unknown: supply not observed";
const DEV_UNKNOWN = "dev sell unknown: observed balances are inconsistent";

const concSignal: Record<Signal, () => TaggedConcentrationOutcome> = {
  fired: () => concOutcome([crossing("c", T)], [], MINT),
  held: () => concOutcome([], [["c", "baseline seeded above the threshold"]], MINT),
  below: () => concOutcome([], [["c", "baseline seeded below the threshold"]], MINT),
  unknown: () => concOutcome([], [["c", CONC_UNKNOWN]], MINT),
};
const devSignal: Record<Signal, () => TaggedDevSellOutcome> = {
  fired: () => devOutcome([devSale("d", T)], [], MINT),
  held: () => devOutcome([], [["d", "throttled"]], MINT),
  below: () => devOutcome([], [["d", "below the sell threshold"]], MINT),
  unknown: () => devOutcome([], [["d", DEV_UNKNOWN]], MINT),
};

/** Rows are concentration and columns are dev-sell, both in SIGNALS order. */
const STATUS_TABLE: Record<Signal, readonly TokenRiskStatus[]> = {
  fired: ["elevated", "elevated", "single-signal", "suppressed-unknown"],
  held: ["elevated", "elevated", "single-signal", "suppressed-unknown"],
  below: ["single-signal", "single-signal", "quiet", "suppressed-unknown"],
  unknown: ["suppressed-unknown", "suppressed-unknown", "suppressed-unknown", "suppressed-unknown"],
};

describe("alerts token risk correlation invariants", () => {
  test("all sixteen signal pairs match the status table, strays or not", () => {
    const strays = [
      { name: "none", outcomes: [] as TaggedConcentrationOutcome[], blocks: false },
      { name: "harmless", outcomes: [concOutcome([], [["x", "baseline seeded below the threshold"]])], blocks: false },
      { name: "gap", outcomes: [concOutcome([], [["x", CONC_UNKNOWN]])], blocks: true },
      { name: "held", outcomes: [concOutcome([], [["x", "baseline seeded above the threshold"]])], blocks: true },
    ];
    let cases = 0;
    for (const stray of strays) {
      for (const concentration of SIGNALS) {
        for (const [column, devSell] of SIGNALS.entries()) {
          const batch = correlateTokenRiskOutcomes({
            concentration: [concSignal[concentration](), ...stray.outcomes],
            devSell: [devSignal[devSell]()],
          });
          const tabled = STATUS_TABLE[concentration][column]!;
          const expected = stray.blocks && tabled !== "elevated" ? "suppressed-unknown" : tabled;
          const where = stray.name + " " + concentration + " " + devSell;
          const token = batch.tokens[0]!;
          assert.equal(batch.tokens.length, 1, where);
          assert.equal(token.status, expected, where);
          assert.equal(token.concentration.status, concentration, where);
          assert.equal(token.devSell.status, devSell, where);
          assert.deepEqual(batch.counts, { elevated: 0, "single-signal": 0, "suppressed-unknown": 0, quiet: 0, [expected]: 1 }, where);
          assert.equal(token.correlated !== null, concentration === "fired" && devSell === "fired", where);
          const gaps = expected !== "suppressed-unknown" ? [] : [
            ...(concentration === "unknown" ? ["concentration c: " + CONC_UNKNOWN] : []),
            ...(devSell === "unknown" ? ["dev-sell d: " + DEV_UNKNOWN] : []),
            ...(stray.blocks ? ["an outcome in the batch has no mint and could hide a risk or a gap"] : []),
          ];
          assert.deepEqual(token.gaps, gaps, where);
          cases += 1;
        }
      }
    }
    assert.equal(cases, 4 * 16);
  });

  test("each concentration reason has one reading by text and told side", () => {
    type Told = "above" | "below" | null;
    const table: Array<[Told, string, TokenRiskReading]> = [
      [null, "concentration unknown: top holder amount not observed", "gap"],
      [null, "concentration unavailable: supply is zero", "gap"],
      [null, "baseline seeded above the threshold", "held"],
      [null, "baseline seeded below the threshold", "below"],
      [null, "event is for another token", "not-applicable"],
      [null, "event is from another wallet", "not-applicable"],
      [null, "observation measures top 20, rule watches top 10", "not-applicable"],
      [null, "stale observation: older than the last accepted one", "not-applicable"],
      [null, "no crossing", "gap"],
      [null, "throttled", "gap"],
      [null, "already alerted on this token", "gap"],
      ["above", "no crossing", "held"],
      ["below", "no crossing", "below"],
      // A withheld crossing means the share is on the other side.
      ["above", "throttled", "below"],
      ["below", "throttled", "held"],
      ["above", "already alerted on this token", "below"],
      ["below", "already alerted on this token", "held"],
      // Near misses of known texts are gaps.
      ["above", "no crossing ", "gap"],
      ["below", "Throttled", "gap"],
      ["below", "not a sell", "gap"],
      ["below", "below the sell threshold", "gap"],
    ];
    for (const [told, reason, reading] of table) {
      const prior = told === null ? [] : [concOutcome([], [["c", "baseline seeded " + told + " the threshold"]], MINT)];
      const batch = correlateTokenRiskOutcomes({ concentration: [...prior, concOutcome([], [["c", reason]], MINT)], devSell: [] });
      assert.equal(batch.tokens[0]!.suppressed.at(-1)!.reading, reading, String(told) + " " + reason);
    }
  });

  test("each dev-sell reason has one reading, by exact text", () => {
    const table: Array<[string, TokenRiskReading]> = [
      [DEV_UNKNOWN, "gap"],
      ["dev sell unknown: history the window needs was dropped", "gap"],
      ["below the sell threshold", "below"],
      ["not a sell", "below"],
      ["throttled", "held"],
      ["already alerted on this token", "held"],
      ["event is for another token", "not-applicable"],
      ["event is from another wallet", "not-applicable"],
      ["trade is not from a listed dev wallet", "not-applicable"],
      ["no crossing", "gap"],
      ["baseline seeded below the threshold", "gap"],
      ["Not a sell", "gap"],
      ["throttled ", "gap"],
    ];
    for (const [reason, reading] of table) {
      const batch = correlateTokenRiskOutcomes({ concentration: [], devSell: [devOutcome([], [["d", reason]], MINT)] });
      assert.equal(batch.tokens[0]!.suppressed[0]!.reading, reading, reason);
    }
  });

  test("the told side belongs to one rule and mint, and withholding keeps it", () => {
    const batch = correlateTokenRiskOutcomes({
      concentration: [
        concOutcome([], [["r1", "baseline seeded below the threshold"]], MINT),
        concOutcome([], [["r1", "throttled"]], MINT),
        concOutcome([], [["r1", "no crossing"]], MINT),
        concOutcome([], [["r2", "no crossing"]], MINT),
        concOutcome([], [["r1", "no crossing"]], OTHER_MINT),
      ],
      devSell: [],
    });
    const [first, second] = batch.tokens;
    // The third reading stays "below": the throttled crossing did not move the told side.
    assert.deepEqual(first!.suppressed.map(entry => entry.reading), ["below", "held", "below", "gap"]);
    assert.deepEqual(first!.concentration, { status: "held", reasons: ["r1: throttled"] });
    assert.equal(second!.mint, OTHER_MINT);
    assert.deepEqual(second!.concentration, { status: "unknown", reasons: ["r1: no crossing (side not established in this batch)"] });
  });

  test("the correlated record takes the strongest readings, earliest on ties", () => {
    const rising = [
      crossing("late-tie", T + 300, { shareBps: 3005, thresholdBps: 2200, channels: ["webhook"] }),
      crossing("weak", T + 100, { shareBps: 2500 }),
      crossing("early-tie", T + 200, { shareBps: 3005, thresholdBps: 2100, channels: ["webhook"] }),
    ];
    const falling = crossing("down", T + 50, { shareBps: 100, direction: "below", channels: ["telegram"] });
    const sells = [
      devSale("late-sell", T + 400, { soldBps: 9007, windowSeconds: 900 }),
      devSale("small-sell", T + 60, { soldBps: 6000, channels: ["discord"] }),
      devSale("early-sell", T + 250, { soldBps: 9007, role: "dev", windowSeconds: 60 }),
    ];
    const token = correlateTokenRiskOutcomes({
      concentration: [...rising.map(delivery => concOutcome([delivery])), concOutcome([falling])],
      devSell: sells.map(delivery => devOutcome([delivery])),
    }).tokens[0]!;
    const record = token.correlated!;

    // The first fragment names the earliest of the two equal shares.
    for (const fragment of [
      "top 10 holders crossed above 21.00% (now 30.05%)",
      "a dev wallet sold 90.07% of its tokens within 60 s;",
      "3 concentration and 3 dev-sell deliveries seen between",
      new Date((T + 60) * 1000).toISOString() + " and " + new Date((T + 400) * 1000).toISOString(),
    ]) assert.ok(record.message.includes(fragment), fragment + " in " + record.message);
    assert.deepEqual([record.at, record.evidence.firstAt, record.evidence.lastAt], [T + 400, T + 60, T + 400]);
    // The downward delivery still goes out, but is no part of the combined evidence or channels.
    assert.deepEqual(record.channels, ["app", "discord", "webhook"]);
    assert.deepEqual(record.evidence.concentration.map(entry => entry.ruleId), ["weak", "early-tie", "late-tie"]);
    assert.deepEqual(record.evidence.devSell.map(entry => entry.ruleId), ["small-sell", "early-sell", "late-sell"]);
    assert.deepEqual(token.deliveries.map(delivery => delivery.ruleId), [
      "down", "small-sell", "weak", "early-tie", "early-sell", "late-tie", "late-sell",
    ]);
  });

  test("at equal times concentration leads, and each kind keeps input order", () => {
    const token = correlateTokenRiskOutcomes({
      concentration: [concOutcome([crossing("conc-z", T)]), concOutcome([crossing("conc-a", T)])],
      devSell: [devOutcome([devSale("dev-z", T)]), devOutcome([devSale("dev-a", T)]), devOutcome([devSale("dev-early", T - 1)])],
    }).tokens[0]!;
    assert.deepEqual(token.deliveries.map(delivery => delivery.ruleId), ["dev-early", "conc-z", "conc-a", "dev-z", "dev-a"]);
    assert.deepEqual(token.correlated!.evidence.concentration.map(entry => entry.ruleId), ["conc-z", "conc-a"]);
    assert.deepEqual(token.correlated!.evidence.devSell.map(entry => entry.ruleId), ["dev-early", "dev-z", "dev-a"]);
  });

  test("frozen input gives equal batches, and editing a result leaks nowhere", () => {
    const input: TokenRiskCorrelationInput = deepFreeze({
      concentration: [
        concOutcome([crossing("late", T + 2)]),
        concOutcome([crossing("early", T + 1)], [["c", CONC_UNKNOWN]]),
        concOutcome([], [["c", "throttled"]], OTHER_MINT),
      ],
      devSell: [devOutcome([devSale("d", T)]), devOutcome([], [["d", DEV_UNKNOWN]])],
    });
    const before = structuredClone(input);
    const first = correlateTokenRiskOutcomes(input);
    const pristine = structuredClone(first);
    assert.deepEqual(first.tokens.map(token => token.status), ["elevated", "suppressed-unknown"]);
    assert.deepEqual(correlateTokenRiskOutcomes(input), pristine);

    const token = first.tokens[0]!;
    token.deliveries.pop();
    token.suppressed.length = 0;
    token.correlated!.channels.push("telegram");
    token.correlated!.evidence.concentration.length = 0;
    first.counts.elevated = 99;
    first.unattributed.length = 0;
    assert.deepEqual(correlateTokenRiskOutcomes(input), pristine);
    assert.deepEqual(input, before);
  });

  test("malformed outcomes are refused before any batch is built", () => {
    const good = crossing("c", T);
    const sold = devSale("d", T);
    const outcome = concOutcome([good]);
    const bad: Array<[unknown, "TypeError" | "RangeError", RegExp]> = [
      [null, "TypeError", /concentration outcome must be an object/],
      [{ ...outcome, key: "" }, "TypeError", /outcome key must be a nonempty string/],
      [{ ...outcome, duplicate: "false" }, "TypeError", /must carry duplicate, deliveries and suppressed/],
      [{ ...outcome, deliveries: null }, "TypeError", /must carry duplicate, deliveries and suppressed/],
      [{ ...outcome, mint: 7 }, "TypeError", /outcome mint must be a nonempty string/],
      [{ ...outcome, deliveries: [null] }, "TypeError", /not holder-concentration/],
      [{ ...outcome, deliveries: [{ ...good, mint: "" }] }, "TypeError", /delivery mint must be a nonempty string/],
      [{ ...outcome, deliveries: [{ ...good, ruleId: " " }] }, "TypeError", /delivery rule id must be a nonempty string/],
      [{ ...outcome, deliveries: [{ ...good, at: -1 }] }, "RangeError", /delivery time/],
      [{ ...outcome, deliveries: [{ ...good, at: 8_640_000_000_001 }] }, "RangeError", /delivery time/],
      [{ ...outcome, deliveries: [{ ...good, channels: "app" }] }, "TypeError", /known channels/],
      [{ ...outcome, deliveries: [{ ...good, evidence: null }] }, "TypeError", /delivery needs evidence/],
      [{ ...outcome, deliveries: [{ ...good, evidence: { ...good.evidence, direction: "sideways" } }] }, "TypeError", /above or below/],
      [{ ...outcome, deliveries: [good, { ...good, mint: OTHER_MINT }] }, "TypeError", /mint disagrees/],
      [{ ...outcome, suppressed: [null] }, "TypeError", /suppression must be an object/],
      [{ ...outcome, suppressed: [{ ruleId: "", reason: "throttled" }] }, "TypeError", /suppression rule id/],
    ];
    assert.equal(bad.length, 16);
    for (const [value, name, message] of bad) {
      assert.throws(() => correlateTokenRiskOutcomes({ concentration: [outcome, value], devSell: [] } as never), { name, message });
    }
    // One bad dev-sell outcome refuses the whole batch.
    assert.throws(() => correlateTokenRiskOutcomes({ concentration: [outcome], devSell: [{}] } as never), /dev-sell outcome key/);
    assert.throws(() => correlateTokenRiskOutcomes(null as never), { name: "TypeError", message: /outcome lists/ });

    // Both ends of the accepted time range build a record.
    for (const at of [0, 8_640_000_000_000]) {
      const batch = correlateTokenRiskOutcomes({
        concentration: [concOutcome([{ ...good, at }])], devSell: [devOutcome([{ ...sold, at }])],
      });
      assert.deepEqual([batch.tokens[0]!.correlated!.at, batch.tokens[0]!.status], [at, "elevated"]);
    }
  });
});
