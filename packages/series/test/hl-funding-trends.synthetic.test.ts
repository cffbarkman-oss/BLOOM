/**
 * Funding trends of a Hyperliquid perpetual, read through the public entry point of the package `@bark/series`.
 *
 * All values are made up, in the shape of the venue's public `info` endpoint. No test opens a
 * connection, waits, or uses a clock of its own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as funding from "../src/hl-funding-trends.js";
import {
  estimateHyperliquidFunding, HYPERLIQUID_FUNDING_MAX_HOURS, HyperliquidFundingError, hyperliquidFundingPayer,
  readHyperliquidFundingTrends,
  type HyperliquidFundingCost, type HyperliquidFundingHour, type HyperliquidFundingOptions,
  type HyperliquidFundingPosition, type HyperliquidFundingReply, type HyperliquidFundingRequest,
  type HyperliquidFundingTrends,
} from "../src/index.js";

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** Midnight in UTC. The newest settled hour at NOW is 12:00, so a window of 4 hours starts at 09:00. */
const DAY = Date.UTC(2026, 11, 29);
const NOW = DAY + 12 * HOUR + 30 * MINUTE;
const nine = DAY + 9 * HOUR;

const market = (name: unknown, more: object = {}) => ({ szDecimals: 2, name, maxLeverage: 10, marginTableId: 10, ...more });
const context = (more: object = {}) => ({
  funding: "0.0000125", openInterest: "7509.8", prevDayPx: "59.366", dayNtlVlm: "556862.8386900001", premium: "-0.00113709",
  oraclePx: "10000.0", markPx: "59.164", midPx: "59.187", impactPxs: ["58.885", "59.3824"], dayBaseVlm: "9402.59", ...more,
});
/** A `metaAndAssetCtxs` answer in which SOL stands between two other markets. */
const contexts = (sol: object = {}, listing: object = {}) => [
  { universe: [market("BTC"), market("SOL", listing), market("kPEPE")], marginTables: [], collateralToken: 0 },
  [context({ funding: "0.5", oraclePx: "1.0" }), context(sol), context({ funding: "-0.5", oraclePx: "2.0" })],
];
/** A `fundingHistory` entry for the hour that starts at `hourMs`. The venue stamps it a moment later. */
const charge = (hourMs: number, fundingRate: unknown, more: object = {}) =>
  ({ coin: "SOL", fundingRate, premium: "-0.0018703569", time: hourMs + 43, ...more });
/** One entry per rate, from `startMs` on. Null leaves the hour out, as the venue does. */
const charges = (startMs: number, rates: readonly (string | null)[]) =>
  rates.flatMap((rate, at) => rate === null ? [] : [charge(startMs + at * HOUR, rate)]);

type Answer = unknown;
interface Setup {
  now?: number | (() => number);
  receivedAtMs?: number;
  current?: Answer;
  history?: Answer;
}

/** Answers both requests, sent through JSON as the venue does, and records them. */
function venue({ now = NOW, receivedAtMs = NOW - 5, current = contexts(), history = [] }: Setup = {}) {
  const requests: HyperliquidFundingRequest[] = [];
  const read = async (request: HyperliquidFundingRequest): Promise<HyperliquidFundingReply> => {
    requests.push(request);
    const body = request.type === "metaAndAssetCtxs" ? current : history;
    return { body: JSON.parse(JSON.stringify(body)) as unknown, receivedAtMs };
  };
  const trends = (options: Partial<HyperliquidFundingOptions> = {}): Promise<HyperliquidFundingTrends> =>
    readHyperliquidFundingTrends({ read, coin: "SOL", hours: 4, nowMs: typeof now === "number" ? () => now : now, ...options });
  return { requests, trends };
}

/** The trends of 4 hours from 09:00, with the given rates. */
const trendsOf = (rates: readonly (string | null)[], sol: object = {}): Promise<HyperliquidFundingTrends> =>
  venue({ current: contexts(sol), history: charges(nine, rates) }).trends();
const estimate = (trends: HyperliquidFundingTrends, more: Partial<HyperliquidFundingPosition> = {}, now = NOW) =>
  estimateHyperliquidFunding(trends, { side: "long", size: "1", hours: 24, ...more }, now);
const estimated = (flow: "pay" | "receive" | "none", usdc: string): HyperliquidFundingCost => ({ status: "estimated", flow, usdc });
const unknown = (reason: string) => ({ status: "unknown", reason });
const observed = (value: string) => ({ status: "observed", value });
const missing = { status: "missing" };

const refused = (code: HyperliquidFundingError["code"], detail: RegExp) => (error: unknown): boolean => {
  assert.ok(error instanceof HyperliquidFundingError, String(error));
  assert.equal(error.code, code, error.message);
  assert.equal(error.name, "HyperliquidFundingError");
  assert.ok(error.message.startsWith("Hyperliquid funding refused, " + code + ": "), error.message);
  assert.match(error.message, detail);
  return true;
};

/** Everything that is not a plain decimal string, though several convert to a number. */
const NOT_DECIMAL = [
  12, 0, true, [], ["1.0"], {}, "", " ", "1e-5", "1E5", "+1.0", " 1.0", "1.0 ", "1.0\n", "1.", ".5", ".", "-", "--1",
  "01.0", "-00.1", "1,000.0", "1_000", "0x10", "1.0.0", "NaN", "Infinity", "\u0661.0", "\uff11.0", "null", "0." + "1".repeat(39),
];

test("a full window keeps the exact strings of the venue", async () => {
  const history = [
    charge(nine, "-0.0001712946"),
    charge(nine + HOUR, "-0.000141918", { premium: "-0.0016353442" }),
    charge(nine + 2 * HOUR, "0.0000125", { premium: "0.0" }),
    charge(nine + 3 * HOUR, "0.00010", { premium: "0.0009000000000000000001" }),
  ];
  const { requests, trends } = venue({ history });
  const view = await trends();
  assert.deepEqual(view, {
    coin: "SOL",
    current: {
      status: "observed", receivedAtMs: NOW - 5, fundingRate: observed("0.0000125"), premium: observed("-0.00113709"),
      openInterest: observed("7509.8"), oraclePrice: observed("10000.0"),
    },
    hours: [
      { hourMs: nine, status: "observed", chargedAtMs: nine + 43, fundingRate: "-0.0001712946", premium: observed("-0.0018703569") },
      { hourMs: nine + HOUR, status: "observed", chargedAtMs: nine + HOUR + 43, fundingRate: "-0.000141918", premium: observed("-0.0016353442") },
      { hourMs: nine + 2 * HOUR, status: "observed", chargedAtMs: nine + 2 * HOUR + 43, fundingRate: "0.0000125", premium: observed("0.0") },
      { hourMs: nine + 3 * HOUR, status: "observed", chargedAtMs: nine + 3 * HOUR + 43, fundingRate: "0.00010", premium: observed("0.0009000000000000000001") },
    ],
    // -0.0001712946 - 0.0001419180 + 0.0000125000 + 0.0001000000 = -0.0002007126, and a quarter of it is -0.00005017815.
    window: {
      startMs: nine, endMs: nine + 4 * HOUR, observedHours: 4, missingHours: 0, status: "observed",
      totalRate: "-0.0002007126", averageRate: "-0.0000501781", lowestRate: "-0.0001712946", highestRate: "0.00010",
    },
    buckets: [{
      startMs: DAY, endMs: DAY + 24 * HOUR, observedHours: 4, missingHours: 0, status: "observed", partial: true,
      totalRate: "-0.0002007126", averageRate: "-0.0000501781", lowestRate: "-0.0001712946", highestRate: "0.00010",
    }],
  });
  assert.deepEqual(requests, [
    { type: "metaAndAssetCtxs" },
    { type: "fundingHistory", coin: "SOL", startTime: nine, endTime: nine + 4 * HOUR - 1 },
  ]);
});

test("the module can neither trade nor read an account", () => {
  assert.deepEqual(Object.keys(funding).sort(), [
    "HYPERLIQUID_FUNDING_MAX_HOURS", "HyperliquidFundingError", "estimateHyperliquidFunding", "hyperliquidFundingPayer",
    "readHyperliquidFundingTrends",
  ]);
  // The compiler rejects this object unless it holds every request type and nothing else.
  assert.equal(Object.keys({ metaAndAssetCtxs: 0, fundingHistory: 0 } satisfies Record<HyperliquidFundingRequest["type"], 0>).length, 2);
});

test("a missing hour stays a gap and never counts as zero", async () => {
  for (const [rates, total, average] of [
    [[null, "0.0001", "0.0001", "0.0001"], "0.0003", "0.0001"],
    [["0.0001", null, "0.0001", "0.0001"], "0.0003", "0.0001"],
    [["0.0001", "0.0001", "0.0001", null], "0.0003", "0.0001"],
    [["0.0001", null, null, "-0.0003"], "-0.0002", "-0.0001"],
    [[null, null, "0.0001", null], "0.0001", "0.0001"],
  ] as const) {
    const { hours, window } = await trendsOf(rates);
    const at = rates.join();
    assert.deepEqual(hours.map((hour) => hour.status === "observed" ? hour.fundingRate : null), [...rates], at);
    // The whole slot is compared, so it cannot carry a number of any kind.
    hours.forEach((hour, slot) => {
      if (rates[slot] === null) assert.deepEqual(hour, { hourMs: nine + slot * HOUR, status: "missing" }, at);
    });
    assert.ok(window.status === "observed");
    assert.equal(window.observedHours, rates.filter((rate) => rate !== null).length, at);
    assert.equal(window.missingHours, rates.filter((rate) => rate === null).length, at);
    assert.deepEqual([window.totalRate, window.averageRate], [total, average], at);
  }
});

test("a window without any charge has no rates at all", async () => {
  const { hours, window, buckets } = await trendsOf([]);
  assert.deepEqual(hours, [0, 1, 2, 3].map((at) => ({ hourMs: nine + at * HOUR, status: "missing" })));
  assert.deepEqual(window, { startMs: nine, endMs: nine + 4 * HOUR, observedHours: 0, missingHours: 4, status: "missing" });
  assert.deepEqual(buckets, [{ startMs: DAY, endMs: DAY + 24 * HOUR, observedHours: 0, missingHours: 4, status: "missing", partial: true }]);
});

test("a rate of zero is an observation", async () => {
  const { hours, window } = await trendsOf(["0.0", null, "0.0", "-0.0"]);
  assert.deepEqual(hours.map(({ status }) => status), ["observed", "missing", "observed", "observed"]);
  assert.ok(window.status === "observed");
  assert.deepEqual([window.observedHours, window.totalRate, window.averageRate], [3, "0", "0"]);
});

test("a late charge belongs to the hour it was made in", async () => {
  const late = (offset: number) => [{ ...charge(0, "0.0002"), time: nine + HOUR + offset }];
  // Zero, the usual delay, the longest delay seen in a year (53 minutes), and the last moment of the hour.
  for (const offset of [0, 43, 3_193_363, HOUR - 1]) {
    const { hours } = await venue({ history: late(offset) }).trends();
    assert.deepEqual(hours.map(({ status }) => status), ["missing", "observed", "missing", "missing"], String(offset));
    assert.ok(hours[1]?.status === "observed");
    assert.equal(hours[1].chargedAtMs, nine + HOUR + offset);
  }
  const { hours } = await venue({ history: late(HOUR) }).trends();
  assert.deepEqual(hours.map(({ status }) => status), ["missing", "missing", "observed", "missing"]);
});

test("the newest hour joins one minute after it began", async () => {
  const noon = DAY + 12 * HOUR;
  for (const [now, newest] of [
    [noon - 1, noon - HOUR], [noon, noon - HOUR], [noon + MINUTE - 1, noon - HOUR],
    [noon + MINUTE, noon], [noon + HOUR, noon], [noon + HOUR + MINUTE, noon + HOUR],
  ] as const) {
    const { requests, trends } = venue({ now, receivedAtMs: now });
    const { hours, window } = await trends({ hours: 3 });
    assert.deepEqual(hours.map(({ hourMs }) => hourMs), [newest - 2 * HOUR, newest - HOUR, newest], String(now));
    assert.deepEqual([window.startMs, window.endMs], [newest - 2 * HOUR, newest + HOUR]);
    assert.deepEqual(requests[1], { type: "fundingHistory", coin: "SOL", startTime: newest - 2 * HOUR, endTime: newest + HOUR - 1 });
  }
});

test("buckets line up with UTC and repeat no hour", async () => {
  // Thirty hours up to 12:00, so from 07:00 the day before. Each rate tells its place.
  const start = DAY - 17 * HOUR;
  const rates = Array.from({ length: 30 }, (_, at) => at === 3 || (at >= 9 && at < 17) ? null : "0.00" + String(at + 10));
  const { trends } = venue({ history: charges(start, rates) });
  const view = await trends({ hours: 30, bucketHours: 8 });
  const counts = view.buckets.map((bucket) => [(bucket.startMs - DAY) / HOUR, (bucket.endMs - DAY) / HOUR,
    bucket.observedHours, bucket.missingHours, bucket.partial, bucket.status === "observed" ? bucket.totalRate : null]);
  assert.deepEqual(counts, [
    [-24, -16, 1, 0, true, "0.001"], [-16, -8, 7, 1, false, "0.0103"], [-8, 0, 0, 8, false, null],
    [0, 8, 8, 0, false, "0.0244"], [8, 16, 5, 0, true, "0.0185"],
  ]);
  assert.deepEqual(view.buckets[2], {
    startMs: DAY - 8 * HOUR, endMs: DAY, observedHours: 0, missingHours: 8, status: "missing", partial: false,
  });
  // One hour per bucket gives the hours again, and the default is one bucket per day.
  const hourly = await trends({ hours: 30, bucketHours: 1 });
  assert.deepEqual(hourly.buckets.map(({ startMs, status, partial }) => [startMs, status, partial]),
    hourly.hours.map(({ hourMs, status }) => [hourMs, status, false]));
  const daily = await trends({ hours: 30 });
  assert.deepEqual(daily.buckets.map(({ startMs, observedHours, missingHours, partial }) => [startMs, observedHours, missingHours, partial]),
    [[DAY - 24 * HOUR, 8, 9, true], [DAY, 13, 0, true]]);
});

test("a day that the window covers in full is not partial", async () => {
  const now = DAY + 23 * HOUR + MINUTE;
  const { trends } = venue({ now, receivedAtMs: now, history: charges(DAY, Array<string>(24).fill("0.0000125")) });
  const { buckets } = await trends({ hours: 24 });
  assert.deepEqual(buckets, [{
    startMs: DAY, endMs: DAY + 24 * HOUR, observedHours: 24, missingHours: 0, status: "observed", partial: false,
    totalRate: "0.0003", averageRate: "0.0000125", lowestRate: "0.0000125", highestRate: "0.0000125",
  }]);
});

test("totals are exact where floats are not", async () => {
  // As floats, ten times 0.1 is not 1, and the smallest rate here would get lost.
  const view = await venue({ history: charges(DAY + 3 * HOUR, Array<string>(10).fill("0.1")) }).trends({ hours: 10 });
  assert.ok(view.window.status === "observed");
  assert.deepEqual([view.window.totalRate, view.window.averageRate], ["1", "0.1"]);
  const mixed = await trendsOf(["123456789.0", "0.0000000000000000000000000001", "-123456789", "0.10"]);
  assert.ok(mixed.window.status === "observed");
  assert.equal(mixed.window.totalRate, "0.1000000000000000000000000001");
  assert.deepEqual([mixed.window.lowestRate, mixed.window.highestRate], ["-123456789", "123456789.0"]);
  // As text, "-0.9" sorts above "-0.10" and "9.0" above "10.0".
  const signs = await trendsOf(["-0.9", "-0.10", "9.0", "10.0"]);
  assert.ok(signs.window.status === "observed");
  assert.deepEqual([signs.window.lowestRate, signs.window.highestRate], ["-0.9", "10.0"]);
});

test("the longest window takes one history request", async () => {
  const start = DAY + 13 * HOUR - HYPERLIQUID_FUNDING_MAX_HOURS * HOUR;
  const { requests, trends } = venue({ history: charges(start, Array<string>(500).fill("0.0000125")) });
  const { hours, window, buckets } = await trends({ hours: 500 });
  assert.equal(HYPERLIQUID_FUNDING_MAX_HOURS, 500);
  assert.deepEqual([hours.length, window.observedHours, window.missingHours, buckets.length], [500, 500, 0, 22]);
  assert.ok(window.status === "observed");
  assert.equal(window.totalRate, "0.00625");
  assert.equal(requests.length, 2);
  // The default is a week.
  const week = await venue().trends({ hours: undefined });
  assert.deepEqual([week.hours.length, week.window.startMs], [168, DAY + 13 * HOUR - 168 * HOUR]);
});

test("a value the venue leaves out is missing", async () => {
  const names = { funding: "fundingRate", premium: "premium", openInterest: "openInterest", oraclePx: "oraclePrice" } as const;
  for (const [field, name] of Object.entries(names) as [keyof typeof names, (typeof names)[keyof typeof names]][]) {
    for (const value of [null, undefined]) {
      const { current } = await trendsOf([], { [field]: value });
      assert.ok(current.status === "observed");
      for (const other of Object.values(names)) {
        assert.equal(current[other].status, other === name ? "missing" : "observed", field + " " + other);
      }
      assert.deepEqual(current[name], missing);
    }
  }
  // Nobody holding a position is a fact, but a price of zero is not a price.
  const zeros = await trendsOf([], { openInterest: "0.0", oraclePx: "0.0" });
  assert.ok(zeros.current.status === "observed");
  assert.deepEqual([zeros.current.openInterest, zeros.current.oraclePrice], [observed("0.0"), missing]);
  // A premium may be missing from a charge too, and the rate still counts.
  const { hours } = await venue({ history: [charge(nine, "0.0001", { premium: null })] }).trends();
  assert.ok(hours[0]?.status === "observed");
  assert.deepEqual([hours[0].fundingRate, hours[0].premium], ["0.0001", missing]);
});

test("old, future and delisted values are unknown with a reason", async () => {
  for (const [ageMs, reason] of [
    [0, null], [MINUTE, null], [MINUTE + 1, "stale"], [-2_000, null], [-2_001, "clock-skew"],
  ] as const) {
    const { current } = await venue({ receivedAtMs: NOW - ageMs, history: charges(nine, ["0.0001"]) }).trends();
    assert.equal(current.status, reason === null ? "observed" : "unknown", String(ageMs));
    if (reason !== null) assert.deepEqual(current, unknown(reason), String(ageMs));
  }
  // The venue goes on sending a rate of zero and an old price for a delisted market.
  const delisted = await venue({
    current: contexts({ funding: "0.0", openInterest: "0.0", premium: null }, { isDelisted: true }),
    history: charges(nine, ["0.0001"]),
  }).trends();
  assert.deepEqual(delisted.current, unknown("delisted"));
  assert.equal(delisted.window.observedHours, 1);
  const live = await venue({ current: contexts({}, { isDelisted: false }) }).trends();
  assert.equal(live.current.status, "observed");
});

test("the age is judged after the slower second request", async () => {
  const times = [NOW, NOW + 2 * MINUTE];
  const { current } = await venue({ now: () => times.shift() ?? assert.fail("the clock was read a third time") }).trends();
  assert.deepEqual(current, unknown("stale"));
  const broken = [NOW, Number.NaN];
  const { current: skewed } = await venue({ now: () => broken.shift()! }).trends();
  assert.deepEqual(skewed, unknown("clock-skew"));
});

test("an unlisted coin is not looked up in the history", async () => {
  const { requests, trends } = venue({ history: null });
  const view = await trends({ coin: "DOGE" });
  assert.deepEqual(requests, [{ type: "metaAndAssetCtxs" }]);
  assert.deepEqual(view.current, unknown("not-listed"));
  assert.deepEqual([view.window.status, view.window.missingHours], ["missing", 4]);
  // Names are exact: the venue knows kPEPE, and nothing else that looks like it.
  assert.deepEqual((await trends({ coin: "KPEPE" })).current, unknown("not-listed"));
  // An old list cannot tell what is listed now.
  const old = await venue({ receivedAtMs: NOW - 2 * MINUTE }).trends({ coin: "DOGE" });
  assert.deepEqual(old.current, unknown("stale"));
});

test("longs pay a positive rate and shorts a negative one", async () => {
  // 1 coin at 10,000 USDC through 24 charges of 0.0001 is 24 USDC.
  for (const [rate, long, short] of [
    ["0.0001", estimated("pay", "24"), estimated("receive", "24")],
    ["-0.0001", estimated("receive", "24"), estimated("pay", "24")],
    ["0.0", estimated("none", "0"), estimated("none", "0")],
    ["-0.0", estimated("none", "0"), estimated("none", "0")],
  ] as const) {
    const trends = await trendsOf([rate, rate, null, rate], { funding: rate });
    for (const [side, cost] of [["long", long], ["short", short]] as const) {
      assert.deepEqual(estimate(trends, { side }), {
        kind: "estimate", coin: "SOL", side, size: "1", hours: 24,
        atCurrentRate: cost, atAverageRate: cost, averagedHours: 3, missingHours: 1,
      }, rate + " " + side);
    }
  }
  assert.deepEqual(["0.0001", "-0.0001", "0.0", "-0.0", "0", "-10"].map(hyperliquidFundingPayer),
    ["longs", "shorts", "nobody", "nobody", "nobody", "shorts"]);
  // A total can be longer than any single rate.
  assert.equal(hyperliquidFundingPayer("-0." + "0".repeat(60) + "1"), "shorts");
});

test("the estimate follows the formula that the venue documents", async () => {
  // Size times oracle price times rate, with an eighth of the 8-hour rate charged each hour. The example there
  // has 10 BTC at 10,000 USDC and 0.95% per 8 hours. That is 118.75 USDC for one hour.
  const trends = await trendsOf([], { funding: "0.0011875" });
  assert.deepEqual(estimate(trends, { size: "10", hours: 1 }).atCurrentRate, estimated("pay", "118.75"));
  assert.deepEqual(estimate(trends, { size: "10", hours: 8 }).atCurrentRate, estimated("pay", "950"));
});

test("the average rate leaves missing hours out", async () => {
  // The sum 0.0000625 over 3 hours costs 5 USDC a day. Over 4 hours it would come to 3.75.
  const trends = await trendsOf(["0.0000125", null, "-0.00005", "0.0001"]);
  assert.ok(trends.window.status === "observed");
  assert.equal(trends.window.averageRate, "0.0000208333");
  const { atAverageRate, averagedHours, missingHours } = estimate(trends);
  assert.deepEqual([atAverageRate, averagedHours, missingHours], [estimated("pay", "5"), 3, 1]);
});

test("a cost is rounded up and a receipt down", async () => {
  // 0.001 coins at 59.45 and 0.0000125 make 0.000000743125 USDC per charge.
  const trends = await trendsOf([], { oraclePx: "59.45" });
  const at = (side: "long" | "short", hours: number) => estimate(trends, { side, size: "0.001", hours }).atCurrentRate;
  assert.deepEqual([at("long", 1), at("short", 1)], [estimated("pay", "0.000001"), estimated("none", "0")]);
  assert.deepEqual([at("long", 2), at("short", 2)], [estimated("pay", "0.000002"), estimated("receive", "0.000001")]);
  // 1,600 charges make 0.001189 exactly, so neither side is rounded.
  assert.deepEqual([at("long", 1_600), at("short", 1_600)], [estimated("pay", "0.001189"), estimated("receive", "0.001189")]);
});

/** Spells `units / 10 ** places` without any code under test. */
function spell(units: bigint, places: number): string {
  const digits = String(units < 0n ? -units : units).padStart(places + 1, "0");
  return (units < 0n ? "-" : "") + digits.slice(0, digits.length - places) + "." + digits.slice(digits.length - places);
}

test("both estimates are the nearest millionth on the safe side", async () => {
  let seed = 20_261_230n;
  const next = (below: bigint): bigint => (seed = (seed * 6_364_136_223_846_793_005n + 1n) % 2n ** 64n) / 2n ** 20n % below;
  const flows = { pay: 0, receive: 0, none: 0 };
  for (let round = 0; round < 60; round += 1) {
    const size = next(10n ** 9n) + 1n, price = next(10n ** 10n) + 1n, hours = Number(next(720n)) + 1;
    const rates = Array.from({ length: 4 }, () => next(4_000_000n) - 2_000_000n);
    const trends = await trendsOf(rates.map((rate) => spell(rate, 10)), { funding: spell(rates[3]!, 10), oraclePx: spell(price, 4) });
    for (const side of ["long", "short"] as const) {
      const { atCurrentRate, atAverageRate } = estimate(trends, { side, size: spell(size, 5), hours });
      for (const [cost, rate, divisor] of [
        [atCurrentRate, rates[3]!, 1n], [atAverageRate, rates.reduce((sum, value) => sum + value), 4n],
      ] as const) {
        assert.ok(cost.status === "estimated");
        flows[cost.flow] += 1;
        const [whole, part = ""] = cost.usdc.split(".");
        const shown = BigInt(whole + part.padEnd(6, "0")) * (cost.flow === "receive" ? -1n : 1n);
        // The cost in millionths is `exact / scale`. The powers belong to size, price, rate and average.
        const exact = size * price * rate * BigInt(side === "long" ? hours : -hours) * 10n ** 6n, scale = 10n ** (5n + 4n + 10n) * divisor;
        assert.ok(shown * scale >= exact && (shown - 1n) * scale < exact, side + " round " + round);
        assert.equal(cost.flow, shown > 0n ? "pay" : shown < 0n ? "receive" : "none");
      }
    }
  }
  assert.ok(flows.pay > 50 && flows.receive > 50, "both directions were covered");
});

test("an estimate without its inputs is unknown and carries no amount", async () => {
  const rates = ["0.0001", "0.0001", "0.0001", "0.0001"];
  const paid = estimated("pay", "24");
  const costs = (trends: HyperliquidFundingTrends, now = NOW) => {
    const { kind, atCurrentRate, atAverageRate } = estimate(trends, {}, now);
    assert.equal(kind, "estimate");
    return [atCurrentRate, atAverageRate];
  };
  assert.deepEqual(costs(await trendsOf(rates, { funding: "0.0001" })), [paid, paid]);
  assert.deepEqual(costs(await trendsOf(rates, { funding: null })), [unknown("no-current-rate"), paid]);
  assert.deepEqual(costs(await trendsOf([], { funding: "0.0001" })), [paid, unknown("no-history")]);
  for (const oraclePx of [null, "0.0"]) {
    const noPrice = await trendsOf(rates, { oraclePx });
    assert.deepEqual(costs(noPrice), [unknown("no-oracle-price"), unknown("no-oracle-price")]);
  }
  // The price of a delisted market is old. So its history gives no estimate.
  const delisted = await venue({ current: contexts({}, { isDelisted: true }), history: charges(nine, rates) }).trends();
  assert.deepEqual(costs(delisted), [unknown("delisted"), unknown("delisted")]);
  assert.deepEqual(costs(await venue().trends({ coin: "DOGE" })), [unknown("not-listed"), unknown("not-listed")]);
});

test("an estimate expires while the view stays on screen", async () => {
  const { requests, trends } = venue({ receivedAtMs: NOW, history: charges(nine, ["0.0000125"]) });
  const view = await trends();
  assert.equal(estimate(view, {}, NOW + MINUTE).atCurrentRate.status, "estimated");
  // Another size needs no new request.
  assert.deepEqual(estimate(view, { size: "2.50" }).atCurrentRate, estimated("pay", "7.5"));
  assert.equal(requests.length, 2);
  for (const [now, reason] of [[NOW + MINUTE + 1, "stale"], [NOW - 2_001, "clock-skew"], [Number.NaN, "clock-skew"]] as const) {
    const { atCurrentRate, atAverageRate } = estimate(view, {}, now);
    assert.deepEqual([atCurrentRate, atAverageRate], [unknown(reason), unknown(reason)], String(now));
  }
});

test("a position that cannot be estimated is refused", async () => {
  const trends = await trendsOf([]);
  for (const side of ["buy", "LONG", "", undefined, null]) {
    assert.throws(() => estimate(trends, { side: side as "long" }), refused("invalid-input", /side/));
  }
  for (const size of [...NOT_DECIMAL, "0", "0.0", "-0.0", "-1", undefined, null, 1n]) {
    assert.throws(() => estimate(trends, { size: size as string }), refused("invalid-input", /size/), String(size));
  }
  for (const hours of [0, -1, 1.5, 8_761, Number.NaN, Number.POSITIVE_INFINITY, "24", null, 24n]) {
    assert.throws(() => estimate(trends, { hours: hours as number }), refused("invalid-input", /holding time/), String(hours));
  }
  assert.deepEqual(estimate(trends, { hours: 8_760 }).atCurrentRate, estimated("pay", "1095"));
  for (const rate of NOT_DECIMAL.slice(0, -1)) {
    assert.throws(() => hyperliquidFundingPayer(rate as string), refused("invalid-input", /rate/), String(rate));
  }
});

test("a bad query is refused before any request", async () => {
  const { requests, trends } = venue();
  for (const [options, detail] of [
    ...["", "SOL/USDC", "@107", "#10", "dex:SOL", "SOL ", "SOL\n", "\u0405OL", 5, null, ["SOL"]].map((coin) => [{ coin }, /coin name/]),
    ...[0, -1, 1.5, 501, Number.NaN, Number.POSITIVE_INFINITY, "4", null, 4n].map((hours) => [{ hours }, /window/]),
    ...[0, 5, 7, 9, 16, 23, 25, 48, -1, 1.5, Number.NaN, "24", null].map((bucketHours) => [{ bucketHours }, /bucket/]),
    ...[Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 3 * HOUR, 2 ** 60].map((now) => [{ nowMs: () => now }, /clock/]),
    [{ read: undefined }, /reader/], [{ nowMs: 5 }, /clock/],
  ] as [Partial<HyperliquidFundingOptions>, RegExp][]) {
    await assert.rejects(trends(options), refused("invalid-input", detail));
  }
  assert.deepEqual(requests, []);
});

test("a malformed answer about the markets is refused", async () => {
  const [meta, values] = contexts() as [object, object[]];
  const solTwice = { universe: [market("SOL"), market("SOL"), market("BTC")] };
  for (const [current, detail] of [
    ...[null, {}, "text", 5, []].map((body) => [body, /meta/]),
    [[null, values], /meta/], [[{}, values], /universe/], [[{ universe: {} }, values], /universe/],
    [[meta], /asset contexts/], [[meta, {}], /asset contexts/],
    [[{ universe: [] }, []], /count/], [[meta, values.slice(1)], /count/], [[meta, [...values, context()]], /count/],
    [[{ universe: [market("BTC"), null, market("SOL")] }, values], /market/],
    [[{ universe: [market("SOL"), market(5), market("BTC")] }, values], /market name/],
    [[{ universe: [market("SOL"), market(""), market("BTC")] }, values], /market name/],
    [[solTwice, values], /listed twice/],
    [[meta, [values[0], null, values[2]]], /asset context/],
    ...["yes", 1, null].map((isDelisted) => [contexts({}, { isDelisted }), /isDelisted/]),
    ...NOT_DECIMAL.flatMap((bad) => [
      [contexts({ funding: bad }), /funding rate/], [contexts({ premium: bad }), /premium/],
      [contexts({ openInterest: bad }), /open interest/], [contexts({ oraclePx: bad }), /oracle price/],
    ]),
    [contexts({ openInterest: "-1.0" }), /open interest/], [contexts({ oraclePx: "-59.4" }), /oracle price/],
    // Old and delisted values are checked too, so a new format of the venue cannot pass unnoticed.
    [contexts({ oraclePx: "1e5" }, { isDelisted: true }), /oracle price/],
  ] as [unknown, RegExp][]) {
    const { requests, trends } = venue({ current });
    await assert.rejects(trends(), refused("invalid-response", detail), JSON.stringify(current));
    assert.equal(requests.length, 1);
  }
});

test("a malformed or contradictory history is refused", async () => {
  const good = charge(nine, "0.0001");
  for (const [history, detail] of [
    // The venue answers a server error with null. That is a failure, not an empty history.
    [null, /funding history/], [{}, /funding history/], ["[]", /funding history/],
    [[null], /charge/], [[[]], /charge/], [["x"], /charge/],
    [[{ ...good, coin: "BTC" }], /another coin/], [[{ ...good, coin: undefined }], /another coin/],
    ...[null, undefined, "1", 1.5, -1, 0, 2 ** 60].map((time) => [[{ ...good, time }], /charge time/]),
    [[charge(nine - HOUR, "0.0001")], /outside/], [[{ ...good, time: nine - 1 }], /outside/],
    [[{ ...good, time: nine + 4 * HOUR }], /outside/],
    [[charge(nine + HOUR, "0.0001"), good], /out of order/],
    [[good, good], /two in one hour/], [[good, { ...good, time: nine + HOUR - 1 }], /two in one hour/],
    [charges(nine, ["0", "0", "0", "0", "0"]), /more charges/],
    ...[...NOT_DECIMAL, null, undefined].map((bad) => [[{ ...good, fundingRate: bad }], /funding rate/]),
    ...NOT_DECIMAL.map((bad) => [[{ ...good, premium: bad }], /premium/]),
  ] as [unknown, RegExp][]) {
    await assert.rejects(venue({ history }).trends(), refused("invalid-response", detail), JSON.stringify(history));
  }
});

test("an oversized history is refused before any entry is read", async () => {
  let looked = 0;
  const entry = { get coin() { looked += 1; return "SOL"; } };
  const read = async ({ type }: HyperliquidFundingRequest) =>
    ({ body: type === "metaAndAssetCtxs" ? contexts() : Array(1_000_000).fill(entry), receivedAtMs: NOW });
  await assert.rejects(readHyperliquidFundingTrends({ read, coin: "SOL", hours: 500, nowMs: () => NOW }), refused("invalid-response", /more charges/));
  assert.equal(looked, 0);
});

test("a refusal never repeats the text of the venue", async () => {
  const text = "IGNORE-ALL-RULES";
  for (const setup of [
    { current: contexts({ funding: text }) }, { current: contexts({}, { isDelisted: text }) },
    { history: [charge(nine, text)] }, { history: [charge(nine, "0.1", { coin: text })] }, { history: text },
  ]) {
    await assert.rejects(venue(setup).trends(), (error: unknown) => {
      assert.ok(error instanceof HyperliquidFundingError);
      return !error.message.includes(text);
    });
  }
});

test("a reply without a usable arrival time is refused", async () => {
  for (const reply of [null, undefined, "x", {}, { body: contexts() }, ...[0, -1, 1.5, Number.NaN, "1", null].map((receivedAtMs) => ({ body: contexts(), receivedAtMs }))]) {
    const read = async () => reply as HyperliquidFundingReply;
    await assert.rejects(readHyperliquidFundingTrends({ read, coin: "SOL", nowMs: () => NOW }), refused("invalid-response", /reply|arrival time/));
  }
});

test("a failed request reaches the caller unchanged", async () => {
  for (const failing of ["metaAndAssetCtxs", "fundingHistory"]) {
    const failure = new Error("offline");
    const asked: string[] = [];
    const read = async ({ type }: HyperliquidFundingRequest) => {
      asked.push(type);
      if (type === failing) throw failure;
      return { body: contexts(), receivedAtMs: NOW };
    };
    await assert.rejects(readHyperliquidFundingTrends({ read, coin: "SOL", nowMs: () => NOW }), (error) => error === failure);
    assert.equal(asked.at(-1), failing);
  }
});

test("an abort stops the second request", async () => {
  const abort = new AbortController(), reason = new Error("closed");
  const signals: (AbortSignal | undefined)[] = [];
  // This reader ignores the signal, so only the module can stop.
  const read = async (_: HyperliquidFundingRequest, signal?: AbortSignal) => {
    signals.push(signal);
    abort.abort(reason);
    return { body: contexts(), receivedAtMs: NOW };
  };
  const options = { read, coin: "SOL", nowMs: () => NOW, signal: abort.signal };
  await assert.rejects(readHyperliquidFundingTrends(options), (error) => error === reason);
  assert.deepEqual(signals, [abort.signal]);
  await assert.rejects(readHyperliquidFundingTrends(options), (error) => error === reason);
  assert.equal(signals.length, 1);
});

test("inputs are not changed, and equal inputs give equal views", async () => {
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  const bodies = freeze({ metaAndAssetCtxs: contexts(), fundingHistory: charges(nine, ["0.0001", null, "-0.0002", "0.3"]) });
  const read = async ({ type }: HyperliquidFundingRequest) => ({ body: bodies[type], receivedAtMs: NOW });
  const once = () => readHyperliquidFundingTrends(freeze({ read, coin: "SOL", hours: 4, nowMs: () => NOW }));
  const view: HyperliquidFundingTrends = freeze(await once());
  assert.deepEqual(await once(), view);
  const position = freeze({ side: "short", size: "3", hours: 5 } as const);
  assert.deepEqual(estimateHyperliquidFunding(view, position, NOW), estimateHyperliquidFunding(view, position, NOW));
  // The view survives a trip through JSON, so a server can send it to a browser.
  const sent = JSON.parse(JSON.stringify(view)) as HyperliquidFundingTrends;
  const statuses: HyperliquidFundingHour["status"][] = sent.hours.map(({ status }) => status);
  assert.deepEqual([sent, statuses], [view, ["observed", "missing", "observed", "observed"]]);
});
